import { matchesPersonalRecordQuery } from '@wb2/core/domain';
import type {
  BiometricDayRow,
  BiometricsResponse,
  PersonalRecordExerciseDirectoryItem,
  PersonalRecordItem,
  PersonalRecordMuscleGroupSummary,
  PersonalRecordsResponse,
  TimeRange,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  createCachedFitnessReader,
  type FitnessReadWindow,
} from '../db/fitness-reader/index.js';
import { resolveUtcDateWindow } from '../domain/window.js';
import { extractMuscleGroupFromPersonalRecordRawJson } from '../fitbod/parsers.js';
import { compareUtf16 } from '../shared/sort.js';
import {
  DEFAULT_PR_LIMIT,
  getActivityDetail,
  getWorkoutDetail,
  MAX_PR_LIMIT,
  parseDatePrefix,
  parseTimeRange,
  POSITIVE_INT_RE,
  toPersonalRecordItem,
} from './detail.js';
import {
  buildFeedItemForRecord,
  matchPersonalRecordsForWorkout,
  queryUnifiedFeed,
  validateUnifiedFeedQueryParams,
  WorkoutsQueryError,
  type PersonalRecordRow,
  type UnifiedFeedQueryOptions,
  type ValidatedUnifiedFeedParams,
} from './feed.js';

export {
  buildFeedItemForRecord,
  getActivityDetail,
  getWorkoutDetail,
  matchPersonalRecordsForWorkout,
  queryUnifiedFeed,
  resolveUtcDateWindow,
  validateUnifiedFeedQueryParams,
  WorkoutsQueryError,
  type PersonalRecordRow,
  type UnifiedFeedQueryOptions,
  type ValidatedUnifiedFeedParams,
};

export const MAX_PR_FILTER_LENGTH = 200;

export interface ValidatedPersonalRecordsParams {
  range: TimeRange;
  exercise?: string;
  muscleGroup?: string;
  q?: string;
  limit: number;
}

function parseOptionalFilterText(
  raw: string | null | undefined,
  paramName: string,
): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return undefined;
  }
  if (trimmed.length > MAX_PR_FILTER_LENGTH) {
    throw new WorkoutsQueryError(
      `${paramName} must be at most ${MAX_PR_FILTER_LENGTH} characters`,
      400,
    );
  }
  return trimmed;
}

export function validatePersonalRecordsParams(
  rawRange?: string | null,
  rawExercise?: string | null,
  rawLimit?: string | null,
  rawMuscleGroup?: string | null,
  rawQ?: string | null,
): ValidatedPersonalRecordsParams {
  const range = parseTimeRange(rawRange);
  const exercise = parseOptionalFilterText(rawExercise, 'exercise');
  const muscleGroup = parseOptionalFilterText(rawMuscleGroup, 'muscleGroup');
  const q = parseOptionalFilterText(rawQ, 'q');

  let limit = DEFAULT_PR_LIMIT;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit.trim() !== '') {
    const trimmed = rawLimit.trim();
    if (!POSITIVE_INT_RE.test(trimmed)) {
      throw new WorkoutsQueryError(
        `limit must be a positive integer between 1 and ${MAX_PR_LIMIT}`,
        400,
      );
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_PR_LIMIT) {
      throw new WorkoutsQueryError(
        `limit must be a positive integer between 1 and ${MAX_PR_LIMIT}`,
        400,
      );
    }
    limit = parsed;
  }

  return { range, exercise, muscleGroup, q, limit };
}

function buildRangeScopedPrMetadata(records: readonly PersonalRecordItem[]): {
  exercises: string[];
  muscleGroups: PersonalRecordMuscleGroupSummary[];
  exerciseDirectory: PersonalRecordExerciseDirectoryItem[];
} {
  const exerciseEntries = new Map<
    string,
    { exerciseName: string; muscleGroup: string | null; prCount: number }
  >();
  const muscleEntries = new Map<
    string,
    { muscleGroup: string; prCount: number; exercisesLower: Set<string> }
  >();

  for (const record of records) {
    const trimmedExercise = record.exerciseName.trim();
    const exerciseKey = trimmedExercise.toLowerCase();
    if (trimmedExercise) {
      const existing = exerciseEntries.get(exerciseKey);
      if (existing) {
        existing.prCount += 1;
        if (existing.muscleGroup === null && record.muscleGroup !== null) {
          existing.muscleGroup = record.muscleGroup;
        }
      } else {
        exerciseEntries.set(exerciseKey, {
          exerciseName: trimmedExercise,
          muscleGroup: record.muscleGroup,
          prCount: 1,
        });
      }
    }

    const trimmedMuscle = record.muscleGroup?.trim() ?? '';
    if (trimmedMuscle) {
      const muscleKey = trimmedMuscle.toLowerCase();
      let muscleEntry = muscleEntries.get(muscleKey);
      if (!muscleEntry) {
        muscleEntry = {
          muscleGroup: trimmedMuscle,
          prCount: 0,
          exercisesLower: new Set<string>(),
        };
        muscleEntries.set(muscleKey, muscleEntry);
      }
      muscleEntry.prCount += 1;
      if (exerciseKey) {
        muscleEntry.exercisesLower.add(exerciseKey);
      }
    }
  }

  const exerciseDirectory: PersonalRecordExerciseDirectoryItem[] = [
    ...exerciseEntries.values(),
  ].sort(
    (a, b) =>
      compareUtf16(a.exerciseName.toLowerCase(), b.exerciseName.toLowerCase()) ||
      compareUtf16(a.exerciseName, b.exerciseName),
  );
  const exercises = exerciseDirectory.map((entry) => entry.exerciseName);

  const muscleGroups: PersonalRecordMuscleGroupSummary[] = [...muscleEntries.values()]
    .map((entry) => ({
      muscleGroup: entry.muscleGroup,
      prCount: entry.prCount,
      exerciseCount: entry.exercisesLower.size,
    }))
    .sort(
      (a, b) =>
        b.prCount - a.prCount ||
        compareUtf16(a.muscleGroup.toLowerCase(), b.muscleGroup.toLowerCase()) ||
        compareUtf16(a.muscleGroup, b.muscleGroup),
    );

  return { exercises, muscleGroups, exerciseDirectory };
}

export function queryPersonalRecords(
  db: Wb2Database,
  params: ValidatedPersonalRecordsParams & { now?: Date },
): PersonalRecordsResponse {
  const nowDate = params.now ?? new Date();
  const reader = createCachedFitnessReader(db);
  const earliestDate =
    params.range === 'All'
      ? reader.findEarliestCachedDate({ tables: ['personalRecords'] })
      : undefined;
  const { windowStartDate, windowEndDate } = resolveUtcDateWindow(
    params.range,
    nowDate,
    earliestDate,
  );
  const prWindow: FitnessReadWindow = {
    kind: 'utc-dates',
    startDate: windowStartDate,
    endDate: windowEndDate,
  };
  const inRange = reader.readPersonalRecords(prWindow, { order: 'desc' });

  // Resolve muscleGroup: personal_records.rawJson first, then bounded cached Fitbod Workout fallback
  const rawMuscleById = new Map<string, string | null>();
  const unresolvedExercisesLower: string[] = [];
  const unresolvedWorkoutIds: string[] = [];
  for (const pr of inRange) {
    const fromRaw = extractMuscleGroupFromPersonalRecordRawJson(pr.rawJson);
    rawMuscleById.set(pr.id, fromRaw);
    if (fromRaw === null) {
      const exerciseLower = pr.exerciseName.trim().toLowerCase();
      if (exerciseLower) {
        unresolvedExercisesLower.push(exerciseLower);
      }
      if (pr.workoutId) {
        unresolvedWorkoutIds.push(pr.workoutId);
      }
    }
  }

  const fallbackLookup =
    unresolvedExercisesLower.length > 0 || unresolvedWorkoutIds.length > 0
      ? reader.readExerciseMuscleGroups({
          exerciseNamesLower: unresolvedExercisesLower,
          explicitWorkoutIds: unresolvedWorkoutIds,
        })
      : null;

  const resolvedRecords: PersonalRecordItem[] = inRange.map((pr) => {
    const fromRaw = rawMuscleById.get(pr.id) ?? null;
    if (fromRaw !== null) {
      return toPersonalRecordItem(pr, fromRaw);
    }
    const exerciseLower = pr.exerciseName.trim().toLowerCase();
    const fromExplicitWorkout =
      pr.workoutId && exerciseLower
        ? (fallbackLookup?.byWorkoutId.get(pr.workoutId)?.get(exerciseLower) ?? null)
        : null;
    const fromCachedWorkout = exerciseLower
      ? (fallbackLookup?.byExerciseLower.get(exerciseLower) ?? null)
      : null;
    return toPersonalRecordItem(pr, fromExplicitWorkout ?? fromCachedWorkout);
  });

  // Compute range-scoped metadata across ALL in-range PRs BEFORE applying filters or limit
  const { exercises, muscleGroups, exerciseDirectory } =
    buildRangeScopedPrMetadata(resolvedRecords);

  const exerciseFilterLower = params.exercise?.toLowerCase();
  const muscleGroupFilterLower = params.muscleGroup?.toLowerCase();
  const searchQuery = params.q;

  const matched = resolvedRecords.filter((item) => {
    if (exerciseFilterLower && item.exerciseName.trim().toLowerCase() !== exerciseFilterLower) {
      return false;
    }
    if (
      muscleGroupFilterLower &&
      (item.muscleGroup === null ||
        item.muscleGroup.trim().toLowerCase() !== muscleGroupFilterLower)
    ) {
      return false;
    }
    if (searchQuery && !matchesPersonalRecordQuery(item, searchQuery)) {
      return false;
    }
    return true;
  });

  return {
    range: params.range,
    exercise: params.exercise ?? null,
    muscleGroup: params.muscleGroup ?? null,
    q: params.q ?? null,
    totalCount: matched.length,
    exercises,
    muscleGroups,
    exerciseDirectory,
    records: matched.slice(0, params.limit),
  };
}

export interface ValidatedBiometricsParams {
  range: TimeRange;
}

export function validateBiometricsParams(rawRange?: string | null): ValidatedBiometricsParams {
  return { range: parseTimeRange(rawRange) };
}

function createEmptyBiometricDay(date: string): BiometricDayRow {
  return {
    date,
    sleepDurationSec: null,
    sleepEfficiencyPct: null,
    sleepDeepSec: null,
    sleepLightSec: null,
    sleepRemSec: null,
    sleepAwakeSec: null,
    hrvMs: null,
    restingHeartRateBpm: null,
    steps: null,
    activeZoneMinutes: null,
    caloriesKcal: null,
    weightKg: null,
    bodyFatPct: null,
  };
}

export function queryBiometrics(
  db: Wb2Database,
  params: ValidatedBiometricsParams & { now?: Date },
): BiometricsResponse {
  const nowDate = params.now ?? new Date();
  const reader = createCachedFitnessReader(db);
  const earliestDate =
    params.range === 'All'
      ? reader.findEarliestCachedDate({
          tables: ['dailyHealthMetrics', 'sleepSessions', 'bodyMeasurements'],
        })
      : undefined;
  const { windowStartDate, windowEndDate } = resolveUtcDateWindow(
    params.range,
    nowDate,
    earliestDate,
  );
  const bioWindow: FitnessReadWindow = {
    kind: 'utc-dates',
    startDate: windowStartDate,
    endDate: windowEndDate,
  };

  const dailyRows = reader.readDailyMetrics(bioWindow).inWindow;
  const sleepSlice = reader.readSleepSessions(bioWindow);
  const bodyRows = reader.readBodyMeasurements(bioWindow).inWindow;

  const byDate = new Map<string, BiometricDayRow>();
  const getOrCreateDay = (date: string): BiometricDayRow => {
    let day = byDate.get(date);
    if (!day) {
      day = createEmptyBiometricDay(date);
      byDate.set(date, day);
    }
    return day;
  };

  for (const row of dailyRows) {
    const date = parseDatePrefix(row.date);
    if (!date) continue;
    const day = getOrCreateDay(date);
    day.hrvMs = row.hrvMs;
    day.restingHeartRateBpm = row.restingHeartRateBpm;
    day.steps = row.steps;
    day.activeZoneMinutes = row.activeZoneMinutes;
    day.caloriesKcal = row.caloriesKcal;
  }

  for (const [date, session] of sleepSlice.primaryByDate.entries()) {
    const day = getOrCreateDay(date);
    day.sleepDurationSec = session.durationSec;
    day.sleepEfficiencyPct = session.efficiency;
    day.sleepDeepSec = session.deepSec;
    day.sleepLightSec = session.lightSec;
    day.sleepRemSec = session.remSec;
    day.sleepAwakeSec = session.awakeSec;
  }

  // bodyRows are already sorted oldest-first so newest non-null weightKg / bodyFatPct wins per day
  for (const row of bodyRows) {
    const day = getOrCreateDay(row.date);
    if (row.weightKg !== null) {
      day.weightKg = row.weightKg;
    }
    if (row.bodyFatPct !== null) {
      day.bodyFatPct = row.bodyFatPct;
    }
  }

  const days = [...byDate.values()].sort((a, b) => compareUtf16(b.date, a.date));
  return {
    range: params.range,
    windowStartDate,
    windowEndDate,
    days,
  };
}
