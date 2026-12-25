import type { SyncErrorCode } from '@wb2/core/types';
import { OAuthRefreshLockTimeoutError } from '../db/oauth.js';

export const MAX_RETRY_AFTER_MS = 60_000;

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs = Date.now(),
  maxMs = MAX_RETRY_AFTER_MS,
): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return undefined;
  }
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.round(seconds * 1000), maxMs);
    }
    return undefined;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = Math.max(0, dateMs - nowMs);
    return Math.min(delta, maxMs);
  }
  return undefined;
}

export class FitbodSyncError extends Error {
  readonly code: SyncErrorCode;
  readonly userMessage: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly requiresReconnect: boolean;
  readonly retryAfterMs?: number;

  constructor(options: {
    code: SyncErrorCode;
    userMessage: string;
    message?: string;
    status?: number;
    retryable: boolean;
    requiresReconnect: boolean;
    retryAfterMs?: number;
    cause?: unknown;
  }) {
    super(
      options.message ?? options.userMessage,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = 'FitbodSyncError';
    this.code = options.code;
    this.userMessage = options.userMessage;
    this.status = options.status;
    this.retryable = options.retryable;
    this.requiresReconnect = options.requiresReconnect;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export function createFitbodTokenExpiredError(): FitbodSyncError {
  return new FitbodSyncError({
    code: 'token_expired',
    userMessage: 'Token expired — Reconnect required',
    retryable: false,
    requiresReconnect: true,
  });
}

export function classifyFitbodHttpError(
  status: number,
  bodyText = '',
  retryAfterMs?: number,
): FitbodSyncError {
  const lowerBody = bodyText.toLowerCase();
  const isInvalidGrant =
    lowerBody.includes('invalid_grant') ||
    lowerBody.includes('invalid_token') ||
    lowerBody.includes('token has been expired') ||
    lowerBody.includes('token expired') ||
    lowerBody.includes('revoked') ||
    lowerBody.includes('unauthorized');

  if (status === 401 || status === 403 || (status === 400 && isInvalidGrant)) {
    return new FitbodSyncError({
      code: 'auth_revoked',
      userMessage: 'Auth revoked (401/invalid_grant) — Reconnect required',
      message: `Fitbod auth failed (${status}): ${bodyText || 'invalid_grant'}`,
      status,
      retryable: false,
      requiresReconnect: true,
    });
  }

  if (status === 429) {
    return new FitbodSyncError({
      code: 'rate_limited',
      userMessage: 'Rate limited (429)',
      message: `Fitbod MCP rate limited (429): ${bodyText}`,
      status,
      retryable: true,
      requiresReconnect: false,
      retryAfterMs,
    });
  }

  if (status >= 500) {
    return new FitbodSyncError({
      code: 'upstream_error',
      userMessage: 'Upstream/Cloudflare error (5xx)',
      message: `Fitbod MCP upstream error (${status}): ${bodyText}`,
      status,
      retryable: true,
      requiresReconnect: false,
    });
  }

  return new FitbodSyncError({
    code: 'upstream_error',
    userMessage: `Fitbod MCP request failed (${status})`,
    message: `Fitbod MCP request failed (${status}): ${bodyText}`,
    status,
    retryable: false,
    requiresReconnect: false,
  });
}

export function classifyFitbodError(err: unknown): FitbodSyncError {
  if (err instanceof FitbodSyncError) {
    return err;
  }
  // Check before the HTTP status regex below so numeric millisecond timeouts (e.g. 500ms) never misclassify.
  if (err instanceof OAuthRefreshLockTimeoutError) {
    return new FitbodSyncError({
      code: 'upstream_error',
      userMessage: 'Another sync is currently refreshing credentials — please retry in a moment',
      message: err.message,
      retryable: true,
      requiresReconnect: false,
      cause: err,
    });
  }

  if (err && typeof err === 'object') {
    const maybeCode = (err as { code?: unknown }).code;
    const maybeStatus = (err as { status?: unknown; statusCode?: unknown }).status ??
      (err as { statusCode?: unknown }).statusCode;
    const detail = err instanceof Error ? err.message : String(err);

    if (typeof maybeStatus === 'number' && Number.isFinite(maybeStatus)) {
      return classifyFitbodHttpError(maybeStatus, detail);
    }

    const statusMatch = /\b(401|403|429|5\d\d)\b/.exec(detail);
    if (statusMatch) {
      return classifyFitbodHttpError(Number(statusMatch[1]), detail);
    }

    if (typeof maybeCode === 'number' && (maybeCode === 401 || maybeCode === 403 || maybeCode === 429 || maybeCode >= 500)) {
      return classifyFitbodHttpError(maybeCode, detail);
    }
  }

  const detail = err instanceof Error ? err.message : String(err);
  return new FitbodSyncError({
    code: 'network_error',
    userMessage: 'Network unreachable',
    message: `Network unreachable: ${detail}`,
    retryable: true,
    requiresReconnect: false,
  });
}
