import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  extractExerciseMuscleGroupsFromWorkoutRawJson,
  extractMcpToolPayload,
  extractMuscleLoadFromWorkoutRawJson,
  normalizeDistanceToMeters,
  normalizeWeightToKg,
  parseFitbodMuscleBalance,
  parseFitbodPersonalRecords,
  parseFitbodStrengthScore,
  parseFitbodWorkoutDetails,
  parseFitbodWorkoutList,
  type FitbodWorkoutSummary,
} from '../fitbod/parsers.js';
import {
  extractActivitySessionMetrics,
  extractGooglePersonalRange,
  parseBodyMeasurementDataPoint,
  parseDailyBiometricPoint,
  parseDailyRollUpPoint,
  parseExerciseDataPoint,
  parseSleepDataPoint,
} from '../google/parsers.js';

const DEFAULT_TEST_NOW_ISO = '2026-12-25T12:00:00.000Z';
const VALID_DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function getServerPbtParams(defaultRuns: number): { seed: number; numRuns: number } {
  const seedEnv = process.env.FC_SEED;
  const runsEnv = process.env.FC_NUM_RUNS;
  const seed = seedEnv && Number.isInteger(Number(seedEnv)) ? Number(seedEnv) : 20261225;
  const numRuns =
    runsEnv && Number.isInteger(Number(runsEnv)) && Number(runsEnv) > 0
      ? Number(runsEnv)
      : defaultRuns;
  return { seed, numRuns };
}

function assertAllNumbersFinite(value: unknown, skipKeys = new Set(['raw', 'rawJson'])): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value)).toBe(true);
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  if (value instanceof Map) {
    for (const entry of value.values()) {
      assertAllNumbersFinite(entry, skipKeys);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      assertAllNumbersFinite(item, skipKeys);
    }
    return;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (skipKeys.has(key)) continue;
    assertAllNumbersFinite(entry, skipKeys);
  }
}

function assertValidCalendarDateString(dateStr: string): void {
  const match = VALID_DATE_RE.exec(dateStr);
  expect(match).not.toBeNull();
  const year = Number(match![1]);
  const month = Number(match![2]);
  const day = Number(match![3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  dt.setUTCFullYear(year);
  expect(dt.getUTCFullYear()).toBe(year);
  expect(dt.getUTCMonth()).toBe(month - 1);
  expect(dt.getUTCDate()).toBe(day);
}

const DEFAULT_SUMMARY: FitbodWorkoutSummary = {
  externalId: 'fb-pbt-1',
  startedAt: '2026-12-25T10:00:00.000Z',
  endedAt: '2026-12-25T10:30:00.000Z',
  durationSec: 1800,
  totalVolumeKg: 0,
  muscleGroups: ['Chest'],
  raw: {},
};

const jsonObjectArb = fc.dictionary(fc.string({ maxLength: 16 }), fc.jsonValue(), {
  maxKeys: 8,
});

describe('External payload parser fuzzing properties (Cluster 4)', () => {
  it('all 10 Fitbod exported parsers are crash-free and emit only finite numbers on arbitrary JSON', () => {
    const unitOptArb = fc.option(fc.string({ maxLength: 12 }), { nil: null });
    const numOptArb = fc.option(fc.double({ noNaN: false }), { nil: null });

    fc.assert(
      fc.property(fc.jsonValue(), numOptArb, unitOptArb, (payload, numOpt, unitOpt) => {
        const wKg = normalizeWeightToKg(numOpt, unitOpt);
        const dM = normalizeDistanceToMeters(numOpt, unitOpt);
        assertAllNumbersFinite({ wKg, dM });

        extractMcpToolPayload(payload);

        const listRes = parseFitbodWorkoutList(payload, DEFAULT_TEST_NOW_ISO);
        assertAllNumbersFinite(listRes);

        const detailRes = parseFitbodWorkoutDetails(
          payload,
          DEFAULT_SUMMARY,
          DEFAULT_TEST_NOW_ISO,
        );
        assertAllNumbersFinite(detailRes);

        const prs = parseFitbodPersonalRecords(payload, DEFAULT_TEST_NOW_ISO);
        assertAllNumbersFinite(prs);

        const balance = parseFitbodMuscleBalance(payload, '365d', DEFAULT_TEST_NOW_ISO);
        assertAllNumbersFinite(balance);

        const strength = parseFitbodStrengthScore(payload, DEFAULT_TEST_NOW_ISO);
        assertAllNumbersFinite(strength);

        const rawJson = JSON.stringify(payload) ?? '';
        assertAllNumbersFinite(extractMuscleLoadFromWorkoutRawJson(rawJson));
        extractExerciseMuscleGroupsFromWorkoutRawJson(rawJson);
      }),
      getServerPbtParams(50),
    );
  });

  it('parseFitbodWorkoutDetails never lets negative set weights decrease computedVolumeKg', () => {
    const setArb = fc.record({
      reps: fc.integer({ min: -5, max: 30 }),
      weight_kg: fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }),
    });

    fc.assert(
      fc.property(fc.array(setArb, { maxLength: 12 }), (sets) => {
        const expected = sets.reduce((sum, s) => {
          if (s.reps > 0 && s.weight_kg > 0) {
            return sum + Math.round(s.weight_kg * 10000) / 10000 * s.reps;
          }
          return sum;
        }, 0);

        const { workout } = parseFitbodWorkoutDetails(
          {
            id: 'fb-pbt-1',
            started_at: '2026-12-25T10:00:00.000Z',
            ended_at: '2026-12-25T10:30:00.000Z',
            exercises: [{ name: 'Press', muscle_group: 'Chest', sets }],
          },
          DEFAULT_SUMMARY,
          DEFAULT_TEST_NOW_ISO,
        );
        expect(workout.totalVolumeKg).toBeGreaterThanOrEqual(0);
        expect(workout.totalVolumeKg).toBeCloseTo(expected, 2);
      }),
      getServerPbtParams(50),
    );
  });

  it('all 7 Google Health exported parsers/extractors are crash-free, emit valid calendar dates, finite numbers, ordered ranges, and clamped sleep efficiency', () => {
    const rollUpTypeArb = fc.constantFrom(
      'steps' as const,
      'active-zone-minutes' as const,
      'total-calories' as const,
    );
    const biometricTypeArb = fc.constantFrom(
      'daily-resting-heart-rate' as const,
      'daily-heart-rate-variability' as const,
    );
    const bodyTypeArb = fc.constantFrom('weight' as const, 'body-fat' as const);

    fc.assert(
      fc.property(
        jsonObjectArb,
        rollUpTypeArb,
        biometricTypeArb,
        bodyTypeArb,
        (raw, rollUpType, bioType, bodyType) => {
          const rollUp = parseDailyRollUpPoint(rollUpType, raw);
          if (rollUp !== null) {
            assertValidCalendarDateString(rollUp.date);
            assertAllNumbersFinite(rollUp);
          }

          const bio = parseDailyBiometricPoint(bioType, raw);
          if (bio !== null) {
            assertValidCalendarDateString(bio.date);
            assertAllNumbersFinite(bio);
          }

          const sleep = parseSleepDataPoint(raw);
          if (sleep !== null) {
            assertAllNumbersFinite(sleep);
            expect(sleep.durationSec).toBeGreaterThanOrEqual(0);
            expect(Number.isFinite(Date.parse(sleep.startedAt))).toBe(true);
            expect(Number.isFinite(Date.parse(sleep.endedAt))).toBe(true);
            if (sleep.efficiency !== null) {
              expect(sleep.efficiency).toBeGreaterThanOrEqual(0);
              expect(sleep.efficiency).toBeLessThanOrEqual(100);
            }
          }

          const ex = parseExerciseDataPoint(raw);
          if (ex !== null) {
            assertAllNumbersFinite(ex);
            expect(ex.durationSec).toBeGreaterThanOrEqual(0);
            expect(Number.isFinite(Date.parse(ex.startedAt))).toBe(true);
            expect(Number.isFinite(Date.parse(ex.endedAt))).toBe(true);
          }

          const body = parseBodyMeasurementDataPoint(bodyType, raw);
          if (body !== null) {
            assertAllNumbersFinite(body);
            expect(Number.isFinite(Date.parse(body.measuredAt))).toBe(true);
          }

          const rawJson = JSON.stringify(raw) ?? '';
          const personalRange = extractGooglePersonalRange(rawJson, bioType);
          if (personalRange !== null) {
            assertAllNumbersFinite(personalRange);
            expect(personalRange.min).toBeGreaterThanOrEqual(0);
            expect(personalRange.max).toBeGreaterThanOrEqual(personalRange.min);
          }

          const sessionMetrics = extractActivitySessionMetrics(rawJson);
          assertAllNumbersFinite(sessionMetrics);
        },
      ),
      getServerPbtParams(50),
    );
  });

  it('Google sleep parser clamps efficiency in [0, 100] and civil date validator rejects adversarial shapes', () => {
    const stageSecArb = fc.integer({ min: -10_000, max: 100_000 });
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 86_400 }),
        stageSecArb,
        stageSecArb,
        stageSecArb,
        fc.option(fc.double({ min: -500, max: 500, noNaN: true, noDefaultInfinity: true }), {
          nil: undefined,
        }),
        (durationSec, deepSec, lightSec, remSec, explicitEfficiency) => {
          const parsed = parseSleepDataPoint({
            name: 'sleep-adv',
            sleep: {
              interval: {
                startTime: '2026-12-24T23:00:00Z',
                endTime: '2026-12-25T07:00:00Z',
              },
              duration: `${durationSec}s`,
              stagesSummary: { deepSec, lightSec, remSec },
              ...(explicitEfficiency !== undefined ? { efficiency: explicitEfficiency } : {}),
            },
          });
          expect(parsed).not.toBeNull();
          expect(parsed!.efficiency).not.toBeNull();
          expect(parsed!.efficiency!).toBeGreaterThanOrEqual(0);
          expect(parsed!.efficiency!).toBeLessThanOrEqual(100);
        },
      ),
      getServerPbtParams(50),
    );

    fc.assert(
      fc.property(
        fc.integer({ min: -10, max: 10_050 }),
        fc.integer({ min: -5, max: 20 }),
        fc.integer({ min: -5, max: 40 }),
        (year, month, day) => {
          const parsed = parseDailyRollUpPoint('steps', {
            startTime: { date: { year, month, day } },
            steps: { countSum: 1000 },
          });
          if (parsed !== null) {
            assertValidCalendarDateString(parsed.date);
          }
        },
      ),
      getServerPbtParams(50),
    );
  });

  it('structured adversarial Fitbod and Google payloads stay crash-free, finite, and bounded', () => {
    const extremeNumArb = fc.oneof(
      fc.double({ min: -1e300, max: 1e300, noNaN: true, noDefaultInfinity: true }),
      fc.constantFrom(-1, 0, 1e20, 1e308, -1e308, 'NaN', 'Infinity', 'not-a-num'),
    );
    const tsArb = fc.constantFrom(
      '2026-12-25T10:00:00Z',
      'not-a-timestamp',
      '2026-99-99T00:00:00Z',
      '',
      null,
    );

    fc.assert(
      fc.property(extremeNumArb, extremeNumArb, tsArb, tsArb, (numA, numB, tsA, tsB) => {
        const listRes = parseFitbodWorkoutList(
          {
            data: [
              {
                workout_id: 'adv-1',
                date_performed: tsA,
                ended_at: tsB,
                duration: numA,
                duration_minutes: numB,
                total_volume_kg: numA,
              },
            ],
          },
          DEFAULT_TEST_NOW_ISO,
        );
        assertAllNumbersFinite(listRes);

        const prs = parseFitbodPersonalRecords(
          {
            records: [
              {
                exercise_name: 'Squat',
                max_weight: numA,
                max_reps: numB,
                max_volume_set: numA,
                max_weight_at: tsA,
                weight_unit: 'lb',
              },
            ],
          },
          DEFAULT_TEST_NOW_ISO,
        );
        assertAllNumbersFinite(prs);

        const balance = parseFitbodMuscleBalance(
          {
            groups: [
              {
                muscle_group_name: 'Quads',
                value: numA,
                normalized_value: numB,
                set_count: numA,
              },
            ],
          },
          '52w',
          DEFAULT_TEST_NOW_ISO,
        );
        assertAllNumbersFinite(balance);

        const strength = parseFitbodStrengthScore(
          {
            summary: {
              calculated_at: tsA,
              overall_strength: numA,
              muscle_group_data: [
                {
                  muscle_group_name: 'Back',
                  history: [{ strength_score: numB }],
                },
              ],
            },
          },
          DEFAULT_TEST_NOW_ISO,
        );
        assertAllNumbersFinite(strength);

        const ex = parseExerciseDataPoint({
          name: 'ex-adv',
          exercise: {
            interval: { startTime: tsA, endTime: tsB },
            activeDuration: typeof numA === 'number' ? numA : `${numA}s`,
            metricsSummary: { distanceMillimeters: numB, caloriesKcal: numA },
          },
        });
        if (ex !== null) {
          assertAllNumbersFinite(ex);
          expect(ex.durationSec).toBeGreaterThanOrEqual(0);
        }

        const sleepStages = parseSleepDataPoint({
          name: 'sleep-stages-adv',
          sleep: {
            interval: { startTime: tsA, endTime: tsB },
            duration: typeof numA === 'number' ? numA : undefined,
            stages: [
              { type: 'DEEP', duration: `${Math.abs(Number(numB) || 0)}s` },
              { type: 'LIGHT', interval: { startTime: tsA, endTime: tsB } },
            ],
          },
        });
        if (sleepStages !== null) {
          assertAllNumbersFinite(sleepStages);
          expect(sleepStages.durationSec).toBeGreaterThanOrEqual(0);
          if (sleepStages.efficiency !== null) {
            expect(sleepStages.efficiency).toBeGreaterThanOrEqual(0);
            expect(sleepStages.efficiency).toBeLessThanOrEqual(100);
          }
        }
      }),
      getServerPbtParams(50),
    );
  });
});
