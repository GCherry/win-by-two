import { eq } from 'drizzle-orm';
import type { DataSourceId, SyncSourceStatus } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  deleteOAuthToken,
  getOAuthToken,
  type OAuthTokenRecord,
} from '../db/oauth.js';
import { syncState } from '../db/schema.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import {
  PendingOAuthStateStore,
  revokeOAuthTokenBestEffort,
  type PendingAuthEntry,
} from '../shared/oauth-common.js';
import type { ProviderSyncError } from '../shared/oauth-errors.js';
import {
  buildOAuthAuthUrl,
  disconnectOAuthToken,
  exchangeOAuthAuthCode,
  getValidOAuthAccessToken,
  type OAuthLifecycleDeps,
  type OAuthProviderAdapter,
} from '../shared/oauth-lifecycle.js';
import {
  GOOGLE_DRIVE_SCOPES,
  GOOGLE_HEALTH_SCOPES,
  type GoogleOAuthConfig,
} from './config.js';
import {
  classifyGoogleError,
  classifyGoogleHttpError,
  createMissingCredentialsError,
  createTokenExpiredError,
  GoogleSyncError,
} from './errors.js';

export type GoogleOAuthTokenSource = 'google-health' | 'google-drive';

export interface GoogleOAuthDeps extends OAuthLifecycleDeps {
  source?: GoogleOAuthTokenSource;
  scopes?: readonly string[];
  forceRefresh?: boolean;
  staleAccessToken?: string;
}

export interface GoogleOAuthErrorFactory<TError extends ProviderSyncError<string>> {
  createTokenExpiredError(): TError;
  createMissingAccessTokenError(phase: 'exchange' | 'refresh'): TError;
  classifyHttpError(status: number, bodyText: string): TError;
  classifyError(err: unknown): TError;
}

interface GoogleSourcePolicy {
  readonly syncStateSource: DataSourceId | null;
  readonly defaultScopes: readonly string[];
  readonly recordMissingTokenInSyncState: boolean;
  readonly recordTransientErrorInSyncState: boolean;
}

const ACCESS_TOKEN_REFRESH_BUFFER_MS = 60 * 1000;

// Declarative policy map isolates export-only 'google-drive' from sync_state and /api/health (ADR-0002).
const GOOGLE_SOURCE_POLICIES: Record<GoogleOAuthTokenSource, GoogleSourcePolicy> = {
  'google-health': {
    syncStateSource: 'google-health',
    defaultScopes: GOOGLE_HEALTH_SCOPES,
    recordMissingTokenInSyncState: true,
    recordTransientErrorInSyncState: true,
  },
  'google-drive': {
    syncStateSource: null,
    defaultScopes: GOOGLE_DRIVE_SCOPES,
    recordMissingTokenInSyncState: false,
    recordTransientErrorInSyncState: false,
  },
};

const GOOGLE_SYNC_OAUTH_ERRORS: GoogleOAuthErrorFactory<GoogleSyncError> = {
  createTokenExpiredError,
  createMissingAccessTokenError: (phase) =>
    new GoogleSyncError({
      code: 'upstream_error',
      userMessage:
        phase === 'exchange'
          ? 'Google OAuth response did not include an access token'
          : 'Google token refresh did not return an access token',
      retryable: false,
      requiresReconnect: true,
    }),
  classifyHttpError: classifyGoogleHttpError,
  classifyError: classifyGoogleError,
};

function requireGoogleConfig(config: GoogleOAuthConfig | null): GoogleOAuthConfig {
  if (!config) {
    throw createMissingCredentialsError();
  }
  return config;
}

function buildGoogleOAuthAdapter<TError extends ProviderSyncError<string>>(
  source: GoogleOAuthTokenSource,
  config: GoogleOAuthConfig | null,
  options: {
    scopes?: readonly string[];
    errors: GoogleOAuthErrorFactory<TError>;
  },
): OAuthProviderAdapter<TError> {
  const policy = GOOGLE_SOURCE_POLICIES[source];
  const defaultScope = (options.scopes ?? policy.defaultScopes).join(' ');

  return {
    source,
    syncStateSource: policy.syncStateSource,
    accessTokenRefreshBufferMs: ACCESS_TOKEN_REFRESH_BUFFER_MS,
    // Evaluate local refresh expiry only after the pre-lock access-token freshness fast-path (A1).
    shortCircuitOnExpiredRefreshToken: true,
    clearRefreshExpiryOnRotationWithoutTtl: false,
    recordMissingTokenInSyncState: policy.recordMissingTokenInSyncState,
    recordTransientErrorInSyncState: policy.recordTransientErrorInSyncState,
    resolveDefaultScope: (deps) => {
      const overrideScopes = (deps as GoogleOAuthDeps | undefined)?.scopes;
      return overrideScopes ? overrideScopes.join(' ') : defaultScope;
    },
    resolveTokenEndpoint: async () => requireGoogleConfig(config).tokenUri,
    buildExchangeParams: ({ code, pending }) => {
      const cfg = requireGoogleConfig(config);
      return new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: pending.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: pending.codeVerifier,
      });
    },
    buildRefreshParams: (refreshToken) => {
      const cfg = requireGoogleConfig(config);
      return new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      });
    },
    resolveRevocationParams: async () =>
      config ? { revocationEndpoint: config.revokeUri } : null,
    createTokenExpiredError: () => options.errors.createTokenExpiredError(),
    createMissingAccessTokenError: (phase) => options.errors.createMissingAccessTokenError(phase),
    classifyHttpError: (status, bodyText) => options.errors.classifyHttpError(status, bodyText),
    classifyError: (err) => options.errors.classifyError(err),
  };
}

export function createGoogleHealthOAuthAdapter(
  config: GoogleOAuthConfig | null,
  scopes?: readonly string[],
): OAuthProviderAdapter<GoogleSyncError> {
  return buildGoogleOAuthAdapter('google-health', config, {
    scopes,
    errors: GOOGLE_SYNC_OAUTH_ERRORS,
  });
}

export function createGoogleDriveOAuthAdapter<TError extends ProviderSyncError<string>>(
  config: GoogleOAuthConfig | null,
  options: {
    scopes?: readonly string[];
    errors: GoogleOAuthErrorFactory<TError>;
  },
): OAuthProviderAdapter<TError> {
  return buildGoogleOAuthAdapter('google-drive', config, options);
}

const GOOGLE_ADAPTER_FACTORIES: Record<
  GoogleOAuthTokenSource,
  (config: GoogleOAuthConfig | null, scopes?: readonly string[]) => OAuthProviderAdapter<GoogleSyncError>
> = {
  'google-health': createGoogleHealthOAuthAdapter,
  'google-drive': (config, scopes) =>
    createGoogleDriveOAuthAdapter(config, {
      scopes,
      errors: GOOGLE_SYNC_OAUTH_ERRORS,
    }),
};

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
  const scopes = options?.scopes ?? GOOGLE_SOURCE_POLICIES[source].defaultScopes;

  // Never set include_granted_scopes=true: Google would re-attach non-Health scopes and trigger
  // 403 DISALLOWED_OAUTH_SCOPES on Google Health API v4 (ADR-0002).
  return buildOAuthAuthUrl(
    {
      authorizationEndpoint: config.authUri,
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scope: scopes.join(' '),
      extraParams: { access_type: 'offline', prompt: 'consent' },
      pendingState: { tokenSource: source },
    },
    stateStore,
    options,
  );
}

export async function exchangeGoogleAuthCode(
  db: Wb2Database,
  config: GoogleOAuthConfig,
  params: { code: string; pending: PendingAuthEntry },
  deps?: GoogleOAuthDeps,
): Promise<{ token: OAuthTokenRecord; returnPath: string }> {
  const source: GoogleOAuthTokenSource = deps?.source ?? 'google-health';
  return exchangeOAuthAuthCode(
    db,
    GOOGLE_ADAPTER_FACTORIES[source](config, deps?.scopes),
    params,
    deps,
  );
}

export async function getValidGoogleAccessToken(
  db: Wb2Database,
  config: GoogleOAuthConfig,
  deps?: GoogleOAuthDeps,
): Promise<string> {
  const source: GoogleOAuthTokenSource = deps?.source ?? 'google-health';
  return getValidOAuthAccessToken(
    db,
    GOOGLE_ADAPTER_FACTORIES[source](config, deps?.scopes),
    deps,
  );
}

export async function disconnectGoogleToken(
  db: Wb2Database,
  config: GoogleOAuthConfig | null,
  deps?: GoogleOAuthDeps,
): Promise<void> {
  const source: GoogleOAuthTokenSource = deps?.source ?? 'google-health';
  await disconnectOAuthToken(db, GOOGLE_ADAPTER_FACTORIES[source](config, deps?.scopes), deps);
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
