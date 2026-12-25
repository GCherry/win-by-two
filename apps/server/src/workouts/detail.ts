import { asc, eq } from 'drizzle-orm';
import { TIME_RANGES } from '@wb2/core/domain';
import type {
  ActivityDetailResponse,
  ActivitySessionMetrics,
  PersonalRecordItem,
  TimeRange,
  WorkoutDetailResponse,
  WorkoutExerciseGroup,
  WorkoutSetDetail,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  activities,
  personalRecords,
  workouts,
  workoutSets,
} from '../db/schema.js';
import {
  buildFeedItemForRecord,
  matchPersonalRecordsForWorkout,
  type PersonalRecordRow,
} from '../dedup/engine.js';
import { computeSetVolumeKg } from '../domain/muscle-load.js';
import { extractExerciseMuscleGroupsFromWorkoutRawJson } from '../fitbod/parsers.js';

export const DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
export const POSITIVE_INT_RE = /^\d+$/;
export const MAX_PR_LIMIT = 1000;
export const DEFAULT_PR_LIMIT = 200;

export class WorkoutsQueryError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = 'WorkoutsQueryError';
  }
}

export function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function parseDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = DATE_PREFIX_RE.exec(raw);
  return match ? match[0] : null;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export function asFiniteNumber(value: unknown): number | null {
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

export function safeParseJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function parseTimeRange(rawRange?: string | null): TimeRange {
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

export function toPersonalRecordItem(row: PersonalRecordRow): PersonalRecordItem {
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

export function matchPrMetricsForSet(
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
      isKg &&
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

  const muscleGroupsByExercise = extractExerciseMuscleGroupsFromWorkoutRawJson(row.rawJson);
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

    const rawSetVolume = computeSetVolumeKg(setRow.weightKg, setRow.reps);
    const volumeKg = rawSetVolume !== null ? roundTo(rawSetVolume, 2) : null;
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

export function extractActivitySessionMetrics(rawJson: string): ActivitySessionMetrics {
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
