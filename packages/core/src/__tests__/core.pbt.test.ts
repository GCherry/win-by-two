import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  computePercentileRange,
  evaluateBaselineStatus,
  scaleWeeklyTarget,
  shiftMonthIso,
} from '../domain/index.js';
import {
  formatPace,
  formatWeightDelta,
  hoursToSleepSec,
  kgToLb,
  lbToKg,
  metersToMiles,
  milesToMeters,
  sleepSecToHours,
} from '../format/index.js';

// Pure ES2022 constants — @wb2/core must not touch Node globals like process.env.
const PBT_PARAMS = { seed: 20261225, numRuns: 100 } as const;
const VALID_BASELINE_STATUSES = new Set(['no-data', 'building', 'below', 'above', 'in-range']);
const MONTH_ISO_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

describe('@wb2/core domain math properties (Cluster 2)', () => {
  it('computePercentileRange always returns finite min <= max, is permutation-invariant, and normalizes inverted bounds', () => {
    const finiteDouble = fc.double({ min: -1e150, max: 1e150, noNaN: true, noDefaultInfinity: true });
    const valueArb = fc.oneof(
      finiteDouble,
      fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
    );
    const pctArb = fc.double({ min: -0.5, max: 1.5, noNaN: true, noDefaultInfinity: true });

    fc.assert(
      fc.property(
        fc.array(valueArb, { maxLength: 30 }),
        pctArb,
        pctArb,
        (values, p1, p2) => {
          const forward = computePercentileRange(values, p1, p2);
          const inverted = computePercentileRange(values, p2, p1);
          const reversed = computePercentileRange([...values].reverse(), p1, p2);

          expect(forward).toEqual(inverted);
          expect(forward).toEqual(reversed);

          if (forward !== null) {
            expect(Number.isFinite(forward.min)).toBe(true);
            expect(Number.isFinite(forward.max)).toBe(true);
            expect(forward.min).toBeLessThanOrEqual(forward.max);
          }
        },
      ),
      PBT_PARAMS,
    );

    fc.assert(
      fc.property(
        fc.array(finiteDouble, { minLength: 1, maxLength: 15 }),
        fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
        (values, badPct) => {
          expect(computePercentileRange(values, badPct, 0.9)).toBeNull();
          expect(computePercentileRange(values, 0.1, badPct)).toBeNull();
        },
      ),
      PBT_PARAMS,
    );
  });

  it('scaleWeeklyTarget is monotonic and returns null for null, non-finite, or non-positive windowDays', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 365 }),
        (a, b, windowDays) => {
          const low = Math.min(a, b);
          const high = Math.max(a, b);
          const scaledLow = scaleWeeklyTarget(low, windowDays);
          const scaledHigh = scaleWeeklyTarget(high, windowDays);
          expect(scaledLow).not.toBeNull();
          expect(scaledHigh).not.toBeNull();
          expect(scaledLow!).toBeLessThanOrEqual(scaledHigh!);
        },
      ),
      PBT_PARAMS,
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 3650 }),
        fc.integer({ min: 1, max: 3650 }),
        (target, d1, d2) => {
          const lowDays = Math.min(d1, d2);
          const highDays = Math.max(d1, d2);
          const sLow = scaleWeeklyTarget(target, lowDays);
          const sHigh = scaleWeeklyTarget(target, highDays);
          expect(sLow).not.toBeNull();
          expect(sHigh).not.toBeNull();
          expect(sLow!).toBeLessThanOrEqual(sHigh!);
        },
      ),
      PBT_PARAMS,
    );

    fc.assert(
      fc.property(
        fc.oneof(fc.constant(null), fc.double({ noNaN: false })),
        fc.oneof(
          fc.double({ max: 0, noNaN: true, noDefaultInfinity: true }),
          fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
        ),
        (target, badWindow) => {
          expect(scaleWeeklyTarget(target, badWindow)).toBeNull();
        },
      ),
      PBT_PARAMS,
    );
  });

  it('evaluateBaselineStatus is total and always returns a valid status literal', () => {
    const optNum = fc.option(fc.double({ noNaN: false }), { nil: null });
    fc.assert(
      fc.property(
        optNum,
        optNum,
        optNum,
        fc.integer({ min: -5, max: 100 }),
        fc.integer({ min: 0, max: 20 }),
        (value, min, max, sampleCount, minSamples) => {
          const status = evaluateBaselineStatus(value, min, max, sampleCount, minSamples);
          expect(VALID_BASELINE_STATUSES.has(status)).toBe(true);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('shiftMonthIso round-trips in-bounds shifts and preserves monthIso on non-finite deltas', () => {
    const monthArb = fc
      .tuple(fc.integer({ min: 1000, max: 8000 }), fc.integer({ min: 1, max: 12 }))
      .map(([y, m]) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`);

    fc.assert(
      fc.property(monthArb, fc.integer({ min: -600, max: 600 }), (monthIso, delta) => {
        const shifted = shiftMonthIso(monthIso, delta);
        expect(MONTH_ISO_RE.test(shifted)).toBe(true);
        expect(shiftMonthIso(shifted, -delta)).toBe(monthIso);
      }),
      PBT_PARAMS,
    );

    fc.assert(
      fc.property(
        monthArb,
        fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
        (monthIso, badDelta) => {
          expect(shiftMonthIso(monthIso, badDelta)).toBe(monthIso);
        },
      ),
      PBT_PARAMS,
    );
  });
});

describe('@wb2/core unit conversion & formatting properties (Cluster 3)', () => {
  it('kgToLb/lbToKg and metersToMiles/milesToMeters round-trip within tolerance', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1e9, max: 1e9, noNaN: true, noDefaultInfinity: true }),
        (x) => {
          const tol = Math.max(1e-9, Math.abs(x) * 1e-9);
          expect(Math.abs(lbToKg(kgToLb(x)) - x)).toBeLessThanOrEqual(tol);
          expect(Math.abs(kgToLb(lbToKg(x)) - x)).toBeLessThanOrEqual(tol);
          expect(Math.abs(milesToMeters(metersToMiles(x)) - x)).toBeLessThanOrEqual(tol);
          expect(Math.abs(metersToMiles(milesToMeters(x)) - x)).toBeLessThanOrEqual(tol);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('sleepSecToHours/hoursToSleepSec round-trips within 0.05h (180s) rounding tolerance', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 864_000 }), (seconds) => {
        const roundTripped = hoursToSleepSec(sleepSecToHours(seconds));
        expect(Math.abs(roundTripped - seconds)).toBeLessThanOrEqual(180);
      }),
      PBT_PARAMS,
    );
  });

  it('formatWeightDelta never emits -0.0 and always matches signed decimal format', () => {
    const unitArb = fc.constantFrom('imperial' as const, 'metric' as const);
    fc.assert(
      fc.property(
        fc.double({ min: -1e9, max: 1e9, noNaN: true, noDefaultInfinity: true }),
        unitArb,
        (deltaKg, units) => {
          const out = formatWeightDelta(deltaKg, units);
          expect(out).not.toContain('-0.0');
          expect(out).toMatch(/^(?:\+|-)?\d+\.\d (?:lb|kg)$/);
        },
      ),
      PBT_PARAMS,
    );
  });

  it('formatPace never rolls over to XX:60, never emits NaN/Infinity, and rejects invalid/overflow inputs', () => {
    const unitArb = fc.constantFrom('imperial' as const, 'metric' as const);

    fc.assert(
      fc.property(
        fc.double({ min: 1e-3, max: 1e8, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 1e-3, max: 1e8, noNaN: true, noDefaultInfinity: true }),
        unitArb,
        (durationSec, distanceM, units) => {
          const out = formatPace(durationSec, distanceM, units);
          if (out !== null) {
            expect(out).toMatch(/^\d+:[0-5]\d \/(?:mi|km)$/);
            expect(out).not.toContain(':60');
          }
        },
      ),
      PBT_PARAMS,
    );

    fc.assert(
      fc.property(
        fc.double({ noNaN: false }),
        fc.double({ noNaN: false }),
        unitArb,
        (durationSec, distanceM, units) => {
          const out = formatPace(durationSec, distanceM, units);
          if (
            !Number.isFinite(durationSec) ||
            !Number.isFinite(distanceM) ||
            durationSec <= 0 ||
            distanceM <= 0
          ) {
            expect(out).toBeNull();
          } else if (out !== null) {
            expect(out).not.toContain('NaN');
            expect(out).not.toContain('Infinity');
            expect(out).not.toContain(':60');
          }
        },
      ),
      PBT_PARAMS,
    );
  });
});
