import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { upsertOAuthToken } from '../db/oauth.js';
import { pelotonWorkouts, syncState } from '../db/schema.js';
import { loadPelotonConfig } from '../peloton/config.js';
import { syncPeloton } from '../peloton/sync.js';

const FIXED_NOW_ISO = '2026-12-30T18:00:00.000Z';
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);
const FIXED_EXP_SEC = Math.floor((FIXED_NOW_MS + 48 * 3600 * 1000) / 1000);

function makeJwt(): string {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const b = Buffer.from(
    JSON.stringify({ 'http://onepeloton.com/user_id': 'pel-user-1', exp: FIXED_EXP_SEC }),
  ).toString('base64url');
  return `${h}.${b}.sig`;
}

const handles: Wb2DbHandle[] = [];

function makeDb(): Wb2DbHandle {
  const h = createDb(':memory:');
  handles.push(h);
  upsertOAuthToken(h.db, {
    source: 'peloton',
    accessToken: makeJwt(),
    refreshToken: 'pel-ref-1',
    expiresAt: new Date(FIXED_NOW_MS + 48 * 3600 * 1000).toISOString(),
  });
  return h;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('Peloton sync client, resumable checkpointing & rate-limit resilience', () => {
  it('skips IN_PROGRESS workouts, skips already-cached completed workouts on backfill, and checkpoints per workout', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();
    const oldStartSec = Math.floor(Date.parse('2026-11-01T10:00:00.000Z') / 1000);

    // Pre-cache completed workout older than 7-day incremental lookback
    handle.db
      .insert(pelotonWorkouts)
      .values({
        id: 'peloton:cached-1',
        externalId: 'cached-1',
        discipline: 'cycling',
        startedAt: '2026-11-01T10:00:00.000Z',
        endedAt: '2026-11-01T10:30:00.000Z',
        durationSec: 1800,
        performanceSeriesJson: JSON.stringify({ everyNSeconds: 60, offsetsSec: [0], metrics: {} }),
        rawJson: '{}',
        createdAt: FIXED_NOW_ISO,
        updatedAt: FIXED_NOW_ISO,
      })
      .run();

    const fetchedDetails: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/user/pel-user-1/workouts') {
        return new Response(
          JSON.stringify({
            page: 0,
            page_count: 1,
            data: [
              {
                id: 'in-prog-1',
                status: 'IN_PROGRESS',
                start_time: oldStartSec + 3600,
                end_time: oldStartSec + 3600,
                fitness_discipline: 'cycling',
                ride: { id: 'r1', title: 'Live Ride', duration: 1800 },
              },
              {
                id: 'cached-1',
                status: 'COMPLETE',
                start_time: oldStartSec,
                end_time: oldStartSec + 1800,
                fitness_discipline: 'cycling',
                ride: { id: 'r2', title: 'Cached Ride', duration: 1800 },
              },
              {
                id: 'new-1',
                status: 'COMPLETE',
                start_time: oldStartSec - 3600,
                end_time: oldStartSec - 1800,
                fitness_discipline: 'cycling',
                total_work: 250_000,
                ride: { id: 'r3', title: 'New Ride', duration: 1800 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/workout/new-1') {
        fetchedDetails.push('new-1');
        return new Response(
          JSON.stringify({
            id: 'new-1',
            status: 'COMPLETE',
            start_time: oldStartSec - 3600,
            end_time: oldStartSec - 1800,
            fitness_discipline: 'cycling',
            total_work: 250_000,
            ride: { id: 'r3', title: 'New Ride', duration: 1800 },
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/workout/new-1/performance_graph') {
        return new Response(
          JSON.stringify({ seconds_since_pedaling_start: [0, 60], summaries: [], metrics: [] }),
          { status: 200 },
        );
      }
      return new Response('Unexpected', { status: 404 });
    });

    const result = await syncPeloton(handle.db, config, {
      mode: 'full',
      fetchFn: fetchMock,
      now: () => new Date(FIXED_NOW_ISO),
      sleep: async () => undefined,
    });

    expect(fetchedDetails).toEqual(['new-1']);
    expect(result.counts.workoutsSkippedCached).toBe(1);
    expect(result.counts.workoutsFetched).toBe(1);
    expect(result.counts.workoutsTotalCompleteSeen).toBe(2);
    expect(handle.db.select().from(pelotonWorkouts).all()).toHaveLength(2);
  });

  it('checkpoints succeeded workouts on mid-sync error, retries 429/1015 with Retry-After, and drains sibling workers', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();
    const startSec = Math.floor(Date.parse('2026-12-28T10:00:00.000Z') / 1000);
    const sleeps: number[] = [];
    let attemptW2 = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/user/pel-user-1/workouts') {
        return new Response(
          JSON.stringify({
            page: 0,
            page_count: 1,
            data: [
              {
                id: 'w1',
                status: 'COMPLETE',
                start_time: startSec,
                end_time: startSec + 1800,
                fitness_discipline: 'cycling',
                ride: { id: 'r1', title: 'Ride 1', duration: 1800 },
              },
              {
                id: 'w2',
                status: 'COMPLETE',
                start_time: startSec - 7200,
                end_time: startSec - 5400,
                fitness_discipline: 'cycling',
                ride: { id: 'r2', title: 'Ride 2', duration: 1800 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/workout/w1') {
        return new Response(
          JSON.stringify({
            id: 'w1',
            status: 'COMPLETE',
            start_time: startSec,
            end_time: startSec + 1800,
            fitness_discipline: 'cycling',
            ride: { id: 'r1', title: 'Ride 1', duration: 1800 },
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/workout/w1/performance_graph') {
        return new Response(JSON.stringify({ seconds_since_pedaling_start: [0], metrics: [] }), {
          status: 200,
        });
      }
      if (url.pathname === '/api/workout/w2') {
        attemptW2 += 1;
        return new Response('error code: 1015', {
          status: 429,
          headers: { 'Retry-After': '3' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    await expect(
      syncPeloton(handle.db, config, {
        fetchFn: fetchMock,
        now: () => new Date(FIXED_NOW_ISO),
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        detailConcurrency: 2,
        maxRetries: 1,
      }),
    ).rejects.toMatchObject({ code: 'rate_limited' });

    expect(attemptW2).toBe(2);
    expect(sleeps.some((ms) => ms >= 3000)).toBe(true);
    // w1 checkpointed before w2 failed!
    const rows = handle.db.select().from(pelotonWorkouts).all();
    expect(rows.map((r) => r.externalId)).toEqual(['w1']);
    const st = handle.db.select().from(syncState).all();
    expect(st[0]?.status).toBe('error');
  });
});
