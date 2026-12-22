import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ExerciseProgressQueryData,
  ParallelSyncResponse,
  QueryEnvelope,
  RecentTrainingQueryData,
} from '@wb2/core/types';
import { runCli } from '../cli.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { syncState, workouts, workoutSets } from '../db/schema.js';

const NOW = new Date('2026-12-21T12:00:00.000Z');

describe('wb2 CLI', () => {
  const handles: Wb2DbHandle[] = [];

  function openMemDb(): Wb2DbHandle {
    const h = createDb(':memory:');
    handles.push(h);
    return h;
  }

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.close();
    }
  });

  it('lists available queries and executes cache-first queries without network calls', async () => {
    const dbHandle = openMemDb();
    const nowIso = NOW.toISOString();

    dbHandle.db
      .insert(syncState)
      .values({
        source: 'fitbod',
        status: 'connected',
        lastSyncedAt: '2026-12-21T11:45:00.000Z',
        updatedAt: nowIso,
      })
      .run();

    dbHandle.db
      .insert(workouts)
      .values({
        id: 'cli-w1',
        externalId: 'cli-w1',
        startedAt: '2026-12-20T14:00:00.000Z',
        endedAt: '2026-12-20T14:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 4500,
        muscleGroupsJson: JSON.stringify(['Shoulders']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const throwingFetch = vi.fn(async () => {
      throw new Error('Network must never be called by wb2 query');
    });

    const listRes = await runCli(['query', '--list'], { dbHandle, fetchFn: throwingFetch });
    expect(listRes.exitCode).toBe(0);
    expect(listRes.stdout).toContain('recent-training');
    expect(listRes.stdout).toContain('muscle-balance');
    expect(throwingFetch).not.toHaveBeenCalled();

    const jsonRes = await runCli(
      ['query', 'recent-training', '--range', '7D', '--units', 'metric'],
      { dbHandle, fetchFn: throwingFetch, now: () => NOW },
    );
    expect(jsonRes.exitCode).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as QueryEnvelope<RecentTrainingQueryData>;
    expect(parsed.query).toBe('recent-training');
    expect(parsed.freshness.unitSystem).toBe('metric');
    expect(parsed.data.workoutCount).toBe(1);
    expect(throwingFetch).not.toHaveBeenCalled();

    const mdRes = await runCli(
      ['query', 'recent-training', '--range', '7D', '--format', 'markdown'],
      { dbHandle, fetchFn: throwingFetch, now: () => NOW },
    );
    expect(mdRes.exitCode).toBe(0);
    expect(mdRes.stdout).toContain('## WB2 Query: `recent-training`');
    expect(mdRes.stdout).toContain('Shoulders');
  });

  it('returns exitCode 1 on unknown query name or invalid flags', async () => {
    const dbHandle = openMemDb();
    const res = await runCli(['query', 'nonexistent-query'], { dbHandle });
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('Unknown query');
  });

  it('wb2 sync invokes orchestrator and reports classified errors with non-zero exit code', async () => {
    const dbHandle = openMemDb();

    const failingSyncResponse: ParallelSyncResponse = {
      triggeredAt: NOW.toISOString(),
      onlyStale: false,
      results: {
        fitbod: {
          source: 'fitbod',
          outcome: 'error',
          errorCode: 'rate_limited',
          errorMessage: 'Rate limited (429)',
          status: {
            source: 'fitbod',
            label: 'Fitbod MCP',
            state: 'error',
            lastSyncedAt: null,
            detail: 'Rate limited (429)',
            errorCode: 'rate_limited',
          },
        },
        'google-health': {
          source: 'google-health',
          outcome: 'error',
          errorCode: 'auth_revoked',
          errorMessage: 'Auth revoked (401/invalid_grant) — Reconnect required',
          status: {
            source: 'google-health',
            label: 'Google Health',
            state: 'needs-reconnect',
            lastSyncedAt: null,
            detail: 'Auth revoked (401/invalid_grant) — Reconnect required',
            errorCode: 'auth_revoked',
          },
        },
      },
    };

    const res = await runCli(['sync', '--format', 'markdown'], {
      dbHandle,
      googleOAuthConfig: null,
      runSyncFn: async () => failingSyncResponse,
    });

    expect(res.exitCode).toBe(1);
    expect(res.stdout).toContain('ERROR [rate_limited] Rate limited (429)');
    expect(res.stdout).toContain(
      'ERROR [auth_revoked] Auth revoked (401/invalid_grant) — Reconnect required',
    );
    expect(res.stderr).toContain('401/invalid_grant');
    expect(res.stderr).toContain('429');
  });

  it('wb2 sync exits 0 when requested sources sync cleanly', async () => {
    const dbHandle = openMemDb();

    const okResponse: ParallelSyncResponse = {
      triggeredAt: NOW.toISOString(),
      onlyStale: false,
      results: {
        fitbod: {
          source: 'fitbod',
          outcome: 'synced',
          result: {
            source: 'fitbod',
            mode: 'incremental',
            status: {
              source: 'fitbod',
              label: 'Fitbod MCP',
              state: 'connected',
              lastSyncedAt: NOW.toISOString(),
              detail: 'Synced',
            },
            counts: {
              dailyMetrics: 0,
              sleepSessions: 0,
              activities: 0,
              bodyMeasurements: 0,
              workouts: 2,
            },
          },
          status: {
            source: 'fitbod',
            label: 'Fitbod MCP',
            state: 'connected',
            lastSyncedAt: NOW.toISOString(),
            detail: 'Synced',
          },
        },
        'google-health': {
          source: 'google-health',
          outcome: 'skipped',
          reason: 'not_requested',
          status: {
            source: 'google-health',
            label: 'Google Health',
            state: 'disconnected',
            lastSyncedAt: null,
            detail: 'Not connected yet',
          },
        },
      },
    };

    const res = await runCli(['sync', '--source', 'fitbod'], {
      dbHandle,
      googleOAuthConfig: null,
      runSyncFn: async () => okResponse,
    });

    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe('');
  });

  it('runs wb2 query exercise-progress with --exercise flag in json and markdown', async () => {
    const dbHandle = openMemDb();
    const nowIso = NOW.toISOString();
    dbHandle.db
      .insert(workouts)
      .values({
        id: 'ep-cli-1',
        externalId: 'ep-cli-1',
        startedAt: '2026-12-18T14:00:00.000Z',
        endedAt: '2026-12-18T14:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 1000,
        muscleGroupsJson: JSON.stringify(['Legs']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    dbHandle.db
      .insert(workoutSets)
      .values({
        id: 'ep-cli-s1',
        workoutId: 'ep-cli-1',
        exerciseName: 'Barbell Squat',
        setOrder: 1,
        reps: 5,
        weightKg: 100,
        rawJson: '{}',
      })
      .run();

    const jsonRes = await runCli(
      ['query', 'exercise-progress', '--exercise', 'squat', '--units', 'metric'],
      { dbHandle, now: () => NOW },
    );
    expect(jsonRes.exitCode).toBe(0);
    const envelope = JSON.parse(jsonRes.stdout) as QueryEnvelope<ExerciseProgressQueryData>;
    expect(envelope.query).toBe('exercise-progress');
    expect(envelope.data.bestWeightKg).toBe(100);

    const mdRes = await runCli(
      ['query', 'exercise-progress', '--exercise', 'squat', '--markdown'],
      { dbHandle, now: () => NOW },
    );
    expect(mdRes.exitCode).toBe(0);
    expect(mdRes.stdout).toContain('### Exercise Progress: squat');
    expect(mdRes.stdout).toContain('Barbell Squat');
  });
});
