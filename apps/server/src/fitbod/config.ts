import { FitbodSyncError } from './errors.js';

export const DEFAULT_FITBOD_MCP_URL = 'https://fitbod-mcp.fitbod.me/mcp';
export const DEFAULT_FITBOD_CLIENT_ID =
  'https://gcherry.github.io/win-by-two/oauth-client.json';
export const DEFAULT_FITBOD_REDIRECT_URI = 'http://127.0.0.1:8765/auth/fitbod/callback';
export const DEFAULT_FITBOD_WEB_APP_URL = 'http://127.0.0.1:5173';
export const DEFAULT_FITBOD_SCOPE = 'workouts:read';
export const FITBOD_PROTOCOL_VERSION = '2025-11-25';
export const FITBOD_DEFAULT_ACCESS_TTL_SEC = 300;
export const FITBOD_DEFAULT_REFRESH_TTL_SEC = 7 * 24 * 60 * 60;

export interface FitbodOAuthConfig {
  mcpUrl: string;
  resource: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  webAppUrl: string;
  authUri?: string;
  tokenUri?: string;
  revocationUri?: string;
  allowInsecureLocalEndpoints?: boolean;
}

export interface LoadFitbodConfigOptions {
  env?: NodeJS.ProcessEnv;
  explicitConfig?: Partial<FitbodOAuthConfig> | null;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}

export function assertSafeOAuthEndpoint(
  rawUrl: string,
  label: string,
  allowInsecureLocalEndpoints = false,
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new FitbodSyncError({
      code: 'upstream_error',
      userMessage: `Invalid Fitbod ${label} URL`,
      message: `Invalid Fitbod ${label} URL: ${rawUrl}`,
      retryable: false,
      requiresReconnect: false,
    });
  }

  if (parsed.username || parsed.password) {
    throw new FitbodSyncError({
      code: 'upstream_error',
      userMessage: `Unsafe Fitbod ${label} URL`,
      message: `Fitbod ${label} URL must not contain embedded credentials`,
      retryable: false,
      requiresReconnect: false,
    });
  }

  if (parsed.protocol === 'https:') {
    return parsed.toString();
  }

  if (allowInsecureLocalEndpoints && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
    return parsed.toString();
  }

  throw new FitbodSyncError({
    code: 'upstream_error',
    userMessage: `Fitbod ${label} endpoint must use HTTPS`,
    message: `Rejected non-HTTPS Fitbod ${label} endpoint: ${parsed.origin}`,
    retryable: false,
    requiresReconnect: false,
  });
}

export function loadFitbodOAuthConfig(options?: LoadFitbodConfigOptions): FitbodOAuthConfig {
  const env = options?.env ?? process.env;
  const explicit = options?.explicitConfig ?? undefined;

  const allowInsecureLocalEndpoints = explicit?.allowInsecureLocalEndpoints ?? false;
  const mcpUrl = assertSafeOAuthEndpoint(
    explicit?.mcpUrl ?? env.FITBOD_MCP_URL ?? DEFAULT_FITBOD_MCP_URL,
    'MCP',
    allowInsecureLocalEndpoints,
  );
  const resource = assertSafeOAuthEndpoint(
    explicit?.resource ?? env.FITBOD_OAUTH_RESOURCE ?? mcpUrl,
    'OAuth resource',
    allowInsecureLocalEndpoints,
  );
  const clientId = assertSafeOAuthEndpoint(
    explicit?.clientId ?? env.FITBOD_CLIENT_ID ?? DEFAULT_FITBOD_CLIENT_ID,
    'CIMD client_id',
    allowInsecureLocalEndpoints,
  );
  const redirectUri =
    explicit?.redirectUri ?? env.FITBOD_REDIRECT_URI ?? DEFAULT_FITBOD_REDIRECT_URI;
  const webAppUrl = (explicit?.webAppUrl ?? env.WB2_WEB_URL ?? DEFAULT_FITBOD_WEB_APP_URL).replace(
    /\/+$/,
    '',
  );
  const scope = explicit?.scope ?? env.FITBOD_OAUTH_SCOPE ?? DEFAULT_FITBOD_SCOPE;

  const authUri = explicit?.authUri ?? env.FITBOD_AUTH_URI;
  const tokenUri = explicit?.tokenUri ?? env.FITBOD_TOKEN_URI;
  const revocationUri = explicit?.revocationUri ?? env.FITBOD_REVOCATION_URI;

  return {
    mcpUrl,
    resource,
    clientId,
    redirectUri,
    scope,
    webAppUrl,
    ...(authUri
      ? { authUri: assertSafeOAuthEndpoint(authUri, 'authorization', allowInsecureLocalEndpoints) }
      : {}),
    ...(tokenUri
      ? { tokenUri: assertSafeOAuthEndpoint(tokenUri, 'token', allowInsecureLocalEndpoints) }
      : {}),
    ...(revocationUri
      ? {
          revocationUri: assertSafeOAuthEndpoint(
            revocationUri,
            'revocation',
            allowInsecureLocalEndpoints,
          ),
        }
      : {}),
    allowInsecureLocalEndpoints,
  };
}
