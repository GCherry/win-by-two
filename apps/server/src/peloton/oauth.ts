import { eq, sql } from 'drizzle-orm';
import type {
  PelotonConnectionStatus,
  PelotonErrorCode,
  SyncConnectionState,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import { pelotonWorkouts, syncState } from '../db/schema.js';
import {
  disconnectOAuthToken,
  getValidOAuthAccessToken,
  refreshOAuthAccessToken,
  type OAuthLifecycleDeps,
  type OAuthProviderAdapter,
} from '../shared/oauth-lifecycle.js';
import { recordSyncState } from '../shared/sync-state.js';
import {
  decodeJwtPayloadUnsafe,
  DEFAULT_PELOTON_ACCESS_TTL_SEC,
  postPelotonJsonToken,
  readOptionalNonEmptyString,
  resolveAccessExpiresAt,
  verifyPelotonMe,
  type PelotonJwtClaims,
} from './auth-helpers.js';
import type { PelotonConfig } from './config.js';
import {
  classifyPelotonError,
  classifyPelotonHttpError,
  createPelotonTokenExpiredError,
  PelotonSyncError,
} from './errors.js';

export { decodeJwtPayloadUnsafe, type PelotonJwtClaims };

const ACCESS_TOKEN_REFRESH_BUFFER_MS = 60_000;
const BEARER_EXPIRING_SOON_MS = 24 * 60 * 60 * 1000;

const VALID_STATES: readonly SyncConnectionState[] = [
  'connected',
  'syncing',
  'needs-reconnect',
  'disconnected',
  'error',
];

const VALID_ERROR_CODES: readonly PelotonErrorCode[] = [
  'token_expired',
  'auth_revoked',
  'rate_limited',
  'upstream_error',
  'network_error',
  'missing_credentials',
  'mfa_required',
  'invalid_credentials',
];

export function createPelotonOAuthAdapter(
  config: PelotonConfig,
): OAuthProviderAdapter<PelotonSyncError> {
  return {
    source: 'peloton',
    syncStateSource: 'peloton',
    accessTokenRefreshBufferMs: ACCESS_TOKEN_REFRESH_BUFFER_MS,
    shortCircuitOnExpiredRefreshToken: false,
    defaultAccessTtlSec: DEFAULT_PELOTON_ACCESS_TTL_SEC,
    clearRefreshExpiryOnRotationWithoutTtl: false,
    recordMissingTokenInSyncState: true,
    recordTransientErrorInSyncState: false,
    bodyEncoding: 'json',
    resolveDefaultScope: () => config.scope,
    resolveTokenEndpoint: async () => config.tokenUrl,
    buildExchangeParams: () => new URLSearchParams(),
    buildRefreshParams: (refreshToken) =>
      new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: config.clientId,
        refresh_token: refreshToken,
      }),
    resolveRevocationParams: async () => ({
      revocationEndpoint: config.revokeUrl,
      clientId: config.clientId,
    }),
    createTokenExpiredError: createPelotonTokenExpiredError,
    createMissingAccessTokenError: () =>
      new PelotonSyncError({
        code: 'upstream_error',
        userMessage: 'Peloton did not return an access token.',
        message: 'Peloton Auth0 response missing access_token',
        retryable: false,
        requiresReconnect: true,
      }),
    classifyHttpError: (status, bodyText) =>
      classifyPelotonHttpError(status, bodyText, {
        phase: 'refresh',
        retryAfterMs: undefined,
      }),
    classifyError: classifyPelotonError,
  };
}

export async function getValidPelotonAccessToken(
  db: Wb2Database,
  config: PelotonConfig,
  deps?: OAuthLifecycleDeps & { forceRefresh?: boolean; staleAccessToken?: string },
): Promise<string> {
  return getValidOAuthAccessToken(db, createPelotonOAuthAdapter(config), deps);
}

export async function refreshPelotonAccessToken(
  db: Wb2Database,
  config: PelotonConfig,
  deps?: OAuthLifecycleDeps & { force?: boolean; staleAccessToken?: string },
) {
  return refreshOAuthAccessToken(db, createPelotonOAuthAdapter(config), deps);
}

export function getPelotonConnectionStatus(
  db: Wb2Database,
  options?: { nowMs?: number },
): PelotonConnectionStatus {
  const nowMs = options?.nowMs ?? Date.now();
  const token = getOAuthToken(db, 'peloton');
  const row = db.select().from(syncState).where(eq(syncState.source, 'peloton')).get();
  const countRow = db
    .select({ count: sql<number>`count(*)` })
    .from(pelotonWorkouts)
    .get();
  const cachedWorkoutsCount = Number(countRow?.count ?? 0);

  if (!token && !row) {
    return {
      source: 'peloton',
      label: 'Peloton',
      state: 'disconnected',
      lastSyncedAt: null,
      lastAttemptAt: null,
      expiresAt: null,
      hasRefreshToken: false,
      expiringSoon: false,
      cachedWorkoutsCount,
      errorCode: null,
      detail: 'Not connected yet',
    };
  }

  let state: SyncConnectionState =
    row && VALID_STATES.includes(row.status as SyncConnectionState)
      ? (row.status as SyncConnectionState)
      : token
        ? 'connected'
        : 'disconnected';

  if (!token && state !== 'disconnected') {
    state = 'needs-reconnect';
  }

  const hasRefreshToken = Boolean(token?.refreshToken);
  const expiresAt = token?.expiresAt ?? null;
  const expiresMs = expiresAt ? Date.parse(expiresAt) : NaN;
  const bearerExpired =
    Boolean(token) && !hasRefreshToken && Number.isFinite(expiresMs) && expiresMs <= nowMs;
  const expiringSoon =
    Boolean(token) &&
    !hasRefreshToken &&
    !bearerExpired &&
    Number.isFinite(expiresMs) &&
    expiresMs - nowMs <= BEARER_EXPIRING_SOON_MS &&
    state !== 'disconnected';

  let errorCode: PelotonErrorCode | null =
    row?.lastErrorCode && VALID_ERROR_CODES.includes(row.lastErrorCode as PelotonErrorCode)
      ? (row.lastErrorCode as PelotonErrorCode)
      : null;

  let detail: string | null =
    row?.lastErrorMessage ??
    (state === 'connected'
      ? hasRefreshToken
        ? 'Connected'
        : 'Connected (Bearer token only)'
      : state === 'syncing'
        ? 'Syncing…'
        : 'Not connected yet');

  if (bearerExpired && state !== 'disconnected') {
    state = 'needs-reconnect';
    errorCode = 'token_expired';
    detail = 'Bearer token expired — reconnect or paste a fresh token.';
  }

  return {
    source: 'peloton',
    label: 'Peloton',
    state,
    lastSyncedAt: row?.lastSyncedAt ?? null,
    lastAttemptAt: row?.lastAttemptAt ?? null,
    expiresAt,
    hasRefreshToken,
    expiringSoon,
    cachedWorkoutsCount,
    errorCode,
    detail,
  };
}

function persistConnectedPelotonToken(
  db: Wb2Database,
  record: {
    accessToken: string;
    refreshToken: string | null;
    tokenType: string;
    scope: string;
    expiresAt: string | null;
    nowIso: string;
    nowMs: number;
  },
): PelotonConnectionStatus {
  db.transaction((tx) => {
    upsertOAuthToken(tx, {
      source: 'peloton',
      accessToken: record.accessToken,
      refreshToken: record.refreshToken,
      tokenType: record.tokenType,
      scope: record.scope,
      expiresAt: record.expiresAt,
      refreshTokenExpiresAt: null,
    });
    recordSyncState(tx, 'peloton', {
      status: 'connected',
      lastAttemptAt: record.nowIso,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: record.nowIso,
    });
  });
  return getPelotonConnectionStatus(db, { nowMs: record.nowMs });
}

export async function connectPelotonWithPassword(
  db: Wb2Database,
  config: PelotonConfig,
  credentials: { username: string; password: string },
  deps?: OAuthLifecycleDeps,
): Promise<PelotonConnectionStatus> {
  const username = credentials.username.trim();
  const password = credentials.password;
  if (!username || !password) {
    throw new PelotonSyncError({
      code: 'invalid_credentials',
      userMessage: 'Email/username and password are required.',
      message: 'Missing Peloton username or password',
      status: 400,
      retryable: false,
      requiresReconnect: false,
    });
  }

  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const payload = await postPelotonJsonToken(
    config.tokenUrl,
    {
      grant_type: 'password',
      client_id: config.clientId,
      scope: config.scope,
      username,
      password,
    },
    'password-login',
    deps,
  );

  const accessToken = readOptionalNonEmptyString(payload?.access_token);
  if (!accessToken) {
    throw new PelotonSyncError({
      code: 'upstream_error',
      userMessage: 'Peloton login succeeded without returning an access token.',
      message: 'Peloton password grant response missing access_token',
      retryable: false,
      requiresReconnect: false,
    });
  }

  const refreshToken = readOptionalNonEmptyString(payload?.refresh_token);
  const jwtClaims = decodeJwtPayloadUnsafe(accessToken);
  if (!jwtClaims.userId) {
    await verifyPelotonMe(config.apiBaseUrl, accessToken, {
      fetchFn: deps?.fetchFn,
      now: deps?.now,
      signal: deps?.signal,
    });
  }

  return persistConnectedPelotonToken(db, {
    accessToken,
    refreshToken,
    tokenType: readOptionalNonEmptyString(payload?.token_type) ?? 'Bearer',
    scope: readOptionalNonEmptyString(payload?.scope) ?? config.scope,
    expiresAt: resolveAccessExpiresAt(accessToken, payload?.expires_in, nowMs),
    nowIso,
    nowMs,
  });
}

export async function connectPelotonWithToken(
  db: Wb2Database,
  config: PelotonConfig,
  input: { token: string; tokenKind: 'refresh_token' | 'access_token' },
  deps?: OAuthLifecycleDeps,
): Promise<PelotonConnectionStatus> {
  const cleaned = input.token.trim().replace(/^Bearer\s+/i, '').trim();
  if (!cleaned) {
    throw new PelotonSyncError({
      code: 'token_expired',
      userMessage: 'Paste a non-empty Peloton token.',
      message: 'Empty Peloton token submitted',
      status: 400,
      retryable: false,
      requiresReconnect: false,
    });
  }

  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  if (input.tokenKind === 'refresh_token') {
    const payload = await postPelotonJsonToken(
      config.tokenUrl,
      {
        grant_type: 'refresh_token',
        client_id: config.clientId,
        refresh_token: cleaned,
      },
      'token-verify',
      deps,
    );
    const accessToken = readOptionalNonEmptyString(payload?.access_token);
    if (!accessToken) {
      throw new PelotonSyncError({
        code: 'token_expired',
        userMessage: 'Peloton did not issue an access token for that refresh token.',
        message: 'Peloton refresh token verification missing access_token',
        status: 401,
        retryable: false,
        requiresReconnect: false,
      });
    }
    await verifyPelotonMe(config.apiBaseUrl, accessToken, {
      fetchFn: deps?.fetchFn,
      now: deps?.now,
      signal: deps?.signal,
    });
    return persistConnectedPelotonToken(db, {
      accessToken,
      refreshToken: readOptionalNonEmptyString(payload?.refresh_token) ?? cleaned,
      tokenType: 'Bearer',
      scope: readOptionalNonEmptyString(payload?.scope) ?? config.scope,
      expiresAt: resolveAccessExpiresAt(accessToken, payload?.expires_in, nowMs),
      nowIso,
      nowMs,
    });
  }

  const claims = decodeJwtPayloadUnsafe(cleaned);
  if (claims.expMs !== null && claims.expMs <= nowMs) {
    throw new PelotonSyncError({
      code: 'token_expired',
      userMessage: 'That Bearer access token is already expired.',
      message: 'Submitted Peloton access token already expired',
      status: 401,
      retryable: false,
      requiresReconnect: false,
    });
  }
  await verifyPelotonMe(config.apiBaseUrl, cleaned, {
    fetchFn: deps?.fetchFn,
    now: deps?.now,
    signal: deps?.signal,
  });
  return persistConnectedPelotonToken(db, {
    accessToken: cleaned,
    refreshToken: null,
    tokenType: 'Bearer',
    scope: config.scope,
    expiresAt: claims.expiresAt,
    nowIso,
    nowMs,
  });
}

export async function disconnectPeloton(
  db: Wb2Database,
  config: PelotonConfig,
  deps?: OAuthLifecycleDeps,
): Promise<PelotonConnectionStatus> {
  const existingState = db.select().from(syncState).where(eq(syncState.source, 'peloton')).get();
  const preservedLastSyncedAt = existingState?.lastSyncedAt ?? null;
  await disconnectOAuthToken(db, createPelotonOAuthAdapter(config), deps);
  const nowDate = deps?.now ? deps.now() : new Date();
  // Preserve lastSyncedAt so reconnecting later resumes incrementally against cached peloton_workouts.
  if (preservedLastSyncedAt !== null) {
    recordSyncState(db, 'peloton', {
      status: 'disconnected',
      syncCursor: null,
      lastSyncedAt: preservedLastSyncedAt,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: nowDate.toISOString(),
    });
  }
  return getPelotonConnectionStatus(db, { nowMs: nowDate.getTime() });
}
