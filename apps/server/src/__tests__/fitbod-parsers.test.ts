import { describe, expect, it } from 'vitest';
import {
  extractMcpToolPayload,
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
});
