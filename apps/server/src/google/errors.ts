import type { SyncErrorCode } from '@wb2/core/types';
import { OAuthRefreshLockTimeoutError } from '../db/oauth.js';
import {
  createNetworkErrorOptions,
  createRefreshLockTimeoutErrorOptions,
  createTokenExpiredErrorOptions,
  ProviderSyncError,
  type ProviderSyncErrorOptions,
} from '../shared/oauth-errors.js';

export class GoogleSyncError extends ProviderSyncError<SyncErrorCode> {
  constructor(options: ProviderSyncErrorOptions<SyncErrorCode>) {
    super(options);
    this.name = 'GoogleSyncError';
  }
}

export function isGoogleInvalidGrantBody(bodyText: string): boolean {
  const lowerBody = bodyText.toLowerCase();
  return (
    lowerBody.includes('invalid_grant') ||
    lowerBody.includes('token has been expired or revoked') ||
    lowerBody.includes('unauthenticated')
  );
}

export function createTokenExpiredError(): GoogleSyncError {
  return new GoogleSyncError(createTokenExpiredErrorOptions());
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

  if (status === 401 || (status === 400 && isGoogleInvalidGrantBody(bodyText))) {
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
    return new GoogleSyncError(createRefreshLockTimeoutErrorOptions(err));
  }
  return new GoogleSyncError(createNetworkErrorOptions(err));
}
