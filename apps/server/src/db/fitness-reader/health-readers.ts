import { and, gte, lt, lte, type SQL } from 'drizzle-orm';
import { BASELINE_LOOKBACK_DAYS } from '@wb2/core/domain';
import { computeBiometricBaseline } from '../../domain/biometric-baseline.js';
import { isPreferredSleepSession } from '../../domain/sleep.js';
import {
  clampLookbackDays,
  compareTimestampsAsc,
  parseDatePrefix,
  resolveTrailingUtcDateWindow,
  toUtcDateFromTimestamp,
} from '../../domain/window.js';
import { extractGooglePersonalRange } from '../../google/parsers.js';
import { compareUtf16 } from '../../shared/sort.js';
import type { Wb2Database } from '../client.js';
import { bodyMeasurements, dailyHealthMetrics, sleepSessions } from '../schema.js';
import {
  findLastFinite,
  getWindowDateBounds,
  matchesDateWindow,
  matchesTimestampWindow,
  matchesUpToEnd,
  resolveSqlBounds,
  type BodyMeasurementWindowSlice,
  type DailyMetricsWindowSlice,
  type DatedSleepSessionRow,
  type FitnessReadWindow,
  type ReadDailyMetricsOptions,
  type ReadUpToEndOptions,
  type SleepWindowSlice,
} from './window-helpers.js';

/**
 * Reads daily Health Metric rows and optionally hydrates Personal Baseline Ranges.
 * Latest HRV and RHR readings always come strictly from in-window rows (ADR-0004),
 * while trailing samples span `baselineDays` ending on the window end date.
 */
export function readDailyMetrics(
  db: Wb2Database,
  window: FitnessReadWindow,
  options?: ReadDailyMetricsOptions,
): DailyMetricsWindowSlice {
  const { startDate, endDate } = getWindowDateBounds(window);
  const hasBaseline = options?.baselineDays !== undefined;
  const safeBaselineDays = hasBaseline
    ? clampLookbackDays(options.baselineDays, BASELINE_LOOKBACK_DAYS, 1)
    : undefined;
  const baselineSpan =
    safeBaselineDays !== undefined
      ? resolveTrailingUtcDateWindow(endDate, safeBaselineDays)
      : null;

  const conds: SQL[] = [lte(dailyHealthMetrics.date, endDate)];
  if (startDate !== null) {
    const earliestNeeded =
      baselineSpan && baselineSpan.startDate < startDate ? baselineSpan.startDate : startDate;
    conds.push(gte(dailyHealthMetrics.date, earliestNeeded));
  }

  const rows = db
    .select()
    .from(dailyHealthMetrics)
    .where(and(...conds))
    .all()
    .filter((row) => parseDatePrefix(row.date) !== null)
    .sort((a, b) => compareUtf16(a.date, b.date));

  const inWindow = rows.filter((row) => matchesDateWindow(row.date, window));
  const latestHrvRow = findLastFinite(inWindow, (row) => row.hrvMs);
  const latestRhrRow = findLastFinite(inWindow, (row) => row.restingHeartRateBpm);

  if (!baselineSpan || safeBaselineDays === undefined) {
    return {
      rows,
      inWindow,
      baselineRows: [],
      latestHrvRow,
      latestRhrRow,
      hrvBaseline: null,
      rhrBaseline: null,
    };
  }

  const baselineRows = rows.filter(
    (row) => row.date >= baselineSpan.startDate && row.date <= baselineSpan.endDate,
  );
  const trailingHrv = baselineRows
    .map((row) => row.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const trailingRhr = baselineRows
    .map((row) => row.restingHeartRateBpm)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  return {
    rows,
    inWindow,
    baselineRows,
    latestHrvRow,
    latestRhrRow,
    hrvBaseline: computeBiometricBaseline({
      latestValue: latestHrvRow?.hrvMs ?? null,
      explicitRange: extractGooglePersonalRange(
        latestHrvRow?.rawJson,
        'daily-heart-rate-variability',
      ),
      trailingSamples: trailingHrv,
      lookbackDays: safeBaselineDays,
    }),
    rhrBaseline: computeBiometricBaseline({
      latestValue: latestRhrRow?.restingHeartRateBpm ?? null,
      explicitRange: extractGooglePersonalRange(
        latestRhrRow?.rawJson,
        'daily-resting-heart-rate',
      ),
      trailingSamples: trailingRhr,
      lookbackDays: safeBaselineDays,
    }),
  };
}

/**
 * Reads sleep sessions in window and reduces them to one primary longest finite-duration
 * session per UTC wake date via `isPreferredSleepSession`.
 */
export function readSleepSessions(
  db: Wb2Database,
  window: FitnessReadWindow,
): SleepWindowSlice {
  const bounds = resolveSqlBounds(window);
  const conds: SQL[] = [lt(sleepSessions.endedAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) {
    conds.push(gte(sleepSessions.endedAt, bounds.lowerBound));
  }

  const rawRows = db
    .select()
    .from(sleepSessions)
    .where(and(...conds))
    .all()
    .flatMap((row) => {
      const date = toUtcDateFromTimestamp(row.endedAt);
      if (date === null || !matchesTimestampWindow(row.endedAt, date, window)) {
        return [];
      }
      return [{ ...row, date }];
    })
    .sort((a, b) => compareTimestampsAsc(a.endedAt, b.endedAt) || compareUtf16(a.id, b.id));

  const primaryByDate = new Map<string, DatedSleepSessionRow>();
  for (const row of rawRows) {
    if (isPreferredSleepSession(row, primaryByDate.get(row.date))) {
      primaryByDate.set(row.date, row);
    }
  }
  const primarySessions = [...primaryByDate.values()].sort((a, b) =>
    compareUtf16(a.date, b.date),
  );

  return { rawRows, primaryByDate, primarySessions };
}

export function readBodyMeasurements(
  db: Wb2Database,
  window: FitnessReadWindow,
  options?: ReadUpToEndOptions,
): BodyMeasurementWindowSlice {
  const includePrior = options?.includePriorToWindowStart ?? false;
  const bounds = resolveSqlBounds(window);
  const conds: SQL[] = [lt(bodyMeasurements.measuredAt, bounds.upperBoundExclusive)];
  if (!includePrior && bounds.lowerBound !== null) {
    conds.push(gte(bodyMeasurements.measuredAt, bounds.lowerBound));
  }

  const sorted = db
    .select()
    .from(bodyMeasurements)
    .where(and(...conds))
    .all()
    .flatMap((row) => {
      const date = toUtcDateFromTimestamp(row.measuredAt);
      if (date === null) return [];
      const keep = includePrior
        ? matchesUpToEnd(row.measuredAt, date, window)
        : matchesTimestampWindow(row.measuredAt, date, window);
      return keep ? [{ ...row, date }] : [];
    })
    .sort((a, b) => compareTimestampsAsc(a.measuredAt, b.measuredAt) || compareUtf16(a.id, b.id));

  const inWindow = includePrior
    ? sorted.filter((row) => matchesTimestampWindow(row.measuredAt, row.date, window))
    : sorted;
  return { upToEnd: sorted, inWindow };
}
