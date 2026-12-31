import { and, eq, gte, lt, or, sql, type Column, type SQL } from 'drizzle-orm';
import type { DataSourceId } from '@wb2/core/types';
import {
  DATE_PREFIX_RE,
  parseDatePrefix,
  toUtcDateFromTimestamp,
} from '../../domain/window.js';
import { compareUtf16 } from '../../shared/sort.js';
import type { Wb2Database } from '../client.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  pelotonWorkouts,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
} from '../schema.js';

export const SQL_DATE_PREFIX_GLOB = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*';

export type EarliestDateTable =
  | 'workouts'
  | 'activities'
  | 'dailyHealthMetrics'
  | 'sleepSessions'
  | 'bodyMeasurements'
  | 'personalRecords'
  | 'pelotonWorkouts';

export const DEFAULT_EARLIEST_DATE_TABLES: readonly EarliestDateTable[] = [
  'workouts',
  'activities',
  'dailyHealthMetrics',
  'sleepSessions',
  'bodyMeasurements',
  'pelotonWorkouts',
];

export interface PaddedDateWindowBounds {
  lowerBound: string | null;
  upperBoundExclusive: string;
}

export interface CacheRowProbeOptions {
  includeDuplicates?: boolean;
}

export interface EarliestCachedDateOptions {
  tables?: readonly EarliestDateTable[];
}

function toRangeExpr(column: Column, bounds: PaddedDateWindowBounds): SQL {
  if (bounds.lowerBound === null) {
    return lt(column, bounds.upperBoundExclusive);
  }
  return and(gte(column, bounds.lowerBound), lt(column, bounds.upperBoundExclusive))!;
}

/**
 * Builds a SQL predicate covering two padded ISO date windows without stretching across
 * multi-year gaps when the requested attendance `?month=` is far from the active range.
 */
export function buildDisjointDateWindowSql(
  column: Column,
  primary: PaddedDateWindowBounds,
  secondary: PaddedDateWindowBounds,
): SQL {
  if (primary.lowerBound === null || secondary.lowerBound === null) {
    const upper =
      primary.upperBoundExclusive >= secondary.upperBoundExclusive
        ? primary.upperBoundExclusive
        : secondary.upperBoundExclusive;
    return lt(column, upper);
  }
  const overlapsOrTouches =
    primary.lowerBound <= secondary.upperBoundExclusive &&
    secondary.lowerBound <= primary.upperBoundExclusive;
  if (overlapsOrTouches) {
    const lower =
      primary.lowerBound < secondary.lowerBound ? primary.lowerBound : secondary.lowerBound;
    const upper =
      primary.upperBoundExclusive > secondary.upperBoundExclusive
        ? primary.upperBoundExclusive
        : secondary.upperBoundExclusive;
    return and(gte(column, lower), lt(column, upper))!;
  }
  return or(toRangeExpr(column, primary), toRangeExpr(column, secondary))!;
}

/**
 * Short-circuiting `LIMIT 1` probe checking whether any Fitbod record exists in SQLite.
 */
export function hasAnyFitbodCacheRow(
  db: Wb2Database,
  options?: CacheRowProbeOptions,
): boolean {
  const includeDuplicates = options?.includeDuplicates ?? false;
  const workoutRow = includeDuplicates
    ? db.select({ id: workouts.id }).from(workouts).limit(1).get()
    : db
        .select({ id: workouts.id })
        .from(workouts)
        .where(eq(workouts.isDuplicate, false))
        .limit(1)
        .get();
  return (
    workoutRow !== undefined ||
    db.select({ id: personalRecords.id }).from(personalRecords).limit(1).get() !== undefined ||
    db
      .select({ id: strengthScoreSnapshots.id })
      .from(strengthScoreSnapshots)
      .limit(1)
      .get() !== undefined ||
    db
      .select({ id: muscleBalanceSnapshots.id })
      .from(muscleBalanceSnapshots)
      .limit(1)
      .get() !== undefined
  );
}

/**
 * Short-circuiting `LIMIT 1` probe checking whether any Google Health record exists in SQLite.
 */
export function hasAnyGoogleHealthCacheRow(
  db: Wb2Database,
  options?: CacheRowProbeOptions,
): boolean {
  const includeDuplicates = options?.includeDuplicates ?? false;
  const activityRow = includeDuplicates
    ? db.select({ id: activities.id }).from(activities).limit(1).get()
    : db
        .select({ id: activities.id })
        .from(activities)
        .where(eq(activities.isDuplicate, false))
        .limit(1)
        .get();
  return (
    db.select({ date: dailyHealthMetrics.date }).from(dailyHealthMetrics).limit(1).get() !==
      undefined ||
    db.select({ id: sleepSessions.id }).from(sleepSessions).limit(1).get() !== undefined ||
    activityRow !== undefined ||
    db.select({ id: bodyMeasurements.id }).from(bodyMeasurements).limit(1).get() !== undefined
  );
}

/**
 * Short-circuiting `LIMIT 1` existence probes keyed by Sync Source ID.
 */
export function hasAnyCacheRowsBySource(
  db: Wb2Database,
  options?: CacheRowProbeOptions,
): Record<DataSourceId, boolean> {
  return {
    fitbod: hasAnyFitbodCacheRow(db, options),
    'google-health': hasAnyGoogleHealthCacheRow(db, options),
  };
}

function queryTableEarliestDate(db: Wb2Database, table: EarliestDateTable): string | null {
  switch (table) {
    case 'workouts':
      return toUtcDateFromTimestamp(
        db
          .select({ minVal: sql<string | null>`min(${workouts.startedAt})` })
          .from(workouts)
          .where(
            and(
              eq(workouts.isDuplicate, false),
              sql`${workouts.startedAt} GLOB ${SQL_DATE_PREFIX_GLOB}`,
            ),
          )
          .get()?.minVal,
      );
    case 'activities':
      return toUtcDateFromTimestamp(
        db
          .select({ minVal: sql<string | null>`min(${activities.startedAt})` })
          .from(activities)
          .where(
            and(
              eq(activities.isDuplicate, false),
              sql`${activities.startedAt} GLOB ${SQL_DATE_PREFIX_GLOB}`,
            ),
          )
          .get()?.minVal,
      );
    case 'dailyHealthMetrics':
      return parseDatePrefix(
        db
          .select({ minVal: sql<string | null>`min(${dailyHealthMetrics.date})` })
          .from(dailyHealthMetrics)
          .where(sql`${dailyHealthMetrics.date} GLOB ${SQL_DATE_PREFIX_GLOB}`)
          .get()?.minVal,
      );
    case 'sleepSessions':
      return toUtcDateFromTimestamp(
        db
          .select({ minVal: sql<string | null>`min(${sleepSessions.endedAt})` })
          .from(sleepSessions)
          .where(sql`${sleepSessions.endedAt} GLOB ${SQL_DATE_PREFIX_GLOB}`)
          .get()?.minVal,
      );
    case 'bodyMeasurements':
      return toUtcDateFromTimestamp(
        db
          .select({ minVal: sql<string | null>`min(${bodyMeasurements.measuredAt})` })
          .from(bodyMeasurements)
          .where(sql`${bodyMeasurements.measuredAt} GLOB ${SQL_DATE_PREFIX_GLOB}`)
          .get()?.minVal,
      );
    case 'personalRecords':
      return toUtcDateFromTimestamp(
        db
          .select({ minVal: sql<string | null>`min(${personalRecords.achievedAt})` })
          .from(personalRecords)
          .where(sql`${personalRecords.achievedAt} GLOB ${SQL_DATE_PREFIX_GLOB}`)
          .get()?.minVal,
      );
    case 'pelotonWorkouts':
      return toUtcDateFromTimestamp(
        db
          .select({ minVal: sql<string | null>`min(${pelotonWorkouts.startedAt})` })
          .from(pelotonWorkouts)
          .where(sql`${pelotonWorkouts.startedAt} GLOB ${SQL_DATE_PREFIX_GLOB}`)
          .get()?.minVal,
      );
  }
}

/**
 * Short-circuiting `LIMIT 1` probe checking whether any Peloton Enrichment Sidecar row exists.
 */
export function hasAnyPelotonCacheRow(db: Wb2Database): boolean {
  return db.select({ id: pelotonWorkouts.id }).from(pelotonWorkouts).limit(1).get() !== undefined;
}

/**
 * Finds the earliest valid UTC `YYYY-MM-DD` date across selected cached tables,
 * guarding every `min(...)` query with a SQLite `GLOB` date-prefix filter.
 */
export function findEarliestCachedDate(
  db: Wb2Database,
  options?: EarliestCachedDateOptions,
): string | undefined {
  const tables = options?.tables ?? DEFAULT_EARLIEST_DATE_TABLES;
  const candidates: string[] = [];
  for (const table of tables) {
    const candidate = queryTableEarliestDate(db, table);
    if (candidate !== null && DATE_PREFIX_RE.test(candidate)) {
      candidates.push(candidate);
    }
  }
  if (candidates.length === 0) {
    return undefined;
  }
  candidates.sort(compareUtf16);
  return candidates[0];
}
