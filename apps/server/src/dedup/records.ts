import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import {
  type DedupOverride,
  type DedupOverrideAction,
  type DataSourceId,
} from '@wb2/core/types';
import type * as schema from '../db/schema.js';
import { activities, dedupOverrides, workouts, workoutSets } from '../db/schema.js';
import { parseTimestampMs } from '../domain/window.js';
import type { DedupInputRecord } from './core.js';

export type Wb2DbExecutor = BaseSQLiteDatabase<'sync', unknown, typeof schema>;
export type InternalRecord = DedupInputRecord;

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

export function loadInternalRecordsWithExercises(db: Wb2DbExecutor): {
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
      startedAtMs: parseTimestampMs(w.startedAt) ?? Number.NaN,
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
      startedAtMs: parseTimestampMs(a.startedAt) ?? Number.NaN,
      rawJsonLength: a.rawJson.length,
    });
  }

  return { records, exerciseNamesByWorkoutId };
}

export function loadInternalRecords(db: Wb2DbExecutor): InternalRecord[] {
  return loadInternalRecordsWithExercises(db).records;
}

export function listDedupOverrides(db: Wb2DbExecutor): DedupOverride[] {
  return db.select().from(dedupOverrides).all().map(rowToOverride);
}
