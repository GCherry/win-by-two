import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncRunResult } from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { upsertOAuthToken } from '../db/oauth.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  sleepSessions,
  syncState,
} from '../db/schema.js';

const TEST_CONFIG = {
  clientId: 'test-client-id.apps.googleusercontent.com',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://127.0.0.1:8765/auth/google/callback',
  webAppUrl: 'http://127.0.0.1:5173',
};

function createGoogleHealthFixtures() {
  return {
    steps: {
      rollupDataPoints: [
        {
          startTime: { date: { year: 2026, month: 12, day: 14 } },
          steps: { countSum: 10450 },
        },
        {
          startTime: { date: { year: 2026, month: 12, day: 15 } },
          steps: { countSum: 8230 },
        },
      ],
    },
    'active-zone-minutes': {
      rollupDataPoints: [
        {
          startTime: { date: { year: 2026, month: 12, day: 14 } },
          activeZoneMinutes: { activeZoneMinutesSum: 38 },
        },
        {
          startTime: { date: { year: 2026, month: 12, day: 15 } },
          activeZoneMinutes: { activeZoneMinutesSum: 25 },
        },
      ],
    },
    'total-calories': {
      rollupDataPoints: [
        {
          startTime: { date: { year: 2026, month: 12, day: 14 } },
          totalCalories: { kcalSum: 2510 },
        },
      ],
    },
    sleep: {
      dataPoints: [
        {
          name: 'users/me/dataTypes/sleep/dataPoints/sleep-1',
          sleep: {
            interval: {
              startTime: '2026-12-14T23:00:00Z',
              endTime: '2026-12-15T07:00:00Z',
            },
            duration: '28800s',
            stagesSummary: {
              deepDuration: '5400s',
              lightDuration: '14400s',
              remDuration: '7200s',
              awakeDuration: '1800s',
            },
            efficiency: 93.8,
          },
        },
      ],
      nextSyncToken: 'sync-tok-sleep-1',
    },
    exercise: {
      dataPoints: [
        {
          name: 'users/me/dataTypes/exercise/dataPoints/ex-1',
          exercise: {
            displayName: 'Outdoor Run',
            interval: {
              startTime: '2026-12-15T08:00:00Z',
              endTime: '2026-12-15T08:30:00Z',
            },
            activeDuration: '1800s',
            metricsSummary: {
              distanceMillimeters: 5000000,
              caloriesKcal: 360,
            },
          },
        },
      ],
      nextSyncToken: 'sync-tok-exercise-1',
    },
    weight: {
      dataPoints: [
        {
          name: 'users/me/dataTypes/weight/dataPoints/wt-1',
          weight: {
            sampleTime: { physicalTime: '2026-12-15T07:15:00Z' },
            weightGrams: 79400,
          },
        },
      ],
      nextSyncToken: 'sync-tok-weight-1',
    },
    'body-fat': {
      dataPoints: [
        {
          name: 'users/me/dataTypes/body-fat/dataPoints/bf-1',
          bodyFat: {
            sampleTime: { physicalTime: '2026-12-15T07:15:00Z' },
            percentage: 14.8,
          },
        },
      ],
      nextSyncToken: 'sync-tok-bf-1',
    },
    'daily-resting-heart-rate': {
      dataPoints: [
        {
          name: 'users/me/dataTypes/daily-resting-heart-rate/dataPoints/rhr-1',
          dailyRestingHeartRate: {
            date: { year: 2026, month: 12, day: 14 },
            beatsPerMinute: 56.5,
          },
        },
      ],
      nextSyncToken: 'sync-tok-rhr-1',
    },
    'daily-heart-rate-variability': {
      dataPoints: [
        {
          name: 'users/me/dataTypes/daily-heart-rate-variability/dataPoints/hrv-1',
          dailyHeartRateVariability: {
            date: { year: 2026, month: 12, day: 14 },
            dailyRmssd: 52.3,
          },
        },
      ],
      nextSyncToken: 'sync-tok-hrv-1',
    },
  };
}

describe('Google Health API v4 dailyRollUp & reconcile sync engine', () => {
  const handles: Wb2DbHandle[] = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()!.close();
    }
  });

  function makeConnectedDb(now: Date) {
    const dbHandle = createDb(':memory:');
    handles.push(dbHandle);
    upsertOAuthToken(dbHandle.db, {
      source: 'google-health',
      accessToken: 'ya29.valid-token',
      refreshToken: '1//valid-refresh',
      expiresAt: new Date(now.getTime() + 3600 * 1000).toISOString(),
      refreshTokenExpiresAt: new Date(now.getTime() + 5 * 86400 * 1000).toISOString(),
    });
    return dbHandle;
  }

  it('backfills 365d via dailyRollUp (CivilDateTime) & reconcile, merges daily rows, and is idempotent on 7d incremental re-sync', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    const dbHandle = makeConnectedDb(now);
    const fixtures = createGoogleHealthFixtures();

    const rollUpBodies: Array<{ dataType: string; body: Record<string, unknown> }> = [];
    const reconcileCalls: Array<{ dataType: string; url: URL }> = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(urlStr);

      const rollUpMatch = /\/dataTypes\/([^/]+)\/dataPoints:dailyRollUp$/.exec(url.pathname);
      if (rollUpMatch) {
        const dataType = rollUpMatch[1]! as 'steps' | 'active-zone-minutes' | 'total-calories';
        rollUpBodies.push({
          dataType,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify(fixtures[dataType]), { status: 200 });
      }

      const reconcileMatch = /\/dataTypes\/([^/]+)\/dataPoints:reconcile$/.exec(url.pathname);
      if (reconcileMatch) {
        const dataType = reconcileMatch[1]! as keyof typeof fixtures;
        reconcileCalls.push({ dataType, url });
        return new Response(JSON.stringify(fixtures[dataType]), { status: 200 });
      }

      return new Response('Not found', { status: 404 });
    });

    const app = createApp({
      dbHandle,
      googleOAuthConfig: TEST_CONFIG,
      fetchFn: fetchMock as typeof fetch,
      now: () => now,
      sleep: async () => {},
    });

    // 1. Initial backfill (365 days)
    const firstRes = await app.request('/api/sync/google-health', { method: 'POST' });
    expect(firstRes.status).toBe(200);
    const firstRun = (await firstRes.json()) as SyncRunResult;
    expect(firstRun.mode).toBe('backfill');
    expect(firstRun.status.state).toBe('connected');
    expect(firstRun.counts).toEqual({
      dailyMetrics: 2,
      sleepSessions: 1,
      activities: 1,
      bodyMeasurements: 2,
    });

    // Verify dailyRollUp used CivilDateTime spanning 365 days (2025-12-15 -> 2026-12-15)
    expect(rollUpBodies).toHaveLength(3);
    for (const call of rollUpBodies) {
      expect(call.body.range).toEqual({
        start: { date: { year: 2025, month: 12, day: 15 } },
        end: { date: { year: 2026, month: 12, day: 15 } },
      });
      expect(call.body.dataSourceFamily).toBe('users/me/dataSourceFamilies/all-sources');
    }

    // Verify sleep & exercise reconcile clamped pageSize <= 25 and sleep filtered by end_time
    const sleepCall = reconcileCalls.find((c) => c.dataType === 'sleep')!;
    expect(Number(sleepCall.url.searchParams.get('pageSize'))).toBeLessThanOrEqual(25);
    expect(sleepCall.url.searchParams.get('filter')).toContain('sleep.interval.end_time >=');

    const exerciseCall = reconcileCalls.find((c) => c.dataType === 'exercise')!;
    expect(Number(exerciseCall.url.searchParams.get('pageSize'))).toBeLessThanOrEqual(25);
    expect(exerciseCall.url.searchParams.get('filter')).toMatch(
      /^exercise\.interval\.civil_start_time >= "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}"$/,
    );

    // Verify merged daily_health_metrics row preserves both dailyRollUp and reconcile columns + raw_json
    const metricsRows = dbHandle.db.select().from(dailyHealthMetrics).all();
    expect(metricsRows).toHaveLength(2);
    const dec14 = metricsRows.find((r) => r.date === '2026-12-14')!;
    expect(dec14.steps).toBe(10450);
    expect(dec14.activeZoneMinutes).toBe(38);
    expect(dec14.caloriesKcal).toBe(2510);
    expect(dec14.restingHeartRateBpm).toBe(56.5);
    expect(dec14.hrvMs).toBe(52.3);
    expect(JSON.parse(dec14.rawJson)).toHaveProperty('steps');
    expect(JSON.parse(dec14.rawJson)).toHaveProperty('daily-resting-heart-rate');

    // Verify normalized SI sleep, Activities, and body measurements
    const sleeps = dbHandle.db.select().from(sleepSessions).all();
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toMatchObject({
      durationSec: 28800,
      deepSec: 5400,
      lightSec: 14400,
      remSec: 7200,
      awakeSec: 1800,
      efficiency: 93.8,
    });

    const acts = dbHandle.db.select().from(activities).all();
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({
      source: 'google-health',
      name: 'Outdoor Run',
      durationSec: 1800,
      distanceM: 5000,
      caloriesKcal: 360,
    });

    const bodies = dbHandle.db.select().from(bodyMeasurements).all();
    expect(bodies).toHaveLength(2);
    expect(bodies.find((b) => b.weightKg !== null)?.weightKg).toBe(79.4);
    expect(bodies.find((b) => b.bodyFatPct !== null)?.bodyFatPct).toBe(14.8);

    // 2. Subsequent incremental sync (7-day rolling lookback + persisted reconcile syncTokens)
    rollUpBodies.length = 0;
    reconcileCalls.length = 0;

    const secondRes = await app.request('/api/sync/google-health', { method: 'POST' });
    expect(secondRes.status).toBe(200);
    const secondRun = (await secondRes.json()) as SyncRunResult;
    expect(secondRun.mode).toBe('incremental');

    // Verify 7-day rolling lookback (2026-12-08 -> 2026-12-15)
    for (const call of rollUpBodies) {
      expect(call.body.range).toEqual({
        start: { date: { year: 2026, month: 12, day: 8 } },
        end: { date: { year: 2026, month: 12, day: 15 } },
      });
    }

    // Verify reconcile used persisted syncToken instead of initial filter
    const secondSleepCall = reconcileCalls.find((c) => c.dataType === 'sleep')!;
    expect(secondSleepCall.url.searchParams.get('syncToken')).toBe('sync-tok-sleep-1');
    expect(secondSleepCall.url.searchParams.get('filter')).toBeNull();

    // Verify zero duplicates across all tables
    expect(dbHandle.db.select().from(dailyHealthMetrics).all()).toHaveLength(2);
    expect(dbHandle.db.select().from(sleepSessions).all()).toHaveLength(1);
    expect(dbHandle.db.select().from(activities).all()).toHaveLength(1);
    expect(dbHandle.db.select().from(bodyMeasurements).all()).toHaveLength(2);
  });

  it('classifies 401/invalid_grant (0 retries), 429 (max 2 retries), 5xx (max 2 retries), and network failures', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');

    // Case 1: 401 -> 0 retries, needs-reconnect + auth_revoked
    {
      const dbHandle = makeConnectedDb(now);
      const fetch401 = vi.fn(async () => new Response('invalid_grant', { status: 401 }));
      const app = createApp({
        dbHandle,
        googleOAuthConfig: TEST_CONFIG,
        fetchFn: fetch401 as typeof fetch,
        now: () => now,
        sleep: async () => {},
      });

      const res = await app.request('/api/sync/google-health', { method: 'POST' });
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.code).toBe('auth_revoked');
      expect(body.error).toContain('401/invalid_grant');
      expect(fetch401).toHaveBeenCalledTimes(1);

      const stateRow = dbHandle.db.select().from(syncState).all()[0]!;
      expect(stateRow.status).toBe('needs-reconnect');
      expect(stateRow.lastErrorCode).toBe('auth_revoked');
    }

    // Case 1b: 403 DISALLOWED_OAUTH_SCOPES -> 0 retries, needs-reconnect, accurate 403 message (not 401/invalid_grant)
    {
      const dbHandle = makeConnectedDb(now);
      const fetch403 = vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: 'Request contains disallowed OAuth scope(s).',
              status: 'PERMISSION_DENIED',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                  reason: 'DISALLOWED_OAUTH_SCOPES',
                  domain: 'health.googleapis.com',
                  metadata: { disallowed_scopes: 'drive_resource' },
                },
              ],
            },
          }),
          { status: 403 },
        ),
      );
      const app = createApp({
        dbHandle,
        googleOAuthConfig: TEST_CONFIG,
        fetchFn: fetch403 as typeof fetch,
        now: () => now,
        sleep: async () => {},
      });

      const res = await app.request('/api/sync/google-health', { method: 'POST' });
      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body.code).toBe('auth_revoked');
      expect(body.error).toContain('403');
      expect(body.error).toContain('DISALLOWED_OAUTH_SCOPES');
      expect(body.error).not.toContain('401/invalid_grant');
      expect(fetch403).toHaveBeenCalledTimes(1);

      const stateRow = dbHandle.db.select().from(syncState).all()[0]!;
      expect(stateRow.status).toBe('needs-reconnect');
      expect(stateRow.lastErrorCode).toBe('auth_revoked');
      expect(stateRow.lastErrorMessage).toContain('DISALLOWED_OAUTH_SCOPES');
    }

    // Case 2: 429 -> 1 initial + 2 retries = 3 calls, error + rate_limited
    {
      const dbHandle = makeConnectedDb(now);
      const fetch429 = vi.fn(async () => new Response('RESOURCE_EXHAUSTED', { status: 429 }));
      const app = createApp({
        dbHandle,
        googleOAuthConfig: TEST_CONFIG,
        fetchFn: fetch429 as typeof fetch,
        now: () => now,
        sleep: async () => {},
      });

      const res = await app.request('/api/sync/google-health', { method: 'POST' });
      expect(res.status).toBe(429);
      const body = await res.json();
      expect(body.code).toBe('rate_limited');
      expect(body.error).toContain('429');
      expect(fetch429).toHaveBeenCalledTimes(3);
    }

    // Case 3: 503 -> 1 initial + 2 retries = 3 calls, error + upstream_error
    {
      const dbHandle = makeConnectedDb(now);
      const fetch503 = vi.fn(async () => new Response('UNAVAILABLE', { status: 503 }));
      const app = createApp({
        dbHandle,
        googleOAuthConfig: TEST_CONFIG,
        fetchFn: fetch503 as typeof fetch,
        now: () => now,
        sleep: async () => {},
      });

      const res = await app.request('/api/sync/google-health', { method: 'POST' });
      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body.code).toBe('upstream_error');
      expect(body.error).toContain('5xx');
      expect(fetch503).toHaveBeenCalledTimes(3);
    }

    // Case 4: Network failure -> 1 initial + 2 retries = 3 calls, error + network_error
    {
      const dbHandle = makeConnectedDb(now);
      const fetchNet = vi.fn(async () => {
        throw new TypeError('fetch failed: ECONNREFUSED');
      });
      const app = createApp({
        dbHandle,
        googleOAuthConfig: TEST_CONFIG,
        fetchFn: fetchNet as typeof fetch,
        now: () => now,
        sleep: async () => {},
      });

      const res = await app.request('/api/sync/google-health', { method: 'POST' });
      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body.code).toBe('network_error');
      expect(body.error).toContain('Network unreachable');
      expect(fetchNet).toHaveBeenCalledTimes(3);
    }
  });
});
