import type { BiometricBaselineRange, QueryWindow } from '@wb2/core/types';
import {
  compareTimestampsAsc,
  getSqlPaddedIsoWindowBounds,
  inDateWindow,
  inIsoWindow,
  parseTimestampMs,
} from '../../domain/window.js';
import { compareUtf16 } from '../../shared/sort.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../schema.js';
import type { PaddedDateWindowBounds } from './probes.js';

export interface UtcDateSpan {
  startDate: string;
  endDate: string;
}

export type FitnessReadWindow =
  | {
      kind: 'utc-dates';
      startDate: string | null;
      endDate: string;
      unboundedSqlStart?: boolean;
    }
  | {
      kind: 'iso-window';
      window: QueryWindow;
    };

export type WorkoutRow = typeof workouts.$inferSelect;
export type WorkoutSetRow = typeof workoutSets.$inferSelect;
export type ActivityRow = typeof activities.$inferSelect;
export type PersonalRecordRow = typeof personalRecords.$inferSelect;
export type DailyMetricRow = typeof dailyHealthMetrics.$inferSelect;
export type SleepSessionRow = typeof sleepSessions.$inferSelect;
export type BodyMeasurementRow = typeof bodyMeasurements.$inferSelect;
export type StrengthScoreSnapshotRow = typeof strengthScoreSnapshots.$inferSelect;
export type MuscleBalanceSnapshotRow = typeof muscleBalanceSnapshots.$inferSelect;

export type DatedWorkoutRow = WorkoutRow & { date: string };
export type DatedActivityRow = ActivityRow & { date: string };
export type DatedPersonalRecordRow = PersonalRecordRow & { date: string };
export type DatedSleepSessionRow = SleepSessionRow & { date: string };
export type DatedBodyMeasurementRow = BodyMeasurementRow & { date: string };
export type DatedStrengthScoreSnapshotRow = StrengthScoreSnapshotRow & { date: string };

export interface DailyBiometricBaselinePair {
  rhr: BiometricBaselineRange;
  hrv: BiometricBaselineRange;
}

export interface DailyMetricsWindowSlice {
  rows: DailyMetricRow[];
  inWindow: DailyMetricRow[];
  baselineRows: DailyMetricRow[];
  latestHrvRow: DailyMetricRow | null;
  latestRhrRow: DailyMetricRow | null;
  hrvBaseline: BiometricBaselineRange | null;
  rhrBaseline: BiometricBaselineRange | null;
  perDayBaselines?: Map<string, DailyBiometricBaselinePair>;
}

export interface SleepWindowSlice {
  rawRows: DatedSleepSessionRow[];
  primaryByDate: Map<string, DatedSleepSessionRow>;
  primarySessions: DatedSleepSessionRow[];
}

export interface BodyMeasurementWindowSlice {
  upToEnd: DatedBodyMeasurementRow[];
  inWindow: DatedBodyMeasurementRow[];
}

export interface StrengthScoreWindowSlice {
  upToEnd: DatedStrengthScoreSnapshotRow[];
  inWindow: DatedStrengthScoreSnapshotRow[];
}

export interface ReadWorkoutsOptions {
  includeDuplicates?: boolean;
  order?: 'asc' | 'desc';
  extraDateSpan?: UtcDateSpan;
}

export interface ReadActivitiesOptions {
  includeDuplicates?: boolean;
  excludeFitbod?: boolean;
  order?: 'asc' | 'desc';
  extraDateSpan?: UtcDateSpan;
}

export interface ReadPersonalRecordsOptions {
  exerciseNames?: readonly string[];
  requireFiniteValue?: boolean;
  order?: 'asc' | 'desc';
}

export interface ReadDailyMetricsOptions {
  baselineDays?: number;
  includePerDayBaselines?: boolean;
}

export interface ReadUpToEndOptions {
  includePriorToWindowStart?: boolean;
}

export interface ReadStrengthScoresOptions extends ReadUpToEndOptions {
  requireFiniteScore?: boolean;
}

export function getWindowDateBounds(window: FitnessReadWindow): {
  startDate: string | null;
  endDate: string;
} {
  if (window.kind === 'utc-dates') {
    return { startDate: window.startDate, endDate: window.endDate };
  }
  return {
    startDate: window.window.from ? window.window.from.slice(0, 10) : null,
    endDate: window.window.to.slice(0, 10),
  };
}

export function resolveSqlBounds(window: FitnessReadWindow): PaddedDateWindowBounds {
  const { startDate, endDate } = getWindowDateBounds(window);
  const lowerStart =
    window.kind === 'utc-dates' && window.unboundedSqlStart ? null : startDate;
  return getSqlPaddedIsoWindowBounds(lowerStart, endDate);
}

export function matchesTimestampWindow(
  ts: string,
  date: string,
  window: FitnessReadWindow,
): boolean {
  if (window.kind === 'iso-window') {
    return inIsoWindow(ts, window.window);
  }
  if (window.startDate !== null && date < window.startDate) {
    return false;
  }
  return date <= window.endDate;
}

export function matchesDateWindow(date: string, window: FitnessReadWindow): boolean {
  if (window.kind === 'iso-window') {
    return inDateWindow(date, window.window);
  }
  if (window.startDate !== null && date < window.startDate) {
    return false;
  }
  return date <= window.endDate;
}

export function matchesUpToEnd(ts: string, date: string, window: FitnessReadWindow): boolean {
  if (window.kind === 'iso-window') {
    const ms = parseTimestampMs(ts);
    const toMs = parseTimestampMs(window.window.to) ?? Number.POSITIVE_INFINITY;
    return ms !== null && ms <= toMs;
  }
  return date <= window.endDate;
}

export function compareByOrder(
  aTs: string,
  aId: string,
  bTs: string,
  bId: string,
  order: 'asc' | 'desc',
): number {
  const tsCmp = order === 'desc' ? compareTimestampsAsc(bTs, aTs) : compareTimestampsAsc(aTs, bTs);
  return tsCmp || compareUtf16(aId, bId);
}

export function findLastFinite<T>(
  rows: readonly T[],
  getValue: (row: T) => number | null,
): T | null {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const value = getValue(rows[i]!);
    if (value !== null && Number.isFinite(value)) {
      return rows[i]!;
    }
  }
  return null;
}
