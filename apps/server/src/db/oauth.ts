import { randomUUID } from 'node:crypto';
import { and, eq, lte } from 'drizzle-orm';
import type { OAuthTokenSource } from '@wb2/core/types';
import { defaultSleep } from '../shared/sleep.js';
import type { Wb2Database } from './client.js';
import { oauthRefreshLocks, oauthTokens } from './schema.js';

export const DEFAULT_OAUTH_REFRESH_LEASE_TTL_MS = 30_000;
export const DEFAULT_OAUTH_REFRESH_WAIT_TIMEOUT_MS = 35_000;
export const DEFAULT_OAUTH_REFRESH_POLL_INTERVAL_MS = 50;

export interface TokenRefreshLockOptions {
  leaseTtlMs?: number;
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export class OAuthRefreshLockTimeoutError extends Error {
  readonly source: OAuthTokenSource;
  readonly waitTimeoutMs: number;

  constructor(source: OAuthTokenSource, waitTimeoutMs: number) {
    super(`Timed out waiting for ${source} OAuth refresh lock after ${waitTimeoutMs}ms`);
    this.name = 'OAuthRefreshLockTimeoutError';
    this.source = source;
    this.waitTimeoutMs = waitTimeoutMs;
  }
}

export interface OAuthTokenRecord {
  source: OAuthTokenSource;
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  scope: string | null;
  expiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  updatedAt: string;
}

export interface UpsertOAuthTokenInput {
  source: OAuthTokenSource;
  accessToken: string;
  refreshToken?: string | null;
  tokenType?: string;
  scope?: string | null;
  expiresAt?: string | null;
  refreshTokenExpiresAt?: string | null;
}

const refreshQueuesByDb = new WeakMap<Wb2Database, Map<OAuthTokenSource, Promise<unknown>>>();

export function getOAuthToken(
  db: Wb2Database,
  source: OAuthTokenSource,
): OAuthTokenRecord | null {
  const row = db
    .select()
    .from(oauthTokens)
    .where(eq(oauthTokens.source, source))
    .get();

  if (!row) {
    return null;
  }

  return {
    source: row.source as OAuthTokenSource,
    accessToken: row.accessToken,
    refreshToken: row.refreshToken,
    tokenType: row.tokenType,
    scope: row.scope,
    expiresAt: row.expiresAt,
    refreshTokenExpiresAt: row.refreshTokenExpiresAt,
    updatedAt: row.updatedAt,
  };
}

export function upsertOAuthToken(
  db: Wb2Database,
  input: UpsertOAuthTokenInput,
): OAuthTokenRecord {
  const now = new Date().toISOString();
  return db.transaction((tx) => {
    const updateSet: Partial<typeof oauthTokens.$inferInsert> = {
      accessToken: input.accessToken,
      tokenType: input.tokenType ?? 'Bearer',
      scope: input.scope ?? null,
      expiresAt: input.expiresAt ?? null,
      refreshTokenExpiresAt: input.refreshTokenExpiresAt ?? null,
      updatedAt: now,
    };
    if (input.refreshToken !== undefined) {
      updateSet.refreshToken = input.refreshToken;
    }

    tx.insert(oauthTokens)
      .values({
        source: input.source,
        accessToken: input.accessToken,
        refreshToken: input.refreshToken ?? null,
        tokenType: input.tokenType ?? 'Bearer',
        scope: input.scope ?? null,
        expiresAt: input.expiresAt ?? null,
        refreshTokenExpiresAt: input.refreshTokenExpiresAt ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: oauthTokens.source,
        set: updateSet,
      })
      .run();

    const updated = tx
      .select()
      .from(oauthTokens)
      .where(eq(oauthTokens.source, input.source))
      .get();

    if (!updated) {
      throw new Error(`Failed to persist OAuth token for ${input.source}`);
    }

    return {
      source: updated.source as OAuthTokenSource,
      accessToken: updated.accessToken,
      refreshToken: updated.refreshToken,
      tokenType: updated.tokenType,
      scope: updated.scope,
      expiresAt: updated.expiresAt,
      refreshTokenExpiresAt: updated.refreshTokenExpiresAt,
      updatedAt: updated.updatedAt,
    };
  });
}

export function deleteOAuthToken(db: Wb2Database, source: OAuthTokenSource): void {
  db.delete(oauthTokens).where(eq(oauthTokens.source, source)).run();
}

function assertPositiveFiniteMs(value: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
  return value;
}

function isSqliteBusyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  return (
    typeof code === 'string' &&
    (code === 'SQLITE_BUSY' ||
      code === 'SQLITE_LOCKED' ||
      code.startsWith('SQLITE_BUSY_') ||
      code.startsWith('SQLITE_LOCKED_'))
  );
}

function tryAcquireRefreshLease(
  db: Wb2Database,
  source: OAuthTokenSource,
  ownerId: string,
  nowMs: number,
  leaseTtlMs: number,
): boolean {
  try {
    const rows = db
      .insert(oauthRefreshLocks)
      .values({
        source,
        ownerId,
        acquiredAtMs: nowMs,
        expiresAtMs: nowMs + leaseTtlMs,
      })
      .onConflictDoUpdate({
        target: oauthRefreshLocks.source,
        set: {
          ownerId,
          acquiredAtMs: nowMs,
          expiresAtMs: nowMs + leaseTtlMs,
        },
        // Only steal an existing lease atomically once its TTL has elapsed.
        setWhere: lte(oauthRefreshLocks.expiresAtMs, nowMs),
      })
      .returning({ ownerId: oauthRefreshLocks.ownerId })
      .all();

    return rows.length === 1 && rows[0]?.ownerId === ownerId;
  } catch (err) {
    if (isSqliteBusyError(err)) {
      return false;
    }
    throw err;
  }
}

function releaseRefreshLease(db: Wb2Database, source: OAuthTokenSource, ownerId: string): void {
  try {
    db.delete(oauthRefreshLocks)
      .where(and(eq(oauthRefreshLocks.source, source), eq(oauthRefreshLocks.ownerId, ownerId)))
      .run();
  } catch {
    // Release errors (e.g. handle already closed or transient SQLITE_BUSY) must not mask fn();
    // lease TTL guarantees automatic recovery by the next contender.
  }
}

async function acquireRefreshLease(
  db: Wb2Database,
  source: OAuthTokenSource,
  ownerId: string,
  options: {
    leaseTtlMs: number;
    waitTimeoutMs: number;
    pollIntervalMs: number;
    now: () => Date;
    sleep: (ms: number) => Promise<void>;
  },
): Promise<void> {
  const startMs = options.now().getTime();
  let sleptMs = 0;

  while (true) {
    const attemptMs = options.now().getTime();
    if (tryAcquireRefreshLease(db, source, ownerId, attemptMs, options.leaseTtlMs)) {
      return;
    }

    // Track sleptMs alongside clock delta so tests with frozen clocks still terminate fail-closed.
    const elapsedMs = Math.max(attemptMs - startMs, sleptMs);
    if (elapsedMs >= options.waitTimeoutMs) {
      throw new OAuthRefreshLockTimeoutError(source, options.waitTimeoutMs);
    }

    const delayMs = Math.min(options.pollIntervalMs, Math.max(1, options.waitTimeoutMs - elapsedMs));
    await options.sleep(delayMs);
    sleptMs += delayMs;
  }
}

export async function withTokenRefreshLock<T>(
  db: Wb2Database,
  source: OAuthTokenSource,
  fn: () => Promise<T>,
  options?: TokenRefreshLockOptions,
): Promise<T> {
  const leaseTtlMs = assertPositiveFiniteMs(
    options?.leaseTtlMs ?? DEFAULT_OAUTH_REFRESH_LEASE_TTL_MS,
    'leaseTtlMs',
  );
  const waitTimeoutMs = assertPositiveFiniteMs(
    options?.waitTimeoutMs ?? DEFAULT_OAUTH_REFRESH_WAIT_TIMEOUT_MS,
    'waitTimeoutMs',
  );
  const pollIntervalMs = assertPositiveFiniteMs(
    options?.pollIntervalMs ?? DEFAULT_OAUTH_REFRESH_POLL_INTERVAL_MS,
    'pollIntervalMs',
  );
  const now = options?.now ?? (() => new Date());
  const sleep = options?.sleep ?? defaultSleep;

  let perDbQueues = refreshQueuesByDb.get(db);
  if (!perDbQueues) {
    perDbQueues = new Map<OAuthTokenSource, Promise<unknown>>();
    refreshQueuesByDb.set(db, perDbQueues);
  }

  const previous = perDbQueues.get(source) ?? Promise.resolve();
  let releaseQueue!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  const chained = previous.then(() => current, () => current);
  perDbQueues.set(source, chained);

  await previous.catch(() => undefined);
  const ownerId = randomUUID();
  let leaseAcquired = false;
  try {
    await acquireRefreshLease(db, source, ownerId, {
      leaseTtlMs,
      waitTimeoutMs,
      pollIntervalMs,
      now,
      sleep,
    });
    leaseAcquired = true;
    return await fn();
  } finally {
    if (leaseAcquired) {
      releaseRefreshLease(db, source, ownerId);
    }
    releaseQueue();
    if (perDbQueues.get(source) === chained) {
      perDbQueues.delete(source);
      if (perDbQueues.size === 0) {
        refreshQueuesByDb.delete(db);
      }
    }
  }
}
