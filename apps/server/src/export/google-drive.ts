import { randomBytes } from 'node:crypto';
import type { ExportErrorCode, GoogleDriveExportStatus } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { getOAuthToken, OAuthRefreshLockTimeoutError } from '../db/oauth.js';
import {
  DEFAULT_GOOGLE_DRIVE_UPLOAD_URI,
  GOOGLE_DRIVE_SCOPES,
  type GoogleOAuthConfig,
} from '../google/config.js';
import { isGoogleInvalidGrantBody } from '../google/errors.js';
import {
  createGoogleDriveOAuthAdapter,
  type GoogleOAuthDeps,
  type GoogleOAuthErrorFactory,
} from '../google/oauth.js';
import { createOAuthTimeoutSignal, type ServerFetch } from '../shared/oauth-common.js';
import { ProviderSyncError } from '../shared/oauth-errors.js';
import { getValidOAuthAccessToken, projectOAuthTokenExpiry } from '../shared/oauth-lifecycle.js';

export const GOOGLE_DRIVE_UPLOAD_TIMEOUT_MS = 30_000;
const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const GOOGLE_SHEETS_MIME_TYPE = 'application/vnd.google-apps.spreadsheet';

export class GoogleDriveExportError extends ProviderSyncError<ExportErrorCode> {
  override readonly status: 400 | 401 | 403 | 429 | 502 | 503;

  constructor(params: {
    code: ExportErrorCode;
    status: 400 | 401 | 403 | 429 | 502 | 503;
    userMessage: string;
    requiresReconnect: boolean;
    message?: string;
    cause?: unknown;
  }) {
    super({
      ...params,
      retryable: params.code === 'rate_limited' || params.status === 429 || params.status === 502,
    });
    this.name = 'GoogleDriveExportError';
    this.status = params.status;
  }
}

const ALLOWED_DRIVE_WEB_VIEW_HOSTS = new Set(['docs.google.com', 'drive.google.com']);

function isGoogleRateLimitBody(lower: string): boolean {
  return lower.includes('ratelimitexceeded') || lower.includes('userratelimitexceeded');
}

const GOOGLE_DRIVE_EXPORT_OAUTH_ERRORS: GoogleOAuthErrorFactory<GoogleDriveExportError> = {
  createTokenExpiredError: () =>
    new GoogleDriveExportError({
      code: 'token_expired',
      status: 401,
      userMessage: 'Google Drive connection expired — reconnect to export to Google Sheets.',
      requiresReconnect: true,
    }),
  createMissingAccessTokenError: () =>
    new GoogleDriveExportError({
      code: 'upstream_error',
      status: 502,
      userMessage: 'Google Drive OAuth response did not include an access token.',
      requiresReconnect: true,
    }),
  classifyHttpError: (status, bodyText) => {
    const lower = bodyText.toLowerCase();
    if (status === 429 || (status === 403 && isGoogleRateLimitBody(lower))) {
      return new GoogleDriveExportError({
        code: 'rate_limited',
        status: 429,
        userMessage: 'Google Drive rate limit reached — please wait a moment and try again.',
        requiresReconnect: false,
      });
    }
    if (status === 401 || status === 403 || (status === 400 && isGoogleInvalidGrantBody(bodyText))) {
      return new GoogleDriveExportError({
        code: 'auth_revoked',
        status: 403,
        userMessage: 'Google Drive permission was revoked — reconnect to export to Google Sheets.',
        requiresReconnect: true,
      });
    }
    return new GoogleDriveExportError({
      code: 'upstream_error',
      status: 502,
      userMessage: 'Could not reach Google Drive to refresh your connection. Please try again.',
      requiresReconnect: false,
    });
  },
  classifyError: (err) => {
    if (err instanceof GoogleDriveExportError) {
      return err;
    }
    if (err instanceof OAuthRefreshLockTimeoutError) {
      return new GoogleDriveExportError({
        code: 'upstream_error',
        status: 502,
        userMessage: 'Another sync is currently refreshing credentials — please retry in a moment.',
        requiresReconnect: false,
        cause: err,
      });
    }
    return new GoogleDriveExportError({
      code: 'network_error',
      status: 502,
      userMessage: 'Could not reach Google Drive to refresh your connection. Please try again.',
      requiresReconnect: false,
      cause: err,
    });
  },
};

export function getGoogleDriveExportStatus(
  db: Wb2Database,
  googleConfig: GoogleOAuthConfig | null,
  nowMs: number,
): GoogleDriveExportStatus {
  const oauthConfigured = googleConfig !== null;
  const token = getOAuthToken(db, 'google-drive');

  if (!token) {
    return {
      source: 'google-drive',
      label: 'Google Drive',
      state: 'disconnected',
      oauthConfigured,
      refreshTokenExpiresAt: null,
      expiringSoon: false,
      detail: oauthConfigured
        ? 'Not connected yet'
        : 'Add Google OAuth credentials (.env or client_secret.json) to enable Google Sheets export.',
    };
  }

  const expiry = projectOAuthTokenExpiry(token, nowMs);
  if (expiry.expired) {
    return {
      source: 'google-drive',
      label: 'Google Drive',
      state: 'needs-reconnect',
      oauthConfigured,
      refreshTokenExpiresAt: expiry.refreshTokenExpiresAt,
      expiringSoon: false,
      detail: 'Google Drive token expired — reconnect required',
    };
  }

  return {
    source: 'google-drive',
    label: 'Google Drive',
    state: 'connected',
    oauthConfigured,
    refreshTokenExpiresAt: expiry.refreshTokenExpiresAt,
    expiringSoon: expiry.expiringSoon,
    detail: expiry.expiringSoon
      ? 'Token expires within 24h — reconnect soon'
      : 'Connected (drive.file scope)',
  };
}

function classifyDriveUploadHttpError(status: number, rawBody: string): GoogleDriveExportError {
  const lower = rawBody.toLowerCase();
  if (status === 401) {
    return new GoogleDriveExportError({
      code: 'token_expired',
      status: 401,
      userMessage: 'Google Drive connection expired — reconnect to export to Google Sheets.',
      requiresReconnect: true,
    });
  }
  if (status === 403) {
    if (
      lower.includes('accessnotconfigured') ||
      lower.includes('drive api has not been used') ||
      lower.includes('service_disabled')
    ) {
      return new GoogleDriveExportError({
        code: 'drive_api_disabled',
        status: 403,
        userMessage:
          'Google Drive API is not enabled in your Google Cloud project. Enable Google Drive API in APIs & Services -> Library and try again.',
        requiresReconnect: false,
      });
    }
    if (isGoogleRateLimitBody(lower)) {
      return new GoogleDriveExportError({
        code: 'rate_limited',
        status: 429,
        userMessage: 'Google Drive rate limit reached — please wait a moment and try again.',
        requiresReconnect: false,
      });
    }
    if (lower.includes('storagequotaexceeded')) {
      return new GoogleDriveExportError({
        code: 'storage_quota_exceeded',
        status: 403,
        userMessage:
          'Google Drive storage quota exceeded — free up space in Google Drive and try again.',
        requiresReconnect: false,
      });
    }
    return new GoogleDriveExportError({
      code: 'auth_revoked',
      status: 403,
      userMessage:
        'Google Drive permission missing or revoked — reconnect Google Drive to continue.',
      requiresReconnect: true,
    });
  }
  if (status === 429) {
    return new GoogleDriveExportError({
      code: 'rate_limited',
      status: 429,
      userMessage: 'Google Drive rate limit reached — please wait a moment and try again.',
      requiresReconnect: false,
    });
  }
  return new GoogleDriveExportError({
    code: 'upstream_error',
    status: 502,
    userMessage: `Google Drive upload failed (HTTP ${status}). Please try again.`,
    requiresReconnect: false,
  });
}

function sanitizeHttpsWebViewLink(candidate: unknown, fileId: string): string {
  if (typeof candidate === 'string' && candidate.trim().length > 0) {
    try {
      const parsed = new URL(candidate.trim());
      if (
        parsed.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password &&
        !parsed.port &&
        ALLOWED_DRIVE_WEB_VIEW_HOSTS.has(parsed.hostname.toLowerCase())
      ) {
        return parsed.toString();
      }
    } catch {
      // Fall back to canonical Google Sheets URL below.
    }
  }
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/edit`;
}

export interface UploadWorkbookToGoogleSheetsResult {
  fileId: string;
  fileName: string;
  webViewLink: string;
}

export async function uploadWorkbookToGoogleSheets(
  db: Wb2Database,
  googleConfig: GoogleOAuthConfig | null,
  workbook: { buffer: Buffer; title: string },
  deps?: Pick<GoogleOAuthDeps, 'fetchFn' | 'now' | 'sleep' | 'lockOptions' | 'signal'> & {
    uploadTimeoutMs?: number;
  },
): Promise<UploadWorkbookToGoogleSheetsResult> {
  if (!googleConfig) {
    throw new GoogleDriveExportError({
      code: 'missing_credentials',
      status: 503,
      userMessage: 'Google OAuth credentials are not configured (.env or client_secret.json).',
      requiresReconnect: false,
    });
  }

  const adapter = createGoogleDriveOAuthAdapter(googleConfig, {
    scopes: GOOGLE_DRIVE_SCOPES,
    errors: GOOGLE_DRIVE_EXPORT_OAUTH_ERRORS,
  });
  const accessToken = await getValidOAuthAccessToken(db, adapter, {
    fetchFn: deps?.fetchFn,
    now: deps?.now,
    sleep: deps?.sleep,
    lockOptions: deps?.lockOptions,
    signal: deps?.signal,
  });

  const boundary = `wb2_${randomBytes(16).toString('hex')}`;
  const metadataJson = JSON.stringify({
    name: workbook.title,
    mimeType: GOOGLE_SHEETS_MIME_TYPE,
  });

  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n` +
        `--${boundary}\r\nContent-Type: ${XLSX_CONTENT_TYPE}\r\n\r\n`,
      'utf8',
    ),
    workbook.buffer,
    Buffer.from(`\r\n--${boundary}--`, 'utf8'),
  ]);

  const uploadUrl = new URL(googleConfig.driveUploadUri ?? DEFAULT_GOOGLE_DRIVE_UPLOAD_URI);
  uploadUrl.searchParams.set('uploadType', 'multipart');
  uploadUrl.searchParams.set('fields', 'id,name,webViewLink');

  const fetchFn: ServerFetch = deps?.fetchFn ?? fetch;
  const { signal, cleanup } = createOAuthTimeoutSignal(
    deps?.uploadTimeoutMs ?? GOOGLE_DRIVE_UPLOAD_TIMEOUT_MS,
    deps?.signal,
  );

  // Non-idempotent POST upload: do NOT retry automatically to prevent duplicate Drive spreadsheets.
  let response: Response;
  try {
    response = await fetchFn(uploadUrl.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(body.byteLength),
      },
      body,
      signal,
    });
  } catch (err) {
    throw new GoogleDriveExportError({
      code: 'network_error',
      status: 502,
      userMessage: 'Network error uploading workbook to Google Drive. Please try again.',
      requiresReconnect: false,
      cause: err,
    });
  } finally {
    cleanup();
  }

  if (!response.ok) {
    const rawBody = await response.text().catch(() => '');
    throw classifyDriveUploadHttpError(response.status, rawBody);
  }

  const payload = (await response.json().catch(() => null)) as {
    id?: unknown;
    name?: unknown;
    webViewLink?: unknown;
  } | null;

  const fileId = typeof payload?.id === 'string' && payload.id.trim().length > 0 ? payload.id.trim() : null;
  if (!fileId) {
    throw new GoogleDriveExportError({
      code: 'upstream_error',
      status: 502,
      userMessage: 'Google Drive did not return a spreadsheet ID.',
      requiresReconnect: false,
    });
  }

  const fileName =
    typeof payload?.name === 'string' && payload.name.trim().length > 0
      ? payload.name.trim()
      : workbook.title;

  return {
    fileId,
    fileName,
    webViewLink: sanitizeHttpsWebViewLink(payload?.webViewLink, fileId),
  };
}
