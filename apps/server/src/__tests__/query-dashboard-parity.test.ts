import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { TimeRange } from '@wb2/core/types';
import { queryDashboard } from '../dashboard/query.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { computeBiometricBaseline } from '../domain/biometric-baseline.js';
import {
  extractMuscleLoadFromWorkoutRawJson,
  parseFitbodWorkoutDetails,
} from '../fitbod/parsers.js';
import { extractGooglePersonalRange } from '../google/parsers.js';
import {
  queryActivityBalance,
  queryBodyTrends,
  queryExerciseProgress,
  queryMuscleBalance,
  queryRecentTraining,
  queryRecovery,
} from '../query/index.js';
import { getWorkoutDetail } from '../workouts/query.js';

const NOW = new Date('2026-12-19T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();
const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('query-engine vs dashboard formula parity & architectural contracts', () => {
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

  it('matches muscle load source precedence (workouts -> snapshots) and % of top muscle across both engines', () => {
    const { db } = openMemDb();

    db.insert(workouts)
      .values({
        id: 'fitbod:p-w1',
        externalId: 'p-w1',
        startedAt: '2026-12-18T10:00:00.000Z',
        endedAt: '2026-12-18T11:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 4000,
        muscleGroupsJson: JSON.stringify(['Chest', 'Legs']),
        isDuplicate: false,
        rawJson: JSON.stringify({
          units: { weight: 'kg' },
          data: {
            exercises: [
              {
                name: 'Bench Press',
                muscle_group_name: 'Chest',
                breakdowns: [{ reps: 10, weight_kg: 100 }, { reps: 10, weight_kg: 100 }],
              },
              {
                name: 'Squat',
                muscle_group_name: 'Legs',
                breakdowns: [{ reps: 10, weight_kg: 100 }],
              },
            ],
          },
        }),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    // Seed older + newer 4w snapshots; workouts must still take precedence when windowKey is omitted
    db.insert(muscleBalanceSnapshots)
      .values([
        {
          id: 'snap-old-chest',
          windowKey: '4w',
          muscleGroup: 'Back',
          volumeKg: 9999,
          setsCount: 99,
          percentage: 100,
          rawJson: '{}',
          capturedAt: '2026-12-10T00:00:00.000Z',
        },
        {
          id: 'snap-new-chest',
          windowKey: '4w',
          muscleGroup: 'Chest',
          volumeKg: 5000,
          setsCount: 20,
          percentage: 0.8,
          rawJson: '{}',
          capturedAt: '2026-12-18T00:00:00.000Z',
        },
        {
          id: 'snap-new-calves',
          windowKey: '4w',
          muscleGroup: 'Calves',
          volumeKg: 1000,
          setsCount: 5,
          percentage: 0.2,
          rawJson: '{}',
          capturedAt: '2026-12-18T00:00:00.000Z',
        },
      ])
      .run();

    const dash = queryDashboard(db, { range: '7D', now: NOW });
    const balance = queryMuscleBalance(db, { range: '7D', now: NOW });

    expect(dash.muscleLoad.source).toBe('workouts');
    expect(balance.data.source).toBe('workouts');
    expect(balance.data.muscles).toEqual(dash.muscleLoad.items);
    expect(balance.data.muscles.map((m) => [m.muscleGroup, m.percentage, m.neglected])).toEqual([
      ['Chest', 100, false],
      ['Legs', 50, true],
    ]);
  });

  it('matches snapshot-fallback % of top muscle and latest capturedAt filtering across both engines', () => {
    const { db } = openMemDb();

    db.insert(muscleBalanceSnapshots)
      .values([
        // Stale capture must be ignored by both engines
        {
          id: 'snap-stale-back',
          windowKey: '4w',
          muscleGroup: 'Back',
          volumeKg: 12000,
          setsCount: 40,
          percentage: 100,
          rawJson: '{}',
          capturedAt: '2026-12-01T00:00:00.000Z',
        },
        // Latest capture using 0..1 scale
        {
          id: 'snap-cur-chest',
          windowKey: '4w',
          muscleGroup: 'Chest',
          volumeKg: 5000,
          setsCount: 18,
          percentage: 0.8,
          rawJson: '{}',
          capturedAt: '2026-12-18T00:00:00.000Z',
        },
        {
          id: 'snap-cur-calves',
          windowKey: '4w',
          muscleGroup: 'Calves',
          volumeKg: 2500,
          setsCount: 9,
          percentage: 0.4,
          rawJson: '{}',
          capturedAt: '2026-12-18T00:00:00.000Z',
        },
      ])
      .run();

    const dash = queryDashboard(db, { range: '7D', now: NOW });
    const balance = queryMuscleBalance(db, { range: '7D', now: NOW });

    expect(dash.muscleLoad.source).toBe('snapshot-4w');
    expect(balance.data.source).toBe('snapshot-4w');
    expect(balance.data.muscles).toEqual(dash.muscleLoad.items);
    expect(balance.data.muscles.map((m) => [m.muscleGroup, m.percentage, m.neglected])).toEqual([
      ['Chest', 100, false],
      ['Calves', 50, true],
    ]);

    // Also confirm 0..100 percentageHint parity when volume/sets are zero
    const dbHint = openMemDb().db;
    dbHint
      .insert(muscleBalanceSnapshots)
      .values([
        {
          id: 'hint-chest',
          windowKey: '4w',
          muscleGroup: 'Chest',
          volumeKg: 0,
          setsCount: 0,
          percentage: 80,
          rawJson: '{}',
          capturedAt: '2026-12-18T00:00:00.000Z',
        },
        {
          id: 'hint-arms',
          windowKey: '4w',
          muscleGroup: 'Arms',
          volumeKg: 0,
          setsCount: 0,
          percentage: 40,
          rawJson: '{}',
          capturedAt: '2026-12-18T00:00:00.000Z',
        },
      ])
      .run();

    const dashHint = queryDashboard(dbHint, { range: '7D', now: NOW });
    const balHint = queryMuscleBalance(dbHint, { range: '7D', now: NOW });
    expect(balHint.data.muscles).toEqual(dashHint.muscleLoad.items);
    expect(balHint.data.muscles.map((m) => [m.muscleGroup, m.percentage, m.neglected])).toEqual([
      ['Chest', 100, false],
      ['Arms', 50, true],
    ]);
  });

  it('matches biometric baseline Google personalRange, latestValue comparison, default derived-30d, and derived-90d inclusive window', () => {
    // 1. Google personalRange + avg in-range (60) while latestValue is above (72)
    const googleDb = openMemDb().db;
    googleDb
      .insert(dailyHealthMetrics)
      .values([
        {
          date: '2026-12-15',
          steps: null,
          activeZoneMinutes: null,
          caloriesKcal: null,
          restingHeartRateBpm: 54,
          hrvMs: 48,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          date: '2026-12-19',
          steps: null,
          activeZoneMinutes: null,
          caloriesKcal: null,
          restingHeartRateBpm: 56,
          hrvMs: 72,
          rawJson: JSON.stringify({
            'daily-heart-rate-variability': {
              dailyHeartRateVariability: {
                dailyRmssd: 72,
                personalRange: { lowerBound: 52, upperBound: 66 },
              },
            },
          }),
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const gDash = queryDashboard(googleDb, { range: '7D', now: NOW });
    const gRec = queryRecovery(googleDb, { range: '7D', now: NOW });
    expect(gDash.dailyTargets.recovery.hrvRange).toMatchObject({
      source: 'google',
      min: 52,
      max: 66,
      status: 'above',
    });
    expect(gRec.data.hrv.baseline).toEqual(gDash.dailyTargets.recovery.hrvRange);

    // 2. Default derived-30d parity (no baselineDays override)
    const derivedDb = openMemDb().db;
    const sampleRows = [
      { date: '2026-11-18', hrv: 40 }, // outside 30 inclusive days (today - 31)
      { date: '2026-11-20', hrv: 50 }, // day 30 inclusive (2026-12-19 - 29)
      { date: '2026-12-14', hrv: 55 },
      { date: '2026-12-15', hrv: 60 },
      { date: '2026-12-16', hrv: 65 },
      { date: '2026-12-17', hrv: 70 },
      { date: '2026-12-18', hrv: 75 },
    ];
    derivedDb
      .insert(dailyHealthMetrics)
      .values(
        sampleRows.map((r) => ({
          date: r.date,
          steps: null,
          activeZoneMinutes: null,
          caloriesKcal: null,
          restingHeartRateBpm: null,
          hrvMs: r.hrv,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        })),
      )
      .run();

    const dDash = queryDashboard(derivedDb, { range: '7D', now: NOW });
    const dRec = queryRecovery(derivedDb, { range: '7D', now: NOW });
    expect(dRec.data.baselineDays).toBe(30);
    expect(dDash.dailyTargets.recovery.hrvRange.source).toBe('derived-30d');
    expect(dDash.dailyTargets.recovery.hrvRange.sampleCount).toBe(6); // excludes 2026-11-18
    expect(dRec.data.hrv.baseline).toEqual(dDash.dailyTargets.recovery.hrvRange);

    // 3. Explicit baselineDays=90 emits derived-90d and uses 90 inclusive UTC days (today - 89 .. today)
    // For 2026-12-19: today - 90 = 2026-09-20 (excluded); today - 89 = 2026-09-21 (included)
    derivedDb
      .insert(dailyHealthMetrics)
      .values([
        {
          date: '2026-09-20',
          steps: null,
          activeZoneMinutes: null,
          caloriesKcal: null,
          restingHeartRateBpm: null,
          hrvMs: 10,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          date: '2026-09-21',
          steps: null,
          activeZoneMinutes: null,
          caloriesKcal: null,
          restingHeartRateBpm: null,
          hrvMs: 45,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const rec90 = queryRecovery(derivedDb, { range: '7D', baselineDays: 90, now: NOW });
    expect(rec90.data.hrv.baseline.source).toBe('derived-90d');
    expect(rec90.data.hrv.baseline.sampleCount).toBe(8); // 6 inside 30d + 2026-11-18 + 2026-09-21; excludes 2026-09-20
  });

  it('uses identical 7D inclusive UTC calendar window (2026-12-13..2026-12-19) across dashboard and typed queries', () => {
    const { db } = openMemDb();

    db.insert(workouts)
      .values([
        {
          id: 'w-day8',
          externalId: 'w-day8',
          startedAt: '2026-12-12T15:00:00.000Z', // 8th calendar day ago -> excluded
          endedAt: '2026-12-12T16:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 999,
          muscleGroupsJson: JSON.stringify(['Chest']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-day7',
          externalId: 'w-day7',
          startedAt: '2026-12-13T08:00:00.000Z', // 7th inclusive calendar day -> included
          endedAt: '2026-12-13T09:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 1000,
          muscleGroupsJson: JSON.stringify(['Back']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    db.insert(dailyHealthMetrics)
      .values([
        {
          date: '2026-12-12',
          steps: 1000,
          activeZoneMinutes: 10,
          caloriesKcal: 2000,
          restingHeartRateBpm: 60,
          hrvMs: 40,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          date: '2026-12-13',
          steps: 8000,
          activeZoneMinutes: 30,
          caloriesKcal: 2500,
          restingHeartRateBpm: 54,
          hrvMs: 65,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const dash = queryDashboard(db, { range: '7D', now: NOW });
    const recent = queryRecentTraining(db, { range: '7D', now: NOW });
    const rec = queryRecovery(db, { range: '7D', now: NOW });
    const activity = queryActivityBalance(db, { range: '7D', now: NOW });
    const body = queryBodyTrends(db, { range: '7D', now: NOW });

    expect(dash.windowStartDate).toBe('2026-12-13');
    expect(dash.windowEndDate).toBe('2026-12-19');
    expect(dash.overview.workoutsCount).toBe(1);

    for (const q of [recent, rec, activity, body]) {
      expect(q.data.window.from?.slice(0, 10)).toBe('2026-12-13');
      expect(q.data.window.to.slice(0, 10)).toBe('2026-12-19');
    }
    expect(recent.data.workoutCount).toBe(1);
    expect(recent.data.workouts[0]?.id).toBe('w-day7');
    expect(rec.data.daily.map((d) => d.date)).toEqual(['2026-12-13']);
    expect(activity.data.fitbodWorkoutsCount).toBe(1);
    expect(activity.data.dailyActivity.daysCount).toBe(1);
    expect(body.data.dailyCaloriesKcal.sampleCount).toBe(1);
  });

  it('requires reps > 0 for set volume across queryRecentTraining, queryExerciseProgress, and getWorkoutDetail', () => {
    const { db } = openMemDb();

    db.insert(workouts)
      .values({
        id: 'fitbod:reps-test',
        externalId: 'reps-test',
        startedAt: '2026-12-18T10:00:00.000Z',
        endedAt: '2026-12-18T10:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 400,
        muscleGroupsJson: JSON.stringify(['Chest']),
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    db.insert(workoutSets)
      .values([
        {
          id: 'rs-0',
          workoutId: 'fitbod:reps-test',
          exerciseName: 'Bench Press',
          setOrder: 1,
          reps: 0,
          weightKg: 100,
          rawJson: '{}',
        },
        {
          id: 'rs-null',
          workoutId: 'fitbod:reps-test',
          exerciseName: 'Bench Press',
          setOrder: 2,
          reps: null,
          weightKg: 100,
          rawJson: '{}',
        },
        {
          id: 'rs-pos',
          workoutId: 'fitbod:reps-test',
          exerciseName: 'Bench Press',
          setOrder: 3,
          reps: 5,
          weightKg: 80,
          rawJson: '{}',
        },
      ])
      .run();

    const recent = queryRecentTraining(db, { range: '7D', now: NOW });
    const progress = queryExerciseProgress(db, { exercise: 'Bench Press', range: '7D', now: NOW });
    const detail = getWorkoutDetail(db, 'fitbod:reps-test');

    expect(recent.data.topExercises[0]?.totalVolumeKg).toBe(400);
    expect(progress.data.totalVolumeKg).toBe(400);
    expect(detail.exercises[0]?.totalVolumeKg).toBe(400);
  });

  it('delegates Fitbod rawJson parsing to fitbod/parsers.ts and reuses canonical rowToAppSettings', () => {
    const dashboardSrc = fs.readFileSync(path.join(SRC_ROOT, 'dashboard/query.ts'), 'utf8');
    const freshnessSrc = fs.readFileSync(path.join(SRC_ROOT, 'query/freshness.ts'), 'utf8');
    const workoutsDetailSrc = fs.readFileSync(path.join(SRC_ROOT, 'workouts/detail.ts'), 'utf8');
    const workoutsQuerySrc = fs.readFileSync(path.join(SRC_ROOT, 'workouts/query.ts'), 'utf8');

    expect(dashboardSrc).not.toMatch(/\bconst LB_TO_KG\b/);
    expect(dashboardSrc).not.toMatch(/\bfunction extractMuscleLoadFromWorkoutRaw\b/);

    expect(freshnessSrc).toMatch(/import\s*\{[^}]*\browToAppSettings\b[^}]*\}\s*from\s*'\.\.\/db\/settings\.js'/);
    expect(freshnessSrc).not.toMatch(/\btargetWorkoutsPerWeek\b/);

    expect(workoutsDetailSrc).toMatch(
      /import\s*\{[^}]*\bextractExerciseMuscleGroupsFromWorkoutRawJson\b[^}]*\}\s*from\s*'\.\.\/fitbod\/parsers\.js'/,
    );
    expect(workoutsDetailSrc).toMatch(
      /import\s*\{[^}]*\bcomputeSetVolumeKg\b[^}]*\}\s*from\s*'\.\.\/domain\/muscle-load\.js'/,
    );
    expect(workoutsDetailSrc).not.toMatch(/\bfunction extractMuscleGroupsFromWorkoutRaw\b/);
    expect(workoutsQuerySrc).not.toMatch(/\bfunction extractMuscleGroupsFromWorkoutRaw\b/);
  });

  it('uses resolved window.range in queryMuscleBalance when given an invalid runtime range', () => {
    const { db } = openMemDb();

    db.insert(muscleBalanceSnapshots)
      .values([
        {
          id: 'snap-4w-chest',
          windowKey: '4w',
          muscleGroup: 'Chest',
          volumeKg: 2000,
          setsCount: 10,
          percentage: 100,
          rawJson: '{}',
          capturedAt: NOW_ISO,
        },
        {
          id: 'snap-52w-back',
          windowKey: '52w',
          muscleGroup: 'Back',
          volumeKg: 9000,
          setsCount: 40,
          percentage: 100,
          rawJson: '{}',
          capturedAt: NOW_ISO,
        },
      ])
      .run();

    // Default active settings.timeRange is '7D' -> must fall back to '7D' and '4w'
    const res = queryMuscleBalance(db, { range: '14D' as TimeRange, now: NOW });
    expect(res.params.range).toBe('7D');
    expect(res.data.windowKey).toBe('4w');
    expect(res.data.source).toBe('snapshot-4w');
    expect(res.data.muscles.map((m) => m.muscleGroup)).toEqual(['Chest']);
  });

  it('guards non-finite lookbackDays, rejects negative Google personalRange bounds, validates explicitRange, and keeps RHR baseline parity', () => {
    const nanBaseline = computeBiometricBaseline({
      latestValue: 62,
      trailingSamples: [55, 60, 62, 65, 70],
      lookbackDays: Number.NaN,
    });
    expect(nanBaseline.source).toBe('derived-30d');

    const infBaseline = computeBiometricBaseline({
      latestValue: 62,
      trailingSamples: [55, 60, 62, 65, 70],
      lookbackDays: Number.POSITIVE_INFINITY,
    });
    expect(infBaseline.source).toBe('derived-30d');

    const explicitValid = computeBiometricBaseline({
      latestValue: 60,
      explicitRange: { min: 52, max: 66 },
      trailingSamples: [55, 60, 62, 65, 70],
    });
    expect(explicitValid).toMatchObject({
      source: 'google',
      min: 52,
      max: 66,
      status: 'in-range',
    });

    for (const badRange of [
      { min: -5, max: 10 },
      { min: 70, max: 50 },
      { min: Number.NaN, max: 66 },
      { min: 52, max: Number.POSITIVE_INFINITY },
    ]) {
      const fallback = computeBiometricBaseline({
        latestValue: 62,
        explicitRange: badRange,
        trailingSamples: [55, 60, 62, 65, 70],
      });
      expect(fallback.source).toBe('derived-30d');
    }

    expect(
      extractGooglePersonalRange(
        JSON.stringify({ personalRange: { lowerBound: -5, upperBound: 10 } }),
        'daily-heart-rate-variability',
      ),
    ).toBeNull();

    const { db } = openMemDb();
    db.insert(dailyHealthMetrics)
      .values(
        [52, 54, 55, 56, 58].map((rhr, idx) => ({
          date: `2026-12-1${4 + idx}`,
          steps: null,
          activeZoneMinutes: null,
          caloriesKcal: null,
          restingHeartRateBpm: rhr,
          hrvMs: null,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        })),
      )
      .run();

    const dash = queryDashboard(db, { range: '7D', now: NOW });
    const recNan = queryRecovery(db, { range: '7D', baselineDays: Number.NaN, now: NOW });
    expect(recNan.data.baselineDays).toBe(30);
    expect(recNan.data.rhr.baseline).toEqual(dash.dailyTargets.recovery.rhrRange);
    expect(dash.dailyTargets.recovery.rhrRange.source).toBe('derived-30d');
  });

  it('rounds fractional reps identically in parseFitbodWorkoutDetails and extractMuscleLoadFromWorkoutRawJson', () => {
    const rawPayload = {
      units: { weight: 'kg' },
      data: {
        exercises: [
          {
            name: 'Squat',
            muscle_group_name: 'Legs',
            breakdowns: [
              { reps: 0.4, weight_kg: 100 },
              { reps: 10.4, weight_kg: 100 },
            ],
          },
        ],
      },
    };
    const parsed = parseFitbodWorkoutDetails(
      rawPayload,
      {
        externalId: 'frac-reps',
        startedAt: NOW_ISO,
        endedAt: NOW_ISO,
        durationSec: 1800,
        totalVolumeKg: 0,
        muscleGroups: ['Legs'],
        rawJson: JSON.stringify(rawPayload),
      },
      NOW_ISO,
    );
    const extracted = extractMuscleLoadFromWorkoutRawJson(JSON.stringify(rawPayload));

    expect(parsed.workout.totalVolumeKg).toBe(1000);
    expect(extracted.get('Legs')?.volumeKg).toBe(1000);
    expect(extracted.get('Legs')?.setsCount).toBe(2);
  });

  it('handles SQL +-1d padding for non-fractional Z and positive-offset timestamps inside 7D window', () => {
    const { db } = openMemDb();
    db.insert(workouts)
      .values([
        {
          id: 'w-no-frac-z',
          externalId: 'w-no-frac-z',
          startedAt: '2026-12-13T00:00:00Z',
          endedAt: '2026-12-13T00:45:00Z',
          durationSec: 2700,
          totalVolumeKg: 500,
          muscleGroupsJson: JSON.stringify(['Chest']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-frac-z',
          externalId: 'w-frac-z',
          startedAt: '2026-12-13T00:00:00.000Z',
          endedAt: '2026-12-13T01:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 600,
          muscleGroupsJson: JSON.stringify(['Back']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-plus14',
          externalId: 'w-plus14',
          startedAt: '2026-12-19T23:00:00+14:00', // 2026-12-19T09:00:00Z (<= NOW)
          endedAt: '2026-12-19T23:45:00+14:00',
          durationSec: 2700,
          totalVolumeKg: 700,
          muscleGroupsJson: JSON.stringify(['Legs']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const recent = queryRecentTraining(db, { range: '7D', now: NOW });
    const dash = queryDashboard(db, { range: '7D', now: NOW });
    expect(recent.data.workoutCount).toBe(3);
    expect(dash.overview.workoutsCount).toBe(3);
    expect(recent.data.workouts.map((w) => w.id).sort()).toEqual([
      'w-frac-z',
      'w-no-frac-z',
      'w-plus14',
    ]);
  });

  it('prefers explicit 52w snapshot over workouts and ranks all 9 muscle groups before dashboard slices to 8', () => {
    const { db } = openMemDb();
    const nineGroups = [
      { name: 'Chest', vol: 1000 },
      { name: 'Back', vol: 900 },
      { name: 'Legs', vol: 800 },
      { name: 'Shoulders', vol: 700 },
      { name: 'Biceps', vol: 600 },
      { name: 'Triceps', vol: 500 },
      { name: 'Abs', vol: 400 },
      { name: 'Glutes', vol: 300 },
      { name: 'Calves', vol: 50 }, // 5% -> neglected, ranked 9th (outside top 8)
    ];

    db.insert(workouts)
      .values({
        id: 'w-9groups',
        externalId: 'w-9groups',
        startedAt: '2026-12-18T10:00:00.000Z',
        endedAt: '2026-12-18T11:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 5250,
        muscleGroupsJson: JSON.stringify(nineGroups.map((g) => g.name)),
        isDuplicate: false,
        rawJson: JSON.stringify({
          units: { weight: 'kg' },
          data: {
            exercises: nineGroups.map((g) => ({
              name: `${g.name} Press`,
              muscle_group_name: g.name,
              breakdowns: [{ reps: 1, weight_kg: g.vol }],
            })),
          },
        }),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    db.insert(muscleBalanceSnapshots)
      .values(
        nineGroups.map((g) => ({
          id: `snap-52w-${g.name.toLowerCase()}`,
          windowKey: '52w',
          muscleGroup: g.name,
          volumeKg: g.vol * 10,
          setsCount: 10,
          percentage: Math.round((g.vol / 1000) * 100),
          rawJson: '{}',
          capturedAt: NOW_ISO,
        })),
      )
      .run();

    const explicit52w = queryMuscleBalance(db, { range: '7D', windowKey: '52w', now: NOW });
    expect(explicit52w.data.source).toBe('snapshot-52w');
    expect(explicit52w.data.windowKey).toBe('52w');
    expect(explicit52w.data.muscles).toHaveLength(9);
    expect(explicit52w.data.neglectedMuscles[0]?.muscleGroup).toBe('Calves');

    const dash = queryDashboard(db, { range: '7D', now: NOW });
    expect(dash.muscleLoad.source).toBe('workouts');
    expect(dash.muscleLoad.items).toHaveLength(8);
    expect(dash.muscleLoad.items.some((m) => m.muscleGroup === 'Calves')).toBe(false);
    expect(dash.muscleLoad.neglected?.muscleGroup).toBe('Calves');
  });
});
