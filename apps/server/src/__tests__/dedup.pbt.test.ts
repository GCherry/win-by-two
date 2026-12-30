import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DedupOverride, DedupOverrideAction } from '@wb2/core/types';
import {
  compareDefaultPrimary,
  computeDedupState,
  isCrossSourceOverlap,
  isInSourceCardioDuplicate,
  type ComputedDedupState,
  type DedupInputRecord,
} from '../dedup/core.js';

const DEFAULT_TEST_NOW_MS = 1_798_200_000_000;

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

function serializeDedupState(state: ComputedDedupState) {
  const assignments = [...state.assignments.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, a]) => ({ id, dedupGroupId: a.dedupGroupId, isDuplicate: a.isDuplicate }));
  const groups = state.groups.map((g) => ({
    dedupGroupId: g.dedupGroupId,
    reason: g.reason,
    primaryId: g.primary.id,
    duplicateIds: g.duplicates.map((d) => d.id),
    activeOverrideId: g.activeOverride?.id ?? null,
  }));
  return { assignments, groups };
}

const recordSpecArb = fc.record({
  kind: fc.constantFrom('workout' as const, 'activity' as const),
  offsetMin: fc.integer({ min: -25, max: 25 }),
  durationSec: fc.integer({ min: 0, max: 5400 }),
  isZeroVolume: fc.boolean(),
  setsCount: fc.integer({ min: 0, max: 20 }),
  muscleCount: fc.integer({ min: 0, max: 4 }),
  rawJsonLength: fc.integer({ min: 10, max: 500 }),
});

const scenarioArb = fc
  .array(recordSpecArb, { minLength: 3, maxLength: 10 })
  .chain((specs) => {
    const records: DedupInputRecord[] = specs.map((spec, idx) => {
      const startedAtMs = DEFAULT_TEST_NOW_MS + spec.offsetMin * 60_000;
      const startedAt = new Date(startedAtMs).toISOString();
      const endedAt = new Date(startedAtMs + spec.durationSec * 1000).toISOString();
      const isWorkout = spec.kind === 'workout';
      const id = isWorkout ? `fitbod:w-${idx}` : `google-health:a-${idx}`;
      return {
        id,
        kind: spec.kind,
        source: isWorkout ? 'fitbod' : 'google-health',
        name: isWorkout ? `Workout ${idx}` : `Activity ${idx}`,
        startedAt,
        endedAt,
        durationSec: spec.durationSec,
        totalVolumeKg: isWorkout ? (spec.isZeroVolume ? 0 : 1200 + idx * 100) : null,
        muscleGroups: Array.from({ length: spec.muscleCount }, (_, m) => `Muscle${m}`),
        distanceM: isWorkout ? null : 5000,
        caloriesKcal: isWorkout ? null : 300,
        setsCount: isWorkout ? spec.setsCount : 0,
        dedupGroupId: null,
        isDuplicate: false,
        startedAtMs,
        rawJsonLength: spec.rawJsonLength,
      };
    });

    const pairCandidates: Array<[number, number]> = [];
    for (let i = 0; i < records.length; i += 1) {
      for (let j = i + 1; j < records.length; j += 1) {
        pairCandidates.push([i, j]);
      }
    }

    const overrideActionArb: fc.Arbitrary<DedupOverrideAction> = fc.constantFrom(
      'keep-both',
      'prefer-primary',
      'prefer-fitbod',
      'prefer-google-health',
    );

    const overridesArb = fc
      .shuffledSubarray(pairCandidates, { minLength: 0, maxLength: Math.min(4, pairCandidates.length) })
      .chain((pairs) =>
        fc.tuple(
          ...pairs.map(([i, j], ovIdx) =>
            fc.tuple(overrideActionArb, fc.integer({ min: 0, max: 300 })).map(([action, sec]) => {
              const a = records[i]!;
              const b = records[j]!;
              let resolvedAction = action;
              let primaryId = a.id;
              let secondaryId = b.id;
              if (action === 'prefer-fitbod' || action === 'prefer-google-health') {
                if (a.kind === b.kind) {
                  resolvedAction = 'prefer-primary';
                } else {
                  const wantKind = action === 'prefer-fitbod' ? 'workout' : 'activity';
                  if (a.kind !== wantKind) {
                    primaryId = b.id;
                    secondaryId = a.id;
                  }
                }
              }
              const ts = new Date(DEFAULT_TEST_NOW_MS + sec * 1000).toISOString();
              const ov: DedupOverride = {
                id: `ov-${ovIdx}`,
                primaryRecordId: primaryId,
                secondaryRecordId: secondaryId,
                action: resolvedAction,
                createdAt: ts,
                updatedAt: ts,
              };
              return ov;
            }),
          ),
        ),
      );

    return fc
      .tuple(
        overridesArb,
        fc.shuffledSubarray(records, { minLength: records.length, maxLength: records.length }),
      )
      .map(([overrides, shuffledRecords]) => ({
        records,
        shuffledRecords,
        overrides,
        reversedOverrides: [...overrides].reverse(),
      }));
  });

describe('Deduplication pure core properties (Cluster 1)', () => {
  it('isCrossSourceOverlap is symmetric and rejects non-finite or negative durations', () => {
    const endpointArb = fc.record({
      startedAtMs: fc.oneof(
        fc.integer({ min: DEFAULT_TEST_NOW_MS - 3_600_000, max: DEFAULT_TEST_NOW_MS + 3_600_000 }),
        fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
      ),
      durationSec: fc.oneof(
        fc.double({ min: -100, max: 10_000, noNaN: true, noDefaultInfinity: true }),
        fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
      ),
    });

    fc.assert(
      fc.property(endpointArb, endpointArb, (a, b) => {
        expect(isCrossSourceOverlap(a, b)).toBe(isCrossSourceOverlap(b, a));
        if (
          !Number.isFinite(a.startedAtMs) ||
          !Number.isFinite(b.startedAtMs) ||
          !Number.isFinite(a.durationSec) ||
          !Number.isFinite(b.durationSec) ||
          a.durationSec < 0 ||
          b.durationSec < 0
        ) {
          expect(isCrossSourceOverlap(a, b)).toBe(false);
        }
      }),
      getServerPbtParams(100),
    );
  });

  it('isInSourceCardioDuplicate is symmetric and rejects non-zero volume or non-finite timestamps', () => {
    const cardioArb = fc.record({
      startedAtMs: fc.oneof(
        fc.integer({ min: DEFAULT_TEST_NOW_MS - 3_600_000, max: DEFAULT_TEST_NOW_MS + 3_600_000 }),
        fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
      ),
      totalVolumeKg: fc.oneof(
        fc.constant(0),
        fc.constant(null),
        fc.double({ min: 0.1, max: 5000, noNaN: true, noDefaultInfinity: true }),
      ),
    });

    fc.assert(
      fc.property(cardioArb, cardioArb, (a, b) => {
        expect(isInSourceCardioDuplicate(a, b)).toBe(isInSourceCardioDuplicate(b, a));
        if (
          a.totalVolumeKg !== 0 ||
          b.totalVolumeKg !== 0 ||
          !Number.isFinite(a.startedAtMs) ||
          !Number.isFinite(b.startedAtMs)
        ) {
          expect(isInSourceCardioDuplicate(a, b)).toBe(false);
        }
      }),
      getServerPbtParams(100),
    );
  });

  it('computeDedupState preserves conservation, group shape, permutation invariance, idempotence, and keep-both separation', () => {
    fc.assert(
      fc.property(scenarioArb, ({ records, shuffledRecords, overrides, reversedOverrides }) => {
        const result = computeDedupState(records, overrides);
        const permuted = computeDedupState(shuffledRecords, reversedOverrides);

        // 1. Lossless conservation: every input record assigned exactly once
        expect(result.assignments.size).toBe(records.length);
        for (const rec of records) {
          expect(result.assignments.has(rec.id)).toBe(true);
        }

        // 2. Group structure invariant: size >= 2, exactly 1 primary and n-1 duplicates; singletons null/false
        const seenInGroups = new Set<string>();
        for (const group of result.groups) {
          const members = [group.primary, ...group.duplicates];
          expect(members.length).toBeGreaterThanOrEqual(2);
          expect(group.primary.isDuplicate).toBe(false);
          expect(group.primary.dedupGroupId).toBe(group.dedupGroupId);
          expect(result.assignments.get(group.primary.id)).toEqual({
            dedupGroupId: group.dedupGroupId,
            isDuplicate: false,
          });
          seenInGroups.add(group.primary.id);

          for (const dup of group.duplicates) {
            expect(dup.isDuplicate).toBe(true);
            expect(dup.dedupGroupId).toBe(group.dedupGroupId);
            expect(result.assignments.get(dup.id)).toEqual({
              dedupGroupId: group.dedupGroupId,
              isDuplicate: true,
            });
            seenInGroups.add(dup.id);
          }
        }
        for (const rec of records) {
          if (!seenInGroups.has(rec.id)) {
            expect(result.assignments.get(rec.id)).toEqual({
              dedupGroupId: null,
              isDuplicate: false,
            });
          }
        }

        // 3. Permutation invariance across both record order and override order
        expect(serializeDedupState(permuted)).toEqual(serializeDedupState(result));

        // 4. Idempotence when feeding computed assignments back in
        const updatedRecords: DedupInputRecord[] = records.map((rec) => {
          const next = result.assignments.get(rec.id)!;
          return { ...rec, dedupGroupId: next.dedupGroupId, isDuplicate: next.isDuplicate };
        });
        expect(serializeDedupState(computeDedupState(updatedRecords, overrides))).toEqual(
          serializeDedupState(result),
        );

        // 5. keep-both non-co-membership for N >= 3 records
        for (const suppressed of result.suppressedPairs) {
          const aState = result.assignments.get(suppressed.primaryRecordId);
          const bState = result.assignments.get(suppressed.secondaryRecordId);
          if (aState?.dedupGroupId !== null && aState?.dedupGroupId !== undefined) {
            expect(aState.dedupGroupId).not.toBe(bState?.dedupGroupId);
          }
        }
      }),
      getServerPbtParams(50),
    );
  });

  it('compareDefaultPrimary is a strict weak/total order across non-empty workouts, activities, and empty cardio', () => {
    const toRec = (spec: fc.inferArbitrary<typeof recordSpecArb>, idx: number): DedupInputRecord => {
      const startedAtMs = DEFAULT_TEST_NOW_MS + spec.offsetMin * 60_000;
      const isWorkout = spec.kind === 'workout';
      return {
        id: isWorkout ? `fitbod:ord-${idx}` : `google-health:ord-${idx}`,
        kind: spec.kind,
        source: isWorkout ? 'fitbod' : 'google-health',
        name: `Item ${idx}`,
        startedAt: new Date(startedAtMs).toISOString(),
        endedAt: new Date(startedAtMs + spec.durationSec * 1000).toISOString(),
        durationSec: spec.durationSec,
        totalVolumeKg: isWorkout ? (spec.isZeroVolume ? 0 : 500 + idx * 10) : null,
        muscleGroups: Array.from({ length: spec.muscleCount }, (_, m) => `M${m}`),
        distanceM: null,
        caloriesKcal: null,
        setsCount: isWorkout ? spec.setsCount : 0,
        dedupGroupId: null,
        isDuplicate: false,
        startedAtMs,
        rawJsonLength: spec.rawJsonLength,
      };
    };

    fc.assert(
      fc.property(recordSpecArb, recordSpecArb, recordSpecArb, (sa, sb, sc) => {
        const a = toRec(sa, 0);
        const b = toRec(sb, 1);
        const c = toRec(sc, 2);

        // Irreflexive
        expect(compareDefaultPrimary(a, a)).toBe(0);
        // Asymmetric
        expect(Math.sign(compareDefaultPrimary(a, b))).toBe(-Math.sign(compareDefaultPrimary(b, a)));
        // Transitive
        if (compareDefaultPrimary(a, b) < 0 && compareDefaultPrimary(b, c) < 0) {
          expect(compareDefaultPrimary(a, c)).toBeLessThan(0);
        }
        if (compareDefaultPrimary(a, b) > 0 && compareDefaultPrimary(b, c) > 0) {
          expect(compareDefaultPrimary(a, c)).toBeGreaterThan(0);
        }
      }),
      getServerPbtParams(200),
    );
  });
});
