import { assertSafeOAuthEndpoint } from '../shared/oauth-common.js';

export const PELOTON_CLIENT_ID = 'mgsmWCD0A8Qn6uz6mmqI6qeBNHH9IPwS';
export const PELOTON_AUTH_TOKEN_URL = 'https://auth.onepeloton.com/oauth/token';
export const PELOTON_AUTH_REVOKE_URL = 'https://auth.onepeloton.com/oauth/revoke';
export const PELOTON_API_BASE_URL = 'https://api.onepeloton.com';
export const PELOTON_DEFAULT_SCOPE = 'openid offline_access';

export interface PelotonConfig {
  readonly clientId: string;
  readonly tokenUrl: string;
  readonly revokeUrl: string;
  readonly apiBaseUrl: string;
  readonly scope: string;
  readonly allowInsecureLocalEndpoints: boolean;
}

export interface LoadPelotonConfigOptions {
  explicitConfig?: Partial<PelotonConfig>;
}

/**
 * Resolves Peloton Auth0 and REST endpoints using pinned official HTTPS URLs.
 * Overrides are intended strictly for hermetic local tests.
 */
export function loadPelotonConfig(options?: LoadPelotonConfigOptions): PelotonConfig {
  const allowInsecureLocalEndpoints = options?.explicitConfig?.allowInsecureLocalEndpoints ?? false;
  const guardOpts = { allowInsecureLocalEndpoints, providerName: 'Peloton' };

  const tokenUrl = assertSafeOAuthEndpoint(
    options?.explicitConfig?.tokenUrl ?? PELOTON_AUTH_TOKEN_URL,
    'token',
    guardOpts,
  );
  const revokeUrl = assertSafeOAuthEndpoint(
    options?.explicitConfig?.revokeUrl ?? PELOTON_AUTH_REVOKE_URL,
    'revocation',
    guardOpts,
  );
  const apiBaseUrl = assertSafeOAuthEndpoint(
    options?.explicitConfig?.apiBaseUrl ?? PELOTON_API_BASE_URL,
    'API base',
    guardOpts,
  ).replace(/\/+$/, '');

  return {
    clientId: options?.explicitConfig?.clientId ?? PELOTON_CLIENT_ID,
    tokenUrl,
    revokeUrl,
    apiBaseUrl,
    scope: options?.explicitConfig?.scope ?? PELOTON_DEFAULT_SCOPE,
    allowInsecureLocalEndpoints,
  };
}
