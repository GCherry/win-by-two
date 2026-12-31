import { and, asc, desc, eq, gte, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import { VALID_MUSCLE_WINDOW_KEYS } from '../../domain/muscle-load.js';
import {
  compareTimestampsAsc,
  getSqlPaddedIsoWindowBounds,
  toUtcDateFromTimestamp,
} from '../../domain/window.js';
import { compareUtf16 } from '../../shared/sort.js';
import { DUAL_SQL_IN_CHUNK_SIZE, queryInChunks, queryInDualChunks } from '../chunks.js';
import type { Wb2Database } from '../client.js';
import {
  activities,
  muscleBalanceSnapshots,
  personalRecords,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../schema.js';
import { buildDisjointDateWindowSql } from './probes.js';
import {
  compareByOrder,
  matchesTimestampWindow,
  matchesUpToEnd,
  resolveSqlBounds,
  type DatedActivityRow,
  type DatedPersonalRecordRow,
  type DatedWorkoutRow,
  type FitnessReadWindow,
  type MuscleBalanceSnapshotRow,
  type PersonalRecordRow,
  type ReadActivitiesOptions,
  type ReadPersonalRecordsOptions,
  type ReadStrengthScoresOptions,
  type ReadWorkoutsOptions,
  type StrengthScoreSnapshotRow,
  type StrengthScoreWindowSlice,
  type WorkoutSetRow,
} from './window-helpers.js';

export function readWorkouts(
  db: Wb2Database,
  window: FitnessReadWindow,
  options?: ReadWorkoutsOptions,
): DatedWorkoutRow[] {
  const includeDuplicates = options?.includeDuplicates ?? false;
  const order = options?.order ?? 'asc';
  const bounds = resolveSqlBounds(window);
  const conds: SQL[] = [];
  if (!includeDuplicates) {
    conds.push(eq(workouts.isDuplicate, false));
  }
  if (options?.extraDateSpan) {
    const extraBounds = getSqlPaddedIsoWindowBounds(
      options.extraDateSpan.startDate,
      options.extraDateSpan.endDate,
    );
    conds.push(buildDisjointDateWindowSql(workouts.startedAt, bounds, extraBounds));
  } else {
    conds.push(lt(workouts.startedAt, bounds.upperBoundExclusive));
    if (bounds.lowerBound !== null) {
      conds.push(gte(workouts.startedAt, bounds.lowerBound));
    }
  }
  const extra = options?.extraDateSpan;
  return db
    .select()
    .from(workouts)
    .where(and(...conds))
    .all()
    .flatMap((row) => {
      const date = toUtcDateFromTimestamp(row.startedAt);
      if (date === null) return [];
      const inMain = matchesTimestampWindow(row.startedAt, date, window);
      const inExtra = extra !== undefined && date >= extra.startDate && date <= extra.endDate;
      return inMain || inExtra ? [{ ...row, date }] : [];
    })
    .sort((a, b) => compareByOrder(a.startedAt, a.id, b.startedAt, b.id, order));
}

export function readWorkoutSetsByWorkoutIds(
  db: Wb2Database,
  workoutIds: readonly string[],
): WorkoutSetRow[] {
  return queryInChunks(workoutIds, (chunk) =>
    db.select().from(workoutSets).where(inArray(workoutSets.workoutId, chunk)).all(),
  ).sort(
    (a, b) =>
      compareUtf16(a.workoutId, b.workoutId) ||
      a.setOrder - b.setOrder ||
      compareUtf16(a.id, b.id),
  );
}

export function readWorkoutSetCountsByWorkoutIds(
  db: Wb2Database,
  workoutIds: readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  const rows = queryInChunks(workoutIds, (chunk) =>
    db
      .select({
        workoutId: workoutSets.workoutId,
        count: sql<number>`count(*)`,
      })
      .from(workoutSets)
      .where(inArray(workoutSets.workoutId, chunk))
      .groupBy(workoutSets.workoutId)
      .all(),
  );
  for (const row of rows) {
    counts.set(row.workoutId, (counts.get(row.workoutId) ?? 0) + Number(row.count));
  }
  return counts;
}

export function readMatchingWorkoutSets(
  db: Wb2Database,
  exerciseNames: readonly string[],
  workoutIds: readonly string[],
): WorkoutSetRow[] {
  return queryInDualChunks(
    exerciseNames,
    workoutIds,
    (exerciseChunk, workoutChunk) =>
      db
        .select()
        .from(workoutSets)
        .where(
          and(
            inArray(workoutSets.exerciseName, exerciseChunk),
            inArray(workoutSets.workoutId, workoutChunk),
          ),
        )
        .all(),
    DUAL_SQL_IN_CHUNK_SIZE,
  );
}

export function readDistinctExerciseNames(db: Wb2Database): string[] {
  const distinctRows = db
    .selectDistinct({ exerciseName: workoutSets.exerciseName })
    .from(workoutSets)
    .all();
  const names = new Set<string>();
  for (const row of distinctRows) {
    if (row.exerciseName.trim()) {
      names.add(row.exerciseName);
    }
  }
  return [...names].sort(compareUtf16);
}

export function readActivities(
  db: Wb2Database,
  window: FitnessReadWindow,
  options?: ReadActivitiesOptions,
): DatedActivityRow[] {
  const includeDuplicates = options?.includeDuplicates ?? false;
  const excludeFitbod = options?.excludeFitbod ?? false;
  const order = options?.order ?? 'asc';
  const bounds = resolveSqlBounds(window);
  const conds: SQL[] = [];
  if (!includeDuplicates) {
    conds.push(eq(activities.isDuplicate, false));
  }
  if (excludeFitbod) {
    conds.push(ne(activities.source, 'fitbod'));
  }
  if (options?.extraDateSpan) {
    const extraBounds = getSqlPaddedIsoWindowBounds(
      options.extraDateSpan.startDate,
      options.extraDateSpan.endDate,
    );
    conds.push(buildDisjointDateWindowSql(activities.startedAt, bounds, extraBounds));
  } else {
    conds.push(lt(activities.startedAt, bounds.upperBoundExclusive));
    if (bounds.lowerBound !== null) {
      conds.push(gte(activities.startedAt, bounds.lowerBound));
    }
  }
  const extra = options?.extraDateSpan;
  return db
    .select()
    .from(activities)
    .where(and(...conds))
    .all()
    .flatMap((row) => {
      const date = toUtcDateFromTimestamp(row.startedAt);
      if (date === null) return [];
      const inMain = matchesTimestampWindow(row.startedAt, date, window);
      const inExtra = extra !== undefined && date >= extra.startDate && date <= extra.endDate;
      return inMain || inExtra ? [{ ...row, date }] : [];
    })
    .sort((a, b) => compareByOrder(a.startedAt, a.id, b.startedAt, b.id, order));
}

export function readPersonalRecords(
  db: Wb2Database,
  window: FitnessReadWindow,
  options?: ReadPersonalRecordsOptions,
): DatedPersonalRecordRow[] {
  const requireFiniteValue = options?.requireFiniteValue ?? false;
  const order = options?.order ?? 'desc';
  const bounds = resolveSqlBounds(window);
  const baseConds: SQL[] = [lt(personalRecords.achievedAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) {
    baseConds.push(gte(personalRecords.achievedAt, bounds.lowerBound));
  }

  let rawRows: PersonalRecordRow[];
  if (options?.exerciseNames !== undefined) {
    if (options.exerciseNames.length === 0) {
      return [];
    }
    rawRows = queryInChunks(options.exerciseNames, (exerciseChunk) =>
      db
        .select()
        .from(personalRecords)
        .where(and(inArray(personalRecords.exerciseName, exerciseChunk), ...baseConds))
        .all(),
    );
  } else {
    rawRows = db
      .select()
      .from(personalRecords)
      .where(and(...baseConds))
      .all();
  }

  return rawRows
    .flatMap((row) => {
      const date = toUtcDateFromTimestamp(row.achievedAt);
      if (date === null || !matchesTimestampWindow(row.achievedAt, date, window)) {
        return [];
      }
      if (requireFiniteValue && !Number.isFinite(row.value)) {
        return [];
      }
      return [{ ...row, date }];
    })
    .sort((a, b) => compareByOrder(a.achievedAt, a.id, b.achievedAt, b.id, order));
}

export function readStrengthScoreSnapshots(
  db: Wb2Database,
  window: FitnessReadWindow,
  options?: ReadStrengthScoresOptions,
): StrengthScoreWindowSlice {
  const includePrior = options?.includePriorToWindowStart ?? false;
  const requireFiniteScore = options?.requireFiniteScore ?? true;
  const bounds = resolveSqlBounds(window);
  const conds: SQL[] = [lt(strengthScoreSnapshots.capturedAt, bounds.upperBoundExclusive)];
  if (!includePrior && bounds.lowerBound !== null) {
    conds.push(gte(strengthScoreSnapshots.capturedAt, bounds.lowerBound));
  }

  const sorted = db
    .select()
    .from(strengthScoreSnapshots)
    .where(and(...conds))
    .all()
    .flatMap((row) => {
      if (requireFiniteScore && !Number.isFinite(row.overallScore)) {
        return [];
      }
      const date = toUtcDateFromTimestamp(row.capturedAt);
      if (date === null) return [];
      const keep = includePrior
        ? matchesUpToEnd(row.capturedAt, date, window)
        : matchesTimestampWindow(row.capturedAt, date, window);
      return keep ? [{ ...row, date }] : [];
    })
    .sort((a, b) => compareTimestampsAsc(a.capturedAt, b.capturedAt) || compareUtf16(a.id, b.id));

  const inWindow = includePrior
    ? sorted.filter((row) => matchesTimestampWindow(row.capturedAt, row.date, window))
    : sorted;
  return { upToEnd: sorted, inWindow };
}

export function readLatestStrengthScoreSnapshot(
  db: Wb2Database,
): StrengthScoreSnapshotRow | null {
  return (
    db
      .select()
      .from(strengthScoreSnapshots)
      .orderBy(desc(strengthScoreSnapshots.capturedAt), asc(strengthScoreSnapshots.id))
      .limit(1)
      .get() ?? null
  );
}

export function readMuscleBalanceSnapshots(db: Wb2Database): MuscleBalanceSnapshotRow[] {
  return db
    .select()
    .from(muscleBalanceSnapshots)
    .where(inArray(muscleBalanceSnapshots.windowKey, [...VALID_MUSCLE_WINDOW_KEYS]))
    .all();
}

export function countMuscleBalanceSnapshotsInWindow(
  db: Wb2Database,
  window: FitnessReadWindow,
): number {
  const bounds = resolveSqlBounds(window);
  const conds: SQL[] = [
    inArray(muscleBalanceSnapshots.windowKey, [...VALID_MUSCLE_WINDOW_KEYS]),
    lt(muscleBalanceSnapshots.capturedAt, bounds.upperBoundExclusive),
  ];
  if (bounds.lowerBound !== null) {
    conds.push(gte(muscleBalanceSnapshots.capturedAt, bounds.lowerBound));
  }
  return db
    .select({ capturedAt: muscleBalanceSnapshots.capturedAt })
    .from(muscleBalanceSnapshots)
    .where(and(...conds))
    .all()
    .filter((row) => {
      const date = toUtcDateFromTimestamp(row.capturedAt);
      return date !== null && matchesTimestampWindow(row.capturedAt, date, window);
    }).length;
}
