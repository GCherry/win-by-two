import type { DataSourceId } from '@wb2/core/types';
import type { Wb2Database } from '../client.js';
import {
  readBodyMeasurements,
  readDailyMetrics,
  readSleepSessions,
} from './health-readers.js';
import {
  buildDisjointDateWindowSql,
  DEFAULT_EARLIEST_DATE_TABLES,
  findEarliestCachedDate,
  hasAnyCacheRowsBySource,
  hasAnyFitbodCacheRow,
  hasAnyGoogleHealthCacheRow,
  hasAnyPelotonCacheRow,
  SQL_DATE_PREFIX_GLOB,
  type CacheRowProbeOptions,
  type EarliestCachedDateOptions,
  type EarliestDateTable,
  type PaddedDateWindowBounds,
} from './probes.js';
import {
  countMuscleBalanceSnapshotsInWindow,
  readActivities,
  readDistinctExerciseNames,
  readExerciseMuscleGroups,
  readLatestStrengthScoreSnapshot,
  readMatchingWorkoutSets,
  readMuscleBalanceSnapshots,
  readPersonalRecords,
  readStrengthScoreSnapshots,
  readWorkoutSetCountsByWorkoutIds,
  readWorkoutSetsByWorkoutIds,
  readWorkouts,
  type ExerciseMuscleGroupLookupOptions,
  type ExerciseMuscleGroupLookupResult,
} from './training-readers.js';
import type {
  ActivityRow,
  BodyMeasurementRow,
  BodyMeasurementWindowSlice,
  DailyBiometricBaselinePair,
  DailyMetricRow,
  DailyMetricsWindowSlice,
  DatedActivityRow,
  DatedBodyMeasurementRow,
  DatedPersonalRecordRow,
  DatedSleepSessionRow,
  DatedStrengthScoreSnapshotRow,
  DatedWorkoutRow,
  FitnessReadWindow,
  MuscleBalanceSnapshotRow,
  PersonalRecordRow,
  ReadActivitiesOptions,
  ReadDailyMetricsOptions,
  ReadPersonalRecordsOptions,
  ReadStrengthScoresOptions,
  ReadUpToEndOptions,
  ReadWorkoutsOptions,
  SleepSessionRow,
  SleepWindowSlice,
  StrengthScoreSnapshotRow,
  StrengthScoreWindowSlice,
  UtcDateSpan,
  WorkoutRow,
  WorkoutSetRow,
} from './window-helpers.js';

export {
  buildDisjointDateWindowSql,
  countMuscleBalanceSnapshotsInWindow,
  DEFAULT_EARLIEST_DATE_TABLES,
  findEarliestCachedDate,
  hasAnyCacheRowsBySource,
  hasAnyFitbodCacheRow,
  hasAnyGoogleHealthCacheRow,
  hasAnyPelotonCacheRow,
  readActivities,
  readBodyMeasurements,
  readDailyMetrics,
  readDistinctExerciseNames,
  readExerciseMuscleGroups,
  readLatestStrengthScoreSnapshot,
  readMatchingWorkoutSets,
  readMuscleBalanceSnapshots,
  readPersonalRecords,
  readSleepSessions,
  readStrengthScoreSnapshots,
  readWorkoutSetCountsByWorkoutIds,
  readWorkoutSetsByWorkoutIds,
  readWorkouts,
  SQL_DATE_PREFIX_GLOB,
  type ActivityRow,
  type BodyMeasurementRow,
  type BodyMeasurementWindowSlice,
  type CacheRowProbeOptions,
  type DailyBiometricBaselinePair,
  type DailyMetricRow,
  type DailyMetricsWindowSlice,
  type DatedActivityRow,
  type DatedBodyMeasurementRow,
  type DatedPersonalRecordRow,
  type DatedSleepSessionRow,
  type DatedStrengthScoreSnapshotRow,
  type DatedWorkoutRow,
  type EarliestCachedDateOptions,
  type EarliestDateTable,
  type ExerciseMuscleGroupLookupOptions,
  type ExerciseMuscleGroupLookupResult,
  type FitnessReadWindow,
  type MuscleBalanceSnapshotRow,
  type PaddedDateWindowBounds,
  type PersonalRecordRow,
  type ReadActivitiesOptions,
  type ReadDailyMetricsOptions,
  type ReadPersonalRecordsOptions,
  type ReadStrengthScoresOptions,
  type ReadUpToEndOptions,
  type ReadWorkoutsOptions,
  type SleepSessionRow,
  type SleepWindowSlice,
  type StrengthScoreSnapshotRow,
  type StrengthScoreWindowSlice,
  type UtcDateSpan,
  type WorkoutRow,
  type WorkoutSetRow,
};

export interface CachedFitnessReader {
  findEarliestCachedDate: (options?: EarliestCachedDateOptions) => string | undefined;
  hasAnyFitbodCacheRow: (options?: CacheRowProbeOptions) => boolean;
  hasAnyGoogleHealthCacheRow: (options?: CacheRowProbeOptions) => boolean;
  hasAnyPelotonCacheRow: () => boolean;
  hasAnyCacheRowsBySource: (options?: CacheRowProbeOptions) => Record<DataSourceId, boolean>;
  readWorkouts: (window: FitnessReadWindow, options?: ReadWorkoutsOptions) => DatedWorkoutRow[];
  readWorkoutSetsByWorkoutIds: (workoutIds: readonly string[]) => WorkoutSetRow[];
  readWorkoutSetCountsByWorkoutIds: (workoutIds: readonly string[]) => Map<string, number>;
  readMatchingWorkoutSets: (
    exerciseNames: readonly string[],
    workoutIds: readonly string[],
  ) => WorkoutSetRow[];
  readDistinctExerciseNames: () => string[];
  readExerciseMuscleGroups: (
    options: ExerciseMuscleGroupLookupOptions,
  ) => ExerciseMuscleGroupLookupResult;
  readActivities: (
    window: FitnessReadWindow,
    options?: ReadActivitiesOptions,
  ) => DatedActivityRow[];
  readPersonalRecords: (
    window: FitnessReadWindow,
    options?: ReadPersonalRecordsOptions,
  ) => DatedPersonalRecordRow[];
  readDailyMetrics: (
    window: FitnessReadWindow,
    options?: ReadDailyMetricsOptions,
  ) => DailyMetricsWindowSlice;
  readSleepSessions: (window: FitnessReadWindow) => SleepWindowSlice;
  readBodyMeasurements: (
    window: FitnessReadWindow,
    options?: ReadUpToEndOptions,
  ) => BodyMeasurementWindowSlice;
  readStrengthScoreSnapshots: (
    window: FitnessReadWindow,
    options?: ReadStrengthScoresOptions,
  ) => StrengthScoreWindowSlice;
  readLatestStrengthScoreSnapshot: () => StrengthScoreSnapshotRow | null;
  readMuscleBalanceSnapshots: () => MuscleBalanceSnapshotRow[];
  countMuscleBalanceSnapshotsInWindow: (window: FitnessReadWindow) => number;
}

/**
 * Creates a deep Cached Fitness Reader bound to a SQLite database handle.
 * Owns padded window filtering, chunked `inArray` reads, canonical primary-per-UTC-date
 * sleep reduction, in-window Personal Baseline Range hydration, and `LIMIT 1` probes.
 */
export function createCachedFitnessReader(db: Wb2Database): CachedFitnessReader {
  return {
    findEarliestCachedDate: (options) => findEarliestCachedDate(db, options),
    hasAnyFitbodCacheRow: (options) => hasAnyFitbodCacheRow(db, options),
    hasAnyGoogleHealthCacheRow: (options) => hasAnyGoogleHealthCacheRow(db, options),
    hasAnyPelotonCacheRow: () => hasAnyPelotonCacheRow(db),
    hasAnyCacheRowsBySource: (options) => hasAnyCacheRowsBySource(db, options),
    readWorkouts: (window, options) => readWorkouts(db, window, options),
    readWorkoutSetsByWorkoutIds: (workoutIds) => readWorkoutSetsByWorkoutIds(db, workoutIds),
    readWorkoutSetCountsByWorkoutIds: (workoutIds) =>
      readWorkoutSetCountsByWorkoutIds(db, workoutIds),
    readMatchingWorkoutSets: (exerciseNames, workoutIds) =>
      readMatchingWorkoutSets(db, exerciseNames, workoutIds),
    readDistinctExerciseNames: () => readDistinctExerciseNames(db),
    readExerciseMuscleGroups: (options) => readExerciseMuscleGroups(db, options),
    readActivities: (window, options) => readActivities(db, window, options),
    readPersonalRecords: (window, options) => readPersonalRecords(db, window, options),
    readDailyMetrics: (window, options) => readDailyMetrics(db, window, options),
    readSleepSessions: (window) => readSleepSessions(db, window),
    readBodyMeasurements: (window, options) => readBodyMeasurements(db, window, options),
    readStrengthScoreSnapshots: (window, options) =>
      readStrengthScoreSnapshots(db, window, options),
    readLatestStrengthScoreSnapshot: () => readLatestStrengthScoreSnapshot(db),
    readMuscleBalanceSnapshots: () => readMuscleBalanceSnapshots(db),
    countMuscleBalanceSnapshotsInWindow: (window) =>
      countMuscleBalanceSnapshotsInWindow(db, window),
  };
}
