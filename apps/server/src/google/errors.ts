import type { SyncErrorCode } from '@wb2/core/types';
import { OAuthRefreshLockTimeoutError } from '../db/oauth.js';

export class GoogleSyncError extends Error {
  readonly code: SyncErrorCode;
  readonly userMessage: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly requiresReconnect: boolean;

  constructor(options: {
    code: SyncErrorCode;
    userMessage: string;
    message?: string;
    status?: number;
    retryable: boolean;
    requiresReconnect: boolean;
    cause?: unknown;
  }) {
    super(
      options.message ?? options.userMessage,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = 'GoogleSyncError';
    this.code = options.code;
    this.userMessage = options.userMessage;
    this.status = options.status;
    this.retryable = options.retryable;
    this.requiresReconnect = options.requiresReconnect;
  }
}

export function createTokenExpiredError(): GoogleSyncError {
  return new GoogleSyncError({
    code: 'token_expired',
    userMessage: 'Token expired — Reconnect required',
    retryable: false,
    requiresReconnect: true,
  });
}

export function createMissingCredentialsError(): GoogleSyncError {
  return new GoogleSyncError({
    code: 'missing_credentials',
    userMessage: 'Google OAuth credentials not configured (.env or client_secret.json)',
    retryable: false,
    requiresReconnect: false,
  });
}

export function classifyGoogleHttpError(status: number, bodyText = ''): GoogleSyncError {
  const lowerBody = bodyText.toLowerCase();
  const isInvalidGrant =
    lowerBody.includes('invalid_grant') ||
    lowerBody.includes('token has been expired or revoked') ||
    lowerBody.includes('unauthenticated');
  const isDisallowedScopes = lowerBody.includes('disallowed_oauth_scopes');

  if (status === 403 && isDisallowedScopes) {
    return new GoogleSyncError({
      code: 'auth_revoked',
      userMessage:
        'Disallowed OAuth scope (403/DISALLOWED_OAUTH_SCOPES) — Disconnect & Reconnect required',
      message: `Google Health rejected token scopes (403): ${bodyText}`,
      status,
      retryable: false,
      requiresReconnect: true,
    });
  }

  if (status === 403) {
    return new GoogleSyncError({
      code: 'auth_revoked',
      userMessage: 'Permission denied (403) — Reconnect required',
      message: `Google Health permission denied (403): ${bodyText || 'PERMISSION_DENIED'}`,
      status,
      retryable: false,
      requiresReconnect: true,
    });
  }

  if (status === 401 || (status === 400 && isInvalidGrant)) {
    return new GoogleSyncError({
      code: 'auth_revoked',
      userMessage: 'Auth revoked (401/invalid_grant) — Reconnect required',
      message: `Google auth failed (${status}): ${bodyText || 'invalid_grant'}`,
      status,
      retryable: false,
      requiresReconnect: true,
    });
  }

  if (status === 429) {
    return new GoogleSyncError({
      code: 'rate_limited',
      userMessage: 'Rate limited (429)',
      message: `Google Health API rate limited (429): ${bodyText}`,
      status,
      retryable: true,
      requiresReconnect: false,
    });
  }

  if (status >= 500) {
    return new GoogleSyncError({
      code: 'upstream_error',
      userMessage: 'Upstream/Cloudflare error (5xx)',
      message: `Google Health API upstream error (${status}): ${bodyText}`,
      status,
      retryable: true,
      requiresReconnect: false,
    });
  }

  return new GoogleSyncError({
    code: 'upstream_error',
    userMessage: `Google Health API request failed (${status})`,
    message: `Google Health API request failed (${status}): ${bodyText}`,
    status,
    retryable: false,
    requiresReconnect: false,
  });
}

export function classifyGoogleError(err: unknown): GoogleSyncError {
  if (err instanceof GoogleSyncError) {
    return err;
  }
  if (err instanceof OAuthRefreshLockTimeoutError) {
    return new GoogleSyncError({
      code: 'upstream_error',
      userMessage: 'Another sync is currently refreshing credentials — please retry in a moment',
      message: err.message,
      retryable: true,
      requiresReconnect: false,
      cause: err,
    });
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new GoogleSyncError({
    code: 'network_error',
    userMessage: 'Network unreachable',
    message: `Network unreachable: ${detail}`,
    retryable: true,
    requiresReconnect: false,
  });
}
