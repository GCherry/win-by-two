import {
  type DedupOverride,
  type DedupOverrideAction,
  type DataSourceId,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { activities, dedupOverrides, personalRecords, workouts, workoutSets } from '../db/schema.js';
import {
  compareTimestampsAsc,
  parseDatePrefix,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import { compareUtf16 } from '../shared/sort.js';
import type { DedupInputRecord } from './core.js';

export type PersonalRecordRow = typeof personalRecords.$inferSelect;
export type InternalRecord = DedupInputRecord;

const PR_MATCH_WINDOW_PAD_MS = 3_600_000;
export const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

/**
 * Matches PR rows to a workout by explicit `workoutId`, or for live Fitbod compound PRs
 * (`workoutId === null`) by case-insensitive exercise name on the same UTC date or within ±1h.
 * Lives here (and is re-exported by workouts/query.ts) to keep module imports acyclic.
 */
export function matchPersonalRecordsForWorkout(
  workout: { id: string; startedAt: string; endedAt: string },
  exerciseNamesLower: ReadonlySet<string>,
  allPrs: readonly PersonalRecordRow[],
): PersonalRecordRow[] {
  const workoutDate = toUtcDateFromTimestamp(workout.startedAt) ?? parseDatePrefix(workout.startedAt);
  const startMs = Date.parse(workout.startedAt);
  const endMs = Date.parse(workout.endedAt);
  const hasStartWindow = Number.isFinite(startMs);
  const windowStartMs = hasStartWindow ? startMs - PR_MATCH_WINDOW_PAD_MS : NaN;
  const windowEndMs = hasStartWindow
    ? Math.max(startMs, Number.isFinite(endMs) ? endMs : startMs) + PR_MATCH_WINDOW_PAD_MS
    : NaN;

  const matched = new Map<string, PersonalRecordRow>();
  for (const pr of allPrs) {
    if (pr.workoutId === workout.id) {
      matched.set(pr.id, pr);
      continue;
    }
    if (pr.workoutId !== null) {
      continue;
    }
    const exerciseLower = pr.exerciseName.trim().toLowerCase();
    if (!exerciseNamesLower.has(exerciseLower)) {
      continue;
    }
    const prDate = toUtcDateFromTimestamp(pr.achievedAt) ?? parseDatePrefix(pr.achievedAt);
    const sameUtcDate = workoutDate !== null && prDate !== null && prDate === workoutDate;
    const achievedMs = Date.parse(pr.achievedAt);
    const withinTimeWindow =
      hasStartWindow &&
      Number.isFinite(achievedMs) &&
      achievedMs >= windowStartMs &&
      achievedMs <= windowEndMs;
    if (sameUtcDate || withinTimeWindow) {
      matched.set(pr.id, pr);
    }
  }

  return [...matched.values()].sort(
    (a, b) =>
      compareTimestampsAsc(b.achievedAt, a.achievedAt) ||
      compareUtf16(a.exerciseName, b.exerciseName) ||
      compareUtf16(a.metricType, b.metricType) ||
      compareUtf16(a.id, b.id),
  );
}

export const VALID_OVERRIDE_ACTIONS: readonly DedupOverrideAction[] = [
  'prefer-primary',
  'prefer-fitbod',
  'prefer-google-health',
  'keep-both',
];

export class DedupValidationError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = 'DedupValidationError';
  }
}

export function parseMuscleGroups(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

export function deriveWorkoutDisplayName(muscleGroups: readonly string[], totalVolumeKg: number): string {
  if (totalVolumeKg === 0) {
    return muscleGroups.length > 0 ? `${muscleGroups[0]} (Cardio)` : 'Fitbod Cardio';
  }
  if (muscleGroups.length > 0) {
    return `Fitbod: ${muscleGroups.slice(0, 2).join(' & ')}`;
  }
  return 'Fitbod Workout';
}

export function rowToOverride(row: typeof dedupOverrides.$inferSelect): DedupOverride {
  return {
    id: row.id,
    primaryRecordId: row.primaryRecordId,
    secondaryRecordId: row.secondaryRecordId,
    action: row.action as DedupOverrideAction,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function loadInternalRecordsWithExercises(db: Wb2Database): {
  records: InternalRecord[];
  exerciseNamesByWorkoutId: Map<string, Set<string>>;
} {
  const workoutRows = db.select().from(workouts).all();
  const activityRows = db.select().from(activities).all();
  const setRows = db
    .select({
      workoutId: workoutSets.workoutId,
      exerciseName: workoutSets.exerciseName,
    })
    .from(workoutSets)
    .all();

  const setCounts = new Map<string, number>();
  const exerciseNamesByWorkoutId = new Map<string, Set<string>>();
  for (const row of setRows) {
    setCounts.set(row.workoutId, (setCounts.get(row.workoutId) ?? 0) + 1);
    const normalized = row.exerciseName.trim().toLowerCase();
    if (!normalized) continue;
    let set = exerciseNamesByWorkoutId.get(row.workoutId);
    if (!set) {
      set = new Set<string>();
      exerciseNamesByWorkoutId.set(row.workoutId, set);
    }
    set.add(normalized);
  }

  const records: InternalRecord[] = [];

  for (const w of workoutRows) {
    const muscleGroups = parseMuscleGroups(w.muscleGroupsJson);
    records.push({
      id: w.id,
      kind: 'workout',
      source: 'fitbod',
      name: deriveWorkoutDisplayName(muscleGroups, w.totalVolumeKg),
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      durationSec: w.durationSec,
      totalVolumeKg: w.totalVolumeKg,
      muscleGroups,
      distanceM: null,
      caloriesKcal: null,
      setsCount: setCounts.get(w.id) ?? 0,
      dedupGroupId: w.dedupGroupId,
      isDuplicate: w.isDuplicate,
      startedAtMs: Date.parse(w.startedAt),
      rawJsonLength: w.rawJson.length,
    });
  }

  for (const a of activityRows) {
    records.push({
      id: a.id,
      kind: 'activity',
      source: (a.source === 'fitbod' ? 'fitbod' : 'google-health') as DataSourceId,
      name: a.name,
      startedAt: a.startedAt,
      endedAt: a.endedAt,
      durationSec: a.durationSec,
      totalVolumeKg: null,
      muscleGroups: [],
      distanceM: a.distanceM,
      caloriesKcal: a.caloriesKcal,
      setsCount: 0,
      dedupGroupId: a.dedupGroupId,
      isDuplicate: a.isDuplicate,
      startedAtMs: Date.parse(a.startedAt),
      rawJsonLength: a.rawJson.length,
    });
  }

  return { records, exerciseNamesByWorkoutId };
}

export function loadInternalRecords(db: Wb2Database): InternalRecord[] {
  return loadInternalRecordsWithExercises(db).records;
}

export function listDedupOverrides(db: Wb2Database): DedupOverride[] {
  return db.select().from(dedupOverrides).all().map(rowToOverride);
}
