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
  RecentTrainingQueryData,
  StrengthScoreSnapshot,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import type { FitnessReadWindow } from '../db/fitness-reader/index.js';
import { evaluateDedupSnapshot } from '../dedup/engine.js';
import { computeMuscleLoad, computeSetVolumeKg } from '../domain/muscle-load.js';
import { resolveQueryWindow } from '../domain/window.js';
import {
  loadPelotonMatchCandidates,
  matchPelotonWorkoutsToDedupSnapshot,
} from '../peloton/matching.js';
import { resolveQueryRuntime, type QueryExecutionContext } from './freshness.js';
import {
  clampLimit,
  compareUtf16,
  parseNumberRecord,
  parseStringArray,
  roundTo,
  type MuscleBalanceQueryParams,
  type RecentTrainingQueryParams,
} from './shared.js';

export function queryRecentTraining(
  db: Wb2Database,
  params?: RecentTrainingQueryParams,
  context?: QueryExecutionContext,
): QueryEnvelope<RecentTrainingQueryData> {
  const { nowDate, reader, settings, unitSystem, freshness } = resolveQueryRuntime(db, ['fitbod'], {
    now: params?.now,
    units: params?.units,
    context,
  });
  const includeDuplicates = params?.includeDuplicates ?? false;
  const limit = clampLimit(params?.limit, 20);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);
  const readWindow: FitnessReadWindow = { kind: 'iso-window', window };

  const allWorkouts = reader.readWorkouts(readWindow, {
    includeDuplicates: true,
    order: 'desc',
  });
  const hiddenDuplicates = allWorkouts.filter((w) => w.isDuplicate).length;
  const visibleWorkouts = includeDuplicates
    ? allWorkouts
    : allWorkouts.filter((w) => !w.isDuplicate);

  const pelotonMatch = freshness.peloton?.hasData
    ? matchPelotonWorkoutsToDedupSnapshot(
        evaluateDedupSnapshot(db),
        loadPelotonMatchCandidates(db),
      )
    : null;

  const sets = reader.readWorkoutSetsByWorkoutIds(visibleWorkouts.map((w) => w.id));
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

  const seenPelotonIds = new Set<string>();
  let pelotonSessionsCount = 0;
  let pelotonOutputSum = 0;
  let pelotonHasOutput = false;
  let pelotonOutputPrCount = 0;

  const findPelotonForWorkout = (w: { id: string; dedupGroupId: string | null }) =>
    pelotonMatch?.enrichmentByPrimaryId.get(w.id) ??
    (w.dedupGroupId ? pelotonMatch?.enrichmentByGroupId.get(w.dedupGroupId) : undefined) ??
    null;

  for (const w of visibleWorkouts) {
    const peloton = findPelotonForWorkout(w);
    if (peloton && !seenPelotonIds.has(peloton.pelotonWorkoutId)) {
      seenPelotonIds.add(peloton.pelotonWorkoutId);
      pelotonSessionsCount += 1;
      if (peloton.totalOutputKj !== null) {
        pelotonOutputSum += peloton.totalOutputKj;
        pelotonHasOutput = true;
      }
      if (peloton.isTotalWorkPr) {
        pelotonOutputPrCount += 1;
      }
    }
  }

  const workoutSummaries: QueryWorkoutSummary[] = visibleWorkouts.slice(0, limit).map((w) => {
    const wSets = setsByWorkout.get(w.id) ?? [];
    const exercisesCount = new Set(wSets.map((s) => s.exerciseName)).size;
    const peloton = findPelotonForWorkout(w);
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
      ...(peloton ? { peloton } : {}),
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

  const prItems: QueryPersonalRecordItem[] = reader
    .readPersonalRecords(readWindow, { order: 'desc' })
    .slice(0, limit)
    .map((pr) => ({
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
      ...(pelotonSessionsCount > 0
        ? {
            pelotonSessionsCount,
            pelotonTotalOutputKj: pelotonHasOutput ? roundTo(pelotonOutputSum, 1) : null,
            pelotonOutputPrCount,
          }
        : {}),
      workouts: workoutSummaries,
      topExercises,
      personalRecords: prItems,
    },
  };
}

export function queryMuscleBalance(
  db: Wb2Database,
  params?: MuscleBalanceQueryParams,
  context?: QueryExecutionContext,
): QueryEnvelope<MuscleBalanceQueryData> {
  const { nowDate, reader, settings, unitSystem, freshness } = resolveQueryRuntime(db, ['fitbod'], {
    now: params?.now,
    units: params?.units,
    context,
  });
  const requestedRange = params?.range ?? settings.timeRange;
  const window = resolveQueryWindow({ range: requestedRange }, settings.timeRange, nowDate);
  const readWindow: FitnessReadWindow = { kind: 'iso-window', window };

  const workoutsInWindow = reader.readWorkouts(readWindow, { includeDuplicates: false });
  const setCountsByWorkoutId = reader.readWorkoutSetCountsByWorkoutIds(
    workoutsInWindow.map((w) => w.id),
  );
  const snapshotRows = reader.readMuscleBalanceSnapshots();
  const computed = computeMuscleLoad({
    range: window.range,
    workoutsInWindow,
    setCountsByWorkoutId,
    snapshotRows,
    explicitWindowKey: params?.windowKey,
  });

  const latestStrengthRow = reader.readLatestStrengthScoreSnapshot();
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
