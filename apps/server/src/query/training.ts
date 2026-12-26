import { and, asc, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import {
  formatDuration,
  formatPersonalRecordValue,
  formatVolume,
  formatWeight,
} from '@wb2/core/format';
import type {
  MuscleBalanceQueryData,
  QueryEnvelope,
  QueryPersonalRecordItem,
  QueryTopExercise,
  QueryWorkoutSummary,
  StrengthScoreSnapshot,
} from '@wb2/core/types';
import type { RecentTrainingQueryData } from '@wb2/core/types';
import { queryInChunks } from '../db/chunks.js';
import type { Wb2Database } from '../db/client.js';
import {
  muscleBalanceSnapshots,
  personalRecords,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import {
  computeMuscleLoad,
  computeSetVolumeKg,
  VALID_MUSCLE_WINDOW_KEYS,
} from '../domain/muscle-load.js';
import {
  compareTimestampsAsc,
  inIsoWindow,
  resolveQueryWindow,
} from '../domain/window.js';
import { buildQueryFreshness, readActiveSettingsReadOnly } from './freshness.js';
import {
  clampLimit,
  compareUtf16,
  getWindowSqlBounds,
  parseNumberRecord,
  parseStringArray,
  roundTo,
  type MuscleBalanceQueryParams,
  type RecentTrainingQueryParams,
} from './shared.js';

export function queryRecentTraining(
  db: Wb2Database,
  params?: RecentTrainingQueryParams,
): QueryEnvelope<RecentTrainingQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const includeDuplicates = params?.includeDuplicates ?? false;
  const limit = clampLimit(params?.limit, 20);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['fitbod'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const bounds = getWindowSqlBounds(window);
  const workoutConds: SQL[] = [lt(workouts.startedAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) {
    workoutConds.push(gte(workouts.startedAt, bounds.lowerBound));
  }
  const allWorkouts = db
    .select()
    .from(workouts)
    .where(and(...workoutConds))
    .all()
    .filter((w) => inIsoWindow(w.startedAt, window));

  const hiddenDuplicates = allWorkouts.filter((w) => w.isDuplicate).length;
  const visibleWorkouts = allWorkouts
    .filter((w) => includeDuplicates || !w.isDuplicate)
    .sort((a, b) => compareTimestampsAsc(b.startedAt, a.startedAt) || compareUtf16(a.id, b.id));

  const visibleWorkoutIds = visibleWorkouts.map((w) => w.id);
  const sets = queryInChunks(visibleWorkoutIds, (chunk) =>
    db.select().from(workoutSets).where(inArray(workoutSets.workoutId, chunk)).all(),
  );

  const setsByWorkout = new Map<string, typeof sets>();
  const exerciseAgg = new Map<
    string,
    { setsCount: number; totalReps: number; totalVolumeKg: number; maxWeightKg: number | null }
  >();

  for (const s of sets) {
    const bucket = setsByWorkout.get(s.workoutId);
    if (bucket) bucket.push(s);
    else setsByWorkout.set(s.workoutId, [s]);

    const prev = exerciseAgg.get(s.exerciseName) ?? {
      setsCount: 0,
      totalReps: 0,
      totalVolumeKg: 0,
      maxWeightKg: null,
    };
    prev.setsCount += 1;
    const reps = s.reps !== null && Number.isFinite(s.reps) && s.reps > 0 ? s.reps : 0;
    prev.totalReps += reps;
    const setVolume = computeSetVolumeKg(s.weightKg, s.reps);
    if (setVolume !== null) {
      prev.totalVolumeKg += setVolume;
    }
    if (s.weightKg !== null && Number.isFinite(s.weightKg) && s.weightKg >= 0) {
      prev.maxWeightKg =
        prev.maxWeightKg === null ? s.weightKg : Math.max(prev.maxWeightKg, s.weightKg);
    }
    exerciseAgg.set(s.exerciseName, prev);
  }

  const totalDurationSec = visibleWorkouts.reduce(
    (sum, w) => sum + (Number.isFinite(w.durationSec) ? w.durationSec : 0),
    0,
  );
  const totalVolumeKg = roundTo(
    visibleWorkouts.reduce(
      (sum, w) => sum + (Number.isFinite(w.totalVolumeKg) ? w.totalVolumeKg : 0),
      0,
    ),
    2,
  );

  const workoutSummaries: QueryWorkoutSummary[] = visibleWorkouts.slice(0, limit).map((w) => {
    const wSets = setsByWorkout.get(w.id) ?? [];
    const exercisesCount = new Set(wSets.map((s) => s.exerciseName)).size;
    return {
      id: w.id,
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      durationSec: w.durationSec,
      durationLabel: formatDuration(w.durationSec),
      totalVolumeKg: w.totalVolumeKg,
      totalVolumeLabel: formatVolume(w.totalVolumeKg, unitSystem),
      muscleGroups: parseStringArray(w.muscleGroupsJson),
      setsCount: wSets.length,
      exercisesCount,
      isDuplicate: w.isDuplicate,
    };
  });

  const topExercises: QueryTopExercise[] = [...exerciseAgg.entries()]
    .map(([exerciseName, agg]) => ({
      exerciseName,
      setsCount: agg.setsCount,
      totalReps: agg.totalReps,
      totalVolumeKg: roundTo(agg.totalVolumeKg, 2),
      totalVolumeLabel: formatVolume(agg.totalVolumeKg, unitSystem),
      maxWeightKg: agg.maxWeightKg !== null ? roundTo(agg.maxWeightKg, 2) : null,
      maxWeightLabel:
        agg.maxWeightKg !== null ? formatWeight(agg.maxWeightKg, unitSystem) : null,
    }))
    .sort(
      (a, b) =>
        b.totalVolumeKg - a.totalVolumeKg ||
        b.setsCount - a.setsCount ||
        compareUtf16(a.exerciseName, b.exerciseName),
    )
    .slice(0, 10);

  const prConds: SQL[] = [lt(personalRecords.achievedAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) {
    prConds.push(gte(personalRecords.achievedAt, bounds.lowerBound));
  }
  const prRows = db
    .select()
    .from(personalRecords)
    .where(and(...prConds))
    .all()
    .filter((pr) => inIsoWindow(pr.achievedAt, window))
    .sort((a, b) => compareTimestampsAsc(b.achievedAt, a.achievedAt) || compareUtf16(a.id, b.id))
    .slice(0, limit);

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
    query: 'recent-training',
    params: {
      range: window.range,
      from: window.from,
      to: window.to,
      units: unitSystem,
      includeDuplicates,
      limit,
    },
    freshness,
    data: {
      window,
      workoutCount: visibleWorkouts.length,
      hiddenDuplicates,
      totalDurationSec,
      totalDurationLabel: formatDuration(totalDurationSec),
      totalVolumeKg,
      totalVolumeLabel: formatVolume(totalVolumeKg, unitSystem),
      workouts: workoutSummaries,
      topExercises,
      personalRecords: prItems,
    },
  };
}

export function queryMuscleBalance(
  db: Wb2Database,
  params?: MuscleBalanceQueryParams,
): QueryEnvelope<MuscleBalanceQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const requestedRange = params?.range ?? settings.timeRange;
  const window = resolveQueryWindow({ range: requestedRange }, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['fitbod'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const bounds = getWindowSqlBounds(window);
  const workoutConds: SQL[] = [
    eq(workouts.isDuplicate, false),
    lt(workouts.startedAt, bounds.upperBoundExclusive),
  ];
  if (bounds.lowerBound !== null) {
    workoutConds.push(gte(workouts.startedAt, bounds.lowerBound));
  }
  const workoutsInWindow = db
    .select()
    .from(workouts)
    .where(and(...workoutConds))
    .all()
    .filter((w) => inIsoWindow(w.startedAt, window));

  const workoutIds = workoutsInWindow.map((w) => w.id);
  const setCountsByWorkoutId = new Map<string, number>();
  const countRows = queryInChunks(workoutIds, (chunk) =>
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
  for (const row of countRows) {
    setCountsByWorkoutId.set(row.workoutId, (setCountsByWorkoutId.get(row.workoutId) ?? 0) + Number(row.count));
  }

  const snapshotRows = db
    .select()
    .from(muscleBalanceSnapshots)
    .where(inArray(muscleBalanceSnapshots.windowKey, [...VALID_MUSCLE_WINDOW_KEYS]))
    .all();
  const computed = computeMuscleLoad({
    range: window.range,
    workoutsInWindow,
    setCountsByWorkoutId,
    snapshotRows,
    explicitWindowKey: params?.windowKey,
  });

  const latestStrengthRow = db
    .select()
    .from(strengthScoreSnapshots)
    .orderBy(desc(strengthScoreSnapshots.capturedAt), asc(strengthScoreSnapshots.id))
    .limit(1)
    .get();

  const strengthScore: StrengthScoreSnapshot | null = latestStrengthRow
    ? {
        id: latestStrengthRow.id,
        overallScore: latestStrengthRow.overallScore,
        muscleScores: parseNumberRecord(latestStrengthRow.muscleScoresJson),
        capturedAt: latestStrengthRow.capturedAt,
      }
    : null;

  return {
    query: 'muscle-balance',
    params: { range: window.range, windowKey: computed.windowKey, units: unitSystem },
    freshness,
    data: {
      windowKey: computed.windowKey,
      source: computed.source,
      muscles: computed.allItems,
      neglectedMuscles: computed.neglectedItems,
      strengthScore,
    },
  };
}
