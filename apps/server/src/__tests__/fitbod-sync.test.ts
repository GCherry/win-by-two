import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { upsertOAuthToken } from '../db/oauth.js';
import {
  muscleBalanceSnapshots,
  personalRecords,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { withFitbodRetries, type FitbodMcpClient } from '../fitbod/client.js';
import { loadFitbodOAuthConfig } from '../fitbod/config.js';
import { classifyFitbodHttpError, parseRetryAfterMs } from '../fitbod/errors.js';
import { syncFitbod } from '../fitbod/sync.js';
import { recordSyncState } from '../shared/sync-state.js';

const handles: Wb2DbHandle[] = [];

function createTestDb(): Wb2DbHandle {
  const handle = createDb(':memory:');
  handles.push(handle);
  return handle;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('Fitbod sync engine, concurrency/retry, and parallel sync orchestrator (unit)', () => {
  it('retries at most 2 times on 429/5xx and 0 times on 401/auth_revoked', async () => {
    const sleepCalls: number[] = [];
    let rateAttempts = 0;
    const result = await withFitbodRetries(
      async () => {
        rateAttempts += 1;
        if (rateAttempts <= 2) {
          throw classifyFitbodHttpError(429, 'Too many requests');
        }
        return 'ok-after-2-retries';
      },
      {
        maxRetries: 2,
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
      },
    );
    expect(result).toBe('ok-after-2-retries');
    expect(rateAttempts).toBe(3);
    expect(sleepCalls).toEqual([1000, 3000]);

    // Honors explicit Retry-After header when larger than the 429 floor, clamped to 60s
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    expect(parseRetryAfterMs('5', nowMs)).toBe(5000);
    expect(parseRetryAfterMs('120', nowMs)).toBe(60_000);
    expect(parseRetryAfterMs('Fri, 18 Dec 2026 12:00:12 GMT', nowMs)).toBe(12_000);
    expect(parseRetryAfterMs(null, nowMs)).toBeUndefined();

    const retryAfterSleeps: number[] = [];
    let raAttempts = 0;
    await withFitbodRetries(
      async () => {
        raAttempts += 1;
        if (raAttempts === 1) {
          throw classifyFitbodHttpError(429, 'Too many requests', 4500);
        }
        return 'ok';
      },
      {
        maxRetries: 2,
        sleep: async (ms) => {
          retryAfterSleeps.push(ms);
        },
      },
    );
    expect(retryAfterSleeps).toEqual([4500]);

    // Non-destructive getRetryAfterMs is read only for 429 and shared across concurrent retries
    const sharedSleeps: number[] = [];
    const deadlineMs = nowMs + 5000;
    let c1 = 0;
    let c2 = 0;
    await Promise.all([
      withFitbodRetries(
        async () => {
          c1 += 1;
          if (c1 === 1) throw classifyFitbodHttpError(429, 'Rate limited');
          return 'ok1';
        },
        {
          maxRetries: 1,
          sleep: async (ms) => {
            sharedSleeps.push(ms);
          },
          getRetryAfterMs: () => deadlineMs - nowMs,
        },
      ),
      withFitbodRetries(
        async () => {
          c2 += 1;
          if (c2 === 1) throw classifyFitbodHttpError(429, 'Rate limited');
          return 'ok2';
        },
        {
          maxRetries: 1,
          sleep: async (ms) => {
            sharedSleeps.push(ms);
          },
          getRetryAfterMs: () => deadlineMs - nowMs,
        },
      ),
    ]);
    expect(sharedSleeps).toEqual([5000, 5000]);

    let failAttempts = 0;
    await expect(
      withFitbodRetries(
        async () => {
          failAttempts += 1;
          throw classifyFitbodHttpError(503, 'Service unavailable');
        },
        { maxRetries: 2, sleep: async () => undefined },
      ),
    ).rejects.toMatchObject({ code: 'upstream_error' });
    expect(failAttempts).toBe(3);

    let authAttempts = 0;
    await expect(
      withFitbodRetries(
        async () => {
          authAttempts += 1;
          throw classifyFitbodHttpError(401, 'invalid_grant');
        },
        { maxRetries: 2, sleep: async () => undefined },
      ),
    ).rejects.toMatchObject({ code: 'auth_revoked' });
    expect(authAttempts).toBe(1);
  });

  it('caps get_workout_details concurrency at 2, uses 365d initial backfill, 7d incremental, and full mode', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const config = loadFitbodOAuthConfig();

    const listCalls: Array<Record<string, unknown>> = [];
    let activeDetails = 0;
    let maxConcurrentDetails = 0;

    const mockClient: FitbodMcpClient = {
      listTools: async () => [],
      async callTool(name, args = {}) {
        if (name === 'get_workout_history') {
          listCalls.push(args);
          return {
            data: Array.from({ length: 6 }, (_, i) => ({
              workout_id: 1000 + i + 1,
              date_performed: `2026-12-${String(10 + i).padStart(2, '0')}T10:00:00Z`,
              duration: 2400,
              volume: 1000 * (i + 1),
              muscle_groups: [{ name: 'Chest' }],
            })),
            meta: { weight_unit: 'kg' },
          };
        }
        if (name === 'get_workout_details') {
          expect(typeof args.workout_id).toBe('number');
          activeDetails += 1;
          maxConcurrentDetails = Math.max(maxConcurrentDetails, activeDetails);
          await new Promise((r) => setTimeout(r, 10));
          activeDetails -= 1;
          return {
            data: {
              workout_id: args.workout_id,
              date_performed: '2026-12-15T10:00:00Z',
              duration: 2400,
              sets: [
                {
                  exercise_name: 'Bench Press',
                  muscle_group_name: 'Chest',
                  breakdowns: [{ reps: 10, weight: 60 }],
                },
              ],
            },
            units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
          };
        }
        if (name === 'get_personal_records') {
          return {
            records: [
              {
                exercise_id: 1,
                exercise_name: 'Bench Press',
                max_weight: 225,
                max_weight_at: '2026-12-15T10:00:00Z',
                weight_unit: 'lb',
              },
            ],
          };
        }
        if (name === 'get_muscle_group_balance') {
          return {
            groups: [
              { muscle_group_name: 'Chest', value: 3000, set_count: 12, normalized_value: 50 },
            ],
          };
        }
        if (name === 'get_muscle_strength_scores') {
          return {
            summary: {
              calculated_at: '2026-12-18T12:00:00Z',
              overall_strength: 79.5,
              muscle_group_data: [
                { muscle_group_name: 'Chest', history: [{ strength_score: 81 }] },
              ],
            },
          };
        }
        return {};
      },
      async close() {
        return undefined;
      },
    };

    // 1. Initial 365d backfill
    const backfill = await syncFitbod(handle.db, config, {
      now: () => new Date(nowMs),
      mcpClientFactory: async () => mockClient,
    });
    expect(backfill.mode).toBe('backfill');
    expect(maxConcurrentDetails).toBe(2);
    expect(listCalls[0]).toMatchObject({
      from: '2025-12-18T12:00:00.000Z',
      to: '2026-12-18T12:00:00.000Z',
      limit: 200,
    });
    expect(backfill.counts.workouts).toBe(6);
    expect(backfill.counts.workoutSets).toBe(6);
    expect(backfill.counts.personalRecords).toBe(1);
    expect(backfill.counts.muscleBalanceSnapshots).toBe(1);
    expect(backfill.counts.strengthScoreSnapshots).toBe(1);

    expect(handle.db.select().from(workouts).all()).toHaveLength(6);
    expect(handle.db.select().from(workoutSets).all()).toHaveLength(6);
    expect(handle.db.select().from(personalRecords).all()[0]!.unit).toBe('kg');
    expect(handle.db.select().from(muscleBalanceSnapshots).all()).toHaveLength(1);
    expect(handle.db.select().from(strengthScoreSnapshots).all()[0]!.overallScore).toBe(79.5);

    // 2. Subsequent incremental sync (7-day rolling lookback)
    const inc = await syncFitbod(handle.db, config, {
      now: () => new Date(nowMs + 2 * 60 * 60 * 1000),
      mcpClientFactory: async () => mockClient,
    });
    expect(inc.mode).toBe('incremental');
    expect(listCalls[1]).toMatchObject({
      from: '2026-12-11T12:00:00.000Z',
      to: '2026-12-18T14:00:00.000Z',
    });

    // 3. Explicit full-history backfill starts at 2010-01-01T00:00:00Z
    const full = await syncFitbod(handle.db, config, {
      mode: 'full',
      now: () => new Date(nowMs + 3 * 60 * 60 * 1000),
      mcpClientFactory: async () => mockClient,
    });
    expect(full.mode).toBe('full');
    expect(listCalls[2]!.from).toBe('2010-01-01T00:00:00Z');
  });

  it('runs parallel sync independently so one failing source never blocks the other, and enforces stale-only (> 60m) gating', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const staleIso = new Date(nowMs - 90 * 60 * 1000).toISOString();
    const freshIso = new Date(nowMs - 15 * 60 * 1000).toISOString();

    // Seed both sources connected
    upsertOAuthToken(handle.db, {
      source: 'fitbod',
      accessToken: 'fb-tok',
      refreshToken: 'fb-ref',
      expiresAt: new Date(nowMs + 300_000).toISOString(),
      refreshTokenExpiresAt: new Date(nowMs + 5 * 86400_000).toISOString(),
    });
    recordSyncState(handle.db, 'fitbod', {
      status: 'connected',
      lastSyncedAt: staleIso,
      updatedAt: staleIso,
    });

    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'gh-tok',
      refreshToken: 'gh-ref',
      expiresAt: new Date(nowMs + 3600_000).toISOString(),
      refreshTokenExpiresAt: new Date(nowMs + 5 * 86400_000).toISOString(),
    });
    recordSyncState(handle.db, 'google-health', {
      status: 'connected',
      lastSyncedAt: freshIso,
      updatedAt: freshIso,
    });

    // Google Health returns 401 when called, while Fitbod succeeds cleanly
    const fetchMock = vi.fn(async () => new Response('invalid_grant', { status: 401 }));

    const app = createApp({
      dbHandle: handle,
      googleOAuthConfig: {
        clientId: 'g-id',
        clientSecret: 'g-sec',
      },
      fetchFn: fetchMock,
      now: () => new Date(nowMs),
      sleep: async () => undefined,
      fitbodMcpClientFactory: async () => ({
        callTool: async (name) => {
          if (name === 'get_workout_history') return { data: [], meta: {} };
          if (name === 'get_personal_records') return { records: [] };
          if (name === 'get_muscle_group_balance') return { groups: [] };
          if (name === 'get_muscle_strength_scores') {
            return { summary: { overall_strength: 77, muscle_group_data: [] } };
          }
          return {};
        },
        close: async () => undefined,
      }),
    });

    // 1. Stale-only auto-sync: Fitbod (> 60m) syncs; Google Health (15m) is skipped as fresh
    const staleRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ onlyStale: true }),
    });
    expect(staleRes.status).toBe(200);
    const staleBody = (await staleRes.json()) as {
      results: Record<string, { outcome: string; reason?: string }>;
    };
    expect(staleBody.results.fitbod!.outcome).toBe('synced');
    expect(staleBody.results['google-health']!.outcome).toBe('skipped');
    expect(staleBody.results['google-health']!.reason).toBe('fresh');

    // 2. Manual Sync Now (both sources): Google Health fails with 401, Fitbod STILL succeeds independently
    const manualRes = await app.request('/api/sync', { method: 'POST' });
    expect(manualRes.status).toBe(200);
    const manualBody = (await manualRes.json()) as {
      results: Record<string, { outcome: string; errorCode?: string }>;
    };
    expect(manualBody.results.fitbod!.outcome).toBe('synced');
    expect(manualBody.results['google-health']!.outcome).toBe('error');
    expect(manualBody.results['google-health']!.errorCode).toBe('auth_revoked');
  });

  it('checkpoints workouts incrementally on mid-backfill 429, skips cached historical workouts on retry, and paces large backfills', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const config = loadFitbodOAuthConfig();

    // 4 historical workouts (> 7 days old)
    const historicalSummaries = [101, 102, 103, 104].map((id, i) => ({
      workout_id: id,
      date_performed: `2026-11-${String(10 + i).padStart(2, '0')}T10:00:00Z`,
      duration: 2400,
      volume: 2000,
      muscle_groups: [{ name: 'Back' }],
    }));

    let failOn103 = true;
    const fetchedDetailIds: number[] = [];

    const makeClient = (): FitbodMcpClient => ({
      listTools: async () => [],
      async callTool(name, args = {}) {
        if (name === 'get_workout_history') {
          return { data: historicalSummaries, meta: { weight_unit: 'kg' } };
        }
        if (name === 'get_workout_details') {
          const id = Number(args.workout_id);
          fetchedDetailIds.push(id);
          if (failOn103 && id === 103) {
            throw classifyFitbodHttpError(429, 'Rate limit exceeded', 2000);
          }
          return {
            data: {
              workout_id: id,
              date_performed: '2026-11-10T10:00:00Z',
              duration: 2400,
              volume: 2000,
              sets: [
                {
                  exercise_name: 'Barbell Row',
                  muscle_group_name: 'Back',
                  breakdowns: [{ id: `s-${id}`, reps: 10, weight: 60 }],
                },
              ],
            },
            units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
          };
        }
        if (name === 'get_personal_records') return { records: [] };
        if (name === 'get_muscle_group_balance') return { groups: [] };
        if (name === 'get_muscle_strength_scores') {
          return { summary: { overall_strength: 80, muscle_group_data: [] } };
        }
        return {};
      },
      async close() {
        return undefined;
      },
    });

    // Run 1: fails on workout 103 with 429, but workouts 101 & 102 are already checkpointed in SQLite
    await expect(
      syncFitbod(handle.db, config, {
        now: () => new Date(nowMs),
        detailConcurrency: 1,
        mcpClientFactory: async () => makeClient(),
      }),
    ).rejects.toMatchObject({ code: 'rate_limited' });

    expect(
      handle.db
        .select({ id: workouts.id })
        .from(workouts)
        .all()
        .map((r) => r.id)
        .sort(),
    ).toEqual(['fitbod:101', 'fitbod:102']);
    expect(handle.db.select().from(workoutSets).all()).toHaveLength(2);

    // Run 2 (Retry Sync): skips already-cached 101 & 102 and only fetches 103 & 104
    failOn103 = false;
    fetchedDetailIds.length = 0;

    const resumed = await syncFitbod(handle.db, config, {
      now: () => new Date(nowMs + 5000),
      detailConcurrency: 1,
      mcpClientFactory: async () => makeClient(),
    });
    expect(fetchedDetailIds).toEqual([103, 104]);
    expect(resumed.counts.workouts).toBe(2);
    expect(handle.db.select().from(workouts).all()).toHaveLength(4);

    // Large backfill (> 10 workouts) triggers inter-request pacing via sleep(200)
    const pacingSleeps: number[] = [];
    const manySummaries = Array.from({ length: 12 }, (_, i) => ({
      workout_id: 2000 + i,
      date_performed: `2026-10-${String(1 + i).padStart(2, '0')}T10:00:00Z`,
      duration: 1800,
      volume: 1000,
      muscle_groups: [{ name: 'Chest' }],
    }));

    await syncFitbod(handle.db, config, {
      mode: 'full',
      now: () => new Date(nowMs + 10_000),
      sleep: async (ms) => {
        pacingSleeps.push(ms);
      },
      mcpClientFactory: async () => ({
        listTools: async () => [],
        async callTool(name, args = {}) {
          if (name === 'get_workout_history') {
            return { data: manySummaries, meta: { weight_unit: 'kg' } };
          }
          if (name === 'get_workout_details') {
            return {
              data: {
                workout_id: args.workout_id,
                date_performed: '2026-10-01T10:00:00Z',
                duration: 1800,
                sets: [
                  {
                    exercise_name: 'Push Up',
                    muscle_group_name: 'Chest',
                    breakdowns: [{ reps: 15, weight: 0 }],
                  },
                ],
              },
              units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
            };
          }
          if (name === 'get_personal_records') return { records: [] };
          if (name === 'get_muscle_group_balance') return { groups: [] };
          if (name === 'get_muscle_strength_scores') {
            return { summary: { overall_strength: 80, muscle_group_data: [] } };
          }
          return {};
        },
        async close() {
          return undefined;
        },
      }),
    });

    expect(pacingSleeps).toHaveLength(11);
    expect(pacingSleeps.every((ms) => ms === 200)).toBe(true);
  });

  it('drains in-flight sibling worker cleanly and stops pulling new items on mid-backfill 429 at concurrency 2', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const config = loadFitbodOAuthConfig();

    const summaries = [301, 302, 303, 304].map((id, i) => ({
      workout_id: id,
      date_performed: `2026-11-${String(1 + i).padStart(2, '0')}T10:00:00Z`,
      duration: 1800,
      volume: 1000,
      muscle_groups: [{ name: 'Back' }],
    }));

    const startedIds: number[] = [];
    let siblingCompletedBeforeReject = false;

    await expect(
      syncFitbod(handle.db, config, {
        now: () => new Date(nowMs),
        detailConcurrency: 2,
        mcpClientFactory: async () => ({
          listTools: async () => [],
          async callTool(name, args = {}) {
            if (name === 'get_workout_history') {
              return { data: summaries, meta: { weight_unit: 'kg' } };
            }
            if (name === 'get_workout_details') {
              const id = Number(args.workout_id);
              startedIds.push(id);
              if (id === 301) {
                throw classifyFitbodHttpError(429, 'Rate limit exceeded');
              }
              await new Promise((r) => setTimeout(r, 20));
              siblingCompletedBeforeReject = true;
              return {
                data: {
                  workout_id: id,
                  date_performed: '2026-11-02T10:00:00Z',
                  duration: 1800,
                  sets: [
                    {
                      exercise_name: 'Row',
                      muscle_group_name: 'Back',
                      breakdowns: [{ id: `s-${id}`, reps: 10, weight: 50 }],
                    },
                  ],
                },
                units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
              };
            }
            return {};
          },
          async close() {
            return undefined;
          },
        }),
      }),
    ).rejects.toMatchObject({ code: 'rate_limited' });

    // Sibling worker (302) finished cleanly before syncFitbod settled, and 303/304 were never pulled
    expect(siblingCompletedBeforeReject).toBe(true);
    expect(startedIds.sort()).toEqual([301, 302]);
    expect(handle.db.select({ id: workouts.id }).from(workouts).all().map((r) => r.id)).toEqual([
      'fitbod:302',
    ]);
  });
});
