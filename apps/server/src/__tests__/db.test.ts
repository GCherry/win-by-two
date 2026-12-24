import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import {
  deleteOAuthToken,
  getOAuthToken,
  upsertOAuthToken,
  withTokenRefreshLock,
} from '../db/oauth.js';
import { workouts, workoutSets } from '../db/schema.js';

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

      const tables = handle.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle_%' ORDER BY name",
        )
        .all() as Array<{ name: string }>;

      expect(tables.map((t) => t.name)).toEqual([
        'activities',
        'app_settings',
        'body_measurements',
        'conversation_messages',
        'conversations',
        'daily_health_metrics',
        'dedup_overrides',
        'llm_settings',
        'muscle_balance_snapshots',
        'oauth_tokens',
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
    const order: string[] = [];
    await Promise.all([
      withTokenRefreshLock('fitbod', async () => {
        order.push('start-1');
        await new Promise((r) => setTimeout(r, 20));
        order.push('end-1');
      }),
      withTokenRefreshLock('fitbod', async () => {
        order.push('start-2');
        order.push('end-2');
      }),
    ]);

    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });
});
