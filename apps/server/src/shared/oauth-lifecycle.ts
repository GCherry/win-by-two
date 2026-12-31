import { eq } from 'drizzle-orm';
import { isRefreshTokenExpired, isRefreshTokenExpiringSoon } from '@wb2/core/domain';
import type { OAuthTokenSource, SyncStateSource } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  deleteOAuthToken,
  getOAuthToken,
  OAuthRefreshLockTimeoutError,
  upsertOAuthToken,
  withTokenRefreshLock,
  type OAuthTokenRecord,
  type TokenRefreshLockOptions,
} from '../db/oauth.js';
import { syncState } from '../db/schema.js';
import {
  createOAuthTimeoutSignal,
  DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
  generatePkcePair,
  PendingOAuthStateStore,
  revokeOAuthTokenBestEffort,
  sanitizeReturnPath,
  type PendingAuthEntry,
  type ServerFetch,
} from './oauth-common.js';
import type { ProviderSyncError } from './oauth-errors.js';
import { recordSyncState } from './sync-state.js';

export interface OAuthTokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  refresh_token_expires_in?: unknown;
  scope?: unknown;
  token_type?: unknown;
}

export interface OAuthLifecycleDeps {
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  lockOptions?: Omit<TokenRefreshLockOptions, 'now' | 'sleep'>;
  refreshTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface OAuthTokenExpiryProjection {
  refreshTokenExpiresAt: string | null;
  expired: boolean;
  expiringSoon: boolean;
}

export interface OAuthAuthUrlSpec {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  extraParams?: Readonly<Record<string, string>>;
  pendingState?: Pick<PendingAuthEntry, 'tokenSource' | 'expectedIssuer' | 'requireIssuerParam'>;
}

export interface OAuthRevocationParams {
  revocationEndpoint: string;
  clientId?: string;
}

export interface OAuthProviderAdapter<
  TError extends ProviderSyncError<string> = ProviderSyncError<string>,
> {
  readonly source: OAuthTokenSource;
  readonly syncStateSource: SyncStateSource | null;
  readonly accessTokenRefreshBufferMs: number;
  readonly shortCircuitOnExpiredRefreshToken: boolean;
  readonly defaultAccessTtlSec?: number;
  readonly clearRefreshExpiryOnRotationWithoutTtl: boolean;
  readonly recordMissingTokenInSyncState: boolean;
  readonly recordTransientErrorInSyncState: boolean;
  readonly bodyEncoding?: 'form' | 'json';
  readonly tokenRequestHeaders?: Readonly<Record<string, string>>;
  resolveDefaultScope(deps?: OAuthLifecycleDeps): string;
  resolveTokenEndpoint(deps?: OAuthLifecycleDeps & { signal?: AbortSignal }): Promise<string>;
  buildExchangeParams(params: { code: string; pending: PendingAuthEntry }): URLSearchParams;
  buildRefreshParams(refreshToken: string): URLSearchParams;
  resolveRevocationParams?(
    deps?: OAuthLifecycleDeps,
  ): Promise<OAuthRevocationParams | null>;
  onTokenEndpointFailure?(deps?: OAuthLifecycleDeps): void;
  createTokenExpiredError(): TError;
  createMissingAccessTokenError(phase: 'exchange' | 'refresh'): TError;
  classifyHttpError(status: number, bodyText: string): TError;
  classifyError(err: unknown): TError;
}

export function projectOAuthTokenExpiry(
  token: Pick<OAuthTokenRecord, 'refreshTokenExpiresAt'> | null | undefined,
  nowMs: number,
): OAuthTokenExpiryProjection {
  const refreshTokenExpiresAt = token?.refreshTokenExpiresAt ?? null;
  const expired = Boolean(token) && isRefreshTokenExpired(refreshTokenExpiresAt, nowMs);
  const expiringSoon =
    Boolean(token) && !expired && isRefreshTokenExpiringSoon(refreshTokenExpiresAt, nowMs);
  return { refreshTokenExpiresAt, expired, expiringSoon };
}

export function isAccessTokenFresh(
  expiresAt: string | null | undefined,
  nowMs: number,
  bufferMs: number,
): boolean {
  if (!expiresAt) {
    return false;
  }
  const expiresMs = Date.parse(expiresAt);
  return Number.isFinite(expiresMs) && expiresMs - nowMs > bufferMs;
}

function resolvePositiveFiniteSeconds(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
}

function resolveNonEmptyString(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

export function buildOAuthAuthUrl(
  spec: OAuthAuthUrlSpec,
  stateStore: PendingOAuthStateStore,
  options?: {
    redirectUri?: string;
    returnPath?: string;
    nowMs?: number;
  },
): { url: string; state: string } {
  const redirectUri = options?.redirectUri ?? spec.redirectUri;
  const returnPath = sanitizeReturnPath(options?.returnPath);
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = stateStore.create(
    {
      codeVerifier,
      redirectUri,
      returnPath,
      ...spec.pendingState,
    },
    options?.nowMs ?? Date.now(),
  );

  const authUrl = new URL(spec.authorizationEndpoint);
  authUrl.searchParams.set('client_id', spec.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', spec.scope);
  if (spec.extraParams) {
    for (const [key, value] of Object.entries(spec.extraParams)) {
      authUrl.searchParams.set(key, value);
    }
  }
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return { url: authUrl.toString(), state };
}

function encodeTokenBody(
  params: URLSearchParams,
  bodyEncoding: 'form' | 'json' | undefined,
): { contentType: string; body: string } {
  if (bodyEncoding === 'json') {
    const obj: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      obj[k] = v;
    }
    return { contentType: 'application/json', body: JSON.stringify(obj) };
  }
  return { contentType: 'application/x-www-form-urlencoded', body: params.toString() };
}

function recordNeedsReconnect(
  db: Wb2Database,
  syncStateSource: SyncStateSource,
  err: ProviderSyncError<string>,
  nowIso: string,
): void {
  recordSyncState(db, syncStateSource, {
    status: 'needs-reconnect',
    lastAttemptAt: nowIso,
    lastErrorCode: err.code,
    lastErrorMessage: err.userMessage,
    updatedAt: nowIso,
  });
}

export async function exchangeOAuthAuthCode<TError extends ProviderSyncError<string>>(
  db: Wb2Database,
  adapter: OAuthProviderAdapter<TError>,
  params: { code: string; pending: PendingAuthEntry },
  deps?: OAuthLifecycleDeps,
): Promise<{ token: OAuthTokenRecord; returnPath: string }> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const fetchFn = deps?.fetchFn ?? fetch;

  const { signal, cleanup } = createOAuthTimeoutSignal(
    deps?.refreshTimeoutMs ?? DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
    deps?.signal,
  );
  let payload: OAuthTokenResponse | null;
  try {
    const tokenEndpoint = await adapter.resolveTokenEndpoint({ ...deps, signal });
    const encoded = encodeTokenBody(adapter.buildExchangeParams(params), adapter.bodyEncoding);
    let response: Response;
    try {
      response = await fetchFn(tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': encoded.contentType,
          ...adapter.tokenRequestHeaders,
        },
        body: encoded.body,
        signal,
      });
    } catch (err) {
      adapter.onTokenEndpointFailure?.(deps);
      throw adapter.classifyError(err);
    }

    if (!response.ok) {
      adapter.onTokenEndpointFailure?.(deps);
      const errorText = await response.text().catch(() => '');
      throw adapter.classifyHttpError(response.status, errorText);
    }

    payload = (await response.json().catch(() => null)) as OAuthTokenResponse | null;
  } finally {
    cleanup();
  }

  const accessToken = resolveNonEmptyString(payload?.access_token);
  if (!accessToken) {
    throw adapter.createMissingAccessTokenError('exchange');
  }

  const expiresInSec = resolvePositiveFiniteSeconds(payload?.expires_in) ?? adapter.defaultAccessTtlSec ?? null;
  const expiresAt = expiresInSec !== null ? new Date(nowMs + expiresInSec * 1000).toISOString() : null;
  const refreshExpiresInSec = resolvePositiveFiniteSeconds(payload?.refresh_token_expires_in);
  const refreshTokenExpiresAt =
    refreshExpiresInSec !== null ? new Date(nowMs + refreshExpiresInSec * 1000).toISOString() : null;
  const refreshToken = resolveNonEmptyString(payload?.refresh_token);
  const tokenType = resolveNonEmptyString(payload?.token_type) ?? 'Bearer';
  const scope = resolveNonEmptyString(payload?.scope) ?? adapter.resolveDefaultScope(deps);

  const token = db.transaction((tx) => {
    const saved = upsertOAuthToken(tx, {
      source: adapter.source,
      accessToken,
      ...(refreshToken !== undefined ? { refreshToken } : {}),
      tokenType,
      scope,
      expiresAt,
      refreshTokenExpiresAt,
    });

    if (adapter.syncStateSource !== null) {
      recordSyncState(tx, adapter.syncStateSource, {
        status: 'syncing',
        lastAttemptAt: nowIso,
        lastErrorCode: null,
        lastErrorMessage: null,
        updatedAt: nowIso,
      });
    }

    return saved;
  });

  return { token, returnPath: params.pending.returnPath };
}

export async function refreshOAuthAccessToken<TError extends ProviderSyncError<string>>(
  db: Wb2Database,
  adapter: OAuthProviderAdapter<TError>,
  deps?: OAuthLifecycleDeps & { force?: boolean; staleAccessToken?: string },
): Promise<OAuthTokenRecord> {
  try {
    return await withTokenRefreshLock(
      db,
      adapter.source,
      async () => {
        const nowDate = deps?.now ? deps.now() : new Date();
        const nowMs = nowDate.getTime();
        const nowIso = nowDate.toISOString();

        const current = getOAuthToken(db, adapter.source);
        if (!current) {
          const err = adapter.createTokenExpiredError();
          if (adapter.recordMissingTokenInSyncState && adapter.syncStateSource !== null) {
            recordNeedsReconnect(db, adapter.syncStateSource, err, nowIso);
          }
          throw err;
        }

        if (
          deps?.staleAccessToken &&
          current.accessToken !== deps.staleAccessToken &&
          isAccessTokenFresh(current.expiresAt, nowMs, adapter.accessTokenRefreshBufferMs)
        ) {
          return current;
        }

        if (
          !deps?.force &&
          isAccessTokenFresh(current.expiresAt, nowMs, adapter.accessTokenRefreshBufferMs)
        ) {
          return current;
        }

        if (
          !current.refreshToken ||
          (adapter.shortCircuitOnExpiredRefreshToken &&
            isRefreshTokenExpired(current.refreshTokenExpiresAt, nowMs))
        ) {
          const err = adapter.createTokenExpiredError();
          if (adapter.syncStateSource !== null) {
            recordNeedsReconnect(db, adapter.syncStateSource, err, nowIso);
          }
          throw err;
        }

        const { signal, cleanup } = createOAuthTimeoutSignal(
          deps?.refreshTimeoutMs ?? DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
          deps?.signal,
        );
        try {
          const tokenEndpoint = await adapter.resolveTokenEndpoint({ ...deps, signal });
          const fetchFn = deps?.fetchFn ?? fetch;
          const encoded = encodeTokenBody(
            adapter.buildRefreshParams(current.refreshToken),
            adapter.bodyEncoding,
          );

          let response: Response;
          try {
            response = await fetchFn(tokenEndpoint, {
              method: 'POST',
              headers: {
                'Content-Type': encoded.contentType,
                ...adapter.tokenRequestHeaders,
              },
              body: encoded.body,
              signal,
            });
          } catch (err) {
            adapter.onTokenEndpointFailure?.(deps);
            const classified = adapter.classifyError(err);
            if (adapter.syncStateSource !== null && adapter.recordTransientErrorInSyncState) {
              recordSyncState(db, adapter.syncStateSource, {
                status: 'error',
                lastAttemptAt: nowIso,
                lastErrorCode: classified.code,
                lastErrorMessage: classified.userMessage,
                updatedAt: nowIso,
              });
            }
            throw classified;
          }

          if (!response.ok) {
            adapter.onTokenEndpointFailure?.(deps);
            const errorText = await response.text().catch(() => '');
            const classified = adapter.classifyHttpError(response.status, errorText);
            if (
              adapter.syncStateSource !== null &&
              (classified.requiresReconnect || adapter.recordTransientErrorInSyncState)
            ) {
              recordSyncState(db, adapter.syncStateSource, {
                status: classified.requiresReconnect ? 'needs-reconnect' : 'error',
                lastAttemptAt: nowIso,
                lastErrorCode: classified.code,
                lastErrorMessage: classified.userMessage,
                updatedAt: nowIso,
              });
            }
            throw classified;
          }

          const payload = (await response.json().catch(() => null)) as OAuthTokenResponse | null;
          const accessToken = resolveNonEmptyString(payload?.access_token);
          if (!accessToken) {
            throw adapter.createMissingAccessTokenError('refresh');
          }

          const expiresInSec =
            resolvePositiveFiniteSeconds(payload?.expires_in) ?? adapter.defaultAccessTtlSec ?? null;
          const expiresAt =
            expiresInSec !== null ? new Date(nowMs + expiresInSec * 1000).toISOString() : current.expiresAt;

          const returnedRefreshToken = resolveNonEmptyString(payload?.refresh_token);
          const refreshRotated =
            returnedRefreshToken !== undefined && returnedRefreshToken !== current.refreshToken;
          const refreshExpiresInSec = resolvePositiveFiniteSeconds(payload?.refresh_token_expires_in);
          // Drop stale pre-rotation expiry when a provider rotates the refresh token without a new TTL.
          const refreshTokenExpiresAt =
            refreshExpiresInSec !== null
              ? new Date(nowMs + refreshExpiresInSec * 1000).toISOString()
              : refreshRotated && adapter.clearRefreshExpiryOnRotationWithoutTtl
                ? null
                : current.refreshTokenExpiresAt;

          const updated = db.transaction((tx) => {
            const saved = upsertOAuthToken(tx, {
              source: adapter.source,
              accessToken,
              refreshToken: returnedRefreshToken ?? current.refreshToken,
              tokenType: resolveNonEmptyString(payload?.token_type) ?? current.tokenType ?? 'Bearer',
              scope: resolveNonEmptyString(payload?.scope) ?? current.scope,
              expiresAt,
              refreshTokenExpiresAt,
            });

            if (adapter.syncStateSource !== null) {
              const existingState = tx
                .select({
                  status: syncState.status,
                  lastErrorCode: syncState.lastErrorCode,
                })
                .from(syncState)
                .where(eq(syncState.source, adapter.syncStateSource))
                .get();
              if (
                existingState?.status === 'needs-reconnect' &&
                existingState.lastErrorCode === 'token_expired'
              ) {
                recordSyncState(tx, adapter.syncStateSource, {
                  status: 'connected',
                  lastErrorCode: null,
                  lastErrorMessage: null,
                  updatedAt: nowIso,
                });
              }
            }

            return saved;
          });

          return updated;
        } finally {
          cleanup();
        }
      },
      { ...deps?.lockOptions, now: deps?.now, sleep: deps?.sleep },
    );
  } catch (err) {
    if (err instanceof OAuthRefreshLockTimeoutError) {
      throw adapter.classifyError(err);
    }
    throw err;
  }
}

export async function getValidOAuthAccessToken<TError extends ProviderSyncError<string>>(
  db: Wb2Database,
  adapter: OAuthProviderAdapter<TError>,
  deps?: OAuthLifecycleDeps & { forceRefresh?: boolean; staleAccessToken?: string },
): Promise<string> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const current = getOAuthToken(db, adapter.source);

  if (!current) {
    const err = adapter.createTokenExpiredError();
    if (adapter.recordMissingTokenInSyncState && adapter.syncStateSource !== null) {
      recordNeedsReconnect(db, adapter.syncStateSource, err, nowIso);
    }
    throw err;
  }

  // Pre-lock freshness fast-path avoids lock contention (and local refresh-expiry checks) while access token is valid.
  if (
    !deps?.forceRefresh &&
    isAccessTokenFresh(current.expiresAt, nowMs, adapter.accessTokenRefreshBufferMs)
  ) {
    return current.accessToken;
  }

  const refreshed = await refreshOAuthAccessToken(db, adapter, {
    ...deps,
    force: deps?.forceRefresh,
    staleAccessToken: deps?.staleAccessToken,
  });
  return refreshed.accessToken;
}

export async function disconnectOAuthToken<TError extends ProviderSyncError<string>>(
  db: Wb2Database,
  adapter: OAuthProviderAdapter<TError>,
  deps?: OAuthLifecycleDeps,
): Promise<void> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const existing = getOAuthToken(db, adapter.source);

  if (existing && adapter.resolveRevocationParams) {
    let revocation: OAuthRevocationParams | null = null;
    try {
      revocation = await adapter.resolveRevocationParams(deps);
    } catch {
      // Best-effort revocation discovery; local disconnect always succeeds.
    }
    if (revocation) {
      const fetchFn = deps?.fetchFn ?? fetch;
      const tokenToRevoke = existing.refreshToken ?? existing.accessToken;
      await revokeOAuthTokenBestEffort(fetchFn, {
        revocationEndpoint: revocation.revocationEndpoint,
        token: tokenToRevoke,
        ...(revocation.clientId ? { clientId: revocation.clientId } : {}),
        ...(adapter.bodyEncoding ? { bodyEncoding: adapter.bodyEncoding } : {}),
        signal: deps?.signal,
      });
    }
  }

  db.transaction((tx) => {
    deleteOAuthToken(tx, adapter.source);
    if (adapter.syncStateSource !== null) {
      recordSyncState(tx, adapter.syncStateSource, {
        status: 'disconnected',
        syncCursor: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        updatedAt: nowIso,
      });
    }
  });
}
