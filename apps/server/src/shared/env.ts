import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
export const DEFAULT_SERVER_PORT = '8765';
export const DEFAULT_WEB_APP_URL = 'http://127.0.0.1:5173';

export interface LoadMergedEnvOptions {
  repoRoot?: string;
  env?: NodeJS.ProcessEnv;
}

export function parseDotEnvFile(filePath: string): Record<string, string> {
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

export function loadMergedEnv(options?: LoadMergedEnvOptions): Record<string, string | undefined> {
  const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;
  const dotEnv = parseDotEnvFile(path.join(repoRoot, '.env'));
  const merged: Record<string, string | undefined> = { ...dotEnv };
  const overlay = options?.env ?? process.env;
  for (const [key, value] of Object.entries(overlay)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

export function loadDotEnvIntoProcessEnv(repoRoot = DEFAULT_REPO_ROOT): void {
  const envPath = path.join(repoRoot, '.env');
  if (!fs.existsSync(envPath)) {
    return;
  }
  try {
    process.loadEnvFile(envPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err;
    }
  }
}

export function resolveServerPort(env: Record<string, string | undefined>): string {
  return env.PORT?.trim() || DEFAULT_SERVER_PORT;
}

export function resolveWebAppUrl(
  explicitWebAppUrl: string | undefined,
  env: Record<string, string | undefined>,
  defaultUrl = DEFAULT_WEB_APP_URL,
): string {
  return (explicitWebAppUrl?.trim() || env.WB2_WEB_URL?.trim() || defaultUrl).replace(/\/+$/, '');
}
