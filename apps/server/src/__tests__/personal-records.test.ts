import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PersonalRecordsResponse } from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { personalRecords, workouts, workoutSets } from '../db/schema.js';
import { extractMuscleGroupFromPersonalRecordRawJson } from '../fitbod/parsers.js';
import { getWorkoutDetail, queryPersonalRecords } from '../workouts/query.js';

const FIXED_NOW = '2026-12-19T08:00:00.000Z';

function recordSqlStatements(handle: Wb2DbHandle): string[] {
  const statements: string[] = [];
  const origPrepare = handle.sqlite.prepare.bind(handle.sqlite);
  handle.sqlite.prepare = ((source: string) => {
    statements.push(source);
    return origPrepare(source);
  }) as typeof handle.sqlite.prepare;
  return statements;
}

function seedWorkout(
  dbHandle: Wb2DbHandle,
  overrides: {
    id: string;
    startedAt: string;
    exercises: Array<{ name: string; muscleGroup: string; withSet?: boolean }>;
  },
) {
  const startedMs = Date.parse(overrides.startedAt);
  const endedAt = new Date(startedMs + 3600 * 1000).toISOString();
  const muscleGroups = [...new Set(overrides.exercises.map((e) => e.muscleGroup))];
  dbHandle.db
    .insert(workouts)
    .values({
      id: overrides.id,
      externalId: overrides.id,
      startedAt: overrides.startedAt,
      endedAt,
      durationSec: 3600,
      totalVolumeKg: 2500,
      muscleGroupsJson: JSON.stringify(muscleGroups),
      dedupGroupId: null,
      isDuplicate: false,
      rawJson: JSON.stringify({
        exercises: overrides.exercises.map((e) => ({
          exercise_name: e.name,
          muscle_group_name: e.muscleGroup,
          breakdowns: [{ reps: 10, weight_kg: 20 }],
        })),
      }),
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    })
    .run();

  let order = 1;
  for (const ex of overrides.exercises) {
    if (ex.withSet === false) continue;
    dbHandle.db
      .insert(workoutSets)
      .values({
        id: `${overrides.id}:set:${order}`,
        workoutId: overrides.id,
        exerciseName: ex.name,
        setOrder: order,
        reps: 10,
        weightKg: 20,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      })
      .run();
    order += 1;
  }
}

describe('/api/personal-records body-part metadata, summaries, and LIKE search (#126)', () => {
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

  it('extracts muscle group from personal_records.rawJson cleanly and returns null on malformed or missing fields', () => {
    expect(
      extractMuscleGroupFromPersonalRecordRawJson(JSON.stringify({ muscle_group_name: 'Biceps' })),
    ).toBe('Biceps');
    expect(
      extractMuscleGroupFromPersonalRecordRawJson(JSON.stringify({ muscle_group: ' Hamstrings ' })),
    ).toBe('Hamstrings');
    expect(
      extractMuscleGroupFromPersonalRecordRawJson(
        JSON.stringify({ exercise: { primary_muscle: 'Chest' } }),
      ),
    ).toBe('Chest');
    expect(
      extractMuscleGroupFromPersonalRecordRawJson(JSON.stringify({ muscleGroup: 42 })),
    ).toBeNull();
    expect(extractMuscleGroupFromPersonalRecordRawJson('not-valid-json')).toBeNull();
    expect(extractMuscleGroupFromPersonalRecordRawJson('{}')).toBeNull();
  });

  it('resolves muscleGroup with rawJson precedence, explicit workoutId, cached Workout fallback, and null for unmapped exercises', async () => {
    // Older workout maps Cable Row to Upper Back; newer workout maps it to Back
    seedWorkout(dbHandle, {
      id: 'fitbod:w-old',
      startedAt: '2026-11-01T10:00:00.000Z',
      exercises: [{ name: 'Cable Row', muscleGroup: 'Upper Back' }],
    });
    seedWorkout(dbHandle, {
      id: 'fitbod:w-new',
      startedAt: '2026-12-18T10:00:00.000Z',
      exercises: [
        { name: 'Cable Row', muscleGroup: 'Back' },
        { name: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        { name: 'Romanian Deadlift', muscleGroup: 'Hamstrings' },
      ],
    });
    // Standalone setless workouts (zero workout_sets rows) to genuinely exercise the raw_json LIKE fallback
    seedWorkout(dbHandle, {
      id: 'fitbod:w-setless-old',
      startedAt: '2026-11-05T10:00:00.000Z',
      exercises: [{ name: 'Glute Ham Raise', muscleGroup: 'Glutes', withSet: false }],
    });
    seedWorkout(dbHandle, {
      id: 'fitbod:w-setless-decoy',
      startedAt: '2026-12-18T09:00:00.000Z',
      exercises: [
        // Decoy would match unescaped SQL LIKE wildcards (`100% Grip_Test`)
        { name: '1000 GripXTest Exercise', muscleGroup: 'Quads', withSet: false },
      ],
    });
    seedWorkout(dbHandle, {
      id: 'fitbod:w-setless-new',
      startedAt: '2026-12-17T10:00:00.000Z',
      exercises: [
        { name: 'Glute Ham Raise', muscleGroup: 'Hamstrings', withSet: false },
        { name: '100% Grip_Test Exercise', muscleGroup: 'Forearms', withSet: false },
        { name: '24" Box Jump', muscleGroup: 'Quads', withSet: false },
      ],
    });

    dbHandle.db
      .insert(personalRecords)
      .values([
        {
          id: 'pr:raw-override',
          exerciseName: 'Cable Row',
          metricType: 'max_weight',
          value: 70,
          unit: 'kg',
          achievedAt: '2026-12-18T11:00:00.000Z',
          workoutId: 'fitbod:w-new',
          rawJson: JSON.stringify({ muscle_group: 'Lats' }),
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:explicit-workout-id',
          exerciseName: 'Cable Row',
          metricType: 'max_volume_set',
          value: 600,
          unit: 'kg',
          achievedAt: '2026-12-18T10:45:00.000Z',
          workoutId: 'fitbod:w-old',
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:workout-sets-fallback',
          exerciseName: 'Dumbbell Hammer Pause Curl',
          metricType: 'max_weight',
          value: 20,
          unit: 'kg',
          achievedAt: '2026-12-18T10:30:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:workout-raw-fallback',
          exerciseName: 'Glute Ham Raise',
          metricType: 'max_reps',
          value: 15,
          unit: 'reps',
          achievedAt: '2026-12-17T10:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:like-metachars',
          exerciseName: '100% Grip_Test Exercise',
          metricType: 'max_weight',
          value: 45,
          unit: 'kg',
          achievedAt: '2026-12-17T09:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:json-escaped-quote',
          exerciseName: '24" Box Jump',
          metricType: 'max_reps',
          value: 10,
          unit: 'reps',
          achievedAt: '2026-12-17T08:30:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:newest-workout-wins',
          exerciseName: 'Cable Row',
          metricType: 'max_reps',
          value: 12,
          unit: 'reps',
          achievedAt: '2026-12-16T10:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:unmapped',
          exerciseName: 'Mystery Kettlebell Swing',
          metricType: 'max_weight',
          value: 24,
          unit: 'kg',
          achievedAt: '2026-12-15T10:00:00.000Z',
          workoutId: null,
          rawJson: 'corrupted-json',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    const res = await app.request('/api/personal-records?range=7D');
    expect(res.status).toBe(200);
    const body = (await res.json()) as PersonalRecordsResponse;

    const byId = new Map(body.records.map((r) => [r.id, r]));
    expect(byId.get('pr:raw-override')?.muscleGroup).toBe('Lats');
    expect(byId.get('pr:explicit-workout-id')?.muscleGroup).toBe('Upper Back');
    expect(byId.get('pr:workout-sets-fallback')?.muscleGroup).toBe('Biceps');
    expect(byId.get('pr:workout-raw-fallback')?.muscleGroup).toBe('Hamstrings');
    expect(byId.get('pr:like-metachars')?.muscleGroup).toBe('Forearms');
    expect(byId.get('pr:json-escaped-quote')?.muscleGroup).toBe('Quads');
    expect(byId.get('pr:newest-workout-wins')?.muscleGroup).toBe('Back');
    expect(byId.get('pr:unmapped')?.muscleGroup).toBeNull();

    // getWorkoutDetail also returns resolved muscleGroup on matched PR items
    const detail = getWorkoutDetail(dbHandle.db, 'fitbod:w-new');
    const detailPrById = new Map(detail.prs.map((p) => [p.id, p]));
    expect(detailPrById.get('pr:raw-override')?.muscleGroup).toBe('Lats');
    expect(detailPrById.get('pr:workout-sets-fallback')?.muscleGroup).toBe('Biceps');
  });

  it('computes range-scoped muscleGroups and exerciseDirectory before filtering and supports muscleGroup, q, and intersections', async () => {
    seedWorkout(dbHandle, {
      id: 'fitbod:w-all',
      startedAt: '2026-12-18T10:00:00.000Z',
      exercises: [
        { name: 'Dumbbell Bicep Curl', muscleGroup: 'Biceps' },
        { name: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps' },
        { name: 'Romanian Deadlift', muscleGroup: 'Hamstrings' },
        { name: 'Glute Ham Raise', muscleGroup: 'Hamstrings' },
        { name: 'Incline Dumbbell Squeeze Press', muscleGroup: 'Chest' },
        { name: 'Standing Calf Raise', muscleGroup: 'Calves' },
        { name: 'Cable Row', muscleGroup: 'Back' },
      ],
    });

    dbHandle.db
      .insert(personalRecords)
      .values([
        {
          id: 'pr:bicep-1',
          exerciseName: 'Dumbbell Bicep Curl',
          metricType: 'max_weight',
          value: 22.5,
          unit: 'kg',
          achievedAt: '2026-12-18T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:bicep-2',
          exerciseName: 'Dumbbell Hammer Pause Curl',
          metricType: 'max_weight',
          value: 20,
          unit: 'kg',
          achievedAt: '2026-12-18T11:30:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:bicep-3',
          exerciseName: 'Dumbbell Hammer Pause Curl',
          metricType: 'max_reps',
          value: 14,
          unit: 'reps',
          achievedAt: '2026-12-18T11:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:ham-1',
          exerciseName: 'Romanian Deadlift',
          metricType: 'max_weight',
          value: 120,
          unit: 'kg',
          achievedAt: '2026-12-17T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:ham-2',
          exerciseName: 'Glute Ham Raise',
          metricType: 'max_reps',
          value: 12,
          unit: 'reps',
          achievedAt: '2026-12-17T11:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:chest-1',
          exerciseName: 'Incline Dumbbell Squeeze Press',
          metricType: 'max_weight',
          value: 35,
          unit: 'kg',
          achievedAt: '2026-12-16T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:calf-1',
          exerciseName: 'Standing Calf Raise',
          metricType: 'max_weight',
          value: 80,
          unit: 'kg',
          achievedAt: '2026-12-15T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:back-1',
          exerciseName: 'Cable Row',
          metricType: 'max_weight',
          value: 65,
          unit: 'kg',
          achievedAt: '2026-12-14T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        {
          id: 'pr:unmapped-1',
          exerciseName: 'Custom Exercise',
          metricType: 'max_reps',
          value: 20,
          unit: 'reps',
          achievedAt: '2026-12-14T10:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
        // Out of 7D range
        {
          id: 'pr:old-chest',
          exerciseName: 'Incline Dumbbell Squeeze Press',
          metricType: 'max_reps',
          value: 10,
          unit: 'reps',
          achievedAt: '2026-11-10T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    // 1. muscleGroup filter (case-insensitive exact) preserves full range-scoped summaries
    const hamRes = await app.request('/api/personal-records?range=7D&muscleGroup=hamstrings');
    expect(hamRes.status).toBe(200);
    const ham = (await hamRes.json()) as PersonalRecordsResponse;
    expect(ham.muscleGroup).toBe('hamstrings');
    expect(ham.q).toBeNull();
    expect(ham.totalCount).toBe(2);
    expect(ham.records.map((r) => r.id)).toEqual(['pr:ham-1', 'pr:ham-2']);

    // muscleGroups sorted by prCount desc, then name asc (excluding unmapped)
    expect(ham.muscleGroups).toEqual([
      { muscleGroup: 'Biceps', prCount: 3, exerciseCount: 2 },
      { muscleGroup: 'Hamstrings', prCount: 2, exerciseCount: 2 },
      { muscleGroup: 'Back', prCount: 1, exerciseCount: 1 },
      { muscleGroup: 'Calves', prCount: 1, exerciseCount: 1 },
      { muscleGroup: 'Chest', prCount: 1, exerciseCount: 1 },
    ]);

    // exerciseDirectory sorted alphabetically matching exercises[]
    expect(ham.exerciseDirectory).toEqual([
      { exerciseName: 'Cable Row', muscleGroup: 'Back', prCount: 1 },
      { exerciseName: 'Custom Exercise', muscleGroup: null, prCount: 1 },
      { exerciseName: 'Dumbbell Bicep Curl', muscleGroup: 'Biceps', prCount: 1 },
      { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps', prCount: 2 },
      { exerciseName: 'Glute Ham Raise', muscleGroup: 'Hamstrings', prCount: 1 },
      { exerciseName: 'Incline Dumbbell Squeeze Press', muscleGroup: 'Chest', prCount: 1 },
      { exerciseName: 'Romanian Deadlift', muscleGroup: 'Hamstrings', prCount: 1 },
      { exerciseName: 'Standing Calf Raise', muscleGroup: 'Calves', prCount: 1 },
    ]);
    expect(ham.exercises).toEqual(ham.exerciseDirectory.map((e) => e.exerciseName));

    // Partial muscleGroup must NOT match (exact case-insensitive match)
    const partialMuscleRes = await app.request('/api/personal-records?range=7D&muscleGroup=ham');
    const partialMuscle = (await partialMuscleRes.json()) as PersonalRecordsResponse;
    expect(partialMuscle.totalCount).toBe(0);

    // 2. q LIKE + plural-tolerant ("bicep" matches both Dumbbell Bicep Curl and Dumbbell Hammer Pause Curl via Biceps)
    const bicepRes = await app.request('/api/personal-records?range=7D&q=bicep');
    const bicep = (await bicepRes.json()) as PersonalRecordsResponse;
    expect(bicep.q).toBe('bicep');
    expect(bicep.muscleGroup).toBeNull();
    expect(bicep.totalCount).toBe(3);
    expect(bicep.records.map((r) => r.id)).toEqual(['pr:bicep-1', 'pr:bicep-2', 'pr:bicep-3']);
    // Summaries still full 7D range
    expect(bicep.muscleGroups).toEqual(ham.muscleGroups);

    // 3. q multi-token ("incline press")
    const inclineRes = await app.request('/api/personal-records?range=7D&q=incline%20press');
    const incline = (await inclineRes.json()) as PersonalRecordsResponse;
    expect(incline.totalCount).toBe(1);
    expect(incline.records[0]?.id).toBe('pr:chest-1');

    // 4. q plural-tolerant ("calf" matches Calves, "hamstring" matches Hamstrings, "abs" does NOT match Cable Row)
    const calfRes = await app.request('/api/personal-records?range=7D&q=calf');
    expect(((await calfRes.json()) as PersonalRecordsResponse).records.map((r) => r.id)).toEqual([
      'pr:calf-1',
    ]);
    const hamstringRes = await app.request('/api/personal-records?range=7D&q=hamstring');
    expect(
      ((await hamstringRes.json()) as PersonalRecordsResponse).records.map((r) => r.id),
    ).toEqual(['pr:ham-1', 'pr:ham-2']);
    const absRes = await app.request('/api/personal-records?range=7D&q=abs');
    expect(((await absRes.json()) as PersonalRecordsResponse).totalCount).toBe(0);

    // 5. Intersection of range + muscleGroup + exercise + q + limit
    const combinedRes = await app.request(
      '/api/personal-records?range=7D&muscleGroup=Biceps&exercise=Dumbbell%20Hammer%20Pause%20Curl&q=hammer&limit=1',
    );
    expect(combinedRes.status).toBe(200);
    const combined = (await combinedRes.json()) as PersonalRecordsResponse;
    expect(combined.muscleGroup).toBe('Biceps');
    expect(combined.exercise).toBe('Dumbbell Hammer Pause Curl');
    expect(combined.q).toBe('hammer');
    expect(combined.totalCount).toBe(2);
    expect(combined.records).toHaveLength(1);
    expect(combined.records[0]?.id).toBe('pr:bicep-2');

    // Conflicting intersection returns empty records while preserving range metadata
    const conflictRes = await app.request(
      '/api/personal-records?range=7D&muscleGroup=Hamstrings&q=bicep',
    );
    const conflict = (await conflictRes.json()) as PersonalRecordsResponse;
    expect(conflict.totalCount).toBe(0);
    expect(conflict.records).toEqual([]);
    expect(conflict.muscleGroups).toHaveLength(5);

    // Fail-closed 400 on overly long muscleGroup or q (> 200 chars)
    const tooLong = 'a'.repeat(201);
    expect((await app.request(`/api/personal-records?muscleGroup=${tooLong}`)).status).toBe(400);
    expect((await app.request(`/api/personal-records?q=${tooLong}`)).status).toBe(400);
  });

  it('issues zero unbounded full-table SELECT scans when resolving muscle groups (including LIKE fallback)', () => {
    seedWorkout(dbHandle, {
      id: 'fitbod:w1',
      startedAt: '2026-12-18T10:00:00.000Z',
      exercises: [{ name: 'Bench Press', muscleGroup: 'Chest' }],
    });
    seedWorkout(dbHandle, {
      id: 'fitbod:w2',
      startedAt: '2026-12-17T10:00:00.000Z',
      exercises: [{ name: 'Glute Ham Raise', muscleGroup: 'Hamstrings', withSet: false }],
    });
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
          exerciseName: 'Glute Ham Raise',
          metricType: 'max_reps',
          value: 12,
          unit: 'reps',
          achievedAt: '2026-12-18T11:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: FIXED_NOW,
        },
      ])
      .run();

    const sqlLog = recordSqlStatements(dbHandle);
    const result = queryPersonalRecords(dbHandle.db, {
      range: '7D',
      limit: 20,
      now: new Date(FIXED_NOW),
    });
    expect(result.records.map((r) => r.muscleGroup)).toEqual(['Chest', 'Hamstrings']);

    const workoutLikeSelects = sqlLog.filter(
      (stmt) =>
        /\bselect\b.*\bfrom\s+["`]?workouts["`]?\b/i.test(stmt) && /\blike\b/i.test(stmt),
    );
    expect(workoutLikeSelects.length).toBeGreaterThan(0);

    for (const table of ['personal_records', 'workout_sets', 'workouts']) {
      const selects = sqlLog.filter((stmt) =>
        new RegExp(`\\bselect\\b.*\\bfrom\\s+["\`]?${table}["\`]?\\b`, 'i').test(stmt),
      );
      expect(selects.length, `expected bounded SELECT against ${table}`).toBeGreaterThan(0);
      const unbounded = selects.filter((stmt) => !/\bwhere\b/i.test(stmt));
      expect(unbounded, `unbounded SELECT against ${table}`).toEqual([]);
    }
  });
});
