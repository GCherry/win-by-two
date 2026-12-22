import { createHash, randomBytes } from 'node:crypto';

export type ServerFetch = typeof fetch;

export interface PendingAuthEntry {
  codeVerifier: string;
  redirectUri: string;
  returnPath: string;
  expiresAtMs: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;

export class PendingOAuthStateStore {
  private readonly entries = new Map<string, PendingAuthEntry>();

  create(entry: Omit<PendingAuthEntry, 'expiresAtMs'>, nowMs = Date.now()): string {
    this.prune(nowMs);
    const state = randomBytes(24).toString('base64url');
    this.entries.set(state, {
      ...entry,
      expiresAtMs: nowMs + STATE_TTL_MS,
    });
    return state;
  }

  consume(state: string, nowMs = Date.now()): PendingAuthEntry | null {
    this.prune(nowMs);
    const entry = this.entries.get(state);
    if (!entry) {
      return null;
    }
    this.entries.delete(state);
    if (entry.expiresAtMs <= nowMs) {
      return null;
    }
    return entry;
  }

  private prune(nowMs: number): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.entries.delete(key);
      }
    }
  }
}

export function sanitizeReturnPath(candidate: string | undefined | null): string {
  if (!candidate) return '/';
  const trimmed = candidate.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  return trimmed;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
}

export interface SafeOAuthEndpointOptions {
  allowInsecureLocalEndpoints?: boolean;
  providerName?: string;
  createError?: (info: { message: string; userMessage: string }) => Error;
}

export function assertSafeOAuthEndpoint(
  rawUrl: string,
  label: string,
  optionsOrAllowLocal?: boolean | SafeOAuthEndpointOptions,
): string {
  const opts: SafeOAuthEndpointOptions =
    typeof optionsOrAllowLocal === 'boolean'
      ? { allowInsecureLocalEndpoints: optionsOrAllowLocal }
      : (optionsOrAllowLocal ?? {});
  const allowInsecureLocalEndpoints = opts.allowInsecureLocalEndpoints ?? false;
  const prefix = opts.providerName ? `${opts.providerName} ` : '';
  const buildError = (message: string, userMessage: string): Error =>
    opts.createError ? opts.createError({ message, userMessage }) : new Error(message);

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw buildError(`Invalid ${prefix}${label} URL: ${rawUrl}`, `Invalid ${prefix}${label} URL`);
  }

  if (parsed.username || parsed.password) {
    throw buildError(
      `${prefix}${label} URL must not contain embedded credentials`,
      `Unsafe ${prefix}${label} URL`,
    );
  }

  if (parsed.protocol === 'https:') {
    return parsed.toString();
  }

  if (allowInsecureLocalEndpoints && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
    return parsed.toString();
  }

  throw buildError(
    `Rejected non-HTTPS ${prefix}${label} endpoint: ${parsed.origin}`,
    `${prefix}${label} endpoint must use HTTPS`,
  );
}

export async function revokeOAuthTokenBestEffort(
  fetchFn: ServerFetch,
  params: {
    revocationEndpoint: string;
    token: string;
    clientId?: string;
  },
): Promise<void> {
  const body = new URLSearchParams({ token: params.token });
  if (params.clientId) {
    body.set('client_id', params.clientId);
  }
  try {
    await fetchFn(params.revocationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch {
    // Best-effort revocation; local disconnect always succeeds.
  }
}
