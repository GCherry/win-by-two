import { describe, expect, it } from 'vitest';
import {
  extractMcpToolPayload,
  extractMuscleLoadFromWorkoutRawJson,
  normalizeDistanceToMeters,
  normalizeWeightToKg,
  parseFitbodMuscleBalance,
  parseFitbodPersonalRecords,
  parseFitbodStrengthScore,
  parseFitbodWorkoutDetails,
  parseFitbodWorkoutList,
} from '../fitbod/parsers.js';

describe('Fitbod MCP parsers & defensive SI normalization (unit)', () => {
  it('normalizes kg/unlabeled weights as kg and converts explicit lb/lbs to kg', () => {
    expect(normalizeWeightToKg(100)).toBe(100);
    expect(normalizeWeightToKg(100, 'kg')).toBe(100);
    expect(normalizeWeightToKg(220.4623, 'lb')).toBeCloseTo(100, 3);
    expect(normalizeWeightToKg(100, 'lbs')).toBeCloseTo(45.3592, 3);
    expect(normalizeDistanceToMeters(1, 'mi')).toBeCloseTo(1609.34, 2);
    expect(normalizeDistanceToMeters(5, 'km')).toBe(5000);
    expect(normalizeDistanceToMeters(100, 'ft')).toBeCloseTo(30.48, 2);
  });

  it('unwraps MCP text content JSON blocks and parses workout summaries + set details in SI', () => {
    const nowIso = '2026-12-18T12:00:00.000Z';
    const listPayload = {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            workouts: [
              {
                id: 'fb-101',
                started_at: '2026-12-17T15:00:00Z',
                duration_minutes: 50,
                total_volume_kg: 6420.5,
                muscle_groups: ['Chest', 'Triceps'],
              },
            ],
            next_cursor: 'page-2',
          }),
        },
      ],
    };

    const { summaries, nextCursor } = parseFitbodWorkoutList(listPayload, nowIso);
    expect(nextCursor).toBe('page-2');
    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.externalId).toBe('fb-101');
    expect(summaries[0]!.durationSec).toBe(3000);
    expect(summaries[0]!.totalVolumeKg).toBe(6420.5);

    const detailPayload = {
      structuredContent: {
        id: 'fb-101',
        started_at: '2026-12-17T15:00:00Z',
        ended_at: '2026-12-17T15:50:00Z',
        exercises: [
          {
            name: 'Barbell Bench Press',
            muscle_group: 'Chest',
            sets: [
              { id: 's1', reps: 8, weight_kg: 80 },
              { id: 's2', reps: 8, weight: 176.37, unit: 'lb' },
            ],
          },
          {
            name: 'Treadmill Run',
            muscle_group: 'Cardio',
            sets: [{ id: 's3', duration_seconds: 600, distance_miles: 1.0 }],
          },
        ],
      },
    };

    const { workout, sets } = parseFitbodWorkoutDetails(detailPayload, summaries[0]!, nowIso);
    expect(workout.id).toBe('fitbod:fb-101');
    expect(sets).toHaveLength(3);
    expect(sets[0]!.weightKg).toBe(80);
    expect(sets[1]!.weightKg).toBeCloseTo(80, 1);
    expect(sets[2]!.distanceM).toBeCloseTo(1609.34, 2);
    expect(workout.totalVolumeKg).toBeCloseTo(1280, 0);
    expect(JSON.parse(workout.rawJson)).toMatchObject({ id: 'fb-101' });
  });

  it('normalizes personal records, muscle-group balance, and strength score into SI tables', () => {
    const nowIso = '2026-12-18T12:00:00.000Z';

    const prs = parseFitbodPersonalRecords(
      {
        personal_records: [
          {
            id: 'pr-1',
            exercise_name: 'Back Squat',
            metric_type: 'estimated_1rm',
            value: 315,
            unit: 'lbs',
            achieved_at: '2026-12-10T10:00:00Z',
            workout_id: 'fb-101',
          },
          {
            id: 'pr-2',
            exercise_name: 'Pull Up',
            metric_type: 'max_reps',
            value: 15,
            unit: 'reps',
            achieved_at: '2026-12-12T10:00:00Z',
          },
        ],
      },
      nowIso,
    );

    expect(prs).toHaveLength(2);
    expect(prs[0]!.unit).toBe('kg');
    expect(prs[0]!.value).toBeCloseTo(142.8816, 3);
    expect(prs[0]!.workoutId).toBe('fitbod:fb-101');
    expect(prs[1]!.unit).toBe('reps');
    expect(prs[1]!.value).toBe(15);

    const balance = parseFitbodMuscleBalance(
      {
        muscle_groups: [
          { muscle_group: 'Quads', volume_kg: 5200, sets_count: 16, percentage: 28.5 },
          { muscle_group: 'Chest', volume: 4409.25, unit: 'lb', sets: 12, pct: 21.5 },
        ],
      },
      '365d',
      nowIso,
    );
    expect(balance).toHaveLength(2);
    expect(balance[0]!.volumeKg).toBe(5200);
    expect(balance[1]!.volumeKg).toBeCloseTo(2000, 1);

    const strength = parseFitbodStrengthScore(
      {
        overall_score: 82.4,
        muscle_scores: { Chest: 85, Back: 80, Quads: 84 },
        captured_at: '2026-12-18T11:30:00Z',
      },
      nowIso,
    );
    expect(strength).not.toBeNull();
    expect(strength!.id).toBe('fitbod:strength:2026-12-18');
    expect(strength!.overallScore).toBe(82.4);
    expect(JSON.parse(strength!.muscleScoresJson)).toEqual({ Chest: 85, Back: 80, Quads: 84 });

    expect(extractMcpToolPayload({ content: [{ type: 'text', text: '{"ok":true}' }] })).toEqual({
      ok: true,
    });
  });

  it('parses exact live Fitbod MCP response shapes (get_workout_history, get_workout_details, get_personal_records, get_muscle_group_balance, get_muscle_strength_scores)', () => {
    const nowIso = '2026-12-19T02:58:57.000Z';

    const { summaries, nextCursor } = parseFitbodWorkoutList(
      {
        data: [
          {
            workout_id: 612222715,
            date_performed: '2026-12-18T18:44:35Z',
            duration: 4364,
            volume: 17325,
            muscle_groups: [{ muscle_group_id: 8, name: 'Hamstrings' }],
          },
        ],
        meta: { next_cursor: '2026-12-18T16:35:15Z|612208054', weight_unit: 'lb' },
      },
      nowIso,
    );
    expect(nextCursor).toBe('2026-12-18T16:35:15Z|612208054');
    expect(summaries[0]!.externalId).toBe('612222715');
    expect(summaries[0]!.totalVolumeKg).toBeCloseTo(7858.4878, 2);

    const { workout, sets } = parseFitbodWorkoutDetails(
      {
        data: {
          workout_id: 612222715,
          date_performed: '2026-12-18T18:44:35Z',
          duration: 4364,
          volume: 7858.4951,
          sets: [
            {
              exercise_name: 'Deadlift',
              muscle_group_name: 'Hamstrings',
              breakdowns: [
                { id: 'b1', reps: 10, weight: 138.3458, duration: 0, distance: 0 },
              ],
            },
          ],
        },
        units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
      },
      summaries[0]!,
      nowIso,
    );
    expect(workout.totalVolumeKg).toBeCloseTo(7858.4951, 3);
    expect(sets).toHaveLength(1);
    expect(sets[0]!.exerciseName).toBe('Deadlift');
    expect(sets[0]!.weightKg).toBeCloseTo(138.3458, 3);

    const prs = parseFitbodPersonalRecords(
      {
        records: [
          {
            exercise_id: 387,
            exercise_name: 'Trap Bar Deadlift',
            max_weight: 385,
            max_weight_at: '2026-12-07T21:11:18Z',
            max_reps: 15,
            max_reps_at: '2026-11-30T13:48:10Z',
            max_volume_set: 3375,
            max_volume_set_at: '2026-11-30T13:48:10Z',
            weight_unit: 'lb',
          },
        ],
      },
      nowIso,
    );
    expect(prs).toHaveLength(3);
    expect(prs.find((p) => p.metricType === 'max_weight')!.unit).toBe('kg');
    expect(prs.find((p) => p.metricType === 'max_weight')!.value).toBeCloseTo(174.6331, 3);
    expect(prs.find((p) => p.metricType === 'max_reps')!.value).toBe(15);

    const balance = parseFitbodMuscleBalance(
      {
        groups: [
          {
            muscle_group_name: 'Quadriceps',
            normalized_value: 30.15,
            set_count: 251,
            value: 78235.6448,
          },
        ],
        units: { normalized_value: 'percent_of_returned_volume', volume: 'kg_reps' },
      },
      '52w',
      nowIso,
    );
    expect(balance[0]!.muscleGroup).toBe('Quadriceps');
    expect(balance[0]!.volumeKg).toBeCloseTo(78235.6448, 3);
    expect(balance[0]!.percentage).toBe(30.15);
    expect(balance[0]!.setsCount).toBe(251);

    const strength = parseFitbodStrengthScore(
      {
        summary: {
          calculated_at: '2026-12-19T02:58:57Z',
          overall_strength: 87.443,
          muscle_group_data: [
            {
              muscle_group_name: 'Triceps',
              history: [{ date: '2026-12-19T02:58:57Z', strength_score: 89.818 }],
            },
          ],
        },
      },
      nowIso,
    );
    expect(strength!.overallScore).toBe(87.44);
    expect(JSON.parse(strength!.muscleScoresJson)).toEqual({ Triceps: 89.82 });
  });

  it('ignores negative weightKg when summing computedVolumeKg in parseFitbodWorkoutDetails (#73)', () => {
    const nowIso = '2026-12-25T12:00:00.000Z';
    const summary = {
      externalId: 'fb-neg-1',
      startedAt: '2026-12-25T10:00:00.000Z',
      endedAt: '2026-12-25T10:30:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 0,
      muscleGroups: ['Chest'],
      raw: {},
    };
    const { workout } = parseFitbodWorkoutDetails(
      {
        id: 'fb-neg-1',
        started_at: '2026-12-25T10:00:00.000Z',
        ended_at: '2026-12-25T10:30:00.000Z',
        exercises: [
          {
            name: 'Bench Press',
            muscle_group: 'Chest',
            sets: [
              { id: 's1', reps: 10, weight_kg: 60 },
              { id: 's2', reps: 10, weight_kg: -50 },
            ],
          },
        ],
      },
      summary,
      nowIso,
    );
    expect(workout.totalVolumeKg).toBe(600);
  });

  it('handles huge duration values without throwing RangeError on Date.toISOString', () => {
    const nowIso = '2026-12-25T12:00:00.000Z';
    const { summaries } = parseFitbodWorkoutList(
      {
        data: [
          {
            workout_id: 'fb-huge-1',
            date_performed: '2026-12-25T10:00:00.000Z',
            duration: 1e20,
          },
        ],
      },
      nowIso,
    );
    expect(summaries).toHaveLength(1);
    expect(Number.isFinite(summaries[0]!.durationSec)).toBe(true);
    expect(Number.isFinite(Date.parse(summaries[0]!.endedAt))).toBe(true);

    const { workout } = parseFitbodWorkoutDetails(
      {
        id: 'fb-huge-1',
        started_at: '2026-12-25T10:00:00.000Z',
        duration: 1e20,
        exercises: [],
      },
      summaries[0]!,
      nowIso,
    );
    expect(Number.isFinite(workout.durationSec)).toBe(true);
    expect(Number.isFinite(Date.parse(workout.endedAt))).toBe(true);
  });

  it('guards overflow, negative weight, and non-positive reps in extractMuscleLoadFromWorkoutRawJson (#100)', () => {
    const rawJson = JSON.stringify({
      units: { weight: 'kg' },
      data: {
        exercises: [
          {
            name: 'Bench Press',
            muscle_group_name: 'Chest',
            breakdowns: [
              { reps: 10, weight_kg: 1e308 },
              { reps: 10, weight_kg: -50 },
              { reps: 0, weight_kg: 100 },
              { reps: 0.4, weight_kg: 100 },
              { reps: 5, weight_kg: 80 },
            ],
          },
        ],
      },
    });

    const result = extractMuscleLoadFromWorkoutRawJson(rawJson);
    const chest = result.get('Chest');
    expect(chest).toBeDefined();
    expect(chest!.setsCount).toBe(5);
    expect(Number.isFinite(chest!.volumeKg)).toBe(true);
    expect(chest!.volumeKg).toBe(400);
  });
});
