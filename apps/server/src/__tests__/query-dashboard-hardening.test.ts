import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../cli.js';
import { buildDisjointDateWindowSql, findEarliestCachedDate, meanOf } from '../dashboard/builders.js';
import { queryDashboard } from '../dashboard/query.js';
import { queryInChunks, queryInDualChunks } from '../db/chunks.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { computeMuscleLoad, finalizeMuscleLoadItems } from '../domain/muscle-load.js';
import { isPreferredSleepSession } from '../domain/sleep.js';
import {
  compareTimestampsAsc,
  getSqlPaddedIsoWindowBounds,
  parseDatePrefix,
  parseTimestampMs,
  QueryWindowValidationError,
  resolveQueryWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import { loadExportData } from '../export/data-loader.js';
import { validateExportWorkbookRequest } from '../export/validation.js';
import { executeReadOnlyQueryTool } from '../llm/tools.js';
import {
  queryActivityBalance,
  queryBodyTrends,
  queryExerciseProgress,
  queryMuscleBalance,
  queryRecentTraining,
  queryRecovery,
  queryRollup,
} from '../query/index.js';
import { averageOrNull, maxFinite, minFinite } from '../query/shared.js';
import {
  matchPersonalRecordsForWorkout,
  queryBiometrics,
  queryPersonalRecords,
  queryUnifiedFeed,
} from '../workouts/query.js';

const NOW = new Date('2026-12-19T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();
const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, out);
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

describe('query & dashboard hardening (#79)', () => {
  const handles: Wb2DbHandle[] = [];

  function openMemDb(): Wb2DbHandle {
    const handle = createDb(':memory:');
    handles.push(handle);
    return handle;
  }

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.close();
    }
  });

  it('F4: converts cross-midnight offsets to UTC, drops malformed timestamps, and honors Q1 same-day cutoff', () => {
    const { db } = openMemDb();

    expect(toUtcDateFromTimestamp('2026-12-12T23:30:00-05:00')).toBe('2026-12-13');
    expect(toUtcDateFromTimestamp('2026-12-13T01:00:00+05:00')).toBe('2026-12-12');
    expect(toUtcDateFromTimestamp('not-a-timestamp')).toBeNull();
    expect(toUtcDateFromTimestamp('2026-02-30T10:00:00Z')).toBeNull();

    db.insert(workouts)
      .values([
        {
          id: 'w-in-utc',
          externalId: 'in-utc',
          startedAt: '2026-12-12T23:30:00-05:00', // 2026-12-13T04:30:00Z (in 7D)
          endedAt: '2026-12-13T00:15:00-05:00',
          durationSec: 2700,
          totalVolumeKg: 1000,
          muscleGroupsJson: JSON.stringify(['Chest']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-out-utc',
          externalId: 'out-utc',
          startedAt: '2026-12-13T01:00:00+05:00', // 2026-12-12T20:00:00Z (outside 7D)
          endedAt: '2026-12-13T02:00:00+05:00',
          durationSec: 3600,
          totalVolumeKg: 2000,
          muscleGroupsJson: JSON.stringify(['Back']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-malformed',
          externalId: 'malformed',
          startedAt: '2026-12-19bad-timestamp',
          endedAt: '2026-12-19bad-timestamp',
          durationSec: 1800,
          totalVolumeKg: 9999,
          muscleGroupsJson: JSON.stringify(['Legs']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-later-same-day',
          externalId: 'later-same-day',
          startedAt: '2026-12-19T18:00:00.000Z', // same UTC day as NOW (12:00Z), but after NOW instant
          endedAt: '2026-12-19T19:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 500,
          muscleGroupsJson: JSON.stringify(['Arms']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    // Dashboard & Export keep whole UTC calendar day (<= windowEndDate); malformed dropped
    const dash = queryDashboard(db, { range: '7D', now: NOW });
    expect(dash.overview.workoutsCount).toBe(2);
    expect(dash.overview.totalVolumeKg).toBe(1500);

    const exportReq = validateExportWorkbookRequest(
      { preset: 'full', dateMode: 'preset', range: '7D' },
      'metric',
      '7D',
    );
    const exported = loadExportData(db, exportReq, { now: NOW });
    expect(exported.workouts.map((w) => w.id)).toEqual(['w-in-utc', 'w-later-same-day']);

    // Typed queries enforce instant cutoff <= nowDate when `to` is omitted
    const recent = queryRecentTraining(db, { range: '7D', now: NOW });
    expect(recent.data.workouts.map((w) => w.id)).toEqual(['w-in-utc']);
  });

  it('F6: fails closed on malformed, rollover, empty, and inverted from/to bounds across window, CLI, and LLM tools', async () => {
    expect(() => resolveQueryWindow({ from: 'bad-date' }, '7D', NOW)).toThrow(
      QueryWindowValidationError,
    );
    expect(() => resolveQueryWindow({ to: '2026-02-30' }, '7D', NOW)).toThrow(
      QueryWindowValidationError,
    );
    expect(() => resolveQueryWindow({ from: '' }, '7D', NOW)).toThrow(
      QueryWindowValidationError,
    );
    expect(() =>
      resolveQueryWindow({ from: '2026-12-20', to: '2026-12-10' }, '7D', NOW),
    ).toThrow(QueryWindowValidationError);
    expect(() => resolveQueryWindow({ from: '2026-12-20' }, '7D', NOW)).toThrow(
      QueryWindowValidationError,
    );

    const dbHandle = openMemDb();
    for (const badArgs of [
      ['query', 'recent-training', '--from', 'not-a-date'],
      ['query', 'recent-training', '--to', '2026-02-30'],
      ['query', 'recent-training', '--from', '2026-12-20', '--to', '2026-12-10'],
      ['query', 'recent-training', '--from', '2026-12-20'],
    ]) {
      const res = await runCli(badArgs, { dbHandle, now: () => NOW });
      expect(res.exitCode).toBe(1);
      expect(res.stderr.length).toBeGreaterThan(0);
    }

    const llmBad = executeReadOnlyQueryTool(
      dbHandle.db,
      'recent-training',
      { from: '2026-12-20', to: '2026-12-10' },
      { range: '7D', units: 'metric', now: NOW },
    );
    expect(llmBad.ok).toBe(false);
    expect(llmBad.serializedContent).toContain('error');

    const llmMalformed = executeReadOnlyQueryTool(
      dbHandle.db,
      'recent-training',
      { from: '2026-02-30' },
      { range: '7D', units: 'metric', now: NOW },
    );
    expect(llmMalformed.ok).toBe(false);
  });

  it('F7: ignores empty and malformed strings across all 5 tables in findEarliestCachedDate', () => {
    const { db } = openMemDb();

    db.insert(workouts)
      .values([
        {
          id: 'w-empty',
          externalId: 'w-empty',
          startedAt: '',
          endedAt: '',
          durationSec: 600,
          totalVolumeKg: 0,
          muscleGroupsJson: '[]',
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-valid',
          externalId: 'w-valid',
          startedAt: '2025-03-10T10:00:00Z',
          endedAt: '2025-03-10T11:00:00Z',
          durationSec: 3600,
          totalVolumeKg: 1000,
          muscleGroupsJson: '[]',
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    db.insert(activities)
      .values({
        id: 'a-bad',
        source: 'google-health',
        externalId: 'a-bad',
        name: 'Bad',
        startedAt: '   ',
        endedAt: '   ',
        durationSec: 600,
        distanceM: null,
        caloriesKcal: null,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    db.insert(dailyHealthMetrics)
      .values({
        date: 'not-a-date',
        steps: 100,
        activeZoneMinutes: null,
        caloriesKcal: null,
        restingHeartRateBpm: null,
        hrvMs: null,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();

    db.insert(sleepSessions)
      .values({
        id: 's-bad',
        startedAt: '',
        endedAt: '',
        durationSec: 100,
        deepSec: null,
        lightSec: null,
        remSec: null,
        awakeSec: null,
        efficiency: null,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();

    db.insert(bodyMeasurements)
      .values({
        id: 'b-bad',
        measuredAt: 'invalid',
        weightKg: 80,
        bodyFatPct: null,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();

    expect(findEarliestCachedDate(db)).toBe('2025-03-10');
    const dashAll = queryDashboard(db, { range: 'All', now: NOW });
    expect(dashAll.windowStartDate).toBe('2025-03-10');
  });

  it('F9: chunks single and dual inArray queries beyond SQLite parameter caps', () => {
    const chunkCalls: number[] = [];
    const chunked = queryInChunks(
      Array.from({ length: 1205 }, (_, i) => `id-${i % 1100}`),
      (chunk) => {
        chunkCalls.push(chunk.length);
        return chunk;
      },
    );
    expect(chunked).toHaveLength(1100);
    expect(chunkCalls).toEqual([500, 500, 100]);

    const dualCalls: Array<[number, number]> = [];
    const dual = queryInDualChunks(
      Array.from({ length: 260 }, (_, i) => `e-${i}`),
      Array.from({ length: 260 }, (_, i) => `w-${i}`),
      (a, b) => {
        dualCalls.push([a.length, b.length]);
        return [`${a.length}:${b.length}`];
      },
    );
    expect(dual).toEqual(['250:250', '250:10', '10:250', '10:10']);
    expect(dualCalls).toEqual([
      [250, 250],
      [250, 10],
      [10, 250],
      [10, 10],
    ]);

    const { db } = openMemDb();
    const workoutRows = Array.from({ length: 605 }, (_, i) => ({
      id: `w-bulk-${i}`,
      externalId: `bulk-${i}`,
      startedAt: '2026-12-18T10:00:00.000Z',
      endedAt: '2026-12-18T10:30:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 100,
      muscleGroupsJson: JSON.stringify(['Chest']),
      isDuplicate: false,
      rawJson: '{}',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    }));
    db.insert(workouts).values(workoutRows).run();

    const setRows = Array.from({ length: 605 }, (_, i) => ({
      id: `s-bulk-${i}`,
      workoutId: `w-bulk-${i}`,
      exerciseName: i < 260 ? `Press Variant ${i}` : 'Press Variant 0',
      setOrder: 1,
      reps: 5,
      weightKg: 60,
      rawJson: '{}',
    }));
    db.insert(workoutSets).values(setRows).run();

    expect(queryDashboard(db, { range: '7D', now: NOW }).overview.workoutsCount).toBe(605);
    expect(queryRecentTraining(db, { range: '7D', now: NOW }).data.workoutCount).toBe(605);
    expect(queryMuscleBalance(db, { range: '7D', now: NOW }).data.muscles[0]?.setsCount).toBe(605);

    const progress = queryExerciseProgress(db, {
      exercise: 'Press Variant',
      range: '7D',
      now: NOW,
    });
    expect(progress.data.matchedExercises).toHaveLength(260);
    expect(progress.data.sessionsCount).toBe(605);
  });

  it('F10: keeps distant ?month= SQL predicate disjoint and ignores non-4w/52w snapshots', () => {
    const { db } = openMemDb();

    db.insert(workouts)
      .values([
        {
          id: 'w-2020',
          externalId: 'w-2020',
          startedAt: '2020-01-15T10:00:00.000Z',
          endedAt: '2020-01-15T11:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 500,
          muscleGroupsJson: JSON.stringify(['Chest']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-2023-gap',
          externalId: 'w-2023-gap',
          startedAt: '2023-06-15T10:00:00.000Z',
          endedAt: '2023-06-15T11:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 5000,
          muscleGroupsJson: JSON.stringify(['Back']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-2026',
          externalId: 'w-2026',
          startedAt: '2026-12-18T10:00:00.000Z',
          endedAt: '2026-12-18T11:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 1000,
          muscleGroupsJson: JSON.stringify(['Legs']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    db.insert(muscleBalanceSnapshots)
      .values({
        id: 'snap-unknown',
        windowKey: '99w',
        muscleGroup: 'Neck',
        volumeKg: 9999,
        setsCount: 99,
        percentage: 100,
        rawJson: '{}',
        capturedAt: NOW_ISO,
      })
      .run();

    const dash = queryDashboard(db, { range: '7D', month: '2020-01', now: NOW });
    expect(dash.overview.workoutsCount).toBe(1);
    expect(dash.overview.totalVolumeKg).toBe(1000);
    expect(dash.attendance.days.find((d) => d.date === '2020-01-15')?.fitbodWorkouts).toBe(1);

    const disjointQuery = db
      .select({ id: workouts.id })
      .from(workouts)
      .where(
        buildDisjointDateWindowSql(
          workouts.startedAt,
          getSqlPaddedIsoWindowBounds('2026-12-13', '2026-12-19'),
          getSqlPaddedIsoWindowBounds('2020-01-01', '2020-01-31'),
        ),
      );
    expect(disjointQuery.toSQL().sql).toContain(' or ');
    expect(disjointQuery.all().map((r) => r.id).sort()).toEqual(['w-2020', 'w-2026']);

    const overlappingQuery = db
      .select({ id: workouts.id })
      .from(workouts)
      .where(
        buildDisjointDateWindowSql(
          workouts.startedAt,
          getSqlPaddedIsoWindowBounds('2026-12-13', '2026-12-19'),
          getSqlPaddedIsoWindowBounds('2026-12-01', '2026-12-31'),
        ),
      );
    expect(overlappingQuery.toSQL().sql).not.toContain(' or ');

    const balanceDb = openMemDb().db;
    balanceDb
      .insert(muscleBalanceSnapshots)
      .values({
        id: 'snap-unknown-only',
        windowKey: '12w',
        muscleGroup: 'Neck',
        volumeKg: 100,
        setsCount: 5,
        percentage: 100,
        rawJson: '{}',
        capturedAt: NOW_ISO,
      })
      .run();
    expect(queryDashboard(balanceDb, { range: '7D', now: NOW }).muscleLoad.source).toBe('none');
    expect(queryMuscleBalance(balanceDb, { range: '7D', now: NOW }).data.source).toBe('none');
  });

  it('F12: aggregates all 1,050 visible items in queryActivityBalance while slicing only recentItems', () => {
    const { db } = openMemDb();
    const fitbodRows = Array.from({ length: 550 }, (_, i) => ({
      id: `fb-cap-${i}`,
      externalId: `cap-${i}`,
      startedAt: '2026-12-10T10:00:00.000Z',
      endedAt: '2026-12-10T10:05:00.000Z',
      durationSec: 300,
      totalVolumeKg: 10,
      muscleGroupsJson: JSON.stringify(['Chest']),
      isDuplicate: false,
      rawJson: '{}',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    }));
    const googleRows = Array.from({ length: 500 }, (_, i) => ({
      id: `gh-cap-${i}`,
      source: 'google-health',
      externalId: `gcap-${i}`,
      name: `Run ${i}`,
      startedAt: '2026-12-11T10:00:00.000Z',
      endedAt: '2026-12-11T10:05:00.000Z',
      durationSec: 300,
      distanceM: 100,
      caloriesKcal: 20,
      isDuplicate: false,
      rawJson: '{}',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    }));
    db.insert(workouts).values(fitbodRows).run();
    db.insert(activities).values(googleRows).run();

    const bal = queryActivityBalance(db, { range: '30D', limit: 15, now: NOW });
    expect(bal.data.fitbodWorkoutsCount).toBe(550);
    expect(bal.data.fitbodVolumeKg).toBe(5500);
    expect(bal.data.googleActivitiesCount).toBe(500);
    expect(bal.data.googleDistanceM).toBe(50000);
    expect(bal.data.googleCaloriesKcal).toBe(10000);
    expect(bal.data.recentItems).toHaveLength(15);

    // Public queryUnifiedFeed stays capped at <= 1000 when uncapped is not set
    expect(queryUnifiedFeed(db, { limit: 5000 }).items).toHaveLength(1000);
  });

  it('F11/F15: guards non-finite values, breaks topExercises ties by UTF-16, compares timestamp ms, and aligns sleep ties', () => {
    expect(meanOf([10, Number.NaN, Number.POSITIVE_INFINITY, 20])).toBe(15);
    expect(averageOrNull([10, Number.NaN, 30])).toBe(20);
    expect(minFinite([Number.NaN, 5, -2, Number.NEGATIVE_INFINITY])).toBe(-2);
    expect(maxFinite([Number.NaN, 5, Number.POSITIVE_INFINITY, 12])).toBe(12);

    const finalized = finalizeMuscleLoadItems('workouts', [
      { muscleGroup: 'b', volumeKg: Number.NaN, setsCount: 2 },
      { muscleGroup: 'A', volumeKg: Number.POSITIVE_INFINITY, setsCount: 2 },
    ]);
    expect(finalized.allItems.map((m) => m.muscleGroup)).toEqual(['A', 'b']);
    expect(finalized.allItems.every((m) => Number.isFinite(m.volumeKg) && Number.isFinite(m.percentage))).toBe(true);

    const snapNonFinite = computeMuscleLoad({
      range: '7D',
      workoutsInWindow: [],
      setCountsByWorkoutId: new Map(),
      snapshotRows: [
        { windowKey: '4w', muscleGroup: 'Chest', volumeKg: Number.NaN, setsCount: 0, percentage: Number.POSITIVE_INFINITY, capturedAt: NOW_ISO },
        { windowKey: '4w', muscleGroup: 'Back', volumeKg: 0, setsCount: 0, percentage: 0.5, capturedAt: NOW_ISO },
      ],
    });
    expect(snapNonFinite.allItems.every((m) => Number.isFinite(m.percentage))).toBe(true);

    const { db } = openMemDb();
    db.insert(workouts)
      .values({
        id: 'w-tie',
        externalId: 'w-tie',
        startedAt: '2026-12-18T10:00:00Z',
        endedAt: '2026-12-18T11:00:00Z',
        durationSec: 3600,
        totalVolumeKg: 200,
        muscleGroupsJson: JSON.stringify(['Chest']),
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();
    db.insert(workoutSets)
      .values([
        { id: 'st-a', workoutId: 'w-tie', exerciseName: 'a_Press', setOrder: 1, reps: 10, weightKg: 10, rawJson: '{}' },
        { id: 'st-b', workoutId: 'w-tie', exerciseName: 'B_Press', setOrder: 2, reps: 10, weightKg: 10, rawJson: '{}' },
      ])
      .run();
    expect(
      queryRecentTraining(db, { range: '7D', now: NOW }).data.topExercises.map((e) => e.exerciseName),
    ).toEqual(['B_Press', 'a_Press']);

    // Timestamp-ms ordering across different timezone offsets:
    // 2026-12-19T12:00:00+03:00 === 09:00Z (older) vs 2026-12-19T10:00:00Z (newer)
    db.insert(bodyMeasurements)
      .values([
        {
          id: 'bm-plus3',
          measuredAt: '2026-12-19T12:00:00+03:00',
          weightKg: 79,
          bodyFatPct: null,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'bm-utc',
          measuredAt: '2026-12-19T10:00:00Z',
          weightKg: 81,
          bodyFatPct: null,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();
    expect(queryDashboard(db, { range: '7D', now: NOW }).dailyTargets.body.latestWeightKg).toBe(81);
    expect(queryRollup(db, { range: '7D', period: 'weekly', now: NOW }).data.buckets[0]?.latestWeightKg).toBe(81);
    expect(queryBodyTrends(db, { range: '7D', now: NOW }).data.weight.latest).toBe(81);

    // Equal sleep duration prefers later endedAt instant, then smaller UTF-16 id
    db.insert(sleepSessions)
      .values([
        {
          id: 'sl-z',
          startedAt: '2026-12-17T22:00:00Z',
          endedAt: '2026-12-18T06:00:00Z',
          durationSec: 28800,
          deepSec: null,
          lightSec: null,
          remSec: null,
          awakeSec: null,
          efficiency: 80,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'sl-b',
          startedAt: '2026-12-17T23:00:00Z',
          endedAt: '2026-12-18T07:00:00Z',
          durationSec: 28800,
          deepSec: null,
          lightSec: null,
          remSec: null,
          awakeSec: null,
          efficiency: 91,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'sl-a',
          startedAt: '2026-12-17T23:00:00Z',
          endedAt: '2026-12-18T07:00:00Z',
          durationSec: 28800,
          deepSec: null,
          lightSec: null,
          remSec: null,
          awakeSec: null,
          efficiency: 95,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();
    const rec = queryRecovery(db, { range: '7D', now: NOW });
    const bio = queryBiometrics(db, { range: '7D', now: NOW });
    const exportReq = validateExportWorkbookRequest({ preset: 'full', range: '7D' }, 'metric', '7D');
    const exp = loadExportData(db, exportReq, { now: NOW });
    expect(rec.data.daily.find((d) => d.date === '2026-12-18')?.sleepEfficiencyPct).toBe(95);
    expect(bio.days.find((d) => d.date === '2026-12-18')?.sleepEfficiencyPct).toBe(95);
    expect(exp.dailyRollup.find((d) => d.date === '2026-12-18')?.sleepEfficiencyPct).toBe(95);
  });

  it('F8, F14 & F16: enforces consolidated parsers, zero production localeCompare, and single compareUtf16 definition', () => {
    const prodFiles = walkTsFiles(SRC_ROOT);
    const localeCompareHits: string[] = [];
    const compareDefHits: string[] = [];

    for (const file of prodFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(SRC_ROOT, file).replaceAll('\\', '/');
      if (/\.localeCompare\(/.test(content)) {
        localeCompareHits.push(rel);
      }
      if (/function compareUtf16\(/.test(content)) {
        compareDefHits.push(rel);
      }
    }

    expect(localeCompareHits).toEqual([]);
    expect(compareDefHits).toEqual(['shared/sort.ts']);

    const baselineSrc = fs.readFileSync(path.join(SRC_ROOT, 'domain/biometric-baseline.ts'), 'utf8');
    const detailSrc = fs.readFileSync(path.join(SRC_ROOT, 'workouts/detail.ts'), 'utf8');
    const llmToolsSrc = fs.readFileSync(path.join(SRC_ROOT, 'llm/tools.ts'), 'utf8');
    const queryIndexSrc = fs.readFileSync(path.join(SRC_ROOT, 'query/index.ts'), 'utf8');
    const queryParamsSrc = fs.readFileSync(path.join(SRC_ROOT, 'query/params.ts'), 'utf8');
    const queryHealthSrc = fs.readFileSync(path.join(SRC_ROOT, 'query/health.ts'), 'utf8');
    const muscleLoadSrc = fs.readFileSync(path.join(SRC_ROOT, 'domain/muscle-load.ts'), 'utf8');

    expect(baselineSrc).not.toMatch(/from '\.\.\/google\//);
    expect(baselineSrc).not.toMatch(/function extractGooglePersonalRange/);
    expect(detailSrc).toMatch(/from '\.\.\/google\/parsers\.js'/);
    expect(detailSrc).not.toMatch(/function extractActivitySessionMetrics/);
    expect(llmToolsSrc).toContain('buildQueryToolDefinitions');
    expect(llmToolsSrc).toContain('runNamedQuery');
    expect(queryIndexSrc).toContain('VALID_MUSCLE_WINDOW_KEYS');
    expect(queryParamsSrc).toContain('VALID_MUSCLE_WINDOW_KEYS');
    expect(queryHealthSrc).toContain('clampLookbackDays');
    expect(muscleLoadSrc).toContain('VALID_MUSCLE_WINDOW_KEYS.includes');

    // Behavioral UTF-16 ordering for matchPersonalRecordsForWorkout and queryPersonalRecords
    const matched = matchPersonalRecordsForWorkout(
      { id: 'w1', startedAt: '2026-12-18T10:00:00Z', endedAt: '2026-12-18T11:00:00Z' },
      new Set(['bench', 'deadlift']),
      [
        { id: 'pr-1', workoutId: 'w1', exerciseName: 'bench', metricType: 'max_weight', value: 100, unit: 'kg', achievedAt: '2026-12-18T10:30:00Z', rawJson: '{}', updatedAt: NOW_ISO },
        { id: 'pr-2', workoutId: 'w1', exerciseName: 'Deadlift', metricType: 'max_weight', value: 150, unit: 'kg', achievedAt: '2026-12-18T10:30:00Z', rawJson: '{}', updatedAt: NOW_ISO },
      ],
    );
    expect(matched.map((p) => p.exerciseName)).toEqual(['Deadlift', 'bench']);

    const { db } = openMemDb();
    db.insert(personalRecords)
      .values([
        { id: 'p-a', workoutId: null, exerciseName: 'bench', metricType: 'max_weight', value: 100, unit: 'kg', achievedAt: '2026-12-18T10:30:00Z', rawJson: '{}', updatedAt: NOW_ISO },
        { id: 'p-b', workoutId: null, exerciseName: 'Apple', metricType: 'max_weight', value: 50, unit: 'kg', achievedAt: '2026-12-18T10:30:00Z', rawJson: '{}', updatedAt: NOW_ISO },
      ])
      .run();
    db.insert(strengthScoreSnapshots)
      .values({ id: 'ss-1', overallScore: 80, muscleScoresJson: '{}', capturedAt: '2026-12-18T10:00:00Z', rawJson: '{}' })
      .run();
    expect(queryPersonalRecords(db, { range: '7D', limit: 10, now: NOW }).exercises).toEqual(['Apple', 'bench']);
  });

  it('B1: rejects rollover dates with trailing timezone suffixes and invalid non-standard date prefixes', async () => {
    const dbHandle = openMemDb();
    const rolloverSamples = [
      '2026-02-30Z',
      '2026-02-30z',
      '2026-02-30t10:00:00z',
      '2026-02-29Z',
      '2026-04-31Z',
    ];
    for (const sample of rolloverSamples) {
      expect(parseTimestampMs(sample)).toBeNull();
      expect(toUtcDateFromTimestamp(sample)).toBeNull();
      expect(() => resolveQueryWindow({ from: sample }, '7D', NOW)).toThrow(
        QueryWindowValidationError,
      );
      expect(() => resolveQueryWindow({ to: sample }, '7D', NOW)).toThrow(
        QueryWindowValidationError,
      );
      const cliFrom = await runCli(['query', 'recent-training', '--from', sample], {
        dbHandle,
        now: () => NOW,
      });
      expect(cliFrom.exitCode).toBe(1);
      const cliTo = await runCli(['query', 'recent-training', '--to', sample], {
        dbHandle,
        now: () => NOW,
      });
      expect(cliTo.exitCode).toBe(1);
      const llmRes = executeReadOnlyQueryTool(
        dbHandle.db,
        'recent-training',
        { from: sample },
        { range: '7D', units: 'metric', now: NOW },
      );
      expect(llmRes.ok).toBe(false);
    }
    expect(parseDatePrefix('2026-99-99x')).toBeNull();
  });

  it('B2: returns 0 for equal-instant cross-offset timestamps so id tie-breakers agree across engines', () => {
    expect(compareTimestampsAsc('2026-12-18T07:00:00Z', '2026-12-18T09:00:00+02:00')).toBe(0);
    expect(
      isPreferredSleepSession(
        { id: 'sleep-a', endedAt: '2026-12-18T09:00:00+02:00', durationSec: 28800 },
        { id: 'sleep-z', endedAt: '2026-12-18T07:00:00Z', durationSec: 28800 },
      ),
    ).toBe(true);
    expect(
      isPreferredSleepSession(
        { id: 'sleep-z', endedAt: '2026-12-18T07:00:00Z', durationSec: 28800 },
        { id: 'sleep-a', endedAt: '2026-12-18T09:00:00+02:00', durationSec: 28800 },
      ),
    ).toBe(false);

    const { db } = openMemDb();
    db.insert(sleepSessions)
      .values([
        {
          id: 'sleep-z',
          startedAt: '2026-12-17T23:00:00Z',
          endedAt: '2026-12-18T07:00:00Z',
          durationSec: 28800,
          deepSec: null,
          lightSec: null,
          remSec: null,
          awakeSec: null,
          efficiency: 88,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'sleep-a',
          startedAt: '2026-12-18T01:00:00+02:00',
          endedAt: '2026-12-18T09:00:00+02:00',
          durationSec: 28800,
          deepSec: null,
          lightSec: null,
          remSec: null,
          awakeSec: null,
          efficiency: 94,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const rec = queryRecovery(db, { range: '7D', now: NOW });
    const bio = queryBiometrics(db, { range: '7D', now: NOW });
    const exportReq = validateExportWorkbookRequest({ preset: 'full', range: '7D' }, 'metric', '7D');
    const exp = loadExportData(db, exportReq, { now: NOW });
    expect(rec.data.daily.find((d) => d.date === '2026-12-18')?.sleepEfficiencyPct).toBe(94);
    expect(bio.days.find((d) => d.date === '2026-12-18')?.sleepEfficiencyPct).toBe(94);
    expect(exp.dailyRollup.find((d) => d.date === '2026-12-18')?.sleepEfficiencyPct).toBe(94);

    db.insert(bodyMeasurements)
      .values([
        {
          id: 'bm-z',
          measuredAt: '2026-12-19T10:00:00Z',
          weightKg: 82.5,
          bodyFatPct: null,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'bm-a',
          measuredAt: '2026-12-19T12:00:00+02:00',
          weightKg: 80.1,
          bodyFatPct: null,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const rollup = queryRollup(db, { range: '7D', period: 'weekly', now: NOW });
    const dash = queryDashboard(db, { range: '7D', now: NOW });
    const trends = queryBodyTrends(db, { range: '7D', now: NOW });
    const expBody = loadExportData(db, exportReq, { now: NOW });
    const bioBody = queryBiometrics(db, { range: '7D', now: NOW });
    expect(rollup.data.buckets[0]?.latestWeightKg).toBe(82.5);
    expect(dash.dailyTargets.body.latestWeightKg).toBe(82.5);
    expect(trends.data.weight.latest).toBe(82.5);
    expect(expBody.dailyRollup.find((d) => d.date === '2026-12-19')?.weightKg).toBe(82.5);
    expect(bioBody.days.find((d) => d.date === '2026-12-19')?.weightKg).toBe(82.5);
  });

  it('drops malformed startedAt from bounded feed queries and malformed PR timestamps from same-day matching', () => {
    const { db } = openMemDb();
    db.insert(activities)
      .values([
        {
          id: 'act-good',
          externalId: 'act-good',
          source: 'google-health',
          type: 'run',
          name: 'Valid Run',
          startedAt: '2026-12-18T08:00:00Z',
          endedAt: '2026-12-18T08:30:00Z',
          durationSec: 1800,
          distanceM: 5000,
          caloriesKcal: 350,
          avgHrBpm: null,
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'act-bad',
          externalId: 'act-bad',
          source: 'google-health',
          type: 'run',
          name: 'Bad Timestamp Run',
          startedAt: 'not-a-timestamp',
          endedAt: 'not-a-timestamp',
          durationSec: 900,
          distanceM: 2000,
          caloriesKcal: 150,
          avgHrBpm: null,
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'act-rollover',
          externalId: 'act-rollover',
          source: 'google-health',
          type: 'run',
          name: 'Rollover Run',
          startedAt: '2026-02-30Z',
          endedAt: '2026-02-30Z',
          durationSec: 900,
          distanceM: 2000,
          caloriesKcal: 150,
          avgHrBpm: null,
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const balance = queryActivityBalance(db, {
      from: '2026-12-15',
      to: '2026-12-19',
      now: NOW,
    });
    expect(balance.data.googleActivitiesCount).toBe(1);
    expect(balance.data.googleDistanceM).toBe(5000);
    expect(balance.data.googleCaloriesKcal).toBe(350);

    const matched = matchPersonalRecordsForWorkout(
      { id: 'w-1', startedAt: '2026-12-19T10:00:00Z', endedAt: '2026-12-19T11:00:00Z' },
      new Set(['bench press']),
      [
        {
          id: 'pr-bad',
          workoutId: null,
          exerciseName: 'Bench Press',
          metricType: 'max_weight',
          value: 100,
          unit: 'kg',
          achievedAt: '2026-12-19bad-timestamp',
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ],
    );
    expect(matched).toEqual([]);
  });
});
