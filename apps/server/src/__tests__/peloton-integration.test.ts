import ExcelJS from 'exceljs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  ActivityDetailResponse,
  DashboardResponse,
  HealthResponse,
  PelotonConnectionStatus,
  UnifiedFeedResponse,
  WorkoutDetailResponse,
} from '@wb2/core/types';
import { createApp } from '../app.js';
import { createBackupSnapshot } from '../backup/engine.js';
import { inspectBackupSnapshot, restoreFromBackupSnapshot } from '../backup/restore.js';
import { runCli } from '../cli.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import {
  activities,
  pelotonWorkouts,
  syncState,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { loadExportData } from '../export/data-loader.js';
import { validateExportWorkbookRequest } from '../export/validation.js';
import { buildExportWorkbook } from '../export/workbook-builder.js';
import { parsePelotonWorkoutRecord } from '../peloton/parsers.js';
import { formatQueryResultMarkdown, runNamedQuery } from '../query/index.js';

const FIXED_NOW_ISO = '2026-12-20T12:00:00.000Z';
const FIXED_NOW = new Date(FIXED_NOW_ISO);

const TEST_PELOTON_CONFIG = {
  clientId: 'test-client-id',
  tokenUrl: 'https://auth.onepeloton.com/oauth/token',
  revokeUrl: 'https://auth.onepeloton.com/oauth/revoke',
  apiBaseUrl: 'https://api.onepeloton.com',
  scope: 'openid offline_access',
  allowInsecureLocalEndpoints: false,
};

function makeFakeJwt(userId: string, expSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ 'http://onepeloton.com/user_id': userId, exp: expSec }),
  ).toString('base64url');
  return `${header}.${payload}.sig`;
}

function seedPelotonRow(
  dbHandle: Wb2DbHandle,
  input: {
    id: string;
    discipline: string;
    startedAt: string;
    durationSec: number;
    classTitle: string | null;
    instructorName: string | null;
    totalWorkJ?: number;
    isTotalWorkPr?: boolean;
    distanceMi?: number;
    calories?: number;
    strokeRateSpm?: number;
    striveScore?: number;
    ftpWatts?: number;
    leaderboardRank?: number;
  },
) {
  const startSec = Math.floor(Date.parse(input.startedAt) / 1000);
  const record = parsePelotonWorkoutRecord(
    {
      id: input.id,
      status: 'COMPLETE',
      start_time: startSec,
      end_time: startSec + input.durationSec,
      fitness_discipline: input.discipline,
      total_work: input.totalWorkJ ?? 0,
      is_total_work_personal_record: input.isTotalWorkPr ?? false,
      ride: {
        id: `ride-${input.id}`,
        title: input.classTitle,
        duration: input.durationSec,
        instructor: input.instructorName ? { name: input.instructorName } : undefined,
      },
    },
    {
      id: input.id,
      leaderboard_rank: input.leaderboardRank ?? null,
      total_leaderboard_users: 500,
      ftp_info: input.ftpWatts ? { ftp: input.ftpWatts } : undefined,
      effort_zones: input.striveScore ? { total_effort_points: input.striveScore } : undefined,
    },
    {
      seconds_since_pedaling_start: [0, 60],
      summaries: [
        ...(input.distanceMi !== undefined
          ? [{ slug: 'distance', value: input.distanceMi, display_unit: 'mi' }]
          : []),
        ...(input.calories !== undefined
          ? [{ slug: 'calories', value: input.calories, display_unit: 'kcal' }]
          : []),
      ],
      metrics: [
        { slug: 'output', average_value: 190, max_value: 340, display_unit: 'watts', values: [180, 200] },
        { slug: 'heart_rate', average_value: 152, max_value: 174, display_unit: 'bpm', values: [145, 159] },
        ...(input.strokeRateSpm !== undefined
          ? [{ slug: 'stroke_rate', average_value: input.strokeRateSpm, max_value: input.strokeRateSpm + 4, display_unit: 'spm', values: [26, 28] }]
          : []),
      ],
    },
  );
  dbHandle.db
    .insert(pelotonWorkouts)
    .values({ ...record, createdAt: FIXED_NOW_ISO, updatedAt: FIXED_NOW_ISO })
    .run();
}

describe('Peloton Option A2 end-to-end server integration', () => {
  let dbHandle: Wb2DbHandle;
  let tempDir: string;

  beforeEach(() => {
    dbHandle = createDb(':memory:');
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-peloton-int-'));
  });

  afterEach(() => {
    dbHandle.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('guards Peloton routes with CSRF/415, supports password & token connect without secret echo, and maps MFA', async () => {
    const expSec = Math.floor(FIXED_NOW.getTime() / 1000) + 86_400;
    const fakeAccess = makeFakeJwt('user-42', expSec);
    const submittedPassword = 'SuperSecretPassword!123';
    let lastRevokeCalled = false;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/oauth/token')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, string>;
        if (body.username === 'mfa@example.com') {
          return new Response(JSON.stringify({ error: 'mfa_required', error_description: 'secret-raw-upstream' }), { status: 403 });
        }
        return new Response(
          JSON.stringify({
            access_token: fakeAccess,
            refresh_token: 'rt-peloton-secret',
            token_type: 'Bearer',
            expires_in: 86400,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/oauth/revoke')) {
        lastRevokeCalled = true;
        return new Response('', { status: 200 });
      }
      if (url.endsWith('/api/me')) {
        return new Response(JSON.stringify({ id: 'user-42' }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const app = createApp({
      dbHandle,
      now: () => FIXED_NOW,
      pelotonConfig: TEST_PELOTON_CONFIG,
      fetchFn: fakeFetch,
    });

    // CSRF & Content-Type enforcement
    const csrfRes = await app.request('/auth/peloton/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ mode: 'password', username: 'a', password: 'b' }),
    });
    expect(csrfRes.status).toBe(403);

    const mediaRes = await app.request('/auth/peloton/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'not-json',
    });
    expect(mediaRes.status).toBe(415);

    // MFA error classification without leaking raw upstream text
    const mfaRes = await app.request('/auth/peloton/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'password', username: 'mfa@example.com', password: submittedPassword }),
    });
    expect(mfaRes.status).toBe(403);
    const mfaText = await mfaRes.text();
    expect(mfaText).toContain('mfa_required');
    expect(mfaText).not.toContain(submittedPassword);
    expect(mfaText).not.toContain('secret-raw-upstream');

    // Password connect succeeds without echoing password or tokens
    const loginRes = await app.request('/auth/peloton/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'password', username: 'rider@example.com', password: submittedPassword }),
    });
    expect(loginRes.status).toBe(200);
    const loginText = await loginRes.text();
    expect(loginText).not.toContain(submittedPassword);
    expect(loginText).not.toContain(fakeAccess);
    expect(loginText).not.toContain('rt-peloton-secret');

    const healthRes = await app.request('/api/health');
    const health = (await healthRes.json()) as HealthResponse;
    expect(health.peloton?.state).toBe('connected');
    expect(health.peloton?.hasRefreshToken).toBe(true);
    expect(health.sources.map((s) => s.source)).toEqual(['fitbod', 'google-health']);

    // Disconnect revokes best-effort and preserves cached workouts
    seedPelotonRow(dbHandle, {
      id: 'pw-keep',
      discipline: 'cycling',
      startedAt: '2026-12-18T12:00:00.000Z',
      durationSec: 1800,
      classTitle: 'Saved Ride',
      instructorName: 'Emma Lovewell',
    });
    const discRes = await app.request('/auth/peloton/disconnect', { method: 'POST' });
    expect(discRes.status).toBe(200);
    const disc = (await discRes.json()) as PelotonConnectionStatus;
    expect(lastRevokeCalled).toBe(true);
    expect(disc.state).toBe('disconnected');
    expect(disc.cachedWorkoutsCount).toBe(1);
    expect(getOAuthToken(dbHandle.db, 'peloton')).toBeNull();
  });

  it('enriches rowing & strength sessions, projects standalone Activities, updates queries, dashboard, and Excel export', async () => {
    // 1. Health Connect rowing activity (null calories/distance -> backfilled from Peloton)
    dbHandle.db.insert(activities).values({
      id: 'google-health:row-1',
      externalId: 'row-1',
      source: 'google-health',
      name: 'Rowing',
      startedAt: '2026-12-18T14:00:00.000Z',
      endedAt: '2026-12-18T14:30:00.000Z',
      durationSec: 1800,
      distanceM: null,
      caloriesKcal: null,
      dedupGroupId: null,
      isDuplicate: false,
      rawJson: JSON.stringify({ exerciseType: 'ROWING' }),
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
    }).run();
    seedPelotonRow(dbHandle, {
      id: 'pw-row-1',
      discipline: 'caesar',
      startedAt: '2026-12-18T14:01:00.000Z',
      durationSec: 1800,
      classTitle: '=SUM(1,1) 30 min Row',
      instructorName: 'Katie Wang',
      totalWorkJ: 240_000,
      isTotalWorkPr: true,
      distanceMi: 4.0,
      calories: 360,
      strokeRateSpm: 26,
      striveScore: 41.2,
      ftpWatts: 210,
      leaderboardRank: 18,
    });

    // 2. Non-zero strength Fitbod workout enriched by Peloton strength class (keeps Fitbod name)
    dbHandle.db.insert(workouts).values({
      id: 'fitbod:str-1',
      startedAt: '2026-12-19T10:00:00.000Z',
      endedAt: '2026-12-19T10:30:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 4200,
      muscleGroupsJson: JSON.stringify(['Legs']),
      dedupGroupId: null,
      isDuplicate: false,
      rawJson: '{}',
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
    }).run();
    dbHandle.db.insert(workoutSets).values({
      id: 'fitbod:str-1:set-1',
      workoutId: 'fitbod:str-1',
      setOrder: 1,
      exerciseName: 'Back Squat',
      reps: 8,
      weightKg: 100,
      durationSec: null,
      distanceM: null,
      rawJson: '{}',
      createdAt: FIXED_NOW_ISO,
    }).run();
    seedPelotonRow(dbHandle, {
      id: 'pw-str-1',
      discipline: 'strength',
      startedAt: '2026-12-19T10:02:00.000Z',
      durationSec: 1800,
      classTitle: '30 min Lower Body Strength',
      instructorName: 'Andy Speer',
      totalWorkJ: 0,
      calories: 250,
    });

    // 3. Standalone unmatched Peloton cycling session
    seedPelotonRow(dbHandle, {
      id: 'pw-solo-1',
      discipline: 'cycling',
      startedAt: '2026-12-17T08:00:00.000Z',
      durationSec: 1200,
      classTitle: '20 min Climb Ride',
      instructorName: 'Olivia Amato',
      totalWorkJ: 180_000,
      distanceMi: 6.2,
      calories: 280,
      striveScore: 30.5,
    });

    dbHandle.db.insert(syncState).values({
      source: 'peloton',
      status: 'connected',
      lastSyncedAt: '2026-12-20T11:30:00.000Z',
      updatedAt: FIXED_NOW_ISO,
    }).run();

    const app = createApp({ dbHandle, now: () => FIXED_NOW, pelotonConfig: TEST_PELOTON_CONFIG });

    // Unified feed (all)
    const feed = (await (await app.request('/api/workouts-activities?range=7D')).json()) as UnifiedFeedResponse;
    expect(feed.hasPelotonData).toBe(true);
    expect(feed.items).toHaveLength(3);

    const rowItem = feed.items.find((i) => i.id === 'google-health:row-1')!;
    expect(rowItem.name).toBe('=SUM(1,1) 30 min Row · Katie Wang');
    expect(rowItem.caloriesKcal).toBe(360);
    expect(rowItem.distanceM).toBeCloseTo(6437.38, 1);
    expect(rowItem.peloton?.isTotalWorkPr).toBe(true);

    const strItem = feed.items.find((i) => i.id === 'fitbod:str-1')!;
    expect(strItem.name).toBe('Fitbod: Legs');
    expect(strItem.peloton?.displayTitle).toBe('30 min Lower Body Strength · Andy Speer');

    const soloItem = feed.items.find((i) => i.id === 'peloton:pw-solo-1')!;
    expect(soloItem.source).toBe('peloton');
    expect(soloItem.peloton?.standalone).toBe(true);

    // Filtered feed (peloton)
    const pelotonFeed = (await (
      await app.request('/api/workouts-activities?range=7D&source=peloton')
    ).json()) as UnifiedFeedResponse;
    expect(pelotonFeed.items).toHaveLength(3);

    // Detail endpoints (standalone + 404 + enriched workout)
    const soloDetail = (await (
      await app.request('/api/activities/detail?id=peloton%3Apw-solo-1')
    ).json()) as ActivityDetailResponse;
    expect(soloDetail.activity.source).toBe('peloton');
    expect(soloDetail.peloton?.standalone).toBe(true);
    expect(soloDetail.metrics.exerciseType).toBe('Cycling');

    const missingDetailRes = await app.request('/api/activities/detail?id=peloton%3Adoes-not-exist');
    expect(missingDetailRes.status).toBe(404);

    const strDetail = (await (
      await app.request('/api/workouts/detail?id=fitbod%3Astr-1')
    ).json()) as WorkoutDetailResponse;
    expect(strDetail.peloton?.externalId).toBe('pw-str-1');

    // Dashboard attendance includes standalone Peloton day
    const dash = (await (
      await app.request('/api/dashboard?range=7D&month=2026-12')
    ).json()) as DashboardResponse;
    expect(dash.attendance.days.find((d) => d.date === '2026-12-17')?.cardioActivities).toBe(1);

    // 8-query layer + markdown formatters
    const statusQ = runNamedQuery(dbHandle.db, 'status', {}, { defaults: { now: FIXED_NOW } });
    expect(statusQ.data.tableCounts.pelotonWorkouts).toBe(3);
    expect(statusQ.freshness.peloton?.cachedWorkoutsCount).toBe(3);
    expect(formatQueryResultMarkdown(statusQ)).toContain('Peloton Cached Workouts:** 3');

    const actBalQ = runNamedQuery(
      dbHandle.db,
      'activity-balance',
      { range: '7D' },
      { defaults: { now: FIXED_NOW } },
    );
    expect(actBalQ.data.pelotonEnrichedCount).toBe(2);
    expect(actBalQ.data.pelotonStandaloneCount).toBe(1);
    expect(actBalQ.data.pelotonTotalOutputKj).toBe(420);

    const recentQ = runNamedQuery(
      dbHandle.db,
      'recent-training',
      { range: '7D' },
      { defaults: { now: FIXED_NOW } },
    );
    expect(recentQ.data.pelotonSessionsCount).toBe(1);
    expect(recentQ.data.workouts[0]?.peloton?.externalId).toBe('pw-str-1');

    const rollupQ = runNamedQuery(
      dbHandle.db,
      'rollup',
      { range: '7D', period: 'weekly' },
      { defaults: { now: FIXED_NOW } },
    );
    expect(rollupQ.data.buckets[0]?.pelotonSessionsCount).toBe(3);
    expect(rollupQ.data.buckets[0]?.pelotonOutputKj).toBe(420);

    // Excel export includes Peloton freshness row, Peloton columns, and sanitized formula text
    const loaded = loadExportData(
      dbHandle.db,
      validateExportWorkbookRequest(
        { preset: 'full', range: '7D', unitSystem: 'imperial' },
        'imperial',
        '7D',
      ),
      { now: FIXED_NOW },
    );
    expect(loaded.pelotonRowsInRange).toBe(2);
    const built = await buildExportWorkbook(loaded);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(built.buffer as unknown as ArrayBuffer);
    const actSheet = wb.getWorksheet('Activities')!;
    const headers = actSheet.getRow(1).values as Array<string | undefined>;
    expect(headers).toContain('Class Title');
    expect(headers).toContain('Total Output (kJ)');
    expect(headers).toContain('Leaderboard Rank');
    const rowTitleVal = String(actSheet.getRow(3).getCell(9).value ?? '');
    expect(rowTitleVal.startsWith("'=SUM")).toBe(true);
  });

  it('keeps bare wb2 sync exit 0 on Peloton errors, fails explicit --peloton, and scrubs Peloton tokens in backup while preserving peloton_workouts', async () => {
    upsertOAuthToken(dbHandle.db, {
      source: 'peloton',
      accessToken: 'peloton-access-secret',
      refreshToken: 'peloton-refresh-secret',
      tokenType: 'Bearer',
      scope: 'openid offline_access',
      expiresAt: '2026-12-25T12:00:00.000Z',
    });
    dbHandle.db.insert(syncState).values({
      source: 'peloton',
      status: 'connected',
      lastSyncedAt: '2026-12-19T12:00:00.000Z',
      updatedAt: FIXED_NOW_ISO,
    }).run();
    upsertOAuthToken(dbHandle.db, {
      source: 'fitbod',
      accessToken: 'fitbod-ok',
      refreshToken: 'fitbod-rt',
      tokenType: 'Bearer',
      scope: 'read',
      expiresAt: '2026-12-25T12:00:00.000Z',
    });
    dbHandle.db.insert(syncState).values({
      source: 'fitbod',
      status: 'connected',
      lastSyncedAt: '2026-12-20T11:55:00.000Z',
      updatedAt: FIXED_NOW_ISO,
    }).run();
    seedPelotonRow(dbHandle, {
      id: 'pw-backup-1',
      discipline: 'cycling',
      startedAt: '2026-12-18T12:00:00.000Z',
      durationSec: 1800,
      classTitle: 'Backup Ride',
      instructorName: 'Ben Alldis',
    });

    const failingFetch: typeof fetch = async () =>
      new Response('error code: 1015', { status: 429 });

    // Bare sync with Peloton failing does NOT fail CLI (exit 0)
    const bareRes = await runCli(['sync', '--only-stale'], {
      dbHandle,
      now: () => FIXED_NOW,
      sleep: async () => {},
      pelotonConfig: TEST_PELOTON_CONFIG,
      googleOAuthConfig: null,
      fetchFn: failingFetch,
    });
    expect(bareRes.exitCode).toBe(0);
    expect(JSON.parse(bareRes.stdout).peloton.outcome).toBe('error');

    // Explicit --peloton fails CLI (exit 1)
    const explicitRes = await runCli(['sync', '--peloton', '--full'], {
      dbHandle,
      now: () => FIXED_NOW,
      sleep: async () => {},
      pelotonConfig: TEST_PELOTON_CONFIG,
      fetchFn: failingFetch,
    });
    expect(explicitRes.exitCode).toBe(1);
    expect(explicitRes.stderr).toContain('peloton:');

    // Backup scrubs Peloton tokens and preserves peloton_workouts across restore
    const backupDir = path.join(tempDir, 'backups');
    const created = await createBackupSnapshot(dbHandle, {
      kind: 'manual',
      trigger: 'manual',
      explicitBackupDir: backupDir,
      now: () => FIXED_NOW,
    });
    const inspected = inspectBackupSnapshot(created.snapshot.fullPath);
    expect(inspected.tableCounts.pelotonWorkouts).toBe(1);

    const restoredPath = path.join(tempDir, 'restored.sqlite');
    const restoreRes = await restoreFromBackupSnapshot(created.snapshot.fullPath, {
      targetDbPath: restoredPath,
      backupDir,
      yes: true,
      now: () => FIXED_NOW,
    });
    expect(restoreRes.applied).toBe(true);
    const restoredHandle = createDb(restoredPath);
    try {
      expect(getOAuthToken(restoredHandle.db, 'peloton')).toBeNull();
      expect(restoredHandle.db.select().from(pelotonWorkouts).all()).toHaveLength(1);
    } finally {
      restoredHandle.close();
    }
  });
});
