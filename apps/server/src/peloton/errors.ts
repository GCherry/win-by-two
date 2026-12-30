import type { PelotonErrorCode } from '@wb2/core/types';
import { OAuthRefreshLockTimeoutError } from '../db/oauth.js';
import {
  createNetworkErrorOptions,
  createRefreshLockTimeoutErrorOptions,
  createTokenExpiredErrorOptions,
  ProviderSyncError,
  type ProviderSyncErrorOptions,
} from '../shared/oauth-errors.js';

export class PelotonSyncError extends ProviderSyncError<PelotonErrorCode> {
  constructor(options: ProviderSyncErrorOptions<PelotonErrorCode>) {
    super(options);
    this.name = 'PelotonSyncError';
  }
}

export function createPelotonTokenExpiredError(): PelotonSyncError {
  return new PelotonSyncError({
    ...createTokenExpiredErrorOptions(),
    userMessage: 'Peloton token expired — reconnect in Settings.',
    message: 'Peloton token expired or missing',
  });
}

function extractAuth0ErrorCode(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    if (typeof parsed.error === 'string') {
      return parsed.error.trim().toLowerCase();
    }
  } catch {
    // Non-JSON body (e.g. Cloudflare plain-text error code: 1015).
  }
  return '';
}

export function classifyPelotonHttpError(
  status: number,
  bodyText = '',
  options?: {
    retryAfterMs?: number;
    phase?: 'password-login' | 'refresh' | 'api' | 'token-verify';
  },
): PelotonSyncError {
  const phase = options?.phase ?? 'api';
  const auth0Error = extractAuth0ErrorCode(bodyText);
  const lower = bodyText.toLowerCase();

  if (status === 429 || lower.includes('error code: 1015')) {
    return new PelotonSyncError({
      code: 'rate_limited',
      userMessage:
        'Peloton rate limit reached (429/1015). Please wait a few minutes and try syncing again.',
      message: `Peloton rate limited (HTTP ${status})`,
      status,
      retryable: true,
      requiresReconnect: false,
      retryAfterMs: options?.retryAfterMs,
    });
  }

  if (auth0Error === 'mfa_required' || lower.includes('mfa_required')) {
    return new PelotonSyncError({
      code: 'mfa_required',
      userMessage:
        'Peloton requested MFA verification. Switch to the Paste Token tab to connect using a refresh or Bearer token.',
      message: `Peloton Auth0 MFA required (HTTP ${status})`,
      status,
      retryable: false,
      requiresReconnect: false,
    });
  }

  if (phase === 'password-login') {
    if (
      auth0Error === 'invalid_grant' ||
      auth0Error === 'access_denied' ||
      auth0Error === 'invalid_user_password' ||
      status === 401 ||
      status === 403
    ) {
      if (auth0Error === 'unauthorized_client' || auth0Error === 'invalid_client') {
        return new PelotonSyncError({
          code: 'upstream_error',
          userMessage:
            'Peloton rejected password login for this client. Use the Paste Token tab instead.',
          message: `Peloton Auth0 client error (${auth0Error}, HTTP ${status})`,
          status,
          retryable: false,
          requiresReconnect: false,
        });
      }
      return new PelotonSyncError({
        code: 'invalid_credentials',
        userMessage:
          'Invalid Peloton email/username or password. If you sign in with Google, Apple, or MFA, use the Paste Token tab.',
        message: `Peloton Auth0 login rejected (HTTP ${status})`,
        status,
        retryable: false,
        requiresReconnect: false,
      });
    }
  }

  if (phase === 'token-verify' && (status === 401 || status === 403)) {
    return new PelotonSyncError({
      code: 'token_expired',
      userMessage: 'Pasted Peloton token was rejected or expired. Copy a fresh token and try again.',
      message: `Peloton token verification failed (HTTP ${status})`,
      status,
      retryable: false,
      requiresReconnect: false,
    });
  }

  if (
    auth0Error === 'invalid_grant' ||
    auth0Error === 'access_denied' ||
    status === 401 ||
    (phase === 'refresh' && status === 403)
  ) {
    return new PelotonSyncError({
      code: status === 401 ? 'token_expired' : 'auth_revoked',
      userMessage: 'Peloton session expired or was revoked — reconnect in Settings.',
      message: `Peloton auth failed (HTTP ${status})`,
      status,
      retryable: false,
      requiresReconnect: true,
    });
  }

  if (auth0Error === 'unauthorized_client' || auth0Error === 'invalid_client') {
    return new PelotonSyncError({
      code: 'upstream_error',
      userMessage:
        'Peloton rejected the token request. Try reconnecting via the Paste Token tab.',
      message: `Peloton Auth0 client error (${auth0Error}, HTTP ${status})`,
      status,
      retryable: false,
      requiresReconnect: false,
    });
  }

  if (status >= 500) {
    return new PelotonSyncError({
      code: 'upstream_error',
      userMessage: 'Peloton is temporarily unavailable (5xx). Please try again shortly.',
      message: `Peloton upstream error (HTTP ${status})`,
      status,
      retryable: true,
      requiresReconnect: false,
    });
  }

  if (status === 403) {
    return new PelotonSyncError({
      code: 'upstream_error',
      userMessage:
        'Peloton blocked this request (HTTP 403). Try again later or reconnect via the Paste Token tab.',
      message: `Peloton request forbidden (HTTP ${status})`,
      status,
      retryable: false,
      requiresReconnect: false,
    });
  }

  return new PelotonSyncError({
    code: 'upstream_error',
    userMessage: `Peloton request failed (HTTP ${status}).`,
    message: `Peloton request failed (HTTP ${status})`,
    status,
    retryable: false,
    requiresReconnect: false,
  });
}

export function classifyPelotonError(err: unknown): PelotonSyncError {
  if (err instanceof PelotonSyncError) {
    return err;
  }
  if (err instanceof OAuthRefreshLockTimeoutError) {
    return new PelotonSyncError(createRefreshLockTimeoutErrorOptions(err));
  }
  return new PelotonSyncError({
    ...createNetworkErrorOptions(err),
    userMessage: 'Network error reaching Peloton. Please try again.',
    message: 'Network error reaching Peloton',
  });
}
