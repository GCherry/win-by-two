import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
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
  const tempDirs: string[] = [];

  function openMemDb(): Wb2DbHandle {
    const h = createDb(':memory:');
    handles.push(h);
    return h;
  }

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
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

  it('handles disconnected sources honestly across default and explicit wb2 sync invocations', async () => {
    const dbHandle = openMemDb();
    const fitbodSynced = {
      source: 'fitbod' as const,
      outcome: 'synced' as const,
      result: {
        source: 'fitbod' as const,
        mode: 'incremental' as const,
        status: {
          source: 'fitbod' as const,
          label: 'Fitbod MCP',
          state: 'connected' as const,
          lastSyncedAt: NOW.toISOString(),
          detail: 'Synced',
        },
        counts: {
          dailyMetrics: 0,
          sleepSessions: 0,
          activities: 0,
          bodyMeasurements: 0,
          workouts: 1,
        },
      },
      status: {
        source: 'fitbod' as const,
        label: 'Fitbod MCP',
        state: 'connected' as const,
        lastSyncedAt: NOW.toISOString(),
        detail: 'Synced',
      },
    };
    const fitbodFresh = {
      source: 'fitbod' as const,
      outcome: 'skipped' as const,
      reason: 'fresh',
      status: {
        source: 'fitbod' as const,
        label: 'Fitbod MCP',
        state: 'connected' as const,
        lastSyncedAt: NOW.toISOString(),
        detail: 'Synced',
      },
    };
    const googleDisconnected = {
      source: 'google-health' as const,
      outcome: 'skipped' as const,
      reason: 'disconnected',
      status: {
        source: 'google-health' as const,
        label: 'Google Health',
        state: 'disconnected' as const,
        lastSyncedAt: null,
        detail: 'Not connected yet',
      },
    };
    const fitbodDisconnected = {
      source: 'fitbod' as const,
      outcome: 'skipped' as const,
      reason: 'disconnected',
      status: {
        source: 'fitbod' as const,
        label: 'Fitbod MCP',
        state: 'disconnected' as const,
        lastSyncedAt: null,
        detail: 'Not connected yet',
      },
    };
    const googleNeedsReconnect = {
      source: 'google-health' as const,
      outcome: 'skipped' as const,
      reason: 'needs-reconnect',
      status: {
        source: 'google-health' as const,
        label: 'Google Health',
        state: 'needs-reconnect' as const,
        lastSyncedAt: null,
        errorCode: 'token_expired' as const,
        detail: 'Token expired',
      },
    };

    const makeRes = (
      fitbod: ParallelSyncResponse['results']['fitbod'],
      googleHealth: ParallelSyncResponse['results']['google-health'],
    ): ParallelSyncResponse => ({
      triggeredAt: NOW.toISOString(),
      onlyStale: false,
      results: { fitbod, 'google-health': googleHealth },
    });

    // Default sync: one synced + one disconnected -> exit 0
    const singleOk = await runCli(['sync'], {
      dbHandle,
      googleOAuthConfig: null,
      runSyncFn: async () => makeRes(fitbodSynced, googleDisconnected),
    });
    expect(singleOk.exitCode).toBe(0);
    expect(singleOk.stderr).toBe('');

    // Default sync --only-stale: one fresh + one disconnected -> exit 0
    const freshOk = await runCli(['sync', '--only-stale'], {
      dbHandle,
      googleOAuthConfig: null,
      runSyncFn: async () => makeRes(fitbodFresh, googleDisconnected),
    });
    expect(freshOk.exitCode).toBe(0);
    expect(freshOk.stderr).toBe('');

    // Default sync: one synced + one needs-reconnect -> exit 1
    const reconnectFail = await runCli(['sync'], {
      dbHandle,
      googleOAuthConfig: null,
      runSyncFn: async () => makeRes(fitbodSynced, googleNeedsReconnect),
    });
    expect(reconnectFail.exitCode).toBe(1);
    expect(reconnectFail.stderr).toContain('google-health');

    // Default sync: both disconnected -> exit 1
    const allDisconnected = await runCli(['sync'], {
      dbHandle,
      googleOAuthConfig: null,
      runSyncFn: async () => makeRes(fitbodDisconnected, googleDisconnected),
    });
    expect(allDisconnected.exitCode).toBe(1);

    // Explicit --source google-health when disconnected -> exit 1
    const explicitDisconnected = await runCli(['sync', '--source', 'google-health'], {
      dbHandle,
      googleOAuthConfig: null,
      runSyncFn: async () => makeRes(fitbodSynced, googleDisconnected),
    });
    expect(explicitDisconnected.exitCode).toBe(1);
  });

  it('rejects invalid --window-key and out-of-range --baseline-days with exit code 1', async () => {
    const dbHandle = openMemDb();

    const badWindowKey = await runCli(
      ['query', 'muscle-balance', '--window-key', '12w'],
      { dbHandle, now: () => NOW },
    );
    expect(badWindowKey.exitCode).toBe(1);
    expect(badWindowKey.stderr).toContain('--window-key');
    expect(badWindowKey.stderr).toContain('4w');
    expect(badWindowKey.stderr).toContain('52w');

    const tooLowBaseline = await runCli(
      ['query', 'recovery', '--baseline-days', '3'],
      { dbHandle, now: () => NOW },
    );
    expect(tooLowBaseline.exitCode).toBe(1);
    expect(tooLowBaseline.stderr).toContain('--baseline-days');
    expect(tooLowBaseline.stderr).toContain('7');
    expect(tooLowBaseline.stderr).toContain('365');

    const tooHighBaseline = await runCli(
      ['query', 'recovery', '--baseline-days', '1000'],
      { dbHandle, now: () => NOW },
    );
    expect(tooHighBaseline.exitCode).toBe(1);
    expect(tooHighBaseline.stderr).toContain('--baseline-days');
    expect(tooHighBaseline.stderr).toContain('365');
  });

  it('supports offline cache-first wb2 export with round-trip xlsx, flags, and symlink rejection', async () => {
    const dbHandle = openMemDb();
    const repoRoot = makeTempDir('wb2-export-cli-');
    const nowIso = NOW.toISOString();

    dbHandle.db
      .insert(workouts)
      .values({
        id: 'exp-cli-w1',
        externalId: 'exp-cli-w1',
        startedAt: '2026-12-20T14:00:00.000Z',
        endedAt: '2026-12-20T14:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 1000,
        muscleGroupsJson: JSON.stringify(['Chest']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const throwingFetch = vi.fn(async () => {
      throw new Error('Network must never be called by wb2 export');
    });

    // Help
    const helpRes = await runCli(['export', '--help'], { dbHandle });
    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stdout).toContain('Usage: wb2 export [options]');

    // Default --out writes to <repoRoot>/data/exports/<filename>
    const defaultRes = await runCli(['export'], {
      dbHandle,
      fetchFn: throwingFetch,
      now: () => NOW,
      repoRoot,
    });
    expect(defaultRes.exitCode).toBe(0);
    const defaultJson = JSON.parse(defaultRes.stdout) as {
      outputPath: string;
      filename: string;
      tabs: string[];
    };
    expect(defaultJson.outputPath).toBe(
      path.join(repoRoot, 'data', 'exports', 'wb2-full-workbook-7d-2026-12-21.xlsx'),
    );
    expect(fs.existsSync(defaultJson.outputPath)).toBe(true);
    expect(defaultJson.tabs).toHaveLength(6);
    expect(throwingFetch).not.toHaveBeenCalled();

    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(fs.readFileSync(defaultJson.outputPath) as unknown as ExcelJS.Buffer);
    expect(loaded.worksheets).toHaveLength(6);

    // Shareable + metric + markdown + explicit file path
    const shareableOut = path.join(repoRoot, 'custom-out', 'report.xlsx');
    const mdRes = await runCli(
      ['export', '--preset', 'shareable', '--units', 'metric', '--out', shareableOut, '--markdown'],
      { dbHandle, fetchFn: throwingFetch, now: () => NOW, repoRoot },
    );
    expect(mdRes.exitCode).toBe(0);
    expect(mdRes.stdout).toContain('## WB2 Export Created');
    expect(mdRes.stdout).toContain(shareableOut);
    expect(fs.existsSync(shareableOut)).toBe(true);

    // Custom tabs & custom date range
    const customRes = await runCli(
      [
        'export',
        '--tabs',
        'workouts,prs',
        '--from',
        '2026-12-15',
        '--to',
        '2026-12-21',
        '--out',
        path.join(repoRoot, 'custom-dir') + path.sep,
      ],
      { dbHandle, now: () => NOW, repoRoot },
    );
    expect(customRes.exitCode).toBe(0);
    const customJson = JSON.parse(customRes.stdout) as { outputPath: string; tabs: string[] };
    expect(customJson.tabs).toEqual(['workouts', 'prs']);
    expect(customJson.outputPath).toContain('2026-12-15-to-2026-12-21');

    // Partial custom date (--from without --to) fails closed with exit 1
    const partialDateRes = await runCli(['export', '--from', '2026-12-15'], {
      dbHandle,
      now: () => NOW,
      repoRoot,
    });
    expect(partialDateRes.exitCode).toBe(1);

    // Unknown flag fails closed with exit 1
    const unknownFlagRes = await runCli(['export', '--google-sheets'], {
      dbHandle,
      now: () => NOW,
      repoRoot,
    });
    expect(unknownFlagRes.exitCode).toBe(1);
    expect(unknownFlagRes.stderr).toContain('Unknown flag');

    // Symlink --out path rejected fail-closed
    const realTargetDir = path.join(repoRoot, 'real-dir');
    const symlinkDir = path.join(repoRoot, 'sym-dir');
    fs.mkdirSync(realTargetDir, { recursive: true });
    fs.symlinkSync(realTargetDir, symlinkDir);
    const symRes = await runCli(['export', '--out', path.join(symlinkDir, 'out.xlsx')], {
      dbHandle,
      now: () => NOW,
      repoRoot,
    });
    expect(symRes.exitCode).toBe(1);
    expect(symRes.stderr.toLowerCase()).toContain('symlink');

    // Live SQLite DB, sidecar files (-wal/-shm/-journal), and symlinked --db target rejected
    const realDbDir = path.join(repoRoot, 'db-dir');
    fs.mkdirSync(realDbDir, { recursive: true });
    const realDbPath = path.join(realDbDir, 'wb2.sqlite');
    const symDbPath = path.join(repoRoot, 'wb2-link.sqlite');
    const fileDbHandle = createDb(realDbPath);
    fileDbHandle.close();
    fs.symlinkSync(realDbPath, symDbPath);

    for (const badOut of [
      realDbPath,
      `${realDbPath}-wal`,
      `${realDbPath}-shm`,
      `${realDbPath}-journal`,
    ]) {
      const dbGuardRes = await runCli(
        ['export', '--db', realDbPath, '--out', badOut],
        { now: () => NOW, repoRoot },
      );
      expect(dbGuardRes.exitCode).toBe(1);
      expect(dbGuardRes.stderr).toContain('live SQLite database');
    }

    const symDbRes = await runCli(
      ['export', '--db', symDbPath, '--out', path.join(repoRoot, 'after-sym.xlsx')],
      { now: () => NOW, repoRoot },
    );
    expect(symDbRes.exitCode).toBe(1);
    expect(symDbRes.stderr).toContain('ELOOP');
  });
});
