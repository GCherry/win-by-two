import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSettings, HealthResponse } from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb } from '../db/client.js';
import { syncState } from '../db/schema.js';

const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-settings-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'wb2.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Settings API round-trip & restart persistence', () => {
  it('initializes default settings on GET /api/settings and persists updates across server restarts', async () => {
    const dbPath = makeTempDbPath();

    // First server lifecycle
    const firstHandle = createDb(dbPath);
    try {
      const app1 = createApp({ dbHandle: firstHandle });
      const initialRes = await app1.request('/api/settings');
      expect(initialRes.status).toBe(200);
      const initial = (await initialRes.json()) as AppSettings;
      expect(initial.unitSystem).toBe('imperial');
      expect(initial.themePalette).toBe('mint-gold-black');
      expect(initial.themeMode).toBe('dark');
      expect(initial.targets).toEqual({
        workoutsPerWeek: 4,
        dailySteps: 10000,
        weeklyAzm: 150,
        sleepSec: 28800,
        weightKg: null,
        bodyFatPct: null,
        dailyCaloriesKcal: null,
      });

      const updateRes = await app1.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unitSystem: 'metric',
          themePalette: 'gold-black-white',
          themeMode: 'light',
          timeRange: '30D',
          targets: {
            workoutsPerWeek: 5,
            dailySteps: 12000,
            weeklyAzm: 200,
            sleepSec: 27000,
            weightKg: 78.5,
            bodyFatPct: 14.5,
            dailyCaloriesKcal: 2400,
          },
        }),
      });
      expect(updateRes.status).toBe(200);
      const updated = (await updateRes.json()) as AppSettings;
      expect(updated.unitSystem).toBe('metric');
      expect(updated.targets.weightKg).toBe(78.5);
    } finally {
      firstHandle.close();
    }

    // Second server lifecycle (simulated restart against same SQLite file)
    const secondHandle = createDb(dbPath);
    try {
      const app2 = createApp({ dbHandle: secondHandle });
      const persistedRes = await app2.request('/api/settings');
      expect(persistedRes.status).toBe(200);
      const persisted = (await persistedRes.json()) as AppSettings;
      expect(persisted.unitSystem).toBe('metric');
      expect(persisted.themePalette).toBe('gold-black-white');
      expect(persisted.themeMode).toBe('light');
      expect(persisted.timeRange).toBe('30D');
      expect(persisted.targets).toEqual({
        workoutsPerWeek: 5,
        dailySteps: 12000,
        weeklyAzm: 200,
        sleepSec: 27000,
        weightKg: 78.5,
        bodyFatPct: 14.5,
        dailyCaloriesKcal: 2400,
      });
    } finally {
      secondHandle.close();
    }
  });

  it('rejects invalid settings payloads with 400', async () => {
    const dbHandle = createDb(':memory:');
    try {
      const app = createApp({ dbHandle });
      const badUnit = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unitSystem: 'stone' }),
      });
      expect(badUnit.status).toBe(400);

      const badTarget = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targets: { dailySteps: -10 } }),
      });
      expect(badTarget.status).toBe(400);
    } finally {
      dbHandle.close();
    }
  });

  it('surfaces persisted sync_state rows in GET /api/health', async () => {
    const dbHandle = createDb(':memory:');
    try {
      const now = '2026-12-15T17:00:00.000Z';
      dbHandle.db
        .insert(syncState)
        .values({
          source: 'fitbod',
          status: 'connected',
          lastSyncedAt: now,
          updatedAt: now,
        })
        .run();

      const app = createApp({ dbHandle });
      const res = await app.request('/api/health');
      const body = (await res.json()) as HealthResponse;
      const fitbod = body.sources.find((s) => s.source === 'fitbod');
      expect(fitbod?.state).toBe('connected');
      expect(fitbod?.lastSyncedAt).toBe(now);
    } finally {
      dbHandle.close();
    }
  });
});
