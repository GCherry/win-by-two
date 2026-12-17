import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { isRefreshTokenExpired } from '@wb2/core/domain';
import type { SyncSourceStatus } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  deleteOAuthToken,
  getOAuthToken,
  upsertOAuthToken,
  withTokenRefreshLock,
  type OAuthTokenRecord,
} from '../db/oauth.js';
import { syncState } from '../db/schema.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import { GOOGLE_HEALTH_SCOPES, type GoogleOAuthConfig } from './config.js';
import {
  classifyGoogleError,
  classifyGoogleHttpError,
  createTokenExpiredError,
  GoogleSyncError,
} from './errors.js';

export type ServerFetch = typeof fetch;

export interface GoogleOAuthDeps {
  fetchFn?: ServerFetch;
  now?: () => Date;
}

interface PendingAuthEntry {
  codeVerifier: string;
  redirectUri: string;
  returnPath: string;
  expiresAtMs: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_REFRESH_BUFFER_MS = 60 * 1000;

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

export function buildGoogleAuthUrl(
  config: GoogleOAuthConfig,
  stateStore: PendingOAuthStateStore,
  options?: {
    redirectUri?: string;
    returnPath?: string;
    nowMs?: number;
  },
): { url: string; state: string } {
  const redirectUri = options?.redirectUri ?? config.redirectUri;
  const returnPath = sanitizeReturnPath(options?.returnPath);
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = stateStore.create(
    { codeVerifier, redirectUri, returnPath },
    options?.nowMs ?? Date.now(),
  );

  const authUrl = new URL(config.authUri);
  authUrl.searchParams.set('client_id', config.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GOOGLE_HEALTH_SCOPES.join(' '));
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return { url: authUrl.toString(), state };
}

interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  scope?: string;
  token_type?: string;
}

export function recordGoogleSyncState(
  db: Wb2Database,
  patch: {
    status: string;
    syncCursor?: string | null;
    lastSyncedAt?: string | null;
    lastAttemptAt?: string | null;
    lastErrorCode?: string | null;
    lastErrorMessage?: string | null;
    updatedAt: string;
  },
): void {
  const existing = db
    .select()
    .from(syncState)
    .where(eq(syncState.source, 'google-health'))
    .get();

  db.insert(syncState)
    .values({
      source: 'google-health',
      status: patch.status,
      syncCursor: patch.syncCursor !== undefined ? patch.syncCursor : (existing?.syncCursor ?? null),
      lastSyncedAt:
        patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : (existing?.lastSyncedAt ?? null),
      lastAttemptAt:
        patch.lastAttemptAt !== undefined ? patch.lastAttemptAt : (existing?.lastAttemptAt ?? null),
      lastErrorCode:
        patch.lastErrorCode !== undefined ? patch.lastErrorCode : (existing?.lastErrorCode ?? null),
      lastErrorMessage:
        patch.lastErrorMessage !== undefined
          ? patch.lastErrorMessage
          : (existing?.lastErrorMessage ?? null),
      updatedAt: patch.updatedAt,
    })
    .onConflictDoUpdate({
      target: syncState.source,
      set: {
        status: patch.status,
        ...(patch.syncCursor !== undefined ? { syncCursor: patch.syncCursor } : {}),
        ...(patch.lastSyncedAt !== undefined ? { lastSyncedAt: patch.lastSyncedAt } : {}),
        ...(patch.lastAttemptAt !== undefined ? { lastAttemptAt: patch.lastAttemptAt } : {}),
        ...(patch.lastErrorCode !== undefined ? { lastErrorCode: patch.lastErrorCode } : {}),
        ...(patch.lastErrorMessage !== undefined
          ? { lastErrorMessage: patch.lastErrorMessage }
          : {}),
        updatedAt: patch.updatedAt,
      },
    })
    .run();
}

export async function exchangeGoogleAuthCode(
  db: Wb2Database,
  config: GoogleOAuthConfig,
  params: { code: string; state: string },
  stateStore: PendingOAuthStateStore,
  deps?: GoogleOAuthDeps,
): Promise<{ token: OAuthTokenRecord; returnPath: string }> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const pending = stateStore.consume(params.state, nowMs);
  if (!pending) {
    throw new GoogleSyncError({
      code: 'auth_revoked',
      userMessage: 'Invalid or expired OAuth state — please try connecting again',
      retryable: false,
      requiresReconnect: true,
    });
  }

  const fetchFn = deps?.fetchFn ?? fetch;
  const body = new URLSearchParams({
    code: params.code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: pending.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: pending.codeVerifier,
  });

  let response: Response;
  try {
    response = await fetchFn(config.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (err) {
    throw classifyGoogleError(err);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw classifyGoogleHttpError(response.status, errorText);
  }

  const payload = (await response.json()) as GoogleTokenResponse;
  if (!payload.access_token) {
    throw new GoogleSyncError({
      code: 'upstream_error',
      userMessage: 'Google OAuth response did not include an access token',
      retryable: false,
      requiresReconnect: true,
    });
  }

  const expiresAt =
    typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in)
      ? new Date(nowMs + payload.expires_in * 1000).toISOString()
      : null;

  const refreshTokenExpiresAt =
    typeof payload.refresh_token_expires_in === 'number' &&
    Number.isFinite(payload.refresh_token_expires_in)
      ? new Date(nowMs + payload.refresh_token_expires_in * 1000).toISOString()
      : null;

  const token = upsertOAuthToken(db, {
    source: 'google-health',
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    tokenType: payload.token_type ?? 'Bearer',
    scope: payload.scope ?? GOOGLE_HEALTH_SCOPES.join(' '),
    expiresAt,
    refreshTokenExpiresAt,
  });

  recordGoogleSyncState(db, {
    status: 'connected',
    lastAttemptAt: nowIso,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });

  return { token, returnPath: pending.returnPath };
}

export async function getValidGoogleAccessToken(
  db: Wb2Database,
  config: GoogleOAuthConfig,
  deps?: GoogleOAuthDeps,
): Promise<string> {
  return withTokenRefreshLock('google-health', async () => {
    const nowDate = deps?.now ? deps.now() : new Date();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();

    const token = getOAuthToken(db, 'google-health');
    if (!token) {
      const err = createTokenExpiredError();
      recordGoogleSyncState(db, {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: err.code,
        lastErrorMessage: err.userMessage,
        updatedAt: nowIso,
      });
      throw err;
    }

    if (isRefreshTokenExpired(token.refreshTokenExpiresAt, nowMs)) {
      const err = createTokenExpiredError();
      recordGoogleSyncState(db, {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: err.code,
        lastErrorMessage: err.userMessage,
        updatedAt: nowIso,
      });
      throw err;
    }

    const accessExpiresMs = token.expiresAt ? Date.parse(token.expiresAt) : Number.NaN;
    if (
      Number.isFinite(accessExpiresMs) &&
      accessExpiresMs - nowMs > ACCESS_TOKEN_REFRESH_BUFFER_MS
    ) {
      return token.accessToken;
    }

    if (!token.refreshToken) {
      const err = createTokenExpiredError();
      recordGoogleSyncState(db, {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: err.code,
        lastErrorMessage: err.userMessage,
        updatedAt: nowIso,
      });
      throw err;
    }

    const fetchFn = deps?.fetchFn ?? fetch;
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: token.refreshToken,
      grant_type: 'refresh_token',
    });

    let response: Response;
    try {
      response = await fetchFn(config.tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch (err) {
      const classified = classifyGoogleError(err);
      recordGoogleSyncState(db, {
        status: 'error',
        lastAttemptAt: nowIso,
        lastErrorCode: classified.code,
        lastErrorMessage: classified.userMessage,
        updatedAt: nowIso,
      });
      throw classified;
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const classified = classifyGoogleHttpError(response.status, errorText);
      recordGoogleSyncState(db, {
        status: classified.requiresReconnect ? 'needs-reconnect' : 'error',
        lastAttemptAt: nowIso,
        lastErrorCode: classified.code,
        lastErrorMessage: classified.userMessage,
        updatedAt: nowIso,
      });
      throw classified;
    }

    const payload = (await response.json()) as GoogleTokenResponse;
    const expiresAt =
      typeof payload.expires_in === 'number' && Number.isFinite(payload.expires_in)
        ? new Date(nowMs + payload.expires_in * 1000).toISOString()
        : token.expiresAt;
    const refreshTokenExpiresAt =
      typeof payload.refresh_token_expires_in === 'number' &&
      Number.isFinite(payload.refresh_token_expires_in)
        ? new Date(nowMs + payload.refresh_token_expires_in * 1000).toISOString()
        : token.refreshTokenExpiresAt;

    const updated = upsertOAuthToken(db, {
      source: 'google-health',
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? token.refreshToken,
      tokenType: payload.token_type ?? token.tokenType,
      scope: payload.scope ?? token.scope,
      expiresAt,
      refreshTokenExpiresAt,
    });

    return updated.accessToken;
  });
}

export async function disconnectGoogleHealth(
  db: Wb2Database,
  config: GoogleOAuthConfig | null,
  deps?: GoogleOAuthDeps,
): Promise<SyncSourceStatus> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const existingToken = getOAuthToken(db, 'google-health');

  if (existingToken && config) {
    const tokenToRevoke = existingToken.refreshToken ?? existingToken.accessToken;
    const fetchFn = deps?.fetchFn ?? fetch;
    try {
      await fetchFn(config.revokeUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tokenToRevoke }).toString(),
      });
    } catch {
      // Best-effort revoke; always proceed with local disconnect cleanup.
    }
  }

  deleteOAuthToken(db, 'google-health');
  recordGoogleSyncState(db, {
    status: 'disconnected',
    syncCursor: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });

  const statuses = getSyncSourceStatuses(db, {
    nowMs: nowDate.getTime(),
    googleOAuthConfigured: config !== null,
  });
  return statuses.find((s) => s.source === 'google-health')!;
}
