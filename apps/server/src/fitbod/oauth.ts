import type { SyncSourceStatus } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import type { OAuthTokenRecord } from '../db/oauth.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import type { OAuthCallbackPendingValidation } from '../shared/oauth-callback.js';
import type { PendingAuthEntry, PendingOAuthStateStore } from '../shared/oauth-common.js';
import {
  buildOAuthAuthUrl,
  disconnectOAuthToken,
  exchangeOAuthAuthCode,
  getValidOAuthAccessToken,
  refreshOAuthAccessToken,
  type OAuthProviderAdapter,
} from '../shared/oauth-lifecycle.js';
import { FITBOD_DEFAULT_ACCESS_TTL_SEC, type FitbodOAuthConfig } from './config.js';
import {
  clearFitbodOAuthMetadataCache,
  DEFAULT_FITBOD_DISCOVERY_CACHE_TTL_MS,
  discoverFitbodOAuthMetadata,
  invalidateFitbodOAuthMetadataCache,
  type FitbodOAuthDeps,
  type FitbodOAuthMetadata,
} from './discovery.js';
import {
  classifyFitbodError,
  classifyFitbodHttpError,
  createFitbodTokenExpiredError,
  FitbodSyncError,
} from './errors.js';

export {
  clearFitbodOAuthMetadataCache,
  DEFAULT_FITBOD_DISCOVERY_CACHE_TTL_MS,
  discoverFitbodOAuthMetadata,
  invalidateFitbodOAuthMetadataCache,
  type FitbodOAuthDeps,
  type FitbodOAuthMetadata,
};

const ACCESS_TOKEN_REFRESH_BUFFER_MS = 30 * 1000;

export function createFitbodOAuthAdapter(
  config: FitbodOAuthConfig,
  preDiscoveredMetadata?: FitbodOAuthMetadata,
): OAuthProviderAdapter<FitbodSyncError> {
  return {
    source: 'fitbod',
    syncStateSource: 'fitbod',
    accessTokenRefreshBufferMs: ACCESS_TOKEN_REFRESH_BUFFER_MS,
    // Preserve PR #93 real-refresh-first behavior (A1): never short-circuit on local refresh expiry.
    shortCircuitOnExpiredRefreshToken: false,
    defaultAccessTtlSec: FITBOD_DEFAULT_ACCESS_TTL_SEC,
    clearRefreshExpiryOnRotationWithoutTtl: true,
    recordMissingTokenInSyncState: false,
    recordTransientErrorInSyncState: false,
    tokenRequestHeaders: { Accept: 'application/json' },
    resolveDefaultScope: () => config.scope,
    resolveTokenEndpoint: async (deps) => {
      if (preDiscoveredMetadata) {
        return preDiscoveredMetadata.tokenEndpoint;
      }
      const metadata = await discoverFitbodOAuthMetadata(config, deps);
      return metadata.tokenEndpoint;
    },
    buildExchangeParams: ({ code, pending }) =>
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: config.clientId,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.codeVerifier,
        resource: config.resource,
      }),
    buildRefreshParams: (refreshToken) =>
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: config.clientId,
        resource: config.resource,
      }),
    resolveRevocationParams: async (deps) => {
      let revocationEndpoint = config.revocationUri;
      if (!revocationEndpoint) {
        const metadata = await discoverFitbodOAuthMetadata(config, deps);
        revocationEndpoint = metadata.revocationEndpoint;
      }
      if (!revocationEndpoint) {
        return null;
      }
      return { revocationEndpoint, clientId: config.clientId };
    },
    onTokenEndpointFailure: (deps) => invalidateFitbodOAuthMetadataCache(config, deps),
    createTokenExpiredError: createFitbodTokenExpiredError,
    createMissingAccessTokenError: (phase) =>
      new FitbodSyncError({
        code: 'upstream_error',
        userMessage:
          phase === 'exchange'
            ? 'Fitbod OAuth response did not include an access token'
            : 'Fitbod token refresh did not return an access token',
        retryable: false,
        requiresReconnect: true,
      }),
    classifyHttpError: (status, bodyText) => classifyFitbodHttpError(status, bodyText),
    classifyError: classifyFitbodError,
  };
}

// RFC 9207 §2.4: reject duplicate, mismatched, or missing required issuer before exchanging the code.
export function validateFitbodCallbackIssuer(
  pending: PendingAuthEntry,
  issValues: readonly string[],
): OAuthCallbackPendingValidation {
  const callbackIss = issValues[0];
  if (
    pending.expectedIssuer !== undefined &&
    (issValues.length > 1 ||
      (pending.requireIssuerParam && !callbackIss) ||
      (callbackIss !== undefined && callbackIss !== pending.expectedIssuer))
  ) {
    return {
      ok: false,
      reason: 'invalid_issuer',
      errorCode: 'auth_revoked',
      errorMessage: 'Fitbod OAuth issuer mismatch — Reconnect required',
    };
  }
  return { ok: true };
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
  return buildOAuthAuthUrl(
    {
      authorizationEndpoint: metadata.authorizationEndpoint,
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scope: config.scope,
      extraParams: { resource: config.resource },
      ...(metadata.issuer !== undefined
        ? {
            pendingState: {
              expectedIssuer: metadata.issuer,
              requireIssuerParam: metadata.authorizationResponseIssParameterSupported === true,
            },
          }
        : {}),
    },
    stateStore,
    options,
  );
}

export async function exchangeFitbodAuthCode(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  metadata: FitbodOAuthMetadata,
  params: { code: string; pending: PendingAuthEntry },
  deps?: FitbodOAuthDeps,
): Promise<{ token: OAuthTokenRecord; returnPath: string }> {
  return exchangeOAuthAuthCode(db, createFitbodOAuthAdapter(config, metadata), params, deps);
}

export async function refreshFitbodAccessToken(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  deps?: FitbodOAuthDeps & { force?: boolean; staleAccessToken?: string },
): Promise<OAuthTokenRecord> {
  return refreshOAuthAccessToken(db, createFitbodOAuthAdapter(config), deps);
}

export async function getValidFitbodAccessToken(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  deps?: FitbodOAuthDeps & { forceRefresh?: boolean; staleAccessToken?: string },
): Promise<string> {
  return getValidOAuthAccessToken(db, createFitbodOAuthAdapter(config), deps);
}

export async function disconnectFitbod(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  deps?: FitbodOAuthDeps,
): Promise<SyncSourceStatus> {
  const nowDate = deps?.now ? deps.now() : new Date();
  await disconnectOAuthToken(db, createFitbodOAuthAdapter(config), deps);

  const statuses = getSyncSourceStatuses(db, {
    nowMs: nowDate.getTime(),
    fitbodOAuthConfigured: true,
  });
  return statuses.find((s) => s.source === 'fitbod')!;
}
