import type {
  BiometricDayRow,
  BiometricsResponse,
  PersonalRecordsResponse,
  TimeRange,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  bodyMeasurements,
  dailyHealthMetrics,
  personalRecords,
  sleepSessions,
} from '../db/schema.js';
import {
  matchPersonalRecordsForWorkout,
  resolveUtcDateWindow,
  type PersonalRecordRow,
} from '../dedup/engine.js';
import {
  DEFAULT_PR_LIMIT,
  getActivityDetail,
  getWorkoutDetail,
  MAX_PR_LIMIT,
  parseDatePrefix,
  parseTimeRange,
  POSITIVE_INT_RE,
  toPersonalRecordItem,
  WorkoutsQueryError,
} from './detail.js';

export {
  getActivityDetail,
  getWorkoutDetail,
  matchPersonalRecordsForWorkout,
  resolveUtcDateWindow,
  WorkoutsQueryError,
  type PersonalRecordRow,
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
  const allPrs = db.select().from(personalRecords).all();

  let earliestDate: string | undefined;
  for (const pr of allPrs) {
    const datePrefix = parseDatePrefix(pr.achievedAt);
    if (datePrefix && (!earliestDate || datePrefix < earliestDate)) {
      earliestDate = datePrefix;
    }
  }

  const { windowStartDate, windowEndDate } = resolveUtcDateWindow(
    params.range,
    nowDate,
    earliestDate,
  );

  const inRange = allPrs.filter((pr) => {
    const datePrefix = parseDatePrefix(pr.achievedAt);
    return datePrefix !== null && datePrefix >= windowStartDate && datePrefix <= windowEndDate;
  });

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
    (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b),
  );

  const exerciseFilterLower = params.exercise?.toLowerCase();
  const matched = (
    exerciseFilterLower
      ? inRange.filter((pr) => pr.exerciseName.trim().toLowerCase() === exerciseFilterLower)
      : inRange
  ).sort((a, b) => b.achievedAt.localeCompare(a.achievedAt) || a.id.localeCompare(b.id));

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
  const dailyRows = db.select().from(dailyHealthMetrics).all();
  const sleepRows = db.select().from(sleepSessions).all();
  const bodyRows = db.select().from(bodyMeasurements).all();

  let earliestDate: string | undefined;
  const trackEarliest = (candidate: string | null) => {
    if (candidate && (!earliestDate || candidate < earliestDate)) {
      earliestDate = candidate;
    }
  };
  for (const row of dailyRows) {
    trackEarliest(parseDatePrefix(row.date));
  }
  for (const row of sleepRows) {
    trackEarliest(parseDatePrefix(row.endedAt));
  }
  for (const row of bodyRows) {
    trackEarliest(parseDatePrefix(row.measuredAt));
  }

  const { windowStartDate, windowEndDate } = resolveUtcDateWindow(
    params.range,
    nowDate,
    earliestDate,
  );
  const inWindow = (date: string | null): date is string =>
    date !== null && date >= windowStartDate && date <= windowEndDate;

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
    if (!inWindow(date)) continue;
    const day = getOrCreateDay(date);
    day.hrvMs = row.hrvMs;
    day.restingHeartRateBpm = row.restingHeartRateBpm;
    day.steps = row.steps;
    day.activeZoneMinutes = row.activeZoneMinutes;
    day.caloriesKcal = row.caloriesKcal;
  }

  // Pick longest sleep session per endedAt UTC date
  const bestSleepByDate = new Map<string, typeof sleepSessions.$inferSelect>();
  for (const session of sleepRows) {
    const date = parseDatePrefix(session.endedAt);
    if (!inWindow(date)) continue;
    const current = bestSleepByDate.get(date);
    if (
      !current ||
      session.durationSec > current.durationSec ||
      (session.durationSec === current.durationSec &&
        (session.endedAt > current.endedAt ||
          (session.endedAt === current.endedAt && session.id < current.id)))
    ) {
      bestSleepByDate.set(date, session);
    }
  }
  for (const [date, session] of bestSleepByDate.entries()) {
    const day = getOrCreateDay(date);
    day.sleepDurationSec = session.durationSec;
    day.sleepEfficiencyPct = session.efficiency;
    day.sleepDeepSec = session.deepSec;
    day.sleepLightSec = session.lightSec;
    day.sleepRemSec = session.remSec;
    day.sleepAwakeSec = session.awakeSec;
  }

  // Sort body measurements oldest-first so newest non-null weightKg / bodyFatPct wins per day
  const sortedBody = bodyRows
    .map((row) => ({ row, date: parseDatePrefix(row.measuredAt) }))
    .filter((entry): entry is { row: typeof bodyMeasurements.$inferSelect; date: string } =>
      inWindow(entry.date),
    )
    .sort(
      (a, b) =>
        a.row.measuredAt.localeCompare(b.row.measuredAt) || a.row.id.localeCompare(b.row.id),
    );

  for (const { row, date } of sortedBody) {
    const day = getOrCreateDay(date);
    if (row.weightKg !== null) {
      day.weightKg = row.weightKg;
    }
    if (row.bodyFatPct !== null) {
      day.bodyFatPct = row.bodyFatPct;
    }
  }

  const days = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  return {
    range: params.range,
    windowStartDate,
    windowEndDate,
    days,
  };
}
