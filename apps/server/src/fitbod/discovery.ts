import type { TokenRefreshLockOptions } from '../db/oauth.js';
import type { ServerFetch } from '../shared/oauth-common.js';
import { assertSafeOAuthEndpoint, type FitbodOAuthConfig } from './config.js';
import { classifyFitbodError, classifyFitbodHttpError, FitbodSyncError } from './errors.js';

export interface FitbodOAuthDeps {
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  lockOptions?: Omit<TokenRefreshLockOptions, 'now' | 'sleep'>;
  refreshTimeoutMs?: number;
  signal?: AbortSignal;
}

export interface FitbodOAuthMetadata {
  issuer?: string;
  authorizationResponseIssParameterSupported?: boolean;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
}

interface ProtectedResourceMetadata {
  authorization_servers?: string[];
}

interface AuthorizationServerMetadata {
  issuer?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  revocation_endpoint?: string;
  authorization_response_iss_parameter_supported?: boolean;
}

interface CachedDiscovery {
  metadata: FitbodOAuthMetadata;
  expiresAtMs: number;
}

export const DEFAULT_FITBOD_DISCOVERY_CACHE_TTL_MS = 60 * 60 * 1000;

// Key by fetchFn reference so production shares global fetch while isolated test fetch mocks never collide.
const discoveryCacheByFetch = new WeakMap<ServerFetch, Map<string, CachedDiscovery>>();

function buildDiscoveryCacheKey(config: FitbodOAuthConfig): string {
  const allowLocal = config.allowInsecureLocalEndpoints ?? false;
  return `${config.mcpUrl}|${allowLocal ? 'local' : 'https'}`;
}

export function invalidateFitbodOAuthMetadataCache(
  config: FitbodOAuthConfig,
  deps?: Pick<FitbodOAuthDeps, 'fetchFn'>,
): void {
  const fetchFn = deps?.fetchFn ?? fetch;
  discoveryCacheByFetch.get(fetchFn)?.delete(buildDiscoveryCacheKey(config));
}

export function clearFitbodOAuthMetadataCache(fetchFn?: ServerFetch): void {
  if (fetchFn) {
    discoveryCacheByFetch.delete(fetchFn);
    return;
  }
  discoveryCacheByFetch.delete(fetch);
}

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
  const nowMs = deps?.now ? deps.now().getTime() : Date.now();
  const cacheKey = buildDiscoveryCacheKey(config);
  const perFetchCache = discoveryCacheByFetch.get(fetchFn);
  const cached = perFetchCache?.get(cacheKey);
  if (cached && cached.expiresAtMs > nowMs) {
    return cached.metadata;
  }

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

  // Validate issuer safety without mutating via URL.toString(), since RFC 9207 requires exact match.
  const rawIssuer = typeof asMeta.issuer === 'string' ? asMeta.issuer.trim() : '';
  if (rawIssuer) {
    assertSafeOAuthEndpoint(rawIssuer, 'issuer', allowLocal);
  }

  const metadata: FitbodOAuthMetadata = {
    ...(rawIssuer ? { issuer: rawIssuer } : {}),
    ...(typeof asMeta.authorization_response_iss_parameter_supported === 'boolean'
      ? {
          authorizationResponseIssParameterSupported:
            asMeta.authorization_response_iss_parameter_supported,
        }
      : {}),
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

  let nextCache = perFetchCache;
  if (!nextCache) {
    nextCache = new Map<string, CachedDiscovery>();
    discoveryCacheByFetch.set(fetchFn, nextCache);
  }
  nextCache.set(cacheKey, {
    metadata,
    expiresAtMs: nowMs + DEFAULT_FITBOD_DISCOVERY_CACHE_TTL_MS,
  });

  return metadata;
}
