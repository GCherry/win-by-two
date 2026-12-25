import { randomBytes } from 'node:crypto';
import { isRefreshTokenExpired, isRefreshTokenExpiringSoon } from '@wb2/core/domain';
import type {
  ExportErrorCode,
  GoogleDriveExportStatus,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { getOAuthToken } from '../db/oauth.js';
import {
  DEFAULT_GOOGLE_DRIVE_UPLOAD_URI,
  GOOGLE_DRIVE_SCOPES,
  type GoogleOAuthConfig,
} from '../google/config.js';
import { GoogleSyncError } from '../google/errors.js';
import { getValidGoogleAccessToken, type GoogleOAuthDeps } from '../google/oauth.js';
import { createOAuthTimeoutSignal, type ServerFetch } from '../shared/oauth-common.js';

export const GOOGLE_DRIVE_UPLOAD_TIMEOUT_MS = 30_000;
const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const GOOGLE_SHEETS_MIME_TYPE = 'application/vnd.google-apps.spreadsheet';

export class GoogleDriveExportError extends Error {
  readonly code: ExportErrorCode;
  readonly status: 400 | 401 | 403 | 429 | 502 | 503;
  readonly userMessage: string;
  readonly requiresReconnect: boolean;

  constructor(params: {
    code: ExportErrorCode;
    status: 400 | 401 | 403 | 429 | 502 | 503;
    userMessage: string;
    requiresReconnect: boolean;
    message?: string;
    cause?: unknown;
  }) {
    super(params.message ?? params.userMessage, params.cause ? { cause: params.cause } : undefined);
    this.name = 'GoogleDriveExportError';
    this.code = params.code;
    this.status = params.status;
    this.userMessage = params.userMessage;
    this.requiresReconnect = params.requiresReconnect;
  }
}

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

  if (isRefreshTokenExpired(token.refreshTokenExpiresAt, nowMs)) {
    return {
      source: 'google-drive',
      label: 'Google Drive',
      state: 'needs-reconnect',
      oauthConfigured,
      refreshTokenExpiresAt: token.refreshTokenExpiresAt,
      expiringSoon: false,
      detail: 'Google Drive token expired — reconnect required',
    };
  }

  const expiringSoon = isRefreshTokenExpiringSoon(token.refreshTokenExpiresAt, nowMs);
  return {
    source: 'google-drive',
    label: 'Google Drive',
    state: 'connected',
    oauthConfigured,
    refreshTokenExpiresAt: token.refreshTokenExpiresAt,
    expiringSoon,
    detail: expiringSoon ? 'Token expires within 24h — reconnect soon' : 'Connected (drive.file scope)',
  };
}

function mapGoogleSyncErrorToDriveError(err: GoogleSyncError): GoogleDriveExportError {
  if (err.code === 'token_expired') {
    return new GoogleDriveExportError({
      code: 'token_expired',
      status: 401,
      userMessage: 'Google Drive connection expired — reconnect to export to Google Sheets.',
      requiresReconnect: true,
      cause: err,
    });
  }
  if (err.code === 'auth_revoked') {
    return new GoogleDriveExportError({
      code: 'auth_revoked',
      status: 403,
      userMessage: 'Google Drive permission was revoked — reconnect to export to Google Sheets.',
      requiresReconnect: true,
      cause: err,
    });
  }
  if (err.code === 'rate_limited') {
    return new GoogleDriveExportError({
      code: 'rate_limited',
      status: 429,
      userMessage: 'Google Drive rate limit reached — please wait a moment and try again.',
      requiresReconnect: false,
      cause: err,
    });
  }
  if (err.code === 'missing_credentials') {
    return new GoogleDriveExportError({
      code: 'missing_credentials',
      status: 503,
      userMessage: 'Google OAuth credentials are not configured (.env or client_secret.json).',
      requiresReconnect: false,
      cause: err,
    });
  }
  return new GoogleDriveExportError({
    code: err.code === 'network_error' ? 'network_error' : 'upstream_error',
    status: 502,
    userMessage: 'Could not reach Google Drive to refresh your connection. Please try again.',
    requiresReconnect: false,
    cause: err,
  });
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
      if (parsed.protocol === 'https:') {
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

  let accessToken: string;
  try {
    accessToken = await getValidGoogleAccessToken(db, googleConfig, {
      source: 'google-drive',
      scopes: GOOGLE_DRIVE_SCOPES,
      fetchFn: deps?.fetchFn,
      now: deps?.now,
      sleep: deps?.sleep,
      lockOptions: deps?.lockOptions,
      signal: deps?.signal,
    });
  } catch (err) {
    if (err instanceof GoogleSyncError) {
      throw mapGoogleSyncErrorToDriveError(err);
    }
    throw err;
  }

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
