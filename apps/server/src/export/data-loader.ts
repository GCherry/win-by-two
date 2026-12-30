import {
  BASELINE_LOOKBACK_DAYS,
  buildExportFilename,
  buildExportWorkbookTitle,
} from '@wb2/core/domain';
import type { Wb2Database } from '../db/client.js';
import {
  createCachedFitnessReader,
  type FitnessReadWindow,
  type WorkoutSetRow,
} from '../db/fitness-reader/index.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import { evaluateDedupSnapshot } from '../dedup/engine.js';
import { computeMuscleLoad, computeSetVolumeKg } from '../domain/muscle-load.js';
import {
  addDaysToUtcDateStr,
  diffDaysInclusive,
  resolveUtcDateWindow,
  toUtcDateFromTimestamp,
  toUtcDateStr,
} from '../domain/window.js';
import { extractExerciseMuscleGroupsFromWorkoutRawJson } from '../fitbod/parsers.js';
import {
  loadPelotonMatchCandidates,
  matchPelotonWorkoutsToDedupSnapshot,
} from '../peloton/matching.js';
import { getPelotonConnectionStatus } from '../peloton/oauth.js';
import { compareUtf16 } from '../shared/sort.js';
import { meanOf, parseStringArray } from '../shared/stats.js';
import type {
  ExportActivityRow,
  ExportDailyRollupRow,
  ExportPrRow,
  ExportWorkoutRow,
  ExportWorkoutSetRow,
  LoadedExportData,
} from './data-types.js';
import { toPelotonExportFields } from './peloton-columns.js';
import { finiteOrNull, type ValidatedExportRequest } from './validation.js';

export type {
  ExportActivityRow,
  ExportDailyRollupRow,
  ExportPrRow,
  ExportWorkoutRow,
  ExportWorkoutSetRow,
  LoadedExportData,
} from './data-types.js';

const CONTINUOUS_DAILY_ROLLUP_MAX_DAYS = 400;

export function loadExportData(
  db: Wb2Database,
  request: ValidatedExportRequest,
  options: { now: Date; googleOAuthConfigured?: boolean },
): LoadedExportData {
  const nowDate = options.now;
  const reader = createCachedFitnessReader(db);
  const exportedDate = toUtcDateStr(nowDate);
  const exportedAt = nowDate.toISOString();

  const resolvedWindow =
    request.dateMode === 'custom' && request.from && request.to
      ? {
          windowStartDate: request.from,
          windowEndDate: request.to,
          windowDays: diffDaysInclusive(request.from, request.to),
        }
      : resolveUtcDateWindow(
          request.range,
          nowDate,
          request.range === 'All' ? reader.findEarliestCachedDate() : undefined,
        );
  const { windowStartDate, windowEndDate, windowDays } = resolvedWindow;

  const exportWindow: FitnessReadWindow = {
    kind: 'utc-dates',
    startDate: windowStartDate,
    endDate: windowEndDate,
    unboundedSqlStart: request.dateMode === 'preset' && request.range === 'All',
  };

  // Deduplicated Fitbod Workouts (honoring persisted Deduplication Overrides)
  const workoutDbRows = reader.readWorkouts(exportWindow, { order: 'asc' });
  const setDbRows = reader.readWorkoutSetsByWorkoutIds(workoutDbRows.map((row) => row.id));
  const setCountByWorkoutId = new Map<string, number>();
  const setsByWorkoutId = new Map<string, WorkoutSetRow[]>();
  for (const s of setDbRows) {
    setCountByWorkoutId.set(s.workoutId, (setCountByWorkoutId.get(s.workoutId) ?? 0) + 1);
    const list = setsByWorkoutId.get(s.workoutId) ?? [];
    list.push(s);
    setsByWorkoutId.set(s.workoutId, list);
  }

  const exportWorkouts: ExportWorkoutRow[] = [];
  const exportSets: ExportWorkoutSetRow[] = [];
  for (const row of workoutDbRows) {
    const muscleGroups = parseStringArray(row.muscleGroupsJson, { trim: true });
    const wSets = setsByWorkoutId.get(row.id) ?? [];
    exportWorkouts.push({
      id: row.id,
      date: row.date,
      startedAt: row.startedAt,
      durationSec: finiteOrNull(row.durationSec) ?? 0,
      totalVolumeKg: finiteOrNull(row.totalVolumeKg) ?? 0,
      setsCount: wSets.length,
      muscleGroups,
    });

    const exerciseMuscles = extractExerciseMuscleGroupsFromWorkoutRawJson(row.rawJson);
    for (const s of wSets) {
      const weightKg = finiteOrNull(s.weightKg);
      const reps = finiteOrNull(s.reps);
      exportSets.push({
        date: row.date,
        workoutId: row.id,
        exerciseName: s.exerciseName,
        muscleGroup: exerciseMuscles.get(s.exerciseName.toLowerCase()) ?? null,
        setOrder: s.setOrder,
        reps,
        weightKg,
        volumeKg: computeSetVolumeKg(weightKg, reps),
        durationSec: finiteOrNull(s.durationSec),
        distanceM: finiteOrNull(s.distanceM),
      });
    }
  }

  // Deduplicated non-Fitbod Activities enriched by Peloton + standalone in-window Peloton rows
  const hasPelotonCache = reader.hasAnyPelotonCacheRow();
  const pelotonMatch = hasPelotonCache
    ? matchPelotonWorkoutsToDedupSnapshot(
        evaluateDedupSnapshot(db),
        loadPelotonMatchCandidates(db),
      )
    : null;
  let pelotonRowsInRange = 0;

  const exportActivities: ExportActivityRow[] = reader
    .readActivities(exportWindow, { excludeFitbod: true, order: 'asc' })
    .map((row) => {
      const summary = pelotonMatch?.enrichmentByPrimaryId.get(row.id);
      const candidate = pelotonMatch?.candidateByPrimaryId.get(row.id);
      if (summary) {
        pelotonRowsInRange += 1;
      }
      return {
        id: row.id,
        date: row.date,
        startedAt: row.startedAt,
        name: summary ? summary.displayTitle : row.name,
        durationSec: finiteOrNull(row.durationSec) ?? 0,
        distanceM: finiteOrNull(row.distanceM) ?? finiteOrNull(candidate?.distanceM),
        caloriesKcal:
          finiteOrNull(row.caloriesKcal) ??
          (candidate?.caloriesKcal !== null && candidate?.caloriesKcal !== undefined
            ? Math.round(candidate.caloriesKcal)
            : null),
        source: row.source,
        ...(summary ? toPelotonExportFields(summary) : {}),
      };
    });

  if (pelotonMatch) {
    for (const standalone of pelotonMatch.standaloneRecords) {
      const date = toUtcDateFromTimestamp(standalone.record.startedAt);
      if (!date || date < windowStartDate || date > windowEndDate) {
        continue;
      }
      pelotonRowsInRange += 1;
      exportActivities.push({
        id: standalone.record.id,
        date,
        startedAt: standalone.record.startedAt,
        name: standalone.summary.displayTitle,
        durationSec: finiteOrNull(standalone.record.durationSec) ?? 0,
        distanceM: finiteOrNull(standalone.record.distanceM),
        caloriesKcal: finiteOrNull(standalone.record.caloriesKcal),
        source: 'peloton',
        ...toPelotonExportFields(standalone.summary),
      });
    }
    exportActivities.sort(
      (a, b) => compareUtf16(a.startedAt, b.startedAt) || compareUtf16(a.id, b.id),
    );
  }

  // Personal Records in window
  const exportPrs: ExportPrRow[] = reader
    .readPersonalRecords(exportWindow, { requireFiniteValue: true, order: 'desc' })
    .map((row) => ({
      id: row.id,
      date: row.date,
      achievedAt: row.achievedAt,
      exerciseName: row.exerciseName,
      metricType: row.metricType,
      value: row.value,
      unit: row.unit,
      workoutId: row.workoutId,
    }));

  // Daily health metrics with in-window latest reading and trailing 30-day Personal Baseline Range
  const dailySlice = reader.readDailyMetrics(exportWindow, {
    baselineDays: BASELINE_LOOKBACK_DAYS,
  });
  const dailyInWindow = dailySlice.inWindow;
  const dailyByDate = new Map(dailyInWindow.map((row) => [row.date, row]));
  const rhrBaseline = dailySlice.rhrBaseline!;
  const hrvBaseline = dailySlice.hrvBaseline!;

  // Sleep sessions (primary longest session per UTC wake date; raw count kept for metadata)
  const sleepSlice = reader.readSleepSessions(exportWindow);
  const sleepByDate = sleepSlice.primaryByDate;

  // Body measurements (up to windowEndDate for latest value + in-window delta)
  const bodySlice = reader.readBodyMeasurements(exportWindow, {
    includePriorToWindowStart: true,
  });
  const bodyUpToEnd = bodySlice.upToEnd;
  const bodyInWindow = bodySlice.inWindow;
  const bodyByDate = new Map<string, { weightKg: number | null; bodyFatPct: number | null }>();
  for (const row of bodyInWindow) {
    const prev = bodyByDate.get(row.date) ?? { weightKg: null, bodyFatPct: null };
    bodyByDate.set(row.date, {
      weightKg: finiteOrNull(row.weightKg) ?? prev.weightKg,
      bodyFatPct: finiteOrNull(row.bodyFatPct) ?? prev.bodyFatPct,
    });
  }

  const latestWeightEntry = [...bodyUpToEnd]
    .reverse()
    .find((row) => finiteOrNull(row.weightKg) !== null);
  const firstWeightInWindow = bodyInWindow.find((row) => finiteOrNull(row.weightKg) !== null);
  const latestWeightKg = latestWeightEntry ? finiteOrNull(latestWeightEntry.weightKg) : null;
  const weightDeltaKg =
    latestWeightKg !== null &&
    firstWeightInWindow &&
    firstWeightInWindow.id !== latestWeightEntry?.id
      ? latestWeightKg - (finiteOrNull(firstWeightInWindow.weightKg) ?? latestWeightKg)
      : null;
  const latestBodyFatEntry = [...bodyUpToEnd]
    .reverse()
    .find((row) => finiteOrNull(row.bodyFatPct) !== null);
  const latestBodyFatPct = latestBodyFatEntry ? finiteOrNull(latestBodyFatEntry.bodyFatPct) : null;

  // Strength score & muscle balance snapshots
  const strengthSlice = reader.readStrengthScoreSnapshots(exportWindow, {
    includePriorToWindowStart: true,
    requireFiniteScore: true,
  });
  const latestStrengthScore =
    strengthSlice.upToEnd.length > 0
      ? strengthSlice.upToEnd[strengthSlice.upToEnd.length - 1]!.overallScore
      : null;

  const muscleSnapshots = reader.readMuscleBalanceSnapshots();
  const muscleLoad = computeMuscleLoad({
    range: request.dateMode === 'custom' ? (windowDays <= 30 ? '30D' : '90D') : request.range,
    workoutsInWindow: workoutDbRows,
    setCountsByWorkoutId: setCountByWorkoutId,
    snapshotRows: muscleSnapshots,
  }).allItems;

  // Aggregate daily rollup
  const workoutsByDate = new Map<string, { count: number; volumeKg: number }>();
  for (const w of exportWorkouts) {
    const prev = workoutsByDate.get(w.date) ?? { count: 0, volumeKg: 0 };
    workoutsByDate.set(w.date, { count: prev.count + 1, volumeKg: prev.volumeKg + w.totalVolumeKg });
  }
  const activitiesByDate = new Map<string, { count: number; durationSec: number }>();
  for (const a of exportActivities) {
    const prev = activitiesByDate.get(a.date) ?? { count: 0, durationSec: 0 };
    activitiesByDate.set(a.date, {
      count: prev.count + 1,
      durationSec: prev.durationSec + a.durationSec,
    });
  }

  let rollupDates: string[];
  if (windowDays <= CONTINUOUS_DAILY_ROLLUP_MAX_DAYS) {
    rollupDates = [];
    for (let i = 0; i < windowDays; i += 1) {
      rollupDates.push(addDaysToUtcDateStr(windowStartDate, i));
    }
  } else {
    const active = new Set<string>([
      ...dailyByDate.keys(),
      ...sleepByDate.keys(),
      ...bodyByDate.keys(),
      ...workoutsByDate.keys(),
      ...activitiesByDate.keys(),
    ]);
    rollupDates = [...active].sort(compareUtf16);
  }

  const dailyRollup: ExportDailyRollupRow[] = rollupDates.map((date) => {
    const dm = dailyByDate.get(date);
    const sl = sleepByDate.get(date);
    const bd = bodyByDate.get(date);
    const wk = workoutsByDate.get(date);
    const ac = activitiesByDate.get(date);
    const hasRhr = dm && finiteOrNull(dm.restingHeartRateBpm) !== null;
    const hasHrv = dm && finiteOrNull(dm.hrvMs) !== null;
    return {
      date,
      steps: dm ? finiteOrNull(dm.steps) : null,
      activeZoneMinutes: dm ? finiteOrNull(dm.activeZoneMinutes) : null,
      caloriesKcal: dm ? finiteOrNull(dm.caloriesKcal) : null,
      restingHeartRateBpm: dm ? finiteOrNull(dm.restingHeartRateBpm) : null,
      rhrBaselineLowBpm: hasRhr ? rhrBaseline.min : null,
      rhrBaselineHighBpm: hasRhr ? rhrBaseline.max : null,
      hrvMs: dm ? finiteOrNull(dm.hrvMs) : null,
      hrvBaselineLowMs: hasHrv ? hrvBaseline.min : null,
      hrvBaselineHighMs: hasHrv ? hrvBaseline.max : null,
      sleepDurationSec: sl ? finiteOrNull(sl.durationSec) : null,
      sleepEfficiencyPct: sl ? finiteOrNull(sl.efficiency) : null,
      deepSleepSec: sl ? finiteOrNull(sl.deepSec) : null,
      lightSleepSec: sl ? finiteOrNull(sl.lightSec) : null,
      remSleepSec: sl ? finiteOrNull(sl.remSec) : null,
      awakeSleepSec: sl ? finiteOrNull(sl.awakeSec) : null,
      weightKg: bd?.weightKg ?? null,
      bodyFatPct: bd?.bodyFatPct ?? null,
      workoutsCount: wk?.count ?? 0,
      workoutVolumeKg: wk?.volumeKg ?? 0,
      activitiesCount: ac?.count ?? 0,
      activityDurationSec: ac?.durationSec ?? 0,
    };
  });

  const sources = getSyncSourceStatuses(db, {
    nowMs: nowDate.getTime(),
    googleOAuthConfigured: options.googleOAuthConfigured,
    fitbodOAuthConfigured: true,
  });
  const pelotonStatus = getPelotonConnectionStatus(db, { nowMs: nowDate.getTime() });
  const googleActivitiesCount = exportActivities.filter((a) => a.source !== 'peloton').length;

  return {
    request,
    title: buildExportWorkbookTitle(request.preset, request.rangeLabel, exportedDate),
    filename: buildExportFilename(request.preset, request.rangeLabel, exportedDate),
    exportedAt,
    exportedAtDate: nowDate,
    windowStartDate,
    windowEndDate,
    windowDays,
    sources,
    pelotonStatus,
    pelotonRowsInRange,
    fitbodRowsInRange: exportWorkouts.length + exportPrs.length,
    googleHealthRowsInRange:
      dailyInWindow.length +
      sleepSlice.rawRows.length +
      googleActivitiesCount +
      bodyInWindow.length,
    workouts: exportWorkouts,
    workoutSets: exportSets,
    activities: exportActivities,
    personalRecords: exportPrs,
    dailyRollup,
    muscleLoad,
    latestStrengthScore,
    latestWeightKg,
    weightDeltaKg,
    latestBodyFatPct,
    rhrBaseline,
    hrvBaseline,
    avgSleepSec: meanOf(
      sleepSlice.primarySessions
        .map((s) => finiteOrNull(s.durationSec))
        .filter((v): v is number => v !== null),
    ),
    avgSleepEfficiencyPct: meanOf(
      sleepSlice.primarySessions
        .map((s) => finiteOrNull(s.efficiency))
        .filter((v): v is number => v !== null),
    ),
    avgHrvMs: meanOf(
      dailyInWindow.map((r) => finiteOrNull(r.hrvMs)).filter((v): v is number => v !== null),
    ),
    avgRhrBpm: meanOf(
      dailyInWindow
        .map((r) => finiteOrNull(r.restingHeartRateBpm))
        .filter((v): v is number => v !== null),
    ),
    avgSteps: meanOf(
      dailyInWindow.map((r) => finiteOrNull(r.steps)).filter((v): v is number => v !== null),
    ),
    avgAzm: meanOf(
      dailyInWindow
        .map((r) => finiteOrNull(r.activeZoneMinutes))
        .filter((v): v is number => v !== null),
    ),
    avgCaloriesKcal: meanOf(
      dailyInWindow.map((r) => finiteOrNull(r.caloriesKcal)).filter((v): v is number => v !== null),
    ),
  };
}
