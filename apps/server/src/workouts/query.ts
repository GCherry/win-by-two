import { asc, eq } from 'drizzle-orm';
import { TIME_RANGES } from '@wb2/core/domain';
import type {
  ActivityDetailResponse,
  ActivitySessionMetrics,
  BiometricDayRow,
  BiometricsResponse,
  PersonalRecordItem,
  PersonalRecordsResponse,
  TimeRange,
  WorkoutDetailResponse,
  WorkoutExerciseGroup,
  WorkoutSetDetail,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  personalRecords,
  sleepSessions,
  workouts,
  workoutSets,
} from '../db/schema.js';
import {
  buildFeedItemForRecord,
  matchPersonalRecordsForWorkout,
  resolveUtcDateWindow,
  type PersonalRecordRow,
} from '../dedup/engine.js';

export { matchPersonalRecordsForWorkout, resolveUtcDateWindow, type PersonalRecordRow };

const DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
const POSITIVE_INT_RE = /^\d+$/;
const MAX_PR_LIMIT = 1000;
const DEFAULT_PR_LIMIT = 200;

export class WorkoutsQueryError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = 'WorkoutsQueryError';
  }
}

function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function parseDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = DATE_PREFIX_RE.exec(raw);
  return match ? match[0] : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function safeParseJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function parseTimeRange(rawRange?: string | null): TimeRange {
  if (rawRange === undefined || rawRange === null || rawRange.trim() === '') {
    return '7D';
  }
  const trimmed = rawRange.trim() as TimeRange;
  if (!TIME_RANGES.includes(trimmed)) {
    throw new WorkoutsQueryError(
      `Invalid range "${rawRange}". Expected one of: ${TIME_RANGES.join(', ')}`,
      400,
    );
  }
  return trimmed;
}

function toPersonalRecordItem(row: PersonalRecordRow): PersonalRecordItem {
  return {
    id: row.id,
    exerciseName: row.exerciseName,
    metricType: row.metricType,
    value: row.value,
    unit: row.unit,
    achievedAt: row.achievedAt,
    workoutId: row.workoutId,
  };
}

function extractExerciseMuscleGroups(rawJson: string): Map<string, string> {
  const map = new Map<string, string>();
  const extracted = safeParseJson(rawJson);
  if (!extracted) return map;

  const root = asRecord(extracted.data) ?? asRecord(extracted.workout) ?? extracted;
  const exercisesRaw = Array.isArray(root.sets)
    ? root.sets
    : Array.isArray(root.exercises)
      ? root.exercises
      : Array.isArray(root.workout_exercises)
        ? root.workout_exercises
        : [];

  for (const rawEx of exercisesRaw) {
    const ex = asRecord(rawEx);
    if (!ex) continue;
    const exerciseName = asString(ex.exercise_name ?? ex.name ?? ex.exerciseName);
    const muscleGroup = asString(
      ex.muscle_group_name ?? ex.muscle_group ?? ex.primary_muscle ?? ex.muscleGroup,
    );
    if (!exerciseName || !muscleGroup) continue;
    const key = exerciseName.toLowerCase();
    if (!map.has(key)) {
      map.set(key, muscleGroup);
    }
  }

  return map;
}

function matchPrMetricsForSet(
  set: { weightKg: number | null; reps: number | null; volumeKg: number | null },
  exercisePrs: readonly PersonalRecordItem[],
): string[] {
  const matched = new Set<string>();
  for (const pr of exercisePrs) {
    const metric = pr.metricType.toLowerCase();
    const unit = pr.unit.toLowerCase();
    const isKg = unit === 'kg' || unit === 'kgs';
    const isWeightMetric =
      metric === 'max_weight' || (metric.includes('weight') && !metric.includes('volume'));

    if (
      isWeightMetric &&
      isKg &&
      set.weightKg !== null &&
      Math.abs(set.weightKg - pr.value) <= 0.1
    ) {
      matched.add(pr.metricType);
    } else if (metric === 'max_reps' && set.reps !== null && set.reps === Math.round(pr.value)) {
      matched.add(pr.metricType);
    } else if (
      metric === 'max_volume_set' &&
      unit !== 'lb' &&
      unit !== 'lbs' &&
      set.volumeKg !== null &&
      Math.abs(set.volumeKg - pr.value) <= 0.5
    ) {
      matched.add(pr.metricType);
    }
  }
  return [...matched];
}

export function getWorkoutDetail(db: Wb2Database, workoutId: string): WorkoutDetailResponse {
  const row = db.select().from(workouts).where(eq(workouts.id, workoutId)).get();
  if (!row) {
    throw new WorkoutsQueryError(`Workout not found: ${workoutId}`, 404);
  }

  const workoutItem = buildFeedItemForRecord(db, workoutId);
  if (!workoutItem || workoutItem.kind !== 'workout') {
    throw new WorkoutsQueryError(`Workout not found: ${workoutId}`, 404);
  }

  const setRows = db
    .select()
    .from(workoutSets)
    .where(eq(workoutSets.workoutId, workoutId))
    .orderBy(asc(workoutSets.setOrder), asc(workoutSets.id))
    .all();

  const exerciseNamesLower = new Set<string>();
  for (const setRow of setRows) {
    const normalized = setRow.exerciseName.trim().toLowerCase();
    if (normalized) {
      exerciseNamesLower.add(normalized);
    }
  }

  const allPrs = db.select().from(personalRecords).all();
  const matchedPrRows = matchPersonalRecordsForWorkout(row, exerciseNamesLower, allPrs);
  const matchedPrItems = matchedPrRows.map(toPersonalRecordItem);

  const prsByExercise = new Map<string, PersonalRecordItem[]>();
  for (const pr of matchedPrItems) {
    const key = pr.exerciseName.trim().toLowerCase();
    const list = prsByExercise.get(key);
    if (list) {
      list.push(pr);
    } else {
      prsByExercise.set(key, [pr]);
    }
  }

  const muscleGroupsByExercise = extractExerciseMuscleGroups(row.rawJson);
  const groupsByKey = new Map<
    string,
    {
      exerciseName: string;
      muscleGroup: string | null;
      sets: WorkoutSetDetail[];
      prs: PersonalRecordItem[];
      totalVolumeKg: number;
    }
  >();

  for (const setRow of setRows) {
    const key = setRow.exerciseName.trim().toLowerCase();
    let group = groupsByKey.get(key);
    if (!group) {
      group = {
        exerciseName: setRow.exerciseName,
        muscleGroup: muscleGroupsByExercise.get(key) ?? null,
        sets: [],
        prs: prsByExercise.get(key) ?? [],
        totalVolumeKg: 0,
      };
      groupsByKey.set(key, group);
    }

    const volumeKg =
      setRow.weightKg !== null && setRow.reps !== null && setRow.reps > 0
        ? roundTo(setRow.weightKg * setRow.reps, 2)
        : null;
    const prMetricTypes = matchPrMetricsForSet(
      { weightKg: setRow.weightKg, reps: setRow.reps, volumeKg },
      group.prs,
    );

    group.sets.push({
      id: setRow.id,
      setOrder: setRow.setOrder,
      exerciseName: setRow.exerciseName,
      reps: setRow.reps,
      weightKg: setRow.weightKg,
      durationSec: setRow.durationSec,
      distanceM: setRow.distanceM,
      volumeKg,
      isPr: prMetricTypes.length > 0,
      prMetricTypes,
    });
    if (volumeKg !== null) {
      group.totalVolumeKg += volumeKg;
    }
  }

  const exercises: WorkoutExerciseGroup[] = [...groupsByKey.values()].map((group) => ({
    exerciseName: group.exerciseName,
    muscleGroup: group.muscleGroup,
    setsCount: group.sets.length,
    totalVolumeKg: roundTo(group.totalVolumeKg, 2),
    sets: group.sets,
    prs: group.prs,
  }));

  return {
    workout: workoutItem,
    exerciseCount: exercises.length,
    setsCount: setRows.length,
    exercises,
    prs: matchedPrItems,
  };
}

function extractActivitySessionMetrics(rawJson: string): ActivitySessionMetrics {
  const root = safeParseJson(rawJson);
  if (!root) {
    return {
      exerciseType: null,
      avgHeartRateBpm: null,
      maxHeartRateBpm: null,
      activeZoneMinutes: null,
      steps: null,
      elevationGainM: null,
    };
  }

  const inner = asRecord(root.exercise) ?? root;
  const metricsSummary = asRecord(inner.metricsSummary) ?? asRecord(inner.metrics);

  const elevationGainDirect = asFiniteNumber(
    metricsSummary?.elevationGainMeters ?? inner.elevationGainM ?? inner.elevationGainMeters,
  );
  const elevationGainMm = asFiniteNumber(
    metricsSummary?.elevationGainMillimeters ?? inner.elevationGainMillimeters,
  );
  const elevationGainM =
    elevationGainDirect !== null
      ? elevationGainDirect
      : elevationGainMm !== null
        ? roundTo(elevationGainMm / 1000, 2)
        : null;

  return {
    exerciseType: asString(inner.exerciseType ?? inner.activityType ?? root.exerciseType),
    avgHeartRateBpm: asFiniteNumber(
      metricsSummary?.averageHeartRateBeatsPerMinute ??
        metricsSummary?.avgHeartRateBpm ??
        inner.averageHeartRate ??
        inner.avgHeartRateBpm,
    ),
    maxHeartRateBpm: asFiniteNumber(
      metricsSummary?.maxHeartRateBeatsPerMinute ??
        metricsSummary?.maxHeartRateBpm ??
        inner.maxHeartRate ??
        inner.maxHeartRateBpm,
    ),
    activeZoneMinutes: asFiniteNumber(
      metricsSummary?.activeZoneMinutes ?? inner.activeZoneMinutes,
    ),
    steps: asFiniteNumber(metricsSummary?.steps ?? inner.steps),
    elevationGainM,
  };
}

export function getActivityDetail(db: Wb2Database, activityId: string): ActivityDetailResponse {
  const row = db.select().from(activities).where(eq(activities.id, activityId)).get();
  if (!row) {
    throw new WorkoutsQueryError(`Activity not found: ${activityId}`, 404);
  }

  const activityItem = buildFeedItemForRecord(db, activityId);
  if (!activityItem || activityItem.kind !== 'activity') {
    throw new WorkoutsQueryError(`Activity not found: ${activityId}`, 404);
  }

  return {
    activity: activityItem,
    metrics: extractActivitySessionMetrics(row.rawJson),
  };
}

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
