import { createHash, randomBytes } from 'node:crypto';

export type ServerFetch = typeof fetch;

export interface PendingAuthEntry {
  codeVerifier: string;
  redirectUri: string;
  returnPath: string;
  expiresAtMs: number;
  tokenSource?: 'google-health' | 'google-drive';
  expectedIssuer?: string;
  requireIssuerParam?: boolean;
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

// WHATWG URL.hostname wraps IPv6 literals in square brackets (e.g. "[::1]");
// accept both "[::1]" and bare "::1" for defensive parity if called directly.
function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '[::1]' || lower === '::1';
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

export const DEFAULT_OAUTH_REVOKE_TIMEOUT_MS = 5_000;

export async function revokeOAuthTokenBestEffort(
  fetchFn: ServerFetch,
  params: {
    revocationEndpoint: string;
    token: string;
    clientId?: string;
    bodyEncoding?: 'form' | 'json';
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<void> {
  const isJson = params.bodyEncoding === 'json';
  let contentType: string;
  let body: string;
  if (isJson) {
    contentType = 'application/json';
    body = JSON.stringify({
      token: params.token,
      ...(params.clientId ? { client_id: params.clientId } : {}),
    });
  } else {
    const form = new URLSearchParams({ token: params.token });
    if (params.clientId) {
      form.set('client_id', params.clientId);
    }
    contentType = 'application/x-www-form-urlencoded';
    body = form.toString();
  }
  const { signal, cleanup } = createOAuthTimeoutSignal(
    params.timeoutMs ?? DEFAULT_OAUTH_REVOKE_TIMEOUT_MS,
    params.signal,
  );
  try {
    await fetchFn(params.revocationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
      signal,
    });
  } catch {
    // Best-effort revocation; local disconnect always succeeds.
  } finally {
    cleanup();
  }
}

export const DEFAULT_OAUTH_REFRESH_TIMEOUT_MS = 25_000;

export function createOAuthTimeoutSignal(
  timeoutMs = DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
  upstream?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError('refreshTimeoutMs must be a positive finite number');
  }

  const controller = new AbortController();
  const onUpstreamAbort = () => {
    controller.abort(
      upstream?.reason ?? new DOMException('OAuth request aborted', 'AbortError'),
    );
  };

  if (upstream) {
    if (upstream.aborted) {
      onUpstreamAbort();
    } else {
      upstream.addEventListener('abort', onUpstreamAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(`OAuth request timed out after ${timeoutMs}ms`, 'TimeoutError'),
    );
  }, timeoutMs);

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (upstream) {
        upstream.removeEventListener('abort', onUpstreamAbort);
      }
    },
  };
}
