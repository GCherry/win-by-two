import { eq } from 'drizzle-orm';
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
import { syncState } from '../db/schema.js';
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
import { recordSyncState, type SyncStatePatch } from '../shared/sync-state.js';
import {
  GOOGLE_DRIVE_SCOPES,
  GOOGLE_HEALTH_SCOPES,
  type GoogleOAuthConfig,
} from './config.js';
import {
  classifyGoogleError,
  classifyGoogleHttpError,
  createTokenExpiredError,
  GoogleSyncError,
} from './errors.js';

export type GoogleOAuthTokenSource = 'google-health' | 'google-drive';

export interface GoogleOAuthDeps {
  source?: GoogleOAuthTokenSource;
  scopes?: readonly string[];
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  lockOptions?: Omit<TokenRefreshLockOptions, 'now' | 'sleep'>;
  refreshTimeoutMs?: number;
  signal?: AbortSignal;
}

const ACCESS_TOKEN_REFRESH_BUFFER_MS = 60 * 1000;

function defaultScopesForSource(source: GoogleOAuthTokenSource): readonly string[] {
  return source === 'google-drive' ? GOOGLE_DRIVE_SCOPES : GOOGLE_HEALTH_SCOPES;
}

// Only 'google-health' is a Sync Source in sync_state; export-only tokens such as 'google-drive'
// live strictly in oauth_tokens / oauth_refresh_locks so they never leak into /api/health.
function recordGoogleSyncStateIfApplicable(
  db: Wb2Database,
  source: GoogleOAuthTokenSource,
  patch: SyncStatePatch,
): void {
  if (source === 'google-health') {
    recordSyncState(db, 'google-health', patch);
  }
}

export function isDisallowedOAuthScopesSyncState(
  row:
    | {
        status?: string | null;
        lastErrorCode?: string | null;
        lastErrorMessage?: string | null;
      }
    | null
    | undefined,
): boolean {
  return Boolean(
    row &&
      row.status === 'needs-reconnect' &&
      row.lastErrorCode === 'auth_revoked' &&
      (row.lastErrorMessage ?? '').includes('DISALLOWED_OAUTH_SCOPES'),
  );
}

export async function revokePoisonedGoogleHealthTokenIfNeeded(
  db: Wb2Database,
  config: GoogleOAuthConfig,
  deps?: Pick<GoogleOAuthDeps, 'fetchFn' | 'now'>,
): Promise<boolean> {
  const row = db
    .select({
      status: syncState.status,
      lastErrorCode: syncState.lastErrorCode,
      lastErrorMessage: syncState.lastErrorMessage,
    })
    .from(syncState)
    .where(eq(syncState.source, 'google-health'))
    .get();

  if (!isDisallowedOAuthScopesSyncState(row)) {
    return false;
  }

  const existingToken = getOAuthToken(db, 'google-health');
  if (existingToken) {
    const tokenToRevoke = existingToken.refreshToken ?? existingToken.accessToken;
    const fetchFn = deps?.fetchFn ?? fetch;
    await revokeOAuthTokenBestEffort(fetchFn, {
      revocationEndpoint: config.revokeUri,
      token: tokenToRevoke,
    });
    deleteOAuthToken(db, 'google-health');
  }

  return true;
}

export function buildGoogleAuthUrl(
  config: GoogleOAuthConfig,
  stateStore: PendingOAuthStateStore,
  options?: {
    source?: GoogleOAuthTokenSource;
    scopes?: readonly string[];
    redirectUri?: string;
    returnPath?: string;
    nowMs?: number;
  },
): { url: string; state: string } {
  const source: GoogleOAuthTokenSource = options?.source ?? 'google-health';
  const scopes = options?.scopes ?? defaultScopesForSource(source);
  const redirectUri = options?.redirectUri ?? config.redirectUri;
  const returnPath = sanitizeReturnPath(options?.returnPath);
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = stateStore.create(
    { codeVerifier, redirectUri, returnPath, tokenSource: source },
    options?.nowMs ?? Date.now(),
  );

  // Never set include_granted_scopes=true: Google would re-attach non-Health scopes and trigger
  // 403 DISALLOWED_OAUTH_SCOPES on Google Health API v4 (ADR-0002).
  const authUrl = new URL(config.authUri);
  authUrl.searchParams.set('client_id', config.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', scopes.join(' '));
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return { url: authUrl.toString(), state };
}

interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  scope?: string;
  token_type?: string;
}

export async function exchangeGoogleAuthCode(
  db: Wb2Database,
  config: GoogleOAuthConfig,
  params: { code: string; pending: PendingAuthEntry },
  deps?: GoogleOAuthDeps,
): Promise<{ token: OAuthTokenRecord; returnPath: string }> {
  const source: GoogleOAuthTokenSource = deps?.source ?? 'google-health';
  const defaultScopes = deps?.scopes ?? defaultScopesForSource(source);
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const { pending } = params;

  const fetchFn = deps?.fetchFn ?? fetch;
  const body = new URLSearchParams({
    code: params.code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: pending.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: pending.codeVerifier,
  });

  let response: Response;
  try {
    response = await fetchFn(config.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (err) {
    throw classifyGoogleError(err);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw classifyGoogleHttpError(response.status, errorText);
  }

  const payload = (await response.json()) as GoogleTokenResponse;
  if (!payload.access_token) {
    throw new GoogleSyncError({
      code: 'upstream_error',
      userMessage: 'Google OAuth response did not include an access token',
      retryable: false,
      requiresReconnect: true,
    });
  }

  const expiresAt =
    typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in)
      ? new Date(nowMs + payload.expires_in * 1000).toISOString()
      : null;

  const refreshTokenExpiresAt =
    typeof payload.refresh_token_expires_in === 'number' &&
    Number.isFinite(payload.refresh_token_expires_in)
      ? new Date(nowMs + payload.refresh_token_expires_in * 1000).toISOString()
      : null;

  const token = upsertOAuthToken(db, {
    source,
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    tokenType: payload.token_type ?? 'Bearer',
    scope: payload.scope ?? defaultScopes.join(' '),
    expiresAt,
    refreshTokenExpiresAt,
  });

  // Match Fitbod's callback transition so UI immediately reflects the background auto-sync run.
  recordGoogleSyncStateIfApplicable(db, source, {
    status: 'syncing',
    lastAttemptAt: nowIso,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });

  return { token, returnPath: pending.returnPath };
}

export async function getValidGoogleAccessToken(
  db: Wb2Database,
  config: GoogleOAuthConfig,
  deps?: GoogleOAuthDeps,
): Promise<string> {
  const source: GoogleOAuthTokenSource = deps?.source ?? 'google-health';
  try {
    return await withTokenRefreshLock(
      db,
      source,
      async () => {
        const nowDate = deps?.now ? deps.now() : new Date();
        const nowMs = nowDate.getTime();
        const nowIso = nowDate.toISOString();

        const token = getOAuthToken(db, source);
        if (!token) {
          const err = createTokenExpiredError();
          recordGoogleSyncStateIfApplicable(db, source, {
            status: 'needs-reconnect',
            lastAttemptAt: nowIso,
            lastErrorCode: err.code,
            lastErrorMessage: err.userMessage,
            updatedAt: nowIso,
          });
          throw err;
        }

        if (isRefreshTokenExpired(token.refreshTokenExpiresAt, nowMs)) {
          const err = createTokenExpiredError();
          recordGoogleSyncStateIfApplicable(db, source, {
            status: 'needs-reconnect',
            lastAttemptAt: nowIso,
            lastErrorCode: err.code,
            lastErrorMessage: err.userMessage,
            updatedAt: nowIso,
          });
          throw err;
        }

        const accessExpiresMs = token.expiresAt ? Date.parse(token.expiresAt) : Number.NaN;
        if (
          Number.isFinite(accessExpiresMs) &&
          accessExpiresMs - nowMs > ACCESS_TOKEN_REFRESH_BUFFER_MS
        ) {
          return token.accessToken;
        }

        if (!token.refreshToken) {
          const err = createTokenExpiredError();
          recordGoogleSyncStateIfApplicable(db, source, {
            status: 'needs-reconnect',
            lastAttemptAt: nowIso,
            lastErrorCode: err.code,
            lastErrorMessage: err.userMessage,
            updatedAt: nowIso,
          });
          throw err;
        }

        const { signal, cleanup } = createOAuthTimeoutSignal(
          deps?.refreshTimeoutMs ?? DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
          deps?.signal,
        );
        try {
          const fetchFn = deps?.fetchFn ?? fetch;
          const body = new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            refresh_token: token.refreshToken,
            grant_type: 'refresh_token',
          });

          let response: Response;
          try {
            response = await fetchFn(config.tokenUri, {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: body.toString(),
              signal,
            });
          } catch (err) {
            const classified = classifyGoogleError(err);
            recordGoogleSyncStateIfApplicable(db, source, {
              status: 'error',
              lastAttemptAt: nowIso,
              lastErrorCode: classified.code,
              lastErrorMessage: classified.userMessage,
              updatedAt: nowIso,
            });
            throw classified;
          }

          if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            const classified = classifyGoogleHttpError(response.status, errorText);
            recordGoogleSyncStateIfApplicable(db, source, {
              status: classified.requiresReconnect ? 'needs-reconnect' : 'error',
              lastAttemptAt: nowIso,
              lastErrorCode: classified.code,
              lastErrorMessage: classified.userMessage,
              updatedAt: nowIso,
            });
            throw classified;
          }

          const payload = (await response.json()) as GoogleTokenResponse;
          const expiresAt =
            typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in)
              ? new Date(nowMs + payload.expires_in * 1000).toISOString()
              : token.expiresAt;
          const refreshTokenExpiresAt =
            typeof payload.refresh_token_expires_in === 'number' &&
            Number.isFinite(payload.refresh_token_expires_in)
              ? new Date(nowMs + payload.refresh_token_expires_in * 1000).toISOString()
              : token.refreshTokenExpiresAt;

          const updated = upsertOAuthToken(db, {
            source,
            accessToken: payload.access_token,
            refreshToken: payload.refresh_token ?? token.refreshToken,
            tokenType: payload.token_type ?? token.tokenType,
            scope: payload.scope ?? token.scope,
            expiresAt,
            refreshTokenExpiresAt,
          });

          return updated.accessToken;
        } finally {
          cleanup();
        }
      },
      { ...deps?.lockOptions, now: deps?.now, sleep: deps?.sleep },
    );
  } catch (err) {
    if (err instanceof OAuthRefreshLockTimeoutError) {
      throw classifyGoogleError(err);
    }
    throw err;
  }
}

export async function disconnectGoogleToken(
  db: Wb2Database,
  config: GoogleOAuthConfig | null,
  deps?: GoogleOAuthDeps,
): Promise<void> {
  const source: GoogleOAuthTokenSource = deps?.source ?? 'google-health';
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const existingToken = getOAuthToken(db, source);

  if (existingToken && config) {
    const tokenToRevoke = existingToken.refreshToken ?? existingToken.accessToken;
    const fetchFn = deps?.fetchFn ?? fetch;
    await revokeOAuthTokenBestEffort(fetchFn, {
      revocationEndpoint: config.revokeUri,
      token: tokenToRevoke,
    });
  }

  deleteOAuthToken(db, source);
  recordGoogleSyncStateIfApplicable(db, source, {
    status: 'disconnected',
    syncCursor: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });
}

export async function disconnectGoogleHealth(
  db: Wb2Database,
  config: GoogleOAuthConfig | null,
  deps?: GoogleOAuthDeps,
): Promise<SyncSourceStatus> {
  const nowDate = deps?.now ? deps.now() : new Date();
  await disconnectGoogleToken(db, config, { ...deps, source: 'google-health' });

  const statuses = getSyncSourceStatuses(db, {
    nowMs: nowDate.getTime(),
    googleOAuthConfigured: config !== null,
  });
  return statuses.find((s) => s.source === 'google-health')!;
}
