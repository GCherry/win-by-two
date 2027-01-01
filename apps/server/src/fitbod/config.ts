import { loadMergedEnv, resolveServerPort, resolveWebAppUrl } from '../shared/env.js';
import { assertSafeOAuthEndpoint as assertSafeSharedOAuthEndpoint } from '../shared/oauth-common.js';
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

export const FITBOD_READ_ONLY_TOOLS = [
  'get_workout_history',
  'get_workout_details',
  'get_personal_records',
  'get_muscle_group_balance',
  'get_muscle_strength_scores',
] as const;

export type FitbodReadOnlyToolName = (typeof FITBOD_READ_ONLY_TOOLS)[number];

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
  repoRoot?: string;
  env?: NodeJS.ProcessEnv;
  explicitConfig?: Partial<FitbodOAuthConfig> | null;
}

export function assertSafeOAuthEndpoint(
  rawUrl: string,
  label: string,
  allowInsecureLocalEndpoints = false,
): string {
  return assertSafeSharedOAuthEndpoint(rawUrl, label, {
    allowInsecureLocalEndpoints,
    providerName: 'Fitbod',
    createError: ({ message, userMessage }) =>
      new FitbodSyncError({
        code: 'upstream_error',
        userMessage,
        message,
        retryable: false,
        requiresReconnect: false,
      }),
  });
}

export function loadFitbodOAuthConfig(options?: LoadFitbodConfigOptions): FitbodOAuthConfig {
  const env = loadMergedEnv({ repoRoot: options?.repoRoot, env: options?.env });
  const explicit = options?.explicitConfig ?? undefined;
  const port = resolveServerPort(env);
  const defaultRedirectUri = `http://127.0.0.1:${port}/auth/fitbod/callback`;

  const allowInsecureLocalEndpoints = explicit?.allowInsecureLocalEndpoints ?? false;
  const mcpUrl = assertSafeOAuthEndpoint(
    explicit?.mcpUrl?.trim() || env.FITBOD_MCP_URL?.trim() || DEFAULT_FITBOD_MCP_URL,
    'MCP',
    allowInsecureLocalEndpoints,
  );
  const resource = assertSafeOAuthEndpoint(
    explicit?.resource?.trim() || env.FITBOD_OAUTH_RESOURCE?.trim() || mcpUrl,
    'OAuth resource',
    allowInsecureLocalEndpoints,
  );
  const clientId = assertSafeOAuthEndpoint(
    explicit?.clientId?.trim() || env.FITBOD_CLIENT_ID?.trim() || DEFAULT_FITBOD_CLIENT_ID,
    'CIMD client_id',
    allowInsecureLocalEndpoints,
  );
  // RFC 8252 loopback callbacks use http://127.0.0.1 / http://[::1]; allow loopback HTTP
  // strictly for redirectUri while rejecting non-loopback HTTP and embedded credentials.
  const redirectUri = assertSafeOAuthEndpoint(
    explicit?.redirectUri?.trim() || env.FITBOD_REDIRECT_URI?.trim() || defaultRedirectUri,
    'redirect',
    true,
  );
  const webAppUrl = resolveWebAppUrl(explicit?.webAppUrl, env, DEFAULT_FITBOD_WEB_APP_URL);
  const scope = explicit?.scope?.trim() || env.FITBOD_OAUTH_SCOPE?.trim() || DEFAULT_FITBOD_SCOPE;

  const authUri = explicit?.authUri?.trim() || env.FITBOD_AUTH_URI?.trim();
  const tokenUri = explicit?.tokenUri?.trim() || env.FITBOD_TOKEN_URI?.trim();
  const revocationUri = explicit?.revocationUri?.trim() || env.FITBOD_REVOCATION_URI?.trim();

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
