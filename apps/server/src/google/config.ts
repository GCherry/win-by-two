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
  const port = resolveServerPort(mergedEnv);
  const defaultRedirectUri = `http://127.0.0.1:${port}/auth/google/callback`;
  const redirectUri =
    options?.explicitConfig?.redirectUri?.trim() ||
    mergedEnv.GOOGLE_REDIRECT_URI?.trim() ||
    defaultRedirectUri;
  const driveRedirectUri =
    options?.explicitConfig?.driveRedirectUri?.trim() ||
    mergedEnv.GOOGLE_DRIVE_REDIRECT_URI?.trim() ||
    redirectUri;
  const webAppUrl = resolveWebAppUrl(
    options?.explicitConfig?.webAppUrl,
    mergedEnv,
    DEFAULT_WEB_APP_URL,
  );
  const allowInsecureLocalEndpoints = options?.explicitConfig?.allowInsecureLocalEndpoints ?? false;
  const driveUploadUri = assertSafeGoogleEndpoint(
    options?.explicitConfig?.driveUploadUri ?? DEFAULT_GOOGLE_DRIVE_UPLOAD_URI,
    'Drive upload',
    allowInsecureLocalEndpoints,
  );

  if (options?.explicitConfig?.clientId && options?.explicitConfig?.clientSecret) {
    return {
      clientId: options.explicitConfig.clientId,
      clientSecret: options.explicitConfig.clientSecret,
      authUri: assertSafeGoogleEndpoint(
        options.explicitConfig.authUri ?? DEFAULT_GOOGLE_AUTH_URI,
        'authorization',
        allowInsecureLocalEndpoints,
      ),
      tokenUri: assertSafeGoogleEndpoint(
        options.explicitConfig.tokenUri ?? DEFAULT_GOOGLE_TOKEN_URI,
        'token',
        allowInsecureLocalEndpoints,
      ),
      revokeUri: assertSafeGoogleEndpoint(
        options.explicitConfig.revokeUri ?? DEFAULT_GOOGLE_REVOKE_URI,
        'revocation',
        allowInsecureLocalEndpoints,
      ),
      redirectUri,
      driveRedirectUri,
      driveUploadUri,
      webAppUrl,
      allowInsecureLocalEndpoints,
    };
  }

  const envClientId = mergedEnv.GOOGLE_CLIENT_ID?.trim();
  const envClientSecret = mergedEnv.GOOGLE_CLIENT_SECRET?.trim();
  if (envClientId && envClientSecret) {
    return {
      clientId: envClientId,
      clientSecret: envClientSecret,
      authUri: DEFAULT_GOOGLE_AUTH_URI,
      tokenUri: DEFAULT_GOOGLE_TOKEN_URI,
      revokeUri: DEFAULT_GOOGLE_REVOKE_URI,
      redirectUri,
      driveRedirectUri,
      driveUploadUri,
      webAppUrl,
      allowInsecureLocalEndpoints,
    };
  }

  const secretPathCandidate = mergedEnv.GOOGLE_CLIENT_SECRET_PATH?.trim()
    ? path.resolve(repoRoot, mergedEnv.GOOGLE_CLIENT_SECRET_PATH.trim())
    : path.join(repoRoot, 'client_secret.json');
  const fromFile = readClientSecretFile(secretPathCandidate);
  if (fromFile) {
    return {
      clientId: fromFile.clientId,
      clientSecret: fromFile.clientSecret,
      authUri: DEFAULT_GOOGLE_AUTH_URI,
      tokenUri: DEFAULT_GOOGLE_TOKEN_URI,
      revokeUri: DEFAULT_GOOGLE_REVOKE_URI,
      redirectUri,
      driveRedirectUri,
      driveUploadUri,
      webAppUrl,
      allowInsecureLocalEndpoints,
    };
  }

  return null;
}
