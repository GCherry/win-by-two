import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_REPO_ROOT,
  DEFAULT_WEB_APP_URL,
  loadMergedEnv,
  resolveServerPort,
  resolveWebAppUrl,
} from '../shared/env.js';
import { assertSafeOAuthEndpoint } from '../shared/oauth-common.js';
import { GoogleSyncError } from './errors.js';

export { DEFAULT_WEB_APP_URL };

// Google Health API v4 rejects tokens carrying non-Health scopes (403 DISALLOWED_OAUTH_SCOPES,
// e.g. drive_resource). Keep this list strictly to googlehealth.* scopes; any future Drive/Sheets
// integration must use a separate OAuth token/flow.
export const GOOGLE_HEALTH_SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.profile.readonly',
  'https://www.googleapis.com/auth/googlehealth.settings.readonly',
] as const;

// Non-Health scopes must never be bundled into GOOGLE_HEALTH_SCOPES (ADR-0002).
// Future Drive/Sheets export (#22) uses these scopes under OAuthTokenSource = 'google-drive'.
export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
] as const;

export const DEFAULT_GOOGLE_AUTH_URI = 'https://accounts.google.com/o/oauth2/v2/auth';
export const DEFAULT_GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
export const DEFAULT_GOOGLE_REVOKE_URI = 'https://oauth2.googleapis.com/revoke';
export const DEFAULT_GOOGLE_HEALTH_API_BASE = 'https://health.googleapis.com/v4';
export const DEFAULT_GOOGLE_DRIVE_UPLOAD_URI = 'https://www.googleapis.com/upload/drive/v3/files';

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  authUri: string;
  tokenUri: string;
  revokeUri: string;
  redirectUri: string;
  driveRedirectUri?: string;
  driveUploadUri?: string;
  webAppUrl: string;
  allowInsecureLocalEndpoints?: boolean;
}

export interface LoadGoogleOAuthConfigOptions {
  repoRoot?: string;
  env?: NodeJS.ProcessEnv;
  explicitConfig?: Partial<GoogleOAuthConfig> | null;
}

// Intentionally omit auth_uri/token_uri from untrusted client_secret.json files so
// endpoints remain pinned to DEFAULT_GOOGLE_* constants.
interface GoogleClientSecretFile {
  installed?: {
    client_id?: string;
    client_secret?: string;
  };
  web?: {
    client_id?: string;
    client_secret?: string;
  };
}

function assertSafeGoogleEndpoint(
  rawUrl: string,
  label: string,
  allowInsecureLocalEndpoints = false,
): string {
  return assertSafeOAuthEndpoint(rawUrl, label, {
    allowInsecureLocalEndpoints,
    providerName: 'Google',
    createError: ({ message, userMessage }) =>
      new GoogleSyncError({
        code: 'upstream_error',
        userMessage,
        message,
        retryable: false,
        requiresReconnect: false,
      }),
  });
}

function readClientSecretFile(filePath: string): {
  clientId: string;
  clientSecret: string;
} | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as GoogleClientSecretFile;
    const section = raw.installed ?? raw.web;
    if (!section?.client_id || !section?.client_secret) {
      return null;
    }
    return {
      clientId: section.client_id.trim(),
      clientSecret: section.client_secret.trim(),
    };
  } catch {
    return null;
  }
}

export function loadGoogleOAuthConfig(
  options?: LoadGoogleOAuthConfigOptions,
): GoogleOAuthConfig | null {
  if (options?.explicitConfig === null) {
    return null;
  }

  const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;
  const mergedEnv = loadMergedEnv({ repoRoot, env: options?.env });

  const explicit = options?.explicitConfig;
  let clientId: string | undefined;
  let clientSecret: string | undefined;
  let isExplicitCreds = false;

  if (explicit?.clientId && explicit?.clientSecret) {
    clientId = explicit.clientId;
    clientSecret = explicit.clientSecret;
    isExplicitCreds = true;
  } else {
    const envClientId = mergedEnv.GOOGLE_CLIENT_ID?.trim();
    const envClientSecret = mergedEnv.GOOGLE_CLIENT_SECRET?.trim();
    if (envClientId && envClientSecret) {
      clientId = envClientId;
      clientSecret = envClientSecret;
    } else {
      const secretPathCandidate = mergedEnv.GOOGLE_CLIENT_SECRET_PATH?.trim()
        ? path.resolve(repoRoot, mergedEnv.GOOGLE_CLIENT_SECRET_PATH.trim())
        : path.join(repoRoot, 'client_secret.json');
      const fromFile = readClientSecretFile(secretPathCandidate);
      if (fromFile) {
        clientId = fromFile.clientId;
        clientSecret = fromFile.clientSecret;
      }
    }
  }

  if (!clientId || !clientSecret) {
    return null;
  }

  const port = resolveServerPort(mergedEnv);
  const defaultRedirectUri = `http://127.0.0.1:${port}/auth/google/callback`;
  const rawRedirectUri =
    explicit?.redirectUri?.trim() ||
    mergedEnv.GOOGLE_REDIRECT_URI?.trim() ||
    defaultRedirectUri;
  const rawDriveRedirectUri =
    explicit?.driveRedirectUri?.trim() ||
    mergedEnv.GOOGLE_DRIVE_REDIRECT_URI?.trim() ||
    undefined;

  // RFC 8252 desktop loopback callbacks use http://127.0.0.1 / http://[::1]; allow loopback HTTP
  // strictly for redirect URIs while rejecting non-loopback HTTP and embedded credentials.
  const redirectUri = assertSafeGoogleEndpoint(rawRedirectUri, 'redirect', true);
  const driveRedirectUri = rawDriveRedirectUri
    ? assertSafeGoogleEndpoint(rawDriveRedirectUri, 'Drive redirect', true)
    : redirectUri;

  const webAppUrl = resolveWebAppUrl(explicit?.webAppUrl, mergedEnv, DEFAULT_WEB_APP_URL);
  const allowInsecureLocalEndpoints = explicit?.allowInsecureLocalEndpoints ?? false;
  const driveUploadUri = assertSafeGoogleEndpoint(
    explicit?.driveUploadUri ?? DEFAULT_GOOGLE_DRIVE_UPLOAD_URI,
    'Drive upload',
    allowInsecureLocalEndpoints,
  );

  return {
    clientId,
    clientSecret,
    authUri: isExplicitCreds
      ? assertSafeGoogleEndpoint(
          explicit?.authUri ?? DEFAULT_GOOGLE_AUTH_URI,
          'authorization',
          allowInsecureLocalEndpoints,
        )
      : DEFAULT_GOOGLE_AUTH_URI,
    tokenUri: isExplicitCreds
      ? assertSafeGoogleEndpoint(
          explicit?.tokenUri ?? DEFAULT_GOOGLE_TOKEN_URI,
          'token',
          allowInsecureLocalEndpoints,
        )
      : DEFAULT_GOOGLE_TOKEN_URI,
    revokeUri: isExplicitCreds
      ? assertSafeGoogleEndpoint(
          explicit?.revokeUri ?? DEFAULT_GOOGLE_REVOKE_URI,
          'revocation',
          allowInsecureLocalEndpoints,
        )
      : DEFAULT_GOOGLE_REVOKE_URI,
    redirectUri,
    driveRedirectUri,
    driveUploadUri,
    webAppUrl,
    allowInsecureLocalEndpoints,
  };
}
