import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { DashboardResponse } from '@wb2/core/types';
import { createApp } from '../app.js';
import { queryDashboard } from '../dashboard/query.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  activities,
  appSettings,
  bodyMeasurements,
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { queryBodyTrends } from '../query/index.js';
import { recordSyncState } from '../shared/sync-state.js';

const NOW = new Date('2026-12-19T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();

const handles: Wb2DbHandle[] = [];

function makeDb(): Wb2DbHandle {
  const handle = createDb(':memory:');
  handles.push(handle);
  return handle;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

function seedFullFixtures(dbHandle: Wb2DbHandle) {
  const { db } = dbHandle;

  recordSyncState(db, 'fitbod', {
    status: 'connected',
    lastSyncedAt: '2026-12-19T11:45:00.000Z',
    updatedAt: NOW_ISO,
  });
  recordSyncState(db, 'google-health', {
    status: 'connected',
    lastSyncedAt: '2026-12-19T11:50:00.000Z',
    updatedAt: NOW_ISO,
  });

  // 2 non-duplicate workouts inside 7D + 1 duplicate inside 7D (must be excluded) + 1 older workout in Nov
  db.insert(workouts)
    .values([
      {
        id: 'fitbod:w1',
        externalId: 'w1',
        startedAt: '2026-12-18T14:00:00.000Z',
        endedAt: '2026-12-18T15:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 4000,
        muscleGroupsJson: JSON.stringify(['Chest', 'Legs']),
        dedupGroupId: 'dedup:1',
        isDuplicate: false,
        rawJson: JSON.stringify({
          units: { weight: 'kg' },
          data: {
            exercises: [
              {
                name: 'Bench Press',
                muscle_group_name: 'Chest',
                breakdowns: [
                  { reps: 10, weight_kg: 100 },
                  { reps: 10, weight_kg: 100 },
                  { reps: 10, weight_kg: 100 },
                ],
              },
              {
                name: 'Goblet Squat',
                muscle_group_name: 'Legs',
                breakdowns: [
                  { reps: 10, weight_kg: 50 },
                  { reps: 10, weight_kg: 50 },
                ],
              },
            ],
          },
        }),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'fitbod:w2',
        externalId: 'w2',
        startedAt: '2026-12-15T14:00:00.000Z',
        endedAt: '2026-12-15T14:50:00.000Z',
        durationSec: 3000,
        totalVolumeKg: 2500,
        muscleGroupsJson: JSON.stringify(['Back']),
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: JSON.stringify({
          units: { weight: 'kg' },
          data: {
            exercises: [
              {
                name: 'Barbell Row',
                muscle_group_name: 'Back',
                breakdowns: [
                  { reps: 10, weight_kg: 100 },
                  { reps: 15, weight_kg: 100 },
                ],
              },
            ],
          },
        }),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'fitbod:w-dup',
        externalId: 'w-dup',
        startedAt: '2026-12-18T14:02:00.000Z',
        endedAt: '2026-12-18T15:02:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 9999,
        muscleGroupsJson: JSON.stringify(['Shoulders']),
        dedupGroupId: 'dedup:1',
        isDuplicate: true,
        rawJson: JSON.stringify({}),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'fitbod:w-old',
        externalId: 'w-old',
        startedAt: '2026-11-25T14:00:00.000Z',
        endedAt: '2026-11-25T14:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 3500,
        muscleGroupsJson: JSON.stringify(['Chest']),
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: JSON.stringify({}),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(workoutSets)
    .values([
      {
        id: 's-old-1',
        workoutId: 'fitbod:w-old',
        exerciseName: 'Incline Press',
        setOrder: 1,
        reps: 10,
        weightKg: 80,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      },
    ])
    .run();

  // 1 non-duplicate Google Health activity + 1 duplicate overlapping w1 (must be excluded)
  db.insert(activities)
    .values([
      {
        id: 'gh:a1',
        source: 'google-health',
        externalId: 'a1',
        name: 'Outdoor Run',
        startedAt: '2026-12-17T08:00:00.000Z',
        endedAt: '2026-12-17T08:30:00.000Z',
        durationSec: 1800,
        distanceM: 5000,
        caloriesKcal: 360,
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'gh:a-dup',
        source: 'google-health',
        externalId: 'a-dup',
        name: 'Strength Training',
        startedAt: '2026-12-18T14:05:00.000Z',
        endedAt: '2026-12-18T15:05:00.000Z',
        durationSec: 3600,
        distanceM: null,
        caloriesKcal: 280,
        dedupGroupId: 'dedup:1',
        isDuplicate: true,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'gh:a-nov',
        source: 'google-health',
        externalId: 'a-nov',
        name: 'Cycle',
        startedAt: '2026-11-12T10:00:00.000Z',
        endedAt: '2026-11-12T10:45:00.000Z',
        durationSec: 2700,
        distanceM: 12000,
        caloriesKcal: 450,
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  // 7 days of daily health metrics inside trailing 30D so derived p10-p90 baseline builds
  const dailyRows = [
    { date: '2026-12-10', steps: 9000, azm: 20, kcal: 2400, rhr: 52, hrv: 50 },
    { date: '2026-12-11', steps: 9500, azm: 25, kcal: 2450, rhr: 54, hrv: 55 },
    { date: '2026-12-14', steps: 10000, azm: 30, kcal: 2500, rhr: 55, hrv: 60 },
    { date: '2026-12-16', steps: 11000, azm: 40, kcal: 2600, rhr: 56, hrv: 65 },
    { date: '2026-12-17', steps: 8000, azm: 15, kcal: 2350, rhr: 58, hrv: 70 },
    { date: '2026-12-18', steps: 10500, azm: 50, kcal: 2700, rhr: 57, hrv: 75 },
    { date: '2026-12-19', steps: 12000, azm: 45, kcal: 2800, rhr: 56, hrv: 62 },
  ];
  db.insert(dailyHealthMetrics)
    .values(
      dailyRows.map((r) => ({
        date: r.date,
        steps: r.steps,
        activeZoneMinutes: r.azm,
        caloriesKcal: r.kcal,
        restingHeartRateBpm: r.rhr,
        hrvMs: r.hrv,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })),
    )
    .run();

  db.insert(sleepSessions)
    .values([
      {
        id: 'sleep-1',
        startedAt: '2026-12-17T23:00:00Z',
        endedAt: '2026-12-18T07:00:00Z',
        durationSec: 28800,
        deepSec: 5400,
        lightSec: 14400,
        remSec: 7200,
        awakeSec: 1800,
        efficiency: 93.8,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
      {
        id: 'sleep-2',
        startedAt: '2026-12-18T23:30:00Z',
        endedAt: '2026-12-19T06:30:00Z',
        durationSec: 25200,
        deepSec: 4200,
        lightSec: 13200,
        remSec: 6000,
        awakeSec: 1800,
        efficiency: 88.2,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(bodyMeasurements)
    .values([
      {
        id: 'wt-1',
        measuredAt: '2026-12-13T07:00:00Z',
        weightKg: 82.0,
        bodyFatPct: null,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
      {
        id: 'wt-2',
        measuredAt: '2026-12-19T07:00:00Z',
        weightKg: 81.0,
        bodyFatPct: null,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
      {
        id: 'bf-1',
        measuredAt: '2026-12-19T07:00:00Z',
        weightKg: null,
        bodyFatPct: 15.2,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(strengthScoreSnapshots)
    .values([
      {
        id: 'str-1',
        overallScore: 74,
        muscleScoresJson: '{}',
        rawJson: '{}',
        capturedAt: '2026-12-13T10:00:00Z',
      },
      {
        id: 'str-2',
        overallScore: 78,
        muscleScoresJson: '{}',
        rawJson: '{}',
        capturedAt: '2026-12-19T10:00:00Z',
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
        achievedAt: '2026-12-18T14:30:00Z',
        workoutId: 'fitbod:w1',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
      {
        id: 'pr-old',
        exerciseName: 'Squat',
        metricType: 'max_weight',
        value: 140,
        unit: 'kg',
        achievedAt: '2026-10-01T14:30:00Z',
        workoutId: null,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
    ])
    .run();
}

describe('GET /api/dashboard', () => {
  it('returns deduplicated SI dashboard data across all 5 ranges and custom months with zero synthetic scores', async () => {
    const dbHandle = makeDb();
    seedFullFixtures(dbHandle);
    const app = createApp({ dbHandle, now: () => NOW });

    const res7 = await app.request('/api/dashboard?range=7D');
    expect(res7.status).toBe(200);
    const rawText = await res7.text();
    expect(rawText).not.toMatch(/readinessScore|sleepScore/i);

    const d7 = JSON.parse(rawText) as DashboardResponse;
    expect(d7.range).toBe('7D');
    expect(d7.windowStartDate).toBe('2026-12-13');
    expect(d7.windowEndDate).toBe('2026-12-19');
    expect(d7.windowDays).toBe(7);

    // Duplicate workout (9999 kg) must be excluded!
    expect(d7.overview.workoutsCount).toBe(2);
    expect(d7.overview.totalVolumeKg).toBe(6500);
    expect(d7.overview.workoutsTargetWeekly).toBe(4);
    expect(d7.overview.workoutsTargetPeriod).toBe(4);
    expect(d7.overview.strengthScore).toBe(78);
    expect(d7.overview.strengthScoreDelta).toBe(4);
    expect(d7.overview.avgDailySteps).toBe(10300);
    expect(d7.overview.totalAzm).toBe(180);
    expect(d7.overview.azmTargetPeriod).toBe(150);
    expect(d7.overview.weightDeltaKg).toBe(-1);

    // Derived 30D p10-p90 baseline ranges (7 samples >= 5)
    expect(d7.dailyTargets.recovery.hrvRange.source).toBe('derived-30d');
    expect(d7.dailyTargets.recovery.hrvRange.sampleCount).toBe(7);
    expect(d7.dailyTargets.recovery.hrvRange.min).toBe(53);
    expect(d7.dailyTargets.recovery.hrvRange.max).toBe(72);
    expect(d7.dailyTargets.recovery.hrvRange.status).toBe('in-range');

    expect(d7.dailyTargets.sleep.nightsCount).toBe(2);
    expect(d7.dailyTargets.sleep.avgDurationSec).toBe(27000);
    expect(d7.dailyTargets.body.latestWeightKg).toBe(81);
    expect(d7.dailyTargets.body.latestBodyFatPct).toBe(15.2);
    expect(d7.dailyTargets.calories.avgDailyKcal).toBe(2590);

    // Dual-Wave day granularity
    expect(d7.waveGranularity).toBe('day');
    expect(d7.waveSeries).toHaveLength(7);
    const dec18 = d7.waveSeries.find((p) => p.bucketKey === '2026-12-18');
    expect(dec18?.volumeKg).toBe(4000); // excludes duplicate w-dup
    expect(dec18?.hrvMs).toBe(75);

    // Workout-derived muscle load: Chest 3000kg (100%), Back 2500kg (83%), Legs 1000kg (33% neglected)
    expect(d7.muscleLoad.source).toBe('workouts');
    expect(d7.muscleLoad.items[0]?.muscleGroup).toBe('Chest');
    expect(d7.muscleLoad.items[0]?.percentage).toBe(100);
    expect(d7.muscleLoad.items[2]?.muscleGroup).toBe('Legs');
    expect(d7.muscleLoad.items[2]?.percentage).toBe(33);
    expect(d7.muscleLoad.items[2]?.neglected).toBe(true);
    expect(d7.muscleLoad.neglected?.muscleGroup).toBe('Legs');

    // Recent PRs filtered to 7D window
    expect(d7.recentPrs).toHaveLength(1);
    expect(d7.recentPrs[0]?.exerciseName).toBe('Barbell Bench Press');

    // Attendance calendar excludes duplicate Google Health activity on Dec 18
    expect(d7.attendance.month).toBe('2026-12');
    expect(d7.attendance.label).toBe('Dec 2026');
    const cal18 = d7.attendance.days.find((d) => d.date === '2026-12-18');
    expect(cal18?.fitbodWorkouts).toBe(1);
    expect(cal18?.cardioActivities).toBe(0);
    const cal17 = d7.attendance.days.find((d) => d.date === '2026-12-17');
    expect(cal17?.cardioActivities).toBe(1);

    // 30D scales weekly targets proportionally and includes November workout
    const res30 = await app.request('/api/dashboard?range=30D');
    const d30 = (await res30.json()) as DashboardResponse;
    expect(d30.overview.workoutsCount).toBe(3);
    expect(d30.overview.workoutsTargetPeriod).toBe(17);
    expect(d30.overview.azmTargetPeriod).toBe(643);
    expect(d30.waveGranularity).toBe('day');
    expect(d30.waveSeries).toHaveLength(30);

    // 90D & YTD use week granularity; All uses month granularity
    const d90 = (await (await app.request('/api/dashboard?range=90D')).json()) as DashboardResponse;
    expect(d90.waveGranularity).toBe('week');
    expect(d90.recentPrs).toHaveLength(2);

    const dYtd = (await (await app.request('/api/dashboard?range=YTD')).json()) as DashboardResponse;
    expect(dYtd.waveGranularity).toBe('week');

    const dAll = (await (await app.request('/api/dashboard?range=All')).json()) as DashboardResponse;
    expect(dAll.waveGranularity).toBe('month');

    // Custom calendar month navigation
    const dNov = (await (await app.request('/api/dashboard?range=7D&month=2026-11')).json()) as DashboardResponse;
    expect(dNov.attendance.month).toBe('2026-11');
    expect(dNov.attendance.label).toBe('Nov 2026');
    expect(dNov.attendance.days.find((d) => d.date === '2026-11-12')?.cardioActivities).toBe(1);
    expect(dNov.attendance.days.find((d) => d.date === '2026-11-25')?.fitbodWorkouts).toBe(1);
  });

  it('prefers explicit Google personal range bounds and reports building when < 5 samples exist', async () => {
    const dbHandle = makeDb();
    dbHandle.db
      .insert(dailyHealthMetrics)
      .values([
        {
          date: '2026-12-18',
          steps: 9000,
          activeZoneMinutes: 30,
          caloriesKcal: 2400,
          restingHeartRateBpm: 61,
          hrvMs: 70,
          rawJson: JSON.stringify({
            'daily-heart-rate-variability': {
              dailyHeartRateVariability: {
                dailyRmssd: 70,
                personalRange: { lowerBound: 52, upperBound: 66 },
              },
            },
          }),
          updatedAt: NOW_ISO,
        },
        {
          date: '2026-12-19',
          steps: 9200,
          activeZoneMinutes: 20,
          caloriesKcal: 2450,
          restingHeartRateBpm: 55,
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

    const app = createApp({ dbHandle, now: () => NOW });
    const data = (await (await app.request('/api/dashboard?range=7D')).json()) as DashboardResponse;

    expect(data.dailyTargets.recovery.hrvRange).toMatchObject({
      min: 52,
      max: 66,
      source: 'google',
      status: 'above',
    });
    expect(data.dailyTargets.recovery.rhrRange).toMatchObject({
      min: null,
      max: null,
      source: 'insufficient',
      sampleCount: 2,
      status: 'building',
    });
  });

  it('falls back to muscle_balance_snapshots when workout-derived groups are absent', async () => {
    const dbHandle = makeDb();
    dbHandle.db
      .insert(muscleBalanceSnapshots)
      .values([
        {
          id: 'snap-4w-chest',
          windowKey: '4w',
          muscleGroup: 'Chest',
          volumeKg: 5000,
          setsCount: 20,
          percentage: 0.9,
          rawJson: '{}',
          capturedAt: NOW_ISO,
        },
        {
          id: 'snap-4w-calves',
          windowKey: '4w',
          muscleGroup: 'Calves',
          volumeKg: 1000,
          setsCount: 5,
          percentage: 0.2,
          rawJson: '{}',
          capturedAt: NOW_ISO,
        },
        {
          id: 'snap-52w-back',
          windowKey: '52w',
          muscleGroup: 'Back',
          volumeKg: 25000,
          setsCount: 100,
          percentage: 0.95,
          rawJson: '{}',
          capturedAt: NOW_ISO,
        },
      ])
      .run();

    const app = createApp({ dbHandle, now: () => NOW });
    const d7 = (await (await app.request('/api/dashboard?range=7D')).json()) as DashboardResponse;
    expect(d7.muscleLoad.source).toBe('snapshot-4w');
    expect(d7.muscleLoad.items[0]?.muscleGroup).toBe('Chest');
    expect(d7.muscleLoad.neglected?.muscleGroup).toBe('Calves');

    const d90 = (await (await app.request('/api/dashboard?range=90D')).json()) as DashboardResponse;
    expect(d90.muscleLoad.source).toBe('snapshot-52w');
    expect(d90.muscleLoad.items[0]?.muscleGroup).toBe('Back');
  });

  it('handles Fitbod-only, Google-only, and empty DB states gracefully', async () => {
    const emptyDb = makeDb();
    const emptyApp = createApp({ dbHandle: emptyDb, now: () => NOW });
    const emptyData = (await (await emptyApp.request('/api/dashboard')).json()) as DashboardResponse;
    expect(emptyData.availability).toEqual({
      hasFitbodData: false,
      hasGoogleHealthData: false,
      fitbodWorkoutCount: 0,
      googleHealthDayCount: 0,
      hasAnyFitbodCache: false,
      hasAnyGoogleHealthCache: false,
    });
    expect(emptyData.overview.totalVolumeKg).toBeNull();
    expect(emptyData.overview.avgDailySteps).toBeNull();
    expect(emptyData.muscleLoad.source).toBe('none');
    expect(emptyData.waveSeries).toHaveLength(7);

    // Fitbod-only DB
    const fitbodDb = makeDb();
    fitbodDb.db
      .insert(workouts)
      .values({
        id: 'fitbod:only1',
        externalId: 'only1',
        startedAt: '2026-12-19T08:00:00Z',
        endedAt: '2026-12-19T09:00:00Z',
        durationSec: 3600,
        totalVolumeKg: 3000,
        muscleGroupsJson: JSON.stringify(['Quads']),
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();
    const fitbodApp = createApp({ dbHandle: fitbodDb, now: () => NOW });
    const fitbodData = (await (await fitbodApp.request('/api/dashboard')).json()) as DashboardResponse;
    expect(fitbodData.availability.hasFitbodData).toBe(true);
    expect(fitbodData.availability.hasGoogleHealthData).toBe(false);
    expect(fitbodData.overview.totalVolumeKg).toBe(3000);
    expect(fitbodData.dailyTargets.recovery.latestHrvMs).toBeNull();

    // Google-Health-only DB
    const googleDb = makeDb();
    googleDb.db
      .insert(dailyHealthMetrics)
      .values({
        date: '2026-12-19',
        steps: 10200,
        activeZoneMinutes: 35,
        caloriesKcal: 2500,
        restingHeartRateBpm: 54,
        hrvMs: 65,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();
    const googleApp = createApp({ dbHandle: googleDb, now: () => NOW });
    const googleData = (await (await googleApp.request('/api/dashboard')).json()) as DashboardResponse;
    expect(googleData.availability.hasFitbodData).toBe(false);
    expect(googleData.availability.hasGoogleHealthData).toBe(true);
    expect(googleData.overview.totalVolumeKg).toBeNull();
    expect(googleData.overview.avgDailySteps).toBe(10200);
  });

  it('selects neglected muscle group across all ranked muscles even when ranked 9th+', async () => {
    const dbHandle = makeDb();
    const groups = [
      { name: 'Chest', kg: 1000 },
      { name: 'Back', kg: 950 },
      { name: 'Quads', kg: 900 },
      { name: 'Glutes', kg: 850 },
      { name: 'Shoulders', kg: 800 },
      { name: 'Hamstrings', kg: 750 },
      { name: 'Biceps', kg: 700 },
      { name: 'Triceps', kg: 650 },
      { name: 'Calves', kg: 150 },
    ];
    dbHandle.db
      .insert(workouts)
      .values({
        id: 'fitbod:fullbody',
        externalId: 'fullbody',
        startedAt: '2026-12-19T08:00:00Z',
        endedAt: '2026-12-19T09:15:00Z',
        durationSec: 4500,
        totalVolumeKg: 6750,
        muscleGroupsJson: JSON.stringify(groups.map((g) => g.name)),
        isDuplicate: false,
        rawJson: JSON.stringify({
          units: { weight: 'kg' },
          data: {
            exercises: groups.map((g) => ({
              name: `${g.name} Exercise`,
              muscle_group_name: g.name,
              breakdowns: [{ reps: 10, weight_kg: g.kg / 10 }],
            })),
          },
        }),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    const app = createApp({ dbHandle, now: () => NOW });
    const data = (await (await app.request('/api/dashboard?range=7D')).json()) as DashboardResponse;
    expect(data.muscleLoad.items).toHaveLength(8);
    expect(data.muscleLoad.neglected).toMatchObject({
      muscleGroup: 'Calves',
      percentage: 15,
      neglected: true,
    });
  });

  it('fails closed with 400 on invalid range or month query parameters', async () => {
    const dbHandle = makeDb();
    const app = createApp({ dbHandle, now: () => NOW });

    expect((await app.request('/api/dashboard?range=14D')).status).toBe(400);
    expect((await app.request('/api/dashboard?month=2026-13')).status).toBe(400);
    expect((await app.request('/api/dashboard?month=0000-01')).status).toBe(400);
    expect((await app.request('/api/dashboard?month=bad')).status).toBe(400);
  });

  it('does not mark all-zero muscle groups as neglected and normalizes zero targets to null', async () => {
    const dbHandle = makeDb();
    dbHandle.db
      .insert(muscleBalanceSnapshots)
      .values([
        {
          id: 'zero-chest',
          windowKey: '4w',
          muscleGroup: 'Chest',
          volumeKg: 0,
          setsCount: 0,
          percentage: 0,
          rawJson: '{}',
          capturedAt: NOW_ISO,
        },
        {
          id: 'zero-back',
          windowKey: '4w',
          muscleGroup: 'Back',
          volumeKg: 0,
          setsCount: 0,
          percentage: 0,
          rawJson: '{}',
          capturedAt: NOW_ISO,
        },
      ])
      .run();

    const app = createApp({ dbHandle, now: () => NOW });
    const putRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targets: {
          workoutsPerWeek: 0,
          dailySteps: 0,
          weeklyAzm: 0,
          sleepSec: 0,
        },
      }),
    });
    expect(putRes.status).toBe(200);

    const data = (await (await app.request('/api/dashboard?range=7D')).json()) as DashboardResponse;
    expect(data.muscleLoad.items).toHaveLength(2);
    expect(data.muscleLoad.items.every((item) => item.percentage === 0 && item.neglected === false)).toBe(true);
    expect(data.muscleLoad.neglected).toBeNull();
    expect(data.overview.workoutsTargetWeekly).toBeNull();
    expect(data.overview.workoutsTargetPeriod).toBeNull();
    expect(data.overview.stepsTargetDaily).toBeNull();
    expect(data.overview.azmTargetWeekly).toBeNull();
    expect(data.overview.azmTargetPeriod).toBeNull();
    expect(data.dailyTargets.sleep.targetSec).toBeNull();
  });

  it('normalizes direct-SQLite zero targets for weight, bodyFat, and dailyCaloriesKcal to null', () => {
    const dbHandle = makeDb();
    dbHandle.db
      .insert(appSettings)
      .values({
        id: 1,
        targetWeightKg: 0,
        targetBodyFatPct: 0,
        targetDailyCaloriesKcal: 0,
        updatedAt: NOW_ISO,
      })
      .onConflictDoUpdate({
        target: appSettings.id,
        set: {
          targetWeightKg: 0,
          targetBodyFatPct: 0,
          targetDailyCaloriesKcal: 0,
          updatedAt: NOW_ISO,
        },
      })
      .run();
    const row = dbHandle.db.select().from(appSettings).where(eq(appSettings.id, 1)).get();
    expect(row?.targetWeightKg).toBe(0);
    expect(row?.targetBodyFatPct).toBe(0);
    expect(row?.targetDailyCaloriesKcal).toBe(0);

    const dash = queryDashboard(dbHandle.db, { range: '7D', now: NOW });
    expect(dash.dailyTargets.body.targetWeightKg).toBeNull();
    expect(dash.dailyTargets.body.targetBodyFatPct).toBeNull();
    expect(dash.dailyTargets.calories.targetDailyKcal).toBeNull();

    const bodyTrends = queryBodyTrends(dbHandle.db, { range: '7D', now: NOW });
    expect(bodyTrends.data.weight.target).toBeNull();
    expect(bodyTrends.data.bodyFatPct.target).toBeNull();
    expect(bodyTrends.data.dailyCaloriesKcal.target).toBeNull();
  });
});
