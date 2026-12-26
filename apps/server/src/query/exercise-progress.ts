import { and, eq, gte, inArray, lt, type SQL } from 'drizzle-orm';
import { formatPersonalRecordValue, formatVolume, formatWeight } from '@wb2/core/format';
import type {
  ExerciseProgressQueryData,
  ExerciseProgressSessionPoint,
  QueryEnvelope,
  QueryPersonalRecordItem,
} from '@wb2/core/types';
import { DUAL_SQL_IN_CHUNK_SIZE, queryInChunks, queryInDualChunks } from '../db/chunks.js';
import type { Wb2Database } from '../db/client.js';
import { personalRecords, workouts, workoutSets } from '../db/schema.js';
import { computeSetVolumeKg } from '../domain/muscle-load.js';
import {
  compareTimestampsAsc,
  inIsoWindow,
  resolveQueryWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import { buildQueryFreshness, readActiveSettingsReadOnly } from './freshness.js';
import {
  clampLimit,
  compareUtf16,
  getWindowSqlBounds,
  maxFinite,
  roundTo,
  type BaseQueryParams,
} from './shared.js';

export interface ExerciseProgressQueryParams extends BaseQueryParams {
  exercise?: string;
  includeDuplicates?: boolean;
}

function computeEpley1RmKg(weightKg: number | null, reps: number | null): number | null {
  if (
    weightKg === null ||
    !Number.isFinite(weightKg) ||
    weightKg <= 0 ||
    reps === null ||
    !Number.isFinite(reps) ||
    reps < 1 ||
    reps > 15
  ) {
    return null;
  }
  if (reps === 1) {
    return roundTo(weightKg, 2);
  }
  return roundTo(weightKg * (1 + reps / 30), 2);
}

export function queryExerciseProgress(
  db: Wb2Database,
  params?: ExerciseProgressQueryParams,
): QueryEnvelope<ExerciseProgressQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const includeDuplicates = params?.includeDuplicates ?? false;
  const limit = clampLimit(params?.limit, 50);
  const exerciseQuery = params?.exercise?.trim() ?? '';
  const window = resolveQueryWindow(params, '90D', nowDate);
  const freshness = buildQueryFreshness(db, ['fitbod'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const distinctRows = db
    .selectDistinct({ exerciseName: workoutSets.exerciseName })
    .from(workoutSets)
    .all();
  const distinctNames = new Set<string>();
  for (const row of distinctRows) {
    if (row.exerciseName.trim()) {
      distinctNames.add(row.exerciseName);
    }
  }
  const availableExercises = [...distinctNames].sort(compareUtf16);

  const normalizedQuery = exerciseQuery.toLowerCase();
  let matchedExercises: string[] = [];
  if (normalizedQuery.length > 0) {
    const exactMatches = availableExercises.filter(
      (name) => name.toLowerCase() === normalizedQuery,
    );
    matchedExercises =
      exactMatches.length > 0
        ? exactMatches
        : availableExercises.filter((name) => name.toLowerCase().includes(normalizedQuery));
  }

  const bounds = getWindowSqlBounds(window);
  const workoutConds: SQL[] = [lt(workouts.startedAt, bounds.upperBoundExclusive)];
  if (!includeDuplicates) workoutConds.push(eq(workouts.isDuplicate, false));
  if (bounds.lowerBound !== null) workoutConds.push(gte(workouts.startedAt, bounds.lowerBound));

  const workoutsById = new Map(
    db
      .select()
      .from(workouts)
      .where(and(...workoutConds))
      .all()
      .filter((w) => inIsoWindow(w.startedAt, window))
      .map((w) => [w.id, w]),
  );

  interface SessionAcc {
    workoutId: string;
    startedAt: string;
    date: string;
    exerciseName: string;
    setsCount: number;
    totalReps: number;
    maxWeightKg: number | null;
    totalVolumeKg: number;
    estimated1RmKg: number | null;
  }
  const sessionMap = new Map<string, SessionAcc>();

  if (matchedExercises.length > 0 && workoutsById.size > 0) {
    const matchingSets = queryInDualChunks(
      matchedExercises,
      [...workoutsById.keys()],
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

    for (const s of matchingSets) {
      const workout = workoutsById.get(s.workoutId);
      if (!workout) continue;
      const date = toUtcDateFromTimestamp(workout.startedAt);
      if (!date) continue;
      const key = `${workout.id}::${s.exerciseName}`;
      const acc = sessionMap.get(key) ?? {
        workoutId: workout.id,
        startedAt: workout.startedAt,
        date,
        exerciseName: s.exerciseName,
        setsCount: 0,
        totalReps: 0,
        maxWeightKg: null,
        totalVolumeKg: 0,
        estimated1RmKg: null,
      };
      acc.setsCount += 1;
      const reps = s.reps !== null && Number.isFinite(s.reps) && s.reps > 0 ? s.reps : 0;
      acc.totalReps += reps;
      const setVolume = computeSetVolumeKg(s.weightKg, s.reps);
      if (setVolume !== null) {
        acc.totalVolumeKg += setVolume;
      }
      if (s.weightKg !== null && Number.isFinite(s.weightKg) && s.weightKg >= 0) {
        acc.maxWeightKg =
          acc.maxWeightKg === null ? s.weightKg : Math.max(acc.maxWeightKg, s.weightKg);
      }
      const est = computeEpley1RmKg(s.weightKg, s.reps);
      if (est !== null) {
        acc.estimated1RmKg =
          acc.estimated1RmKg === null ? est : Math.max(acc.estimated1RmKg, est);
      }
      sessionMap.set(key, acc);
    }
  }

  const fullSessions: ExerciseProgressSessionPoint[] = [...sessionMap.values()]
    .sort(
      (a, b) =>
        compareTimestampsAsc(a.startedAt, b.startedAt) ||
        compareUtf16(a.workoutId, b.workoutId) ||
        compareUtf16(a.exerciseName, b.exerciseName),
    )
    .map((s) => {
      const totalVolumeKg = roundTo(s.totalVolumeKg, 2);
      const maxWeightKg = s.maxWeightKg !== null ? roundTo(s.maxWeightKg, 2) : null;
      const estimated1RmKg = s.estimated1RmKg !== null ? roundTo(s.estimated1RmKg, 2) : null;
      return {
        workoutId: s.workoutId,
        date: s.date,
        startedAt: s.startedAt,
        exerciseName: s.exerciseName,
        setsCount: s.setsCount,
        totalReps: s.totalReps,
        maxWeightKg,
        maxWeightLabel: maxWeightKg !== null ? formatWeight(maxWeightKg, unitSystem) : null,
        totalVolumeKg,
        totalVolumeLabel: formatVolume(totalVolumeKg, unitSystem),
        estimated1RmKg,
        estimated1RmLabel:
          estimated1RmKg !== null ? formatWeight(estimated1RmKg, unitSystem) : null,
      };
    });

  const maxWeights = fullSessions
    .map((s) => s.maxWeightKg)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const bestWeightRaw = maxFinite(maxWeights);
  const bestWeightKg = bestWeightRaw !== null ? roundTo(bestWeightRaw, 2) : null;
  const weightDeltaKg =
    maxWeights.length >= 2
      ? roundTo(maxWeights[maxWeights.length - 1]! - maxWeights[0]!, 2)
      : null;

  const estValues = fullSessions
    .map((s) => s.estimated1RmKg)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const bestEstRaw = maxFinite(estValues);
  const bestEstimated1RmKg = bestEstRaw !== null ? roundTo(bestEstRaw, 2) : null;

  const totalVolumeKg = roundTo(
    fullSessions.reduce((sum, s) => sum + (Number.isFinite(s.totalVolumeKg) ? s.totalVolumeKg : 0), 0),
    2,
  );
  const slicedSessions = fullSessions.slice(-limit);

  const prRows =
    matchedExercises.length > 0
      ? queryInChunks(matchedExercises, (exerciseChunk) => {
          const prConds: SQL[] = [
            inArray(personalRecords.exerciseName, exerciseChunk),
            lt(personalRecords.achievedAt, bounds.upperBoundExclusive),
          ];
          if (bounds.lowerBound !== null) {
            prConds.push(gte(personalRecords.achievedAt, bounds.lowerBound));
          }
          return db
            .select()
            .from(personalRecords)
            .where(and(...prConds))
            .all();
        })
          .filter((pr) => inIsoWindow(pr.achievedAt, window))
          .sort((a, b) => compareTimestampsAsc(b.achievedAt, a.achievedAt) || compareUtf16(a.id, b.id))
          .slice(0, limit)
      : [];

  const prItems: QueryPersonalRecordItem[] = prRows.map((pr) => ({
    id: pr.id,
    exerciseName: pr.exerciseName,
    metricType: pr.metricType,
    value: pr.value,
    unit: pr.unit,
    formattedValue: formatPersonalRecordValue(pr.value, pr.unit, unitSystem),
    achievedAt: pr.achievedAt,
    workoutId: pr.workoutId,
  }));

  return {
    query: 'exercise-progress',
    params: {
      exercise: exerciseQuery || null,
      range: window.range,
      from: window.from,
      to: window.to,
      units: unitSystem,
      includeDuplicates,
      limit,
    },
    freshness,
    data: {
      exerciseQuery,
      matchedExercises,
      availableExercises: availableExercises.slice(0, 100),
      window,
      sessionsCount: fullSessions.length,
      bestWeightKg,
      bestWeightLabel: bestWeightKg !== null ? formatWeight(bestWeightKg, unitSystem) : null,
      bestEstimated1RmKg,
      bestEstimated1RmLabel:
        bestEstimated1RmKg !== null ? formatWeight(bestEstimated1RmKg, unitSystem) : null,
      weightDeltaKg,
      totalVolumeKg,
      totalVolumeLabel: formatVolume(totalVolumeKg, unitSystem),
      sessions: slicedSessions,
      personalRecords: prItems,
    },
  };
}
