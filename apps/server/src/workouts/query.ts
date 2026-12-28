import type {
  BiometricDayRow,
  BiometricsResponse,
  PersonalRecordsResponse,
  TimeRange,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  createCachedFitnessReader,
  type FitnessReadWindow,
} from '../db/fitness-reader/index.js';
import { resolveUtcDateWindow } from '../domain/window.js';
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

export interface ValidatedPersonalRecordsParams {
  range: TimeRange;
  exercise?: string;
  limit: number;
}

export function validatePersonalRecordsParams(
  rawRange?: string | null,
  rawExercise?: string | null,
  rawLimit?: string | null,
): ValidatedPersonalRecordsParams {
  const range = parseTimeRange(rawRange);
  const exercise =
    rawExercise !== undefined && rawExercise !== null && rawExercise.trim() !== ''
      ? rawExercise.trim()
      : undefined;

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

  return { range, exercise, limit };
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

  // Collect distinct exercises across the active range BEFORE applying the exercise filter
  const exerciseMap = new Map<string, string>();
  for (const pr of inRange) {
    const trimmed = pr.exerciseName.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!exerciseMap.has(key)) {
      exerciseMap.set(key, trimmed);
    }
  }
  const exercises = [...exerciseMap.values()].sort(
    (a, b) => compareUtf16(a.toLowerCase(), b.toLowerCase()) || compareUtf16(a, b),
  );

  const exerciseFilterLower = params.exercise?.toLowerCase();
  const matched = exerciseFilterLower
    ? inRange.filter((pr) => pr.exerciseName.trim().toLowerCase() === exerciseFilterLower)
    : inRange;

  return {
    range: params.range,
    exercise: params.exercise ?? null,
    totalCount: matched.length,
    exercises,
    records: matched.slice(0, params.limit).map(toPersonalRecordItem),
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
