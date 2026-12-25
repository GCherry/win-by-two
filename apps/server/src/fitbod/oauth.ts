import { isRefreshTokenExpired } from '@wb2/core/domain';
import type { SyncSourceStatus } from '@wb2/core/types';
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
import { getSyncSourceStatuses } from '../db/settings.js';
import {
  createOAuthTimeoutSignal,
  DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
  generatePkcePair,
  PendingOAuthStateStore,
  revokeOAuthTokenBestEffort,
  sanitizeReturnPath,
  type PendingAuthEntry,
  type ServerFetch,
} from '../shared/oauth-common.js';
import { recordSyncState } from '../shared/sync-state.js';
import {
  assertSafeOAuthEndpoint,
  FITBOD_DEFAULT_ACCESS_TTL_SEC,
  FITBOD_DEFAULT_REFRESH_TTL_SEC,
  type FitbodOAuthConfig,
} from './config.js';
import {
  classifyFitbodError,
  classifyFitbodHttpError,
  createFitbodTokenExpiredError,
  FitbodSyncError,
} from './errors.js';

export interface FitbodOAuthDeps {
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  lockOptions?: Omit<TokenRefreshLockOptions, 'now' | 'sleep'>;
  refreshTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface FitbodOAuthMetadata {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
}

interface ProtectedResourceMetadata {
  authorization_servers?: string[];
}

interface AuthorizationServerMetadata {
  authorization_endpoint?: string;
  token_endpoint?: string;
  revocation_endpoint?: string;
}

interface FitbodTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  scope?: string;
  token_type?: string;
}

const ACCESS_TOKEN_REFRESH_BUFFER_MS = 30 * 1000;

async function fetchJsonOptional<T>(
  fetchFn: ServerFetch,
  url: string,
  signal?: AbortSignal,
): Promise<T | null> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    throw classifyFitbodError(err);
  }
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw classifyFitbodHttpError(response.status, text);
  }
  return (await response.json()) as T;
}

export async function discoverFitbodOAuthMetadata(
  config: FitbodOAuthConfig,
  deps?: FitbodOAuthDeps,
): Promise<FitbodOAuthMetadata> {
  const allowLocal = config.allowInsecureLocalEndpoints ?? false;
  if (config.authUri && config.tokenUri) {
    return {
      authorizationEndpoint: assertSafeOAuthEndpoint(config.authUri, 'authorization', allowLocal),
      tokenEndpoint: assertSafeOAuthEndpoint(config.tokenUri, 'token', allowLocal),
      ...(config.revocationUri
        ? {
            revocationEndpoint: assertSafeOAuthEndpoint(
              config.revocationUri,
              'revocation',
              allowLocal,
            ),
          }
        : {}),
    };
  }

  const fetchFn = deps?.fetchFn ?? fetch;
  const mcpParsed = new URL(config.mcpUrl);
  const pathSuffix = mcpParsed.pathname === '/' ? '' : mcpParsed.pathname.replace(/\/+$/, '');

  const prmCandidates = [
    ...(pathSuffix ? [`${mcpParsed.origin}/.well-known/oauth-protected-resource${pathSuffix}`] : []),
    `${mcpParsed.origin}/.well-known/oauth-protected-resource`,
  ];

  let authServerBase = mcpParsed.origin;
  for (const candidate of prmCandidates) {
    const prm = await fetchJsonOptional<ProtectedResourceMetadata>(fetchFn, candidate, deps?.signal);
    if (prm?.authorization_servers && prm.authorization_servers.length > 0) {
      authServerBase = assertSafeOAuthEndpoint(
        prm.authorization_servers[0]!,
        'authorization server',
        allowLocal,
      );
      break;
    }
  }

  const asParsed = new URL(authServerBase);
  const asPath = asParsed.pathname === '/' ? '' : asParsed.pathname.replace(/\/+$/, '');
  const asCandidates = [
    ...(asPath ? [`${asParsed.origin}/.well-known/oauth-authorization-server${asPath}`] : []),
    `${asParsed.origin}/.well-known/oauth-authorization-server`,
    ...(asPath ? [`${asParsed.origin}/.well-known/openid-configuration${asPath}`] : []),
    `${asParsed.origin}/.well-known/openid-configuration`,
  ];

  let asMeta: AuthorizationServerMetadata | null = null;
  for (const candidate of asCandidates) {
    const found = await fetchJsonOptional<AuthorizationServerMetadata>(fetchFn, candidate, deps?.signal);
    if (found?.authorization_endpoint && found?.token_endpoint) {
      asMeta = found;
      break;
    }
  }

  if (!asMeta?.authorization_endpoint || !asMeta?.token_endpoint) {
    throw new FitbodSyncError({
      code: 'upstream_error',
      userMessage: 'Failed to discover Fitbod OAuth 2.1 endpoints',
      retryable: true,
      requiresReconnect: false,
    });
  }

  return {
    authorizationEndpoint: assertSafeOAuthEndpoint(
      asMeta.authorization_endpoint,
      'authorization',
      allowLocal,
    ),
    tokenEndpoint: assertSafeOAuthEndpoint(asMeta.token_endpoint, 'token', allowLocal),
    ...(asMeta.revocation_endpoint
      ? {
          revocationEndpoint: assertSafeOAuthEndpoint(
            asMeta.revocation_endpoint,
            'revocation',
            allowLocal,
          ),
        }
      : {}),
  };
}

export function buildFitbodAuthUrl(
  config: FitbodOAuthConfig,
  metadata: FitbodOAuthMetadata,
  stateStore: PendingOAuthStateStore,
  options?: {
    redirectUri?: string;
    returnPath?: string;
    nowMs?: number;
  },
): { url: string; state: string } {
  const redirectUri = options?.redirectUri ?? config.redirectUri;
  const returnPath = sanitizeReturnPath(options?.returnPath);
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = stateStore.create(
    { codeVerifier, redirectUri, returnPath },
    options?.nowMs ?? Date.now(),
  );

  const authUrl = new URL(metadata.authorizationEndpoint);
  authUrl.searchParams.set('client_id', config.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', config.scope);
  authUrl.searchParams.set('resource', config.resource);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return { url: authUrl.toString(), state };
}

export async function exchangeFitbodAuthCode(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  metadata: FitbodOAuthMetadata,
  params: { code: string; pending: PendingAuthEntry },
  deps?: FitbodOAuthDeps,
): Promise<{ token: OAuthTokenRecord; returnPath: string }> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const { pending } = params;

  const fetchFn = deps?.fetchFn ?? fetch;
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    client_id: config.clientId,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.codeVerifier,
    resource: config.resource,
  });

  let response: Response;
  try {
    response = await fetchFn(metadata.tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
  } catch (err) {
    throw classifyFitbodError(err);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw classifyFitbodHttpError(response.status, errorText);
  }

  const payload = (await response.json()) as FitbodTokenResponse;
  if (!payload.access_token) {
    throw new FitbodSyncError({
      code: 'upstream_error',
      userMessage: 'Fitbod OAuth response did not include an access token',
      retryable: false,
      requiresReconnect: true,
    });
  }

  const accessTtlSec =
    typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in) && payload.expires_in > 0
      ? payload.expires_in
      : FITBOD_DEFAULT_ACCESS_TTL_SEC;

  const refreshTtlSec =
    typeof payload.refresh_token_expires_in === 'number' &&
    Number.isFinite(payload.refresh_token_expires_in) &&
    payload.refresh_token_expires_in > 0
      ? payload.refresh_token_expires_in
      : FITBOD_DEFAULT_REFRESH_TTL_SEC;

  const expiresAt = new Date(nowMs + accessTtlSec * 1000).toISOString();
  const refreshTokenExpiresAt = new Date(nowMs + refreshTtlSec * 1000).toISOString();

  const token = upsertOAuthToken(db, {
    source: 'fitbod',
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    tokenType: payload.token_type ?? 'Bearer',
    scope: payload.scope ?? config.scope,
    expiresAt,
    refreshTokenExpiresAt,
  });

  recordSyncState(db, 'fitbod', {
    status: 'syncing',
    lastAttemptAt: nowIso,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });

  return { token, returnPath: pending.returnPath };
}

export async function refreshFitbodAccessToken(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  deps?: FitbodOAuthDeps & { force?: boolean; staleAccessToken?: string },
): Promise<OAuthTokenRecord> {
  try {
    return await withTokenRefreshLock(
      db,
      'fitbod',
      async () => {
        const nowDate = deps?.now ? deps.now() : new Date();
        const nowMs = nowDate.getTime();
        const nowIso = nowDate.toISOString();

        const current = getOAuthToken(db, 'fitbod');
        if (!current) throw createFitbodTokenExpiredError();

        if (isRefreshTokenExpired(current.refreshTokenExpiresAt, nowMs)) {
          recordSyncState(db, 'fitbod', {
            status: 'needs-reconnect',
            lastAttemptAt: nowIso,
            lastErrorCode: 'token_expired',
            lastErrorMessage: 'Token expired — Reconnect required',
            updatedAt: nowIso,
          });
          throw createFitbodTokenExpiredError();
        }

        if (deps?.staleAccessToken && current.accessToken !== deps.staleAccessToken && current.expiresAt) {
          const expiresMs = Date.parse(current.expiresAt);
          if (Number.isFinite(expiresMs) && expiresMs - nowMs > ACCESS_TOKEN_REFRESH_BUFFER_MS) {
            return current;
          }
        }

        if (!deps?.force && current.expiresAt) {
          const expiresMs = Date.parse(current.expiresAt);
          if (Number.isFinite(expiresMs) && expiresMs - nowMs > ACCESS_TOKEN_REFRESH_BUFFER_MS) {
            return current;
          }
        }

        if (!current.refreshToken) {
          recordSyncState(db, 'fitbod', {
            status: 'needs-reconnect',
            lastAttemptAt: nowIso,
            lastErrorCode: 'token_expired',
            lastErrorMessage: 'Token expired — Reconnect required',
            updatedAt: nowIso,
          });
          throw createFitbodTokenExpiredError();
        }

        const { signal, cleanup } = createOAuthTimeoutSignal(
          deps?.refreshTimeoutMs ?? DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
          deps?.signal,
        );
        try {
          const metadata = await discoverFitbodOAuthMetadata(config, { ...deps, signal });
          const fetchFn = deps?.fetchFn ?? fetch;
          const body = new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: current.refreshToken,
            client_id: config.clientId,
            resource: config.resource,
          });

          let response: Response;
          try {
            response = await fetchFn(metadata.tokenEndpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
              body: body.toString(),
              signal,
            });
          } catch (err) {
            throw classifyFitbodError(err);
          }

          if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            const classified = classifyFitbodHttpError(response.status, errorText);
            if (classified.requiresReconnect) {
              recordSyncState(db, 'fitbod', {
                status: 'needs-reconnect',
                lastAttemptAt: nowIso,
                lastErrorCode: classified.code,
                lastErrorMessage: classified.userMessage,
                updatedAt: nowIso,
              });
            }
            throw classified;
          }

          const payload = (await response.json()) as FitbodTokenResponse;
          if (!payload.access_token) {
            throw new FitbodSyncError({
              code: 'upstream_error',
              userMessage: 'Fitbod token refresh did not return an access token',
              retryable: false,
              requiresReconnect: true,
            });
          }

          const accessTtlSec =
            typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in) && payload.expires_in > 0
              ? payload.expires_in
              : FITBOD_DEFAULT_ACCESS_TTL_SEC;
          const expiresAt = new Date(nowMs + accessTtlSec * 1000).toISOString();
          const refreshTokenExpiresAt =
            typeof payload.refresh_token_expires_in === 'number' &&
            Number.isFinite(payload.refresh_token_expires_in) &&
            payload.refresh_token_expires_in > 0
              ? new Date(nowMs + payload.refresh_token_expires_in * 1000).toISOString()
              : current.refreshTokenExpiresAt;

          return upsertOAuthToken(db, {
            source: 'fitbod',
            accessToken: payload.access_token,
            refreshToken: payload.refresh_token ?? current.refreshToken,
            tokenType: payload.token_type ?? current.tokenType ?? 'Bearer',
            scope: payload.scope ?? current.scope,
            expiresAt,
            refreshTokenExpiresAt,
          });
        } finally {
          cleanup();
        }
      },
      { ...deps?.lockOptions, now: deps?.now, sleep: deps?.sleep },
    );
  } catch (err) {
    if (err instanceof OAuthRefreshLockTimeoutError) {
      throw classifyFitbodError(err);
    }
    throw err;
  }
}

export async function getValidFitbodAccessToken(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  deps?: FitbodOAuthDeps & { forceRefresh?: boolean; staleAccessToken?: string },
): Promise<string> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const current = getOAuthToken(db, 'fitbod');

  if (!current) {
    throw createFitbodTokenExpiredError();
  }

  if (isRefreshTokenExpired(current.refreshTokenExpiresAt, nowMs)) {
    const nowIso = nowDate.toISOString();
    recordSyncState(db, 'fitbod', {
      status: 'needs-reconnect',
      lastAttemptAt: nowIso,
      lastErrorCode: 'token_expired',
      lastErrorMessage: 'Token expired — Reconnect required',
      updatedAt: nowIso,
    });
    throw createFitbodTokenExpiredError();
  }

  if (!deps?.forceRefresh && current.expiresAt) {
    const expiresMs = Date.parse(current.expiresAt);
    if (Number.isFinite(expiresMs) && expiresMs - nowMs > ACCESS_TOKEN_REFRESH_BUFFER_MS) {
      return current.accessToken;
    }
  }

  const refreshed = await refreshFitbodAccessToken(db, config, {
    ...deps,
    force: deps?.forceRefresh,
    staleAccessToken: deps?.staleAccessToken,
  });
  return refreshed.accessToken;
}

export async function disconnectFitbod(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  deps?: FitbodOAuthDeps,
): Promise<SyncSourceStatus> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const existing = getOAuthToken(db, 'fitbod');

  if (existing) {
    let revocationEndpoint = config.revocationUri;
    if (!revocationEndpoint) {
      try {
        const metadata = await discoverFitbodOAuthMetadata(config, deps);
        revocationEndpoint = metadata.revocationEndpoint;
      } catch {
        // Best-effort discovery; local disconnect always succeeds.
      }
    }
    if (revocationEndpoint) {
      const fetchFn = deps?.fetchFn ?? fetch;
      const tokenToRevoke = existing.refreshToken ?? existing.accessToken;
      await revokeOAuthTokenBestEffort(fetchFn, {
        revocationEndpoint,
        token: tokenToRevoke,
        clientId: config.clientId,
      });
    }
  }

  deleteOAuthToken(db, 'fitbod');
  recordSyncState(db, 'fitbod', {
    status: 'disconnected',
    syncCursor: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });

  const statuses = getSyncSourceStatuses(db, {
    nowMs: nowDate.getTime(),
    fitbodOAuthConfigured: true,
  });
  return statuses.find((s) => s.source === 'fitbod')!;
}
