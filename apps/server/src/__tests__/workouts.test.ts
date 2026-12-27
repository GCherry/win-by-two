import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActivityDetailResponse,
  BiometricsResponse,
  PersonalRecordsResponse,
  UnifiedFeedResponse,
  WorkoutDetailResponse,
} from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  personalRecords,
  sleepSessions,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { recomputeDeduplication } from '../dedup/engine.js';
import { queryActivityBalance } from '../query/index.js';
import { getWorkoutDetail } from '../workouts/query.js';

const FIXED_NOW = '2026-12-19T08:00:00.000Z';

function seedWorkout(
  dbHandle: Wb2DbHandle,
  overrides: Partial<typeof workouts.$inferInsert> & { id: string; startedAt: string },
) {
  const durationSec = overrides.durationSec ?? 3600;
  const startedMs = Date.parse(overrides.startedAt);
  const endedAt = overrides.endedAt ?? new Date(startedMs + durationSec * 1000).toISOString();
  dbHandle.db
    .insert(workouts)
    .values({
      id: overrides.id,
      externalId: overrides.externalId ?? overrides.id,
      startedAt: overrides.startedAt,
      endedAt,
      durationSec,
      totalVolumeKg: overrides.totalVolumeKg ?? 2400,
      muscleGroupsJson: overrides.muscleGroupsJson ?? JSON.stringify(['Chest', 'Quads']),
      dedupGroupId: overrides.dedupGroupId ?? null,
      isDuplicate: overrides.isDuplicate ?? false,
      rawJson: overrides.rawJson ?? JSON.stringify({}),
      createdAt: overrides.createdAt ?? FIXED_NOW,
      updatedAt: overrides.updatedAt ?? FIXED_NOW,
    })
    .run();
}

function seedActivity(
  dbHandle: Wb2DbHandle,
  overrides: Partial<typeof activities.$inferInsert> & { id: string; startedAt: string },
) {
  const durationSec = overrides.durationSec ?? 2400;
  const startedMs = Date.parse(overrides.startedAt);
  const endedAt = overrides.endedAt ?? new Date(startedMs + durationSec * 1000).toISOString();
  dbHandle.db
    .insert(activities)
    .values({
      id: overrides.id,
      source: overrides.source ?? 'google-health',
      externalId: overrides.externalId ?? overrides.id,
      name: overrides.name ?? 'Morning Run',
      startedAt: overrides.startedAt,
      endedAt,
      durationSec,
      distanceM: overrides.distanceM ?? 5000,
      caloriesKcal: overrides.caloriesKcal ?? 380,
      dedupGroupId: overrides.dedupGroupId ?? null,
      isDuplicate: overrides.isDuplicate ?? false,
      rawJson: overrides.rawJson ?? JSON.stringify({}),
      createdAt: overrides.createdAt ?? FIXED_NOW,
      updatedAt: overrides.updatedAt ?? FIXED_NOW,
    })
    .run();
}

describe('workouts, activities, personal records, and biometrics API routes', () => {
  let dbHandle: Wb2DbHandle;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    dbHandle = createDb(':memory:');
    app = createApp({
      dbHandle,
      now: () => new Date(FIXED_NOW),
    });
  });

  afterEach(() => {
    dbHandle.close();
  });

  it('returns grouped workout detail with muscleGroup, SI volume, explicit & compound PR matches, and feed prCount', async () => {
    seedWorkout(dbHandle, {
      id: 'fitbod:w1',
      startedAt: '2026-12-18T10:00:00.000Z',
      endedAt: '2026-12-18T11:00:00.000Z',
      durationSec: 3600,
      totalVolumeKg: 1950,
      muscleGroupsJson: JSON.stringify(['Chest', 'Quads']),
      rawJson: JSON.stringify({
        data: {
          sets: [
            { exercise_name: 'Barbell Bench Press', muscle_group_name: 'Chest' },
            { exercise_name: 'Back Squat', primary_muscle: 'Quads' },
            { exercise_name: 'Plank', muscleGroup: 'Abs' },
          ],
        },
      }),
    });

    dbHandle.db
      .insert(workoutSets)
      .values([
        {
          id: 's1',
          workoutId: 'fitbod:w1',
          exerciseName: 'Barbell Bench Press',
          setOrder: 1,
          reps: 5,
          weightKg: 80,
          durationSec: null,
          distanceM: null,
          rawJson: '{}',
        },
        {
          id: 's2',
          workoutId: 'fitbod:w1',
          exerciseName: 'Barbell Bench Press',
          setOrder: 2,
          reps: 5,
          weightKg: 100,
          durationSec: null,
          distanceM: null,
          rawJson: '{}',
        },
        {
          id: 's3',
          workoutId: 'fitbod:w1',
          exerciseName: 'Back Squat',
          setOrder: 3,
          reps: 10,
          weightKg: 105,
          durationSec: null,
          distanceM: null,
          rawJson: '{}',
        },
        {
          id: 's4',
          workoutId: 'fitbod:w1',
          exerciseName: 'Plank',
          setOrder: 4,
          reps: null,
          weightKg: null,
          durationSec: 60,
          distanceM: null,
          rawJson: '{}',
        },
      ])
      .run();

    seedWorkout(dbHandle, {
      id: 'fitbod:w-other',
      startedAt: '2026-12-18T11:00:00.000Z',
      durationSec: 1800,
    });

    dbHandle.db
      .insert(personalRecords)
      .values([
        // Explicit workoutId match (max_weight)
        {
          id: 'pr:bench:weight',
          exerciseName: 'Barbell Bench Press',
          metricType: 'max_weight',
          value: 100,
          unit: 'kg',
          achievedAt: '2026-12-18T10:25:00.000Z',
          workoutId: 'fitbod:w1',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // Live Fitbod compound PR (workoutId: null), case-insensitive name, within ±1h of end
        {
          id: 'pr:squat:reps',
          exerciseName: 'back squat',
          metricType: 'max_reps',
          value: 10,
          unit: 'reps',
          achievedAt: '2026-12-18T11:45:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // Live Fitbod compound PR (workoutId: null), same UTC date, max_volume_set matching s3 (105*10 = 1050)
        {
          id: 'pr:squat:vol',
          exerciseName: 'Back Squat',
          metricType: 'max_volume_set',
          value: 1050.2,
          unit: 'kg',
          achievedAt: '2026-12-18T23:30:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // Exercise-level PR attached even though no single set matches threshold
        {
          id: 'pr:bench:unmatched-set',
          exerciseName: 'Barbell Bench Press',
          metricType: 'max_weight',
          value: 120,
          unit: 'kg',
          achievedAt: '2026-12-18T10:30:00.000Z',
          workoutId: 'fitbod:w1',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // Unrelated PR on a different day must NOT match
        {
          id: 'pr:squat:other-day',
          exerciseName: 'Back Squat',
          metricType: 'max_weight',
          value: 140,
          unit: 'kg',
          achievedAt: '2026-12-10T10:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // PR explicitly linked to a DIFFERENT workout must NOT match fitbod:w1 even on same day
        {
          id: 'pr:bench:other-workout',
          exerciseName: 'Barbell Bench Press',
          metricType: 'max_weight',
          value: 100,
          unit: 'kg',
          achievedAt: '2026-12-18T11:00:00.000Z',
          workoutId: 'fitbod:w-other',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // Non-kg max_volume_set PR must NOT match kg set volume even if numerically equal
        {
          id: 'pr:bench:non-kg-vol',
          exerciseName: 'Barbell Bench Press',
          metricType: 'max_volume_set',
          value: 400,
          unit: 'lb',
          achievedAt: '2026-12-18T10:30:00.000Z',
          workoutId: 'fitbod:w1',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    // Check overlapping activity links cleanly into workout detail AND feed prCount
    seedActivity(dbHandle, {
      id: 'google-health:overlap:1',
      startedAt: '2026-12-18T10:04:00.000Z',
      durationSec: 3500,
    });
    recomputeDeduplication(dbHandle.db);

    const feedRes = await app.request('/api/workouts-activities?range=7D');
    expect(feedRes.status).toBe(200);
    const feed = (await feedRes.json()) as UnifiedFeedResponse;
    expect(feed.items.find((i) => i.id === 'fitbod:w1')?.prCount).toBe(5);
    expect(feed.items.find((i) => i.id === 'fitbod:w1')?.duplicateCount).toBe(1);

    // Test both /detail?id=... and /:id routes
    const detailQueryRes = await app.request('/api/workouts/detail?id=fitbod%3Aw1');
    expect(detailQueryRes.status).toBe(200);
    const detailParamRes = await app.request('/api/workouts/fitbod%3Aw1');
    expect(detailParamRes.status).toBe(200);

    const detail = (await detailQueryRes.json()) as WorkoutDetailResponse;
    const detailViaParam = (await detailParamRes.json()) as WorkoutDetailResponse;
    expect(detailViaParam).toEqual(detail);

    expect(detail.workout.id).toBe('fitbod:w1');
    expect(detail.workout.prCount).toBe(5);
    expect(detail.workout.duplicateCount).toBe(1);
    expect(detail.exerciseCount).toBe(3);
    expect(detail.setsCount).toBe(4);
    expect(detail.prs).toHaveLength(5);
    expect(detail.prs.some((p) => p.id === 'pr:bench:other-workout')).toBe(false);

    // Exercise ordering preserves first-appearance setOrder
    expect(detail.exercises.map((e) => e.exerciseName)).toEqual([
      'Barbell Bench Press',
      'Back Squat',
      'Plank',
    ]);

    const bench = detail.exercises[0]!;
    expect(bench.muscleGroup).toBe('Chest');
    expect(bench.setsCount).toBe(2);
    expect(bench.totalVolumeKg).toBe(900);
    expect(bench.prs).toHaveLength(3);
    expect(bench.sets[0]?.volumeKg).toBe(400);
    expect(bench.sets[0]?.isPr).toBe(false);
    expect(bench.sets[1]?.volumeKg).toBe(500);
    expect(bench.sets[1]?.isPr).toBe(true);
    expect(bench.sets[1]?.prMetricTypes).toEqual(['max_weight']);

    const squat = detail.exercises[1]!;
    expect(squat.muscleGroup).toBe('Quads');
    expect(squat.totalVolumeKg).toBe(1050);
    expect(squat.prs).toHaveLength(2);
    expect(squat.sets[0]?.isPr).toBe(true);
    expect(squat.sets[0]?.prMetricTypes.sort()).toEqual(['max_reps', 'max_volume_set']);

    const plank = detail.exercises[2]!;
    expect(plank.muscleGroup).toBe('Abs');
    expect(plank.sets[0]?.volumeKg).toBeNull();
    expect(plank.sets[0]?.isPr).toBe(false);

    // Error handling
    expect((await app.request('/api/workouts/detail')).status).toBe(400);
    expect((await app.request('/api/workouts/detail?id=   ')).status).toBe(400);
    expect((await app.request('/api/workouts/detail?id=fitbod%3Amissing')).status).toBe(404);
    expect((await app.request('/api/workouts/fitbod%3Amissing')).status).toBe(404);
  });

  it('returns activity detail for slash-containing Google Health IDs with parsed metrics and graceful nulls', async () => {
    const slashId = 'google-health:exercise:users/me/dataTypes/exercise/dataPoints/123';
    seedActivity(dbHandle, {
      id: slashId,
      startedAt: '2026-12-17T07:00:00.000Z',
      durationSec: 2100,
      distanceM: 5200,
      caloriesKcal: 410,
      name: 'Outdoor Run',
      rawJson: JSON.stringify({
        exercise: {
          exerciseType: 'RUNNING',
          metricsSummary: {
            averageHeartRateBeatsPerMinute: 152,
            maxHeartRateBeatsPerMinute: 176,
            activeZoneMinutes: 31,
            steps: 5400,
            elevationGainMillimeters: 84500,
          },
        },
      }),
    });

    const minimalId = 'google-health:exercise:minimal';
    seedActivity(dbHandle, {
      id: minimalId,
      startedAt: '2026-12-16T07:00:00.000Z',
      durationSec: 1200,
      rawJson: '{not-valid-json',
    });

    const res = await app.request(`/api/activities/detail?id=${encodeURIComponent(slashId)}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ActivityDetailResponse;
    expect(body.activity.id).toBe(slashId);
    expect(body.activity.prCount).toBe(0);
    expect(body.metrics).toEqual({
      exerciseType: 'RUNNING',
      avgHeartRateBpm: 152,
      maxHeartRateBpm: 176,
      activeZoneMinutes: 31,
      steps: 5400,
      elevationGainM: 84.5,
    });

    const minRes = await app.request(`/api/activities/${encodeURIComponent(minimalId)}`);
    expect(minRes.status).toBe(200);
    const minBody = (await minRes.json()) as ActivityDetailResponse;
    expect(minBody.metrics).toEqual({
      exerciseType: null,
      avgHeartRateBpm: null,
      maxHeartRateBpm: null,
      activeZoneMinutes: null,
      steps: null,
      elevationGainM: null,
    });

    expect((await app.request('/api/activities/detail')).status).toBe(400);
    expect((await app.request('/api/activities/detail?id=')).status).toBe(400);
    expect((await app.request('/api/activities/detail?id=missing')).status).toBe(404);
    expect((await app.request('/api/activities/missing')).status).toBe(404);
  });

  it('filters personal records by range, preserves distinct exercises across filter, applies limit, and fails closed', async () => {
    dbHandle.db
      .insert(personalRecords)
      .values([
        {
          id: 'pr:1',
          exerciseName: 'Bench Press',
          metricType: 'max_weight',
          value: 100,
          unit: 'kg',
          achievedAt: '2026-12-18T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:2',
          exerciseName: 'Deadlift',
          metricType: 'max_weight',
          value: 160,
          unit: 'kg',
          achievedAt: '2026-12-17T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:3',
          exerciseName: 'bench press',
          metricType: 'max_reps',
          value: 12,
          unit: 'reps',
          achievedAt: '2026-12-16T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:4',
          exerciseName: 'Overhead Press',
          metricType: 'max_weight',
          value: 60,
          unit: 'kg',
          achievedAt: '2026-11-25T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    const filteredRes = await app.request(
      '/api/personal-records?range=7D&exercise=BENCH%20PRESS&limit=1',
    );
    expect(filteredRes.status).toBe(200);
    const filtered = (await filteredRes.json()) as PersonalRecordsResponse;
    expect(filtered.range).toBe('7D');
    expect(filtered.exercise).toBe('BENCH PRESS');
    expect(filtered.totalCount).toBe(2);
    // Distinct exercises come from full 7D range before applying exercise filter
    expect(filtered.exercises).toEqual(['Bench Press', 'Deadlift']);
    expect(filtered.records).toHaveLength(1);
    expect(filtered.records[0]?.id).toBe('pr:1');

    const allRes = await app.request('/api/personal-records?range=All');
    const all = (await allRes.json()) as PersonalRecordsResponse;
    expect(all.totalCount).toBe(4);
    expect(all.exercises).toEqual(['Bench Press', 'Deadlift', 'Overhead Press']);

    const badQueries = [
      'range=invalid',
      'limit=0',
      'limit=-5',
      'limit=12abc',
      'limit=1001',
    ];
    for (const q of badQueries) {
      const res = await app.request(`/api/personal-records?${q}`);
      expect(res.status, `expected 400 for ?${q}`).toBe(400);
    }
  });

  it('merges daily health metrics, longest sleep session, and newest body composition without synthetic scores', async () => {
    dbHandle.db
      .insert(dailyHealthMetrics)
      .values([
        {
          date: '2026-12-18',
          steps: 10500,
          activeZoneMinutes: 45,
          caloriesKcal: 2650,
          restingHeartRateBpm: 52,
          hrvMs: 68.4,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          date: '2026-12-10',
          steps: 8000,
          activeZoneMinutes: 20,
          caloriesKcal: 2200,
          restingHeartRateBpm: 55,
          hrvMs: 60.1,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    dbHandle.db
      .insert(sleepSessions)
      .values([
        // Shorter nap on 2026-12-18 must lose to longer night session
        {
          id: 'sleep:nap',
          startedAt: '2026-12-18T14:00:00.000Z',
          endedAt: '2026-12-18T14:40:00.000Z',
          durationSec: 2400,
          deepSec: 300,
          lightSec: 1800,
          remSec: 0,
          awakeSec: 300,
          efficiency: 87.5,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'sleep:main',
          startedAt: '2026-12-17T23:00:00.000Z',
          endedAt: '2026-12-18T06:45:00.000Z',
          durationSec: 27900,
          deepSec: 5400,
          lightSec: 14400,
          remSec: 6300,
          awakeSec: 1800,
          efficiency: 93.5,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    dbHandle.db
      .insert(bodyMeasurements)
      .values([
        {
          id: 'body:morning-weight',
          measuredAt: '2026-12-18T07:00:00.000Z',
          weightKg: 80.2,
          bodyFatPct: null,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'body:morning-bf',
          measuredAt: '2026-12-18T07:05:00.000Z',
          weightKg: null,
          bodyFatPct: 14.3,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'body:evening-weight',
          measuredAt: '2026-12-18T20:00:00.000Z',
          weightKg: 80.7,
          bodyFatPct: null,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // Body-only day in window
        {
          id: 'body:prev-day',
          measuredAt: '2026-12-17T07:00:00.000Z',
          weightKg: 80.0,
          bodyFatPct: null,
          source: 'google-health',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    const res7d = await app.request('/api/biometrics?range=7D');
    expect(res7d.status).toBe(200);
    const body7d = (await res7d.json()) as BiometricsResponse;
    expect(body7d.range).toBe('7D');
    expect(body7d.windowStartDate).toBe('2026-12-13');
    expect(body7d.windowEndDate).toBe('2026-12-19');
    expect(body7d.days.map((d) => d.date)).toEqual(['2026-12-18', '2026-12-17']);

    const dec18 = body7d.days[0]!;
    expect(dec18).toEqual({
      date: '2026-12-18',
      sleepDurationSec: 27900,
      sleepEfficiencyPct: 93.5,
      sleepDeepSec: 5400,
      sleepLightSec: 14400,
      sleepRemSec: 6300,
      sleepAwakeSec: 1800,
      hrvMs: 68.4,
      restingHeartRateBpm: 52,
      steps: 10500,
      activeZoneMinutes: 45,
      caloriesKcal: 2650,
      weightKg: 80.7,
      bodyFatPct: 14.3,
    });

    // Strictly zero synthetic readiness or sleep scores
    const rawKeys = Object.keys(dec18);
    expect(rawKeys.some((k) => /readiness|sleepScore|score/i.test(k))).toBe(false);

    const res30d = await app.request('/api/biometrics?range=30D');
    const body30d = (await res30d.json()) as BiometricsResponse;
    expect(body30d.days.map((d) => d.date)).toEqual(['2026-12-18', '2026-12-17', '2026-12-10']);

    expect((await app.request('/api/biometrics?range=bad')).status).toBe(400);
  });

  it('scans personal_records only once in getWorkoutDetail while matching prCount and prs.length', () => {
    seedWorkout(dbHandle, {
      id: 'fitbod:pr-single',
      startedAt: '2026-12-18T10:00:00.000Z',
      durationSec: 3600,
    });
    dbHandle.db
      .insert(workoutSets)
      .values({
        id: 'set:pr-single:1',
        workoutId: 'fitbod:pr-single',
        exerciseName: 'Barbell Bench Press',
        setOrder: 1,
        reps: 5,
        weightKg: 100,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      })
      .run();
    dbHandle.db
      .insert(personalRecords)
      .values([
        {
          id: 'pr:single:explicit',
          exerciseName: 'Barbell Bench Press',
          metricType: 'max_weight',
          value: 100,
          unit: 'kg',
          achievedAt: '2026-12-18T10:30:00.000Z',
          workoutId: 'fitbod:pr-single',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:single:compound',
          exerciseName: 'Barbell Bench Press',
          metricType: 'max_reps',
          value: 5,
          unit: 'reps',
          achievedAt: '2026-12-18T10:45:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    const prepareSpy = vi.spyOn(dbHandle.sqlite, 'prepare');
    const detail = getWorkoutDetail(dbHandle.db, 'fitbod:pr-single');
    const prScans = prepareSpy.mock.calls.filter(([sql]) =>
      String(sql).toLowerCase().includes('from "personal_records"'),
    );
    prepareSpy.mockRestore();

    expect(prScans).toHaveLength(1);
    expect(detail.prs).toHaveLength(2);
    expect(detail.workout.prCount).toBe(detail.prs.length);
  });

  it('aggregates queryActivityBalance directly and skips personal_records scans when recentItems has no workouts', () => {
    const workoutRows = Array.from({ length: 550 }, (_, i) => ({
      id: `fitbod:bal-${i}`,
      externalId: `bal-${i}`,
      startedAt: i < 2 ? `2026-12-17T1${i}:00:00.000Z` : '2026-12-10T10:00:00.000Z',
      endedAt: i < 2 ? `2026-12-17T1${i}:05:00.000Z` : '2026-12-10T10:05:00.000Z',
      durationSec: 300,
      totalVolumeKg: 10,
      muscleGroupsJson: JSON.stringify(['Chest']),
      dedupGroupId: null,
      isDuplicate: false,
      rawJson: '{}',
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    }));
    const activityRows = Array.from({ length: 500 }, (_, i) => ({
      id: `google-health:bal-${i}`,
      source: 'google-health',
      externalId: `bal-${i}`,
      name: 'Run',
      startedAt: i < 2 ? `2026-12-18T1${i}:00:00.000Z` : '2026-12-11T10:00:00.000Z',
      endedAt: i < 2 ? `2026-12-18T1${i}:10:00.000Z` : '2026-12-11T10:10:00.000Z',
      durationSec: 600,
      distanceM: 100,
      caloriesKcal: 20,
      dedupGroupId: null,
      isDuplicate: false,
      rawJson: '{}',
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    }));
    dbHandle.db.insert(workouts).values(workoutRows).run();
    dbHandle.db.insert(activities).values(activityRows).run();

    const prepareSpy = vi.spyOn(dbHandle.sqlite, 'prepare');
    const actOnlyBalance = queryActivityBalance(dbHandle.db, {
      range: '30D',
      limit: 2,
      now: new Date('2026-12-19T12:00:00.000Z'),
    });
    const prScansNoWorkouts = prepareSpy.mock.calls.filter(([sql]) => {
      const normalized = String(sql).toLowerCase();
      return normalized.includes('from "personal_records"') && !normalized.includes('select count(');
    });
    expect(prScansNoWorkouts).toHaveLength(0);
    expect(actOnlyBalance.data.fitbodWorkoutsCount).toBe(550);
    expect(actOnlyBalance.data.fitbodVolumeKg).toBe(5500);
    expect(actOnlyBalance.data.googleActivitiesCount).toBe(500);
    expect(actOnlyBalance.data.googleDistanceM).toBe(50000);
    expect(actOnlyBalance.data.googleCaloriesKcal).toBe(10000);
    expect(actOnlyBalance.data.recentItems).toHaveLength(2);
    expect(actOnlyBalance.data.recentItems.every((item) => item.kind === 'activity')).toBe(true);

    prepareSpy.mockClear();
    const mixedBalance = queryActivityBalance(dbHandle.db, {
      range: '30D',
      limit: 5,
      now: new Date('2026-12-19T12:00:00.000Z'),
    });
    const prScansWithWorkouts = prepareSpy.mock.calls.filter(([sql]) => {
      const normalized = String(sql).toLowerCase();
      return normalized.includes('from "personal_records"') && !normalized.includes('select count(');
    });
    prepareSpy.mockRestore();

    expect(mixedBalance.data.recentItems).toHaveLength(5);
    expect(mixedBalance.data.recentItems.some((item) => item.kind === 'workout')).toBe(true);
    expect(prScansWithWorkouts).toHaveLength(1);
  });
});
