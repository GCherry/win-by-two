import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  activities,
  appSettings,
  bodyMeasurements,
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  oauthTokens,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  syncState,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { recomputeDeduplication, upsertDedupOverride } from '../dedup/engine.js';
import {
  queryActivityBalance,
  queryBodyTrends,
  queryCacheStatus,
  queryExerciseProgress,
  queryMuscleBalance,
  queryRecentTraining,
  queryRecovery,
  queryRollup,
  runNamedQuery,
} from '../query/index.js';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const RECENT_SYNC = '2026-12-21T11:30:00.000Z';
const STALE_SYNC = '2026-12-20T08:00:00.000Z';

function seedFullFixture(handle: Wb2DbHandle) {
  const { db } = handle;
  const nowIso = NOW.toISOString();

  db.insert(appSettings)
    .values({
      id: 1,
      unitSystem: 'imperial',
      themePalette: 'mint-gold-black',
      themeMode: 'dark',
      timeRange: '30D',
      targetWorkoutsPerWeek: 4,
      targetDailySteps: 10000,
      targetWeeklyAzm: 150,
      targetSleepSec: 28800,
      targetWeightKg: 80,
      targetBodyFatPct: 14,
      targetDailyCaloriesKcal: 2600,
      updatedAt: nowIso,
    })
    .run();

  db.insert(oauthTokens)
    .values([
      {
        source: 'fitbod',
        accessToken: 'fb-access',
        refreshToken: 'fb-refresh',
        tokenType: 'Bearer',
        scope: 'workouts:read',
        expiresAt: '2026-12-21T12:05:00.000Z',
        refreshTokenExpiresAt: '2026-12-28T12:00:00.000Z',
        updatedAt: nowIso,
      },
      {
        source: 'google-health',
        accessToken: 'gh-access',
        refreshToken: 'gh-refresh',
        tokenType: 'Bearer',
        scope: 'googlehealth',
        expiresAt: '2026-12-21T13:00:00.000Z',
        refreshTokenExpiresAt: '2026-12-28T12:00:00.000Z',
        updatedAt: nowIso,
      },
    ])
    .run();

  db.insert(syncState)
    .values([
      {
        source: 'fitbod',
        status: 'connected',
        lastSyncedAt: RECENT_SYNC,
        lastAttemptAt: RECENT_SYNC,
        updatedAt: nowIso,
      },
      {
        source: 'google-health',
        status: 'connected',
        lastSyncedAt: RECENT_SYNC,
        lastAttemptAt: RECENT_SYNC,
        updatedAt: nowIso,
      },
    ])
    .run();

  db.insert(workouts)
    .values([
      {
        id: 'fb-w1',
        externalId: 'ext-w1',
        startedAt: '2026-12-20T10:00:00.000Z',
        endedAt: '2026-12-20T10:50:00.000Z',
        durationSec: 3000,
        totalVolumeKg: 5000,
        muscleGroupsJson: JSON.stringify(['Chest', 'Triceps']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'fb-w2',
        externalId: 'ext-w2',
        startedAt: '2026-12-18T10:00:00.000Z',
        endedAt: '2026-12-18T10:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 4200,
        muscleGroupsJson: JSON.stringify(['Back', 'Biceps']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      // Two zero-volume cardio workouts within 5m -> one will be deduplicated
      {
        id: 'fb-cardio-1',
        externalId: 'ext-c1',
        startedAt: '2026-12-19T08:00:00.000Z',
        endedAt: '2026-12-19T08:30:00.000Z',
        durationSec: 1800,
        totalVolumeKg: 0,
        muscleGroupsJson: JSON.stringify(['Cardio']),
        rawJson: '{"rich":true}',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'fb-cardio-2',
        externalId: 'ext-c2',
        startedAt: '2026-12-19T08:02:00.000Z',
        endedAt: '2026-12-19T08:27:00.000Z',
        durationSec: 1500,
        totalVolumeKg: 0,
        muscleGroupsJson: JSON.stringify(['Cardio']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ])
    .run();

  db.insert(workoutSets)
    .values([
      {
        id: 'set-1',
        workoutId: 'fb-w1',
        exerciseName: 'Barbell Bench Press',
        setOrder: 1,
        reps: 5,
        weightKg: 100,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      },
      {
        id: 'set-2',
        workoutId: 'fb-w1',
        exerciseName: 'Barbell Bench Press',
        setOrder: 2,
        reps: 5,
        weightKg: 100,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      },
      {
        id: 'set-3',
        workoutId: 'fb-w2',
        exerciseName: 'Barbell Row',
        setOrder: 1,
        reps: 8,
        weightKg: 80,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      },
    ])
    .run();

  db.insert(personalRecords)
    .values([
      {
        id: 'pr-1',
        exerciseName: 'Barbell Bench Press',
        metricType: 'max_weight',
        value: 100,
        unit: 'kg',
        achievedAt: '2026-12-20T10:25:00.000Z',
        workoutId: 'fb-w1',
        rawJson: '{}',
        updatedAt: nowIso,
      },
    ])
    .run();

  db.insert(muscleBalanceSnapshots)
    .values([
      {
        id: 'mb-1',
        windowKey: '4w',
        muscleGroup: 'Chest',
        volumeKg: 5000,
        setsCount: 18,
        percentage: 45,
        rawJson: '{}',
        capturedAt: '2026-12-20T12:00:00.000Z',
      },
      {
        id: 'mb-2',
        windowKey: '4w',
        muscleGroup: 'Back',
        volumeKg: 4200,
        setsCount: 15,
        percentage: 38,
        rawJson: '{}',
        capturedAt: '2026-12-20T12:00:00.000Z',
      },
      {
        id: 'mb-3',
        windowKey: '4w',
        muscleGroup: 'Calves',
        volumeKg: 400,
        setsCount: 3,
        percentage: 17,
        rawJson: '{}',
        capturedAt: '2026-12-20T12:00:00.000Z',
      },
    ])
    .run();

  db.insert(strengthScoreSnapshots)
    .values({
      id: 'ss-1',
      overallScore: 84,
      muscleScoresJson: JSON.stringify({ Chest: 88, Back: 85, Calves: 62 }),
      rawJson: '{}',
      capturedAt: '2026-12-20T12:00:00.000Z',
    })
    .run();

  db.insert(activities)
    .values([
      // Overlaps fb-w1 (within 15m, within 20% duration) -> deduplicated by default
      {
        id: 'gh-a-overlap',
        source: 'google-health',
        externalId: 'gh-1',
        name: 'Strength Training',
        startedAt: '2026-12-20T10:02:00.000Z',
        endedAt: '2026-12-20T10:50:00.000Z',
        durationSec: 2880,
        distanceM: null,
        caloriesKcal: 340,
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      // Distinct Google Health run
      {
        id: 'gh-a-run',
        source: 'google-health',
        externalId: 'gh-2',
        name: 'Morning Run',
        startedAt: '2026-12-17T07:00:00.000Z',
        endedAt: '2026-12-17T07:35:00.000Z',
        durationSec: 2100,
        distanceM: 5000,
        caloriesKcal: 420,
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ])
    .run();

  // 6 days of daily metrics for baseline + window
  const dailySeed = [
    { date: '2026-12-10', steps: 9000, azm: 20, cal: 2450, rhr: 55, hrv: 58 },
    { date: '2026-12-11', steps: 9500, azm: 25, cal: 2500, rhr: 56, hrv: 60 },
    { date: '2026-12-12', steps: 10500, azm: 30, cal: 2550, rhr: 54, hrv: 62 },
    { date: '2026-12-13', steps: 11000, azm: 35, cal: 2600, rhr: 53, hrv: 65 },
    { date: '2026-12-18', steps: 10200, azm: 40, cal: 2620, rhr: 55, hrv: 61 },
    { date: '2026-12-20', steps: 12000, azm: 45, cal: 2700, rhr: 54, hrv: 64 },
  ];
  for (const d of dailySeed) {
    db.insert(dailyHealthMetrics)
      .values({
        date: d.date,
        steps: d.steps,
        activeZoneMinutes: d.azm,
        caloriesKcal: d.cal,
        restingHeartRateBpm: d.rhr,
        hrvMs: d.hrv,
        rawJson: '{}',
        updatedAt: nowIso,
      })
      .run();
  }

  db.insert(sleepSessions)
    .values([
      {
        id: 'sl-1',
        startedAt: '2026-12-19T23:00:00.000Z',
        endedAt: '2026-12-20T07:00:00.000Z',
        durationSec: 28800,
        deepSec: 5400,
        lightSec: 15000,
        remSec: 7200,
        awakeSec: 1200,
        efficiency: 95.5,
        rawJson: '{}',
        updatedAt: nowIso,
      },
      {
        id: 'sl-2',
        startedAt: '2026-12-17T23:30:00.000Z',
        endedAt: '2026-12-18T06:30:00.000Z',
        durationSec: 25200,
        deepSec: 4500,
        lightSec: 13500,
        remSec: 6000,
        awakeSec: 1200,
        efficiency: 92.0,
        rawJson: '{}',
        updatedAt: nowIso,
      },
    ])
    .run();

  db.insert(bodyMeasurements)
    .values([
      {
        id: 'bm-1',
        measuredAt: '2026-12-15T07:00:00.000Z',
        weightKg: 82.0,
        bodyFatPct: 15.2,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: nowIso,
      },
      {
        id: 'bm-2',
        measuredAt: '2026-12-20T07:00:00.000Z',
        weightKg: 81.2,
        bodyFatPct: 14.8,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: nowIso,
      },
    ])
    .run();

  recomputeDeduplication(db);
}

describe('cache-first typed read-only query layer', () => {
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

  it('answers all 7 queries accurately with freshness metadata and active units', () => {
    const handle = openMemDb();
    seedFullFixture(handle);

    const recent = queryRecentTraining(handle.db, { now: NOW, range: '7D' });
    expect(recent.freshness.partialSource).toBe(false);
    expect(recent.freshness.warnings).toEqual([]);
    expect(recent.freshness.unitSystem).toBe('imperial');
    // fb-cardio-2 is hidden as an in-source cardio duplicate
    expect(recent.data.workoutCount).toBe(3);
    expect(recent.data.hiddenDuplicates).toBe(1);
    expect(recent.data.totalVolumeKg).toBe(9200);
    expect(recent.data.totalVolumeLabel).toContain('lb');
    expect(recent.data.personalRecords).toHaveLength(1);
    expect(recent.data.personalRecords[0]!.formattedValue).toBe('220.5 lb');

    const recentMetric = queryRecentTraining(handle.db, {
      now: NOW,
      range: '7D',
      units: 'metric',
    });
    expect(recentMetric.data.personalRecords[0]!.formattedValue).toBe('100.0 kg');

    // Default queryMuscleBalance matches Dashboard workouts-first precedence
    const balance = queryMuscleBalance(handle.db, { now: NOW, range: '30D' });
    expect(balance.data.source).toBe('workouts');
    expect(balance.data.muscles.map((m) => m.muscleGroup)).toEqual(['Chest', 'Triceps', 'Back', 'Biceps', 'Cardio']);
    expect(balance.data.neglectedMuscles.map((m) => m.muscleGroup)).toEqual(['Cardio']);
    expect(balance.data.strengthScore?.overallScore).toBe(84);

    // Explicit windowKey selects matching snapshots with canonical % of top muscle
    const balanceSnap = queryMuscleBalance(handle.db, {
      now: NOW,
      range: '30D',
      windowKey: '4w',
    });
    expect(balanceSnap.data.source).toBe('snapshot-4w');
    expect(balanceSnap.data.muscles.map((m) => m.muscleGroup)).toEqual(['Chest', 'Back', 'Calves']);
    expect(balanceSnap.data.neglectedMuscles.map((m) => m.muscleGroup)).toEqual(['Calves']);

    const recovery = queryRecovery(handle.db, { now: NOW, range: '7D', baselineDays: 30 });
    expect(recovery.data.sleep.nightsCount).toBe(2);
    expect(recovery.data.sleep.avgDurationSec).toBe(27000);
    expect(recovery.data.sleep.avgDurationLabel).toBe('7.5h');
    expect(recovery.data.hrv.baseline.source).toBe('derived-30d');
    expect(recovery.data.hrv.baseline.status).toBe('in-range');
    expect(recovery.data.rhr.baseline.status).toBe('in-range');

    const activity = queryActivityBalance(handle.db, { now: NOW, range: '7D' });
    // 4 workouts + 2 activities = 6 raw; fb-cardio-2 and gh-a-overlap hidden = 4 deduplicated
    expect(activity.data.dedup.totalRaw).toBe(6);
    expect(activity.data.dedup.totalDeduplicated).toBe(4);
    expect(activity.data.dedup.hiddenDuplicates).toBe(2);
    expect(activity.data.fitbodWorkoutsCount).toBe(3);
    expect(activity.data.googleActivitiesCount).toBe(1);
    expect(activity.data.googleDistanceM).toBe(5000);
    expect(activity.data.googleDistanceLabel).toBe('3.11 mi');

    const body = queryBodyTrends(handle.db, { now: NOW, range: '30D' });
    expect(body.data.weight.start).toBe(82);
    expect(body.data.weight.latest).toBe(81.2);
    expect(body.data.weight.delta).toBe(-0.8);
    expect(body.data.bodyFatPct.delta).toBe(-0.4);
    expect(body.data.dailyCaloriesKcal.sampleCount).toBe(6);

    const weekly = queryRollup(handle.db, { now: NOW, period: 'weekly', range: '30D' });
    expect(weekly.data.buckets.length).toBeGreaterThanOrEqual(2);
    expect(weekly.data.buckets[0]!.periodKey).toMatch(/^\d{4}-W\d{2}$/);

    const monthly = queryRollup(handle.db, { now: NOW, period: 'monthly', range: '30D' });
    expect(monthly.data.buckets).toHaveLength(1);
    expect(monthly.data.buckets[0]!.periodKey).toBe('2026-12');

    const status = queryCacheStatus(handle.db, { now: NOW });
    expect(status.data.tableCounts.workouts).toBe(4);
    expect(status.data.tableCounts.activities).toBe(2);
    expect(status.data.tableCounts.sleepSessions).toBe(2);
  });

  it('respects includeDuplicates and dedup_overrides in query results', () => {
    const handle = openMemDb();
    seedFullFixture(handle);

    const withDups = queryActivityBalance(handle.db, {
      now: NOW,
      range: '7D',
      includeDuplicates: true,
    });
    expect(withDups.data.recentItems).toHaveLength(6);

    // Override fb-w1 vs gh-a-overlap to keep-both
    upsertDedupOverride(
      handle.db,
      {
        primaryRecordId: 'fb-w1',
        secondaryRecordId: 'gh-a-overlap',
        action: 'keep-both',
      },
      NOW,
    );

    const afterOverride = queryActivityBalance(handle.db, { now: NOW, range: '7D' });
    expect(afterOverride.data.dedup.hiddenDuplicates).toBe(1);
    expect(afterOverride.data.googleActivitiesCount).toBe(2);
  });

  it('returns graceful partial-source results with warnings when one source is missing or stale', () => {
    const handle = openMemDb();
    const nowIso = NOW.toISOString();

    handle.db
      .insert(syncState)
      .values([
        {
          source: 'fitbod',
          status: 'connected',
          lastSyncedAt: STALE_SYNC,
          lastAttemptAt: STALE_SYNC,
          updatedAt: nowIso,
        },
        {
          source: 'google-health',
          status: 'needs-reconnect',
          lastSyncedAt: null,
          lastErrorCode: 'auth_revoked',
          lastErrorMessage: 'Auth revoked (401/invalid_grant) — Reconnect required',
          updatedAt: nowIso,
        },
      ])
      .run();

    handle.db
      .insert(workouts)
      .values({
        id: 'fb-only-1',
        externalId: 'fb-only-1',
        startedAt: '2026-12-20T09:00:00.000Z',
        endedAt: '2026-12-20T09:40:00.000Z',
        durationSec: 2400,
        totalVolumeKg: 3000,
        muscleGroupsJson: JSON.stringify(['Legs']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const activity = queryActivityBalance(handle.db, { now: NOW, range: '7D' });
    expect(activity.freshness.partialSource).toBe(true);
    expect(activity.freshness.sources.fitbod.isStale).toBe(true);
    expect(activity.freshness.sources['google-health'].state).toBe('needs-reconnect');
    expect(activity.freshness.warnings.length).toBeGreaterThanOrEqual(2);
    expect(activity.data.fitbodWorkoutsCount).toBe(1);
    expect(activity.data.googleActivitiesCount).toBe(0);
  });

  it('remains strictly read-only on an empty database without inserting app_settings', () => {
    const handle = openMemDb();
    const status = runNamedQuery(handle.db, 'status', { now: NOW });
    expect(status.freshness.partialSource).toBe(true);
    const settingsRows = handle.db.select().from(appSettings).all();
    expect(settingsRows).toHaveLength(0);
  });

  it('tracks per-exercise weight, volume, Epley 1RM, matching PRs, and availableExercises', () => {
    const handle = openMemDb();
    const nowIso = NOW.toISOString();
    handle.db
      .insert(workouts)
      .values([
        {
          id: 'ep-w1',
          externalId: 'ep-w1',
          startedAt: '2026-12-01T14:00:00.000Z',
          endedAt: '2026-12-01T15:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 2000,
          muscleGroupsJson: JSON.stringify(['Chest']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'ep-w2',
          externalId: 'ep-w2',
          startedAt: '2026-12-15T14:00:00.000Z',
          endedAt: '2026-12-15T15:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 2500,
          muscleGroupsJson: JSON.stringify(['Chest']),
          isDuplicate: false,
          rawJson: '{}',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 'ep-w-dup',
          externalId: 'ep-w-dup',
          startedAt: '2026-12-15T14:05:00.000Z',
          endedAt: '2026-12-15T15:00:00.000Z',
          durationSec: 3300,
          totalVolumeKg: 9999,
          muscleGroupsJson: JSON.stringify(['Chest']),
          isDuplicate: true,
          rawJson: '{}',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ])
      .run();

    handle.db
      .insert(workoutSets)
      .values([
        { id: 'es-1', workoutId: 'ep-w1', exerciseName: 'Barbell Bench Press', setOrder: 1, reps: 5, weightKg: 80, rawJson: '{}' },
        { id: 'es-2', workoutId: 'ep-w2', exerciseName: 'Barbell Bench Press', setOrder: 1, reps: 5, weightKg: 90, rawJson: '{}' },
        { id: 'es-3', workoutId: 'ep-w-dup', exerciseName: 'Barbell Bench Press', setOrder: 1, reps: 5, weightKg: 200, rawJson: '{}' },
        { id: 'es-4', workoutId: 'ep-w2', exerciseName: 'Incline Dumbbell Press', setOrder: 2, reps: 10, weightKg: 30, rawJson: '{}' },
      ])
      .run();

    handle.db
      .insert(personalRecords)
      .values({
        id: 'ep-pr1',
        exerciseName: 'Barbell Bench Press',
        metricType: 'max_weight',
        value: 90,
        unit: 'kg',
        achievedAt: '2026-12-15T14:30:00.000Z',
        workoutId: 'ep-w2',
        rawJson: '{}',
        updatedAt: nowIso,
      })
      .run();

    const exact = queryExerciseProgress(handle.db, {
      exercise: 'barbell bench press',
      range: '90D',
      units: 'metric',
      now: NOW,
    });
    expect(exact.query).toBe('exercise-progress');
    expect(exact.data.matchedExercises).toEqual(['Barbell Bench Press']);
    expect(exact.data.sessionsCount).toBe(2);
    expect(exact.data.bestWeightKg).toBe(90);
    expect(exact.data.weightDeltaKg).toBe(10);
    expect(exact.data.bestEstimated1RmKg).toBe(105);
    expect(exact.data.personalRecords).toHaveLength(1);
    expect(exact.data.availableExercises).toEqual(['Barbell Bench Press', 'Incline Dumbbell Press']);

    const substr = queryExerciseProgress(handle.db, {
      exercise: 'press',
      range: '90D',
      units: 'metric',
      now: NOW,
    });
    expect(substr.data.matchedExercises).toEqual(['Barbell Bench Press', 'Incline Dumbbell Press']);

    const withDup = queryExerciseProgress(handle.db, {
      exercise: 'barbell bench press',
      range: '90D',
      includeDuplicates: true,
      now: NOW,
    });
    expect(withDup.data.sessionsCount).toBe(3);
    expect(withDup.data.bestWeightKg).toBe(200);

    // Pre-slice metrics must remain honest when limit < matched session count
    const limited = queryExerciseProgress(handle.db, {
      exercise: 'barbell bench press',
      range: '90D',
      units: 'metric',
      limit: 1,
      now: NOW,
    });
    expect(limited.data.sessions).toHaveLength(1);
    expect(limited.data.sessions[0]?.workoutId).toBe('ep-w2');
    expect(limited.data.sessionsCount).toBe(2);
    expect(limited.data.weightDeltaKg).toBe(10);
    expect(limited.data.totalVolumeKg).toBe(850);
  });

  it('normalizes sleep.targetSec=0 to null and does not mark all-zero muscle groups neglected', () => {
    const handle = openMemDb();
    const nowIso = NOW.toISOString();
    handle.db
      .insert(appSettings)
      .values({
        id: 1,
        unitSystem: 'imperial',
        themePalette: 'mint-gold-black',
        themeMode: 'dark',
        timeRange: '7D',
        targetSleepSec: 0,
        updatedAt: nowIso,
      })
      .run();
    handle.db
      .insert(muscleBalanceSnapshots)
      .values([
        {
          id: 'z-1',
          windowKey: '4w',
          muscleGroup: 'Chest',
          volumeKg: 0,
          setsCount: 0,
          percentage: 0,
          rawJson: '{}',
          capturedAt: nowIso,
        },
        {
          id: 'z-2',
          windowKey: '4w',
          muscleGroup: 'Back',
          volumeKg: 0,
          setsCount: 0,
          percentage: 0,
          rawJson: '{}',
          capturedAt: nowIso,
        },
      ])
      .run();

    const recovery = queryRecovery(handle.db, { now: NOW, range: '7D' });
    expect(recovery.data.sleep.targetSec).toBeNull();
    expect(recovery.data.sleep.targetLabel).toBeNull();
    expect(recovery.data.sleep.targetDeltaSec).toBeNull();

    const balance = queryMuscleBalance(handle.db, { now: NOW, range: '7D' });
    expect(balance.data.muscles).toHaveLength(2);
    expect(balance.data.muscles.every((m) => m.percentage === 0 && m.neglected === false)).toBe(true);
    expect(balance.data.neglectedMuscles).toEqual([]);
  });
});
