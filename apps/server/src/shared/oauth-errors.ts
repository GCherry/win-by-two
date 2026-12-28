import type { SyncErrorCode } from '@wb2/core/types';
import type { OAuthRefreshLockTimeoutError } from '../db/oauth.js';

export const TOKEN_EXPIRED_USER_MESSAGE = 'Token expired — Reconnect required';
export const REFRESH_LOCK_CONTENTION_USER_MESSAGE =
  'Another sync is currently refreshing credentials — please retry in a moment';
export const NETWORK_UNREACHABLE_USER_MESSAGE = 'Network unreachable';

export interface ProviderSyncErrorOptions<TCode extends string = SyncErrorCode> {
  code: TCode;
  userMessage: string;
  message?: string;
  status?: number;
  retryable: boolean;
  requiresReconnect: boolean;
  retryAfterMs?: number;
  cause?: unknown;
}

export class ProviderSyncError<TCode extends string = SyncErrorCode> extends Error {
  readonly code: TCode;
  readonly userMessage: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly requiresReconnect: boolean;
  readonly retryAfterMs?: number;

  constructor(options: ProviderSyncErrorOptions<TCode>) {
    super(
      options.message ?? options.userMessage,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = 'ProviderSyncError';
    this.code = options.code;
    this.userMessage = options.userMessage;
    this.status = options.status;
    this.retryable = options.retryable;
    this.requiresReconnect = options.requiresReconnect;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export function createTokenExpiredErrorOptions(
  userMessage = TOKEN_EXPIRED_USER_MESSAGE,
): ProviderSyncErrorOptions<'token_expired'> {
  return {
    code: 'token_expired',
    userMessage,
    retryable: false,
    requiresReconnect: true,
  };
}

export function createRefreshLockTimeoutErrorOptions(
  err: OAuthRefreshLockTimeoutError,
  userMessage = REFRESH_LOCK_CONTENTION_USER_MESSAGE,
): ProviderSyncErrorOptions<'upstream_error'> {
  return {
    code: 'upstream_error',
    userMessage,
    message: err.message,
    retryable: true,
    requiresReconnect: false,
    cause: err,
  };
}

export function createNetworkErrorOptions(
  err: unknown,
  userMessage = NETWORK_UNREACHABLE_USER_MESSAGE,
): ProviderSyncErrorOptions<'network_error'> {
  const detail = err instanceof Error ? err.message : String(err);
  return {
    code: 'network_error',
    userMessage,
    message: `${userMessage}: ${detail}`,
    retryable: true,
    requiresReconnect: false,
    ...(err !== undefined ? { cause: err } : {}),
  };
}
