import {
  createOAuthTimeoutSignal,
  DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
  type ServerFetch,
} from '../shared/oauth-common.js';
import type { OAuthLifecycleDeps } from '../shared/oauth-lifecycle.js';
import { parseRetryAfterMs } from '../shared/retry-after.js';
import { classifyPelotonError, classifyPelotonHttpError, PelotonSyncError } from './errors.js';

export const DEFAULT_PELOTON_ACCESS_TTL_SEC = 48 * 60 * 60;
const PELOTON_USER_ID_CLAIM = 'http://onepeloton.com/user_id';

export interface PelotonJwtClaims {
  userId: string | null;
  expiresAt: string | null;
  expMs: number | null;
}

/**
 * Decodes JWT payload claims locally without verifying signature (upstream APIs verify auth).
 */
export function decodeJwtPayloadUnsafe(token: string): PelotonJwtClaims {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return { userId: null, expiresAt: null, expMs: null };
  }
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(json) as Record<string, unknown>;
    const rawUserId = payload[PELOTON_USER_ID_CLAIM];
    const userId = typeof rawUserId === 'string' && rawUserId.trim() ? rawUserId.trim() : null;
    const rawExp = payload.exp;
    const expMs =
      typeof rawExp === 'number' && Number.isFinite(rawExp) && rawExp > 0 ? rawExp * 1000 : null;
    return {
      userId,
      expiresAt: expMs !== null ? new Date(expMs).toISOString() : null,
      expMs,
    };
  } catch {
    return { userId: null, expiresAt: null, expMs: null };
  }
}

export function readOptionalNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function resolveAccessExpiresAt(
  accessToken: string,
  rawExpiresIn: unknown,
  nowMs: number,
): string {
  const expiresInSec =
    typeof rawExpiresIn === 'number' && Number.isFinite(rawExpiresIn) && rawExpiresIn > 0
      ? rawExpiresIn
      : DEFAULT_PELOTON_ACCESS_TTL_SEC;
  return (
    decodeJwtPayloadUnsafe(accessToken).expiresAt ??
    new Date(nowMs + expiresInSec * 1000).toISOString()
  );
}

export async function postPelotonJsonToken(
  tokenUrl: string,
  body: Record<string, string>,
  phase: 'password-login' | 'token-verify',
  deps?: OAuthLifecycleDeps,
): Promise<Record<string, unknown> | null> {
  const fetchFn = deps?.fetchFn ?? fetch;
  const nowMs = deps?.now ? deps.now().getTime() : Date.now();
  const { signal, cleanup } = createOAuthTimeoutSignal(
    deps?.refreshTimeoutMs ?? DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
    deps?.signal,
  );
  try {
    let response: Response;
    try {
      response = await fetchFn(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw classifyPelotonError(err);
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw classifyPelotonHttpError(response.status, errorText, {
        phase,
        retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after'), nowMs),
      });
    }

    return (await response.json().catch(() => null)) as Record<string, unknown> | null;
  } finally {
    cleanup();
  }
}

export async function verifyPelotonMe(
  apiBaseUrl: string,
  accessToken: string,
  deps?: { fetchFn?: ServerFetch; now?: () => Date; timeoutMs?: number; signal?: AbortSignal },
): Promise<string> {
  const fetchFn = deps?.fetchFn ?? fetch;
  const { signal, cleanup } = createOAuthTimeoutSignal(
    deps?.timeoutMs ?? DEFAULT_OAUTH_REFRESH_TIMEOUT_MS,
    deps?.signal,
  );
  try {
    let response: Response;
    try {
      response = await fetchFn(`${apiBaseUrl}/api/me`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          'Peloton-Platform': 'web',
        },
        signal,
      });
    } catch (err) {
      throw classifyPelotonError(err);
    }

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      const nowMs = deps?.now ? deps.now().getTime() : Date.now();
      throw classifyPelotonHttpError(response.status, bodyText, {
        phase: 'token-verify',
        retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after'), nowMs),
      });
    }

    const payload = (await response.json().catch(() => null)) as { id?: unknown } | null;
    if (!payload || typeof payload.id !== 'string' || !payload.id.trim()) {
      throw new PelotonSyncError({
        code: 'upstream_error',
        userMessage: 'Peloton profile verification returned an unexpected response.',
        message: 'Peloton /api/me response missing user id',
        retryable: false,
        requiresReconnect: false,
      });
    }
    return payload.id.trim();
  } finally {
    cleanup();
  }
}
