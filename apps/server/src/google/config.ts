import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

export const DEFAULT_GOOGLE_AUTH_URI = 'https://accounts.google.com/o/oauth2/v2/auth';
export const DEFAULT_GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
export const DEFAULT_GOOGLE_REVOKE_URI = 'https://oauth2.googleapis.com/revoke';
export const DEFAULT_GOOGLE_HEALTH_API_BASE = 'https://health.googleapis.com/v4';
export const DEFAULT_WEB_APP_URL = 'http://127.0.0.1:5173';

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  authUri: string;
  tokenUri: string;
  revokeUri: string;
  redirectUri: string;
  webAppUrl: string;
}

export interface LoadGoogleOAuthConfigOptions {
  repoRoot?: string;
  env?: NodeJS.ProcessEnv;
  explicitConfig?: Partial<GoogleOAuthConfig> | null;
}

interface GoogleClientSecretFile {
  installed?: {
    client_id?: string;
    client_secret?: string;
    auth_uri?: string;
    token_uri?: string;
  };
  web?: {
    client_id?: string;
    client_secret?: string;
    auth_uri?: string;
    token_uri?: string;
  };
}

const DEFAULT_REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const content = fs.readFileSync(filePath, 'utf8');
  const parsed: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) {
      parsed[key] = value;
    }
  }
  return parsed;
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
  const dotEnv = parseDotEnvFile(path.join(repoRoot, '.env'));
  const mergedEnv: Record<string, string | undefined> = {
    ...dotEnv,
    ...(options?.env ?? process.env),
  };

  const port = mergedEnv.PORT?.trim() || '8765';
  const defaultRedirectUri = `http://127.0.0.1:${port}/auth/google/callback`;
  const redirectUri =
    options?.explicitConfig?.redirectUri?.trim() ||
    mergedEnv.GOOGLE_REDIRECT_URI?.trim() ||
    defaultRedirectUri;
  const webAppUrl = (
    options?.explicitConfig?.webAppUrl?.trim() ||
    mergedEnv.WB2_WEB_URL?.trim() ||
    DEFAULT_WEB_APP_URL
  ).replace(/\/+$/, '');

  if (options?.explicitConfig?.clientId && options?.explicitConfig?.clientSecret) {
    return {
      clientId: options.explicitConfig.clientId,
      clientSecret: options.explicitConfig.clientSecret,
      authUri: options.explicitConfig.authUri ?? DEFAULT_GOOGLE_AUTH_URI,
      tokenUri: options.explicitConfig.tokenUri ?? DEFAULT_GOOGLE_TOKEN_URI,
      revokeUri: options.explicitConfig.revokeUri ?? DEFAULT_GOOGLE_REVOKE_URI,
      redirectUri,
      webAppUrl,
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
      webAppUrl,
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
      webAppUrl,
    };
  }

  return null;
}
