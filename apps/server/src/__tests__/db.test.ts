import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../db/client.js';
import {
  deleteOAuthToken,
  getOAuthToken,
  OAuthRefreshLockTimeoutError,
  upsertOAuthToken,
  withTokenRefreshLock,
} from '../db/oauth.js';
import { oauthRefreshLocks, workouts, workoutSets } from '../db/schema.js';

const BASE_NOW_MS = Date.parse('2026-12-20T12:30:00.000Z');

const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-db-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'nested', 'wb2.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('SQLite DB initialization & migrations', () => {
  it('creates parent directory, enables WAL mode and foreign keys, and applies all tables', () => {
    const dbPath = makeTempDbPath();
    const handle = createDb(dbPath);
    try {
      expect(fs.existsSync(dbPath)).toBe(true);
      const journalMode = handle.sqlite.pragma('journal_mode', { simple: true });
      expect(String(journalMode).toLowerCase()).toBe('wal');

      const fk = handle.sqlite.pragma('foreign_keys', { simple: true });
      expect(fk).toBe(1);

      const busyTimeout = handle.sqlite.pragma('busy_timeout', { simple: true });
      expect(busyTimeout).toBe(5000);

      const tables = handle.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle_%' ORDER BY name",
        )
        .all() as Array<{ name: string }>;

      expect(tables.map((t) => t.name)).toEqual([
        'activities',
        'app_settings',
        'backup_settings',
        'body_measurements',
        'conversation_messages',
        'conversations',
        'daily_health_metrics',
        'dedup_overrides',
        'llm_settings',
        'muscle_balance_snapshots',
        'oauth_refresh_locks',
        'oauth_tokens',
        'peloton_workouts',
        'personal_records',
        'sleep_sessions',
        'strength_score_snapshots',
        'sync_state',
        'workout_sets',
        'workouts',
      ]);
    } finally {
      handle.close();
    }
  });

  it('enforces foreign keys and cascades workout_sets on workout delete', () => {
    const handle = createDb(makeTempDbPath());
    try {
      const now = '2026-12-20T12:30:00.000Z';
      handle.db
        .insert(workouts)
        .values({
          id: 'w-1',
          externalId: 'fb-1',
          startedAt: now,
          endedAt: now,
          durationSec: 2700,
          totalVolumeKg: 4200,
          muscleGroupsJson: JSON.stringify(['chest', 'triceps']),
          rawJson: JSON.stringify({ id: 'fb-1' }),
          createdAt: now,
          updatedAt: now,
        })
        .run();

      handle.db
        .insert(workoutSets)
        .values({
          id: 's-1',
          workoutId: 'w-1',
          exerciseName: 'Bench Press',
          setOrder: 1,
          reps: 8,
          weightKg: 80,
          rawJson: JSON.stringify({ reps: 8, weightKg: 80 }),
        })
        .run();

      expect(handle.db.select().from(workoutSets).all()).toHaveLength(1);
      handle.db.delete(workouts).run();
      expect(handle.db.select().from(workoutSets).all()).toHaveLength(0);
    } finally {
      handle.close();
    }
  });
});

describe('Atomic OAuth token storage', () => {
  it('upserts, updates rotating refresh tokens atomically, and deletes tokens', () => {
    const handle = createDb(makeTempDbPath());
    try {
      const first = upsertOAuthToken(handle.db, {
        source: 'fitbod',
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        expiresAt: '2026-12-16T01:00:00.000Z',
        refreshTokenExpiresAt: '2026-12-23T00:00:00.000Z',
      });
      expect(first.accessToken).toBe('acc-1');
      expect(first.refreshToken).toBe('ref-1');

      const rotated = upsertOAuthToken(handle.db, {
        source: 'fitbod',
        accessToken: 'acc-2',
        refreshToken: 'ref-2',
        expiresAt: '2026-12-16T01:05:00.000Z',
        refreshTokenExpiresAt: '2026-12-23T00:05:00.000Z',
      });
      expect(rotated.accessToken).toBe('acc-2');
      expect(rotated.refreshToken).toBe('ref-2');
      expect(getOAuthToken(handle.db, 'fitbod')?.accessToken).toBe('acc-2');

      deleteOAuthToken(handle.db, 'fitbod');
      expect(getOAuthToken(handle.db, 'fitbod')).toBeNull();
    } finally {
      handle.close();
    }
  });

  it('serializes concurrent refresh lock callers per source', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      const order: string[] = [];
      await Promise.all([
        withTokenRefreshLock(
          handle.db,
          'fitbod',
          async () => {
            order.push('start-1');
            await new Promise((r) => setTimeout(r, 20));
            order.push('end-1');
          },
          { now: () => new Date(BASE_NOW_MS) },
        ),
        withTokenRefreshLock(
          handle.db,
          'fitbod',
          async () => {
            order.push('start-2');
            order.push('end-2');
          },
          { now: () => new Date(BASE_NOW_MS) },
        ),
      ]);

      expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
      expect(handle.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      handle.close();
    }
  });

  it('stores and locks google-drive tokens independently from fitbod and google-health', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      upsertOAuthToken(handle.db, {
        source: 'google-health',
        accessToken: 'health-acc',
        refreshToken: 'health-ref',
      });
      upsertOAuthToken(handle.db, {
        source: 'google-drive',
        accessToken: 'drive-acc',
        refreshToken: 'drive-ref',
        scope: 'https://www.googleapis.com/auth/drive.file',
      });

      expect(getOAuthToken(handle.db, 'google-health')?.accessToken).toBe('health-acc');
      expect(getOAuthToken(handle.db, 'google-drive')?.accessToken).toBe('drive-acc');

      const order: string[] = [];
      await Promise.all([
        withTokenRefreshLock(
          handle.db,
          'google-drive',
          async () => {
            order.push('drive-start-1');
            await new Promise((r) => setTimeout(r, 15));
            order.push('drive-end-1');
          },
          { now: () => new Date(BASE_NOW_MS) },
        ),
        withTokenRefreshLock(
          handle.db,
          'google-drive',
          async () => {
            order.push('drive-start-2');
            order.push('drive-end-2');
          },
          { now: () => new Date(BASE_NOW_MS) },
        ),
      ]);
      expect(order).toEqual(['drive-start-1', 'drive-end-1', 'drive-start-2', 'drive-end-2']);

      deleteOAuthToken(handle.db, 'google-drive');
      expect(getOAuthToken(handle.db, 'google-drive')).toBeNull();
      expect(getOAuthToken(handle.db, 'google-health')?.accessToken).toBe('health-acc');
    } finally {
      handle.close();
    }
  });

  it('rejects non-positive or non-finite lock options fail-closed', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      const invalidValues = [0, -1, Number.NaN, Number.POSITIVE_INFINITY];
      for (const bad of invalidValues) {
        await expect(
          withTokenRefreshLock(handle.db, 'fitbod', async () => 'ok', { leaseTtlMs: bad }),
        ).rejects.toThrow(RangeError);
        await expect(
          withTokenRefreshLock(handle.db, 'fitbod', async () => 'ok', { waitTimeoutMs: bad }),
        ).rejects.toThrow(RangeError);
        await expect(
          withTokenRefreshLock(handle.db, 'fitbod', async () => 'ok', { pollIntervalMs: bad }),
        ).rejects.toThrow(RangeError);
      }

      // Small valid positive bounds work cleanly
      const result = await withTokenRefreshLock(handle.db, 'fitbod', async () => 'ok', {
        leaseTtlMs: 1,
        waitTimeoutMs: 1,
        pollIntervalMs: 1,
        now: () => new Date(BASE_NOW_MS),
        sleep: async () => undefined,
      });
      expect(result).toBe('ok');
    } finally {
      handle.close();
    }
  });

  it('serializes lock acquisition across two separate DB handles on the same SQLite file', async () => {
    const dbPath = makeTempDbPath();
    const handleA = createDb(dbPath);
    const handleB = createDb(dbPath);
    try {
      const events: string[] = [];
      let releaseA!: () => void;
      const aHeld = new Promise<void>((resolve) => {
        releaseA = resolve;
      });
      let aEntered!: () => void;
      const aReady = new Promise<void>((resolve) => {
        aEntered = resolve;
      });

      const taskA = withTokenRefreshLock(
        handleA.db,
        'fitbod',
        async () => {
          events.push('A-enter');
          aEntered();
          await aHeld;
          events.push('A-exit');
        },
        { now: () => new Date(BASE_NOW_MS), pollIntervalMs: 10, waitTimeoutMs: 1000 },
      );

      await aReady;

      const taskB = withTokenRefreshLock(
        handleB.db,
        'fitbod',
        async () => {
          events.push('B-enter');
          events.push('B-exit');
        },
        { now: () => new Date(BASE_NOW_MS), pollIntervalMs: 10, waitTimeoutMs: 1000 },
      );

      // Give B several polling cycles while A holds the lease
      await new Promise((r) => setTimeout(r, 35));
      expect(events).toEqual(['A-enter']);

      releaseA();
      await Promise.all([taskA, taskB]);
      expect(events).toEqual(['A-enter', 'A-exit', 'B-enter', 'B-exit']);
      expect(handleA.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      handleA.close();
      handleB.close();
    }
  });

  it('steals expired stale leases automatically once clock reaches expiresAtMs', async () => {
    const dbPath = makeTempDbPath();
    const handle = createDb(dbPath);
    try {
      let currentMs = BASE_NOW_MS;
      handle.db
        .insert(oauthRefreshLocks)
        .values({
          source: 'fitbod',
          ownerId: 'crashed-process',
          acquiredAtMs: BASE_NOW_MS - 10_000,
          expiresAtMs: BASE_NOW_MS + 100,
        })
        .run();

      const value = await withTokenRefreshLock(
        handle.db,
        'fitbod',
        async () => {
          const row = handle.db
            .select()
            .from(oauthRefreshLocks)
            .where(eq(oauthRefreshLocks.source, 'fitbod'))
            .get();
          expect(row?.ownerId).not.toBe('crashed-process');
          return 'recovered';
        },
        {
          leaseTtlMs: 500,
          waitTimeoutMs: 1000,
          pollIntervalMs: 50,
          now: () => new Date(currentMs),
          sleep: async (ms) => {
            currentMs += ms;
          },
        },
      );

      expect(value).toBe('recovered');
      expect(handle.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      handle.close();
    }
  });

  it('prevents an expired lease holder from deleting a successor owner row on release', async () => {
    const dbPath = makeTempDbPath();
    const handleA = createDb(dbPath);
    const handleB = createDb(dbPath);
    try {
      let clockA = BASE_NOW_MS;
      let releaseA!: () => void;
      const aHold = new Promise<void>((resolve) => {
        releaseA = resolve;
      });
      let aEntered!: () => void;
      const aReady = new Promise<void>((resolve) => {
        aEntered = resolve;
      });

      const taskA = withTokenRefreshLock(
        handleA.db,
        'fitbod',
        async () => {
          aEntered();
          await aHold;
        },
        { leaseTtlMs: 100, waitTimeoutMs: 500, pollIntervalMs: 20, now: () => new Date(clockA) },
      );

      await aReady;

      // Advance time past A's TTL so B steals the lease while A is still stalled.
      const clockB = BASE_NOW_MS + 150;
      let releaseB!: () => void;
      const bHold = new Promise<void>((resolve) => {
        releaseB = resolve;
      });
      let bEntered!: () => void;
      const bReady = new Promise<void>((resolve) => {
        bEntered = resolve;
      });

      const taskB = withTokenRefreshLock(
        handleB.db,
        'fitbod',
        async () => {
          bEntered();
          await bHold;
        },
        { leaseTtlMs: 500, waitTimeoutMs: 500, pollIntervalMs: 20, now: () => new Date(clockB) },
      );

      await bReady;
      const activeOwnerRow = handleB.db
        .select()
        .from(oauthRefreshLocks)
        .where(eq(oauthRefreshLocks.source, 'fitbod'))
        .get();
      expect(activeOwnerRow).toBeDefined();

      // A wakes up and releases inside finally; B's lease row must remain intact.
      clockA = clockB;
      releaseA();
      await taskA;

      const rowAfterA = handleB.db
        .select()
        .from(oauthRefreshLocks)
        .where(eq(oauthRefreshLocks.source, 'fitbod'))
        .get();
      expect(rowAfterA?.ownerId).toBe(activeOwnerRow?.ownerId);

      releaseB();
      await taskB;
      expect(handleB.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      handleA.close();
      handleB.close();
    }
  });

  it('releases the lease when callback throws and times out fail-closed under a frozen clock', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      await expect(
        withTokenRefreshLock(
          handle.db,
          'google-health',
          async () => {
            throw new Error('boom');
          },
          { now: () => new Date(BASE_NOW_MS) },
        ),
      ).rejects.toThrow('boom');
      expect(handle.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);

      handle.db
        .insert(oauthRefreshLocks)
        .values({
          source: 'google-health',
          ownerId: 'active-other-process',
          acquiredAtMs: BASE_NOW_MS,
          expiresAtMs: BASE_NOW_MS + 30_000,
        })
        .run();

      const slept: number[] = [];
      let invoked = false;
      await expect(
        withTokenRefreshLock(
          handle.db,
          'google-health',
          async () => {
            invoked = true;
          },
          {
            leaseTtlMs: 30_000,
            waitTimeoutMs: 120,
            pollIntervalMs: 50,
            now: () => new Date(BASE_NOW_MS),
            sleep: async (ms) => {
              slept.push(ms);
            },
          },
        ),
      ).rejects.toBeInstanceOf(OAuthRefreshLockTimeoutError);

      expect(invoked).toBe(false);
      expect(slept).toEqual([50, 50, 20]);
    } finally {
      handle.close();
    }
  });

  it('retries transient SQLITE_BUSY contention errors until the lease is acquired', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      const originalInsert = handle.db.insert.bind(handle.db);
      let failOnce = true;
      const insertSpy = vi.spyOn(handle.db, 'insert').mockImplementation(((table: never) => {
        if (failOnce) {
          failOnce = false;
          throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
        }
        return originalInsert(table);
      }) as typeof handle.db.insert);

      const slept: number[] = [];
      const result = await withTokenRefreshLock(handle.db, 'fitbod', async () => 'acquired', {
        waitTimeoutMs: 200,
        pollIntervalMs: 25,
        now: () => new Date(BASE_NOW_MS),
        sleep: async (ms) => {
          slept.push(ms);
        },
      });

      expect(result).toBe('acquired');
      expect(slept).toEqual([25]);
      expect(insertSpy).toHaveBeenCalledTimes(2);
      expect(handle.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      vi.restoreAllMocks();
      handle.close();
    }
  });
});
