import { eq } from 'drizzle-orm';
import type { SyncStateSource } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { syncState } from '../db/schema.js';

export interface SyncStatePatch {
  status: string;
  syncCursor?: string | null;
  lastSyncedAt?: string | null;
  lastAttemptAt?: string | null;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  updatedAt: string;
}

export function recordSyncState(
  db: Wb2Database,
  source: SyncStateSource,
  patch: SyncStatePatch,
): void {
  const existing = db
    .select()
    .from(syncState)
    .where(eq(syncState.source, source))
    .get();

  db.insert(syncState)
    .values({
      source,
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

export function createDbSingleFlight<T>(): (db: Wb2Database, run: () => Promise<T>) => Promise<T> {
  const activeRuns = new WeakMap<Wb2Database, Promise<T>>();

  return (db: Wb2Database, run: () => Promise<T>): Promise<T> => {
    const existing = activeRuns.get(db);
    if (existing) {
      return existing;
    }

    let rawPromise: Promise<T>;
    try {
      rawPromise = Promise.resolve(run());
    } catch (err) {
      return Promise.reject(err);
    }

    const tracked = rawPromise.finally(() => {
      if (activeRuns.get(db) === tracked) {
        activeRuns.delete(db);
      }
    });
    activeRuns.set(db, tracked);
    return tracked;
  };
}
