import { and, eq, gte, inArray, lt, lte, ne, type SQL } from 'drizzle-orm';
import {
  BASELINE_LOOKBACK_DAYS,
  buildExportFilename,
  buildExportWorkbookTitle,
} from '@wb2/core/domain';
import type { Wb2Database } from '../db/client.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import { compareUtf16, findEarliestCachedDate, meanOf } from '../dashboard/builders.js';
import { computeBiometricBaseline } from '../domain/biometric-baseline.js';
import { computeMuscleLoad, computeSetVolumeKg } from '../domain/muscle-load.js';
import {
  addDaysToUtcDateStr,
  diffDaysInclusive,
  getSqlPaddedIsoWindowBounds,
  parseTimestampMs,
  resolveTrailingUtcDateWindow,
  resolveUtcDateWindow,
  toUtcDateStr,
} from '../domain/window.js';
import { extractExerciseMuscleGroupsFromWorkoutRawJson } from '../fitbod/parsers.js';
import type {
  ExportActivityRow,
  ExportDailyRollupRow,
  ExportPrRow,
  ExportWorkoutRow,
  ExportWorkoutSetRow,
  LoadedExportData,
} from './data-types.js';
import { finiteOrNull, type ValidatedExportRequest } from './validation.js';

export type {
  ExportActivityRow,
  ExportDailyRollupRow,
  ExportPrRow,
  ExportWorkoutRow,
  ExportWorkoutSetRow,
  LoadedExportData,
} from './data-types.js';

const WORKOUT_SET_CHUNK_SIZE = 500;
const CONTINUOUS_DAILY_ROLLUP_MAX_DAYS = 400;

function toUtcDateFromTimestamp(raw: string | null | undefined): string | null {
  const ms = parseTimestampMs(raw);
  return ms === null ? null : toUtcDateStr(new Date(ms));
}

function parseMuscleGroupsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean);
    }
  } catch {
    // Ignore malformed JSON array in cached workout metadata.
  }
  return [];
}

function loadWorkoutSetsChunked(
  db: Wb2Database,
  workoutIds: readonly string[],
): Array<typeof workoutSets.$inferSelect> {
  if (workoutIds.length === 0) {
    return [];
  }
  const rows: Array<typeof workoutSets.$inferSelect> = [];
  for (let i = 0; i < workoutIds.length; i += WORKOUT_SET_CHUNK_SIZE) {
    const chunk = workoutIds.slice(i, i + WORKOUT_SET_CHUNK_SIZE);
    const batch = db
      .select()
      .from(workoutSets)
      .where(inArray(workoutSets.workoutId, chunk))
      .all();
    rows.push(...batch);
  }
  return rows;
}

export function loadExportData(
  db: Wb2Database,
  request: ValidatedExportRequest,
  options: { now: Date; googleOAuthConfigured?: boolean },
): LoadedExportData {
  const nowDate = options.now;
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
          request.range === 'All' ? findEarliestCachedDate(db) : undefined,
        );
  const { windowStartDate, windowEndDate, windowDays } = resolvedWindow;

  const isUnboundedStart = request.dateMode === 'preset' && request.range === 'All';
  const bounds = getSqlPaddedIsoWindowBounds(
    isUnboundedStart ? null : windowStartDate,
    windowEndDate,
  );

  // Deduplicated Fitbod Workouts (honoring persisted Deduplication Overrides)
  const workoutConds: SQL[] = [
    eq(workouts.isDuplicate, false),
    lt(workouts.startedAt, bounds.upperBoundExclusive),
  ];
  if (bounds.lowerBound !== null) {
    workoutConds.push(gte(workouts.startedAt, bounds.lowerBound));
  }
  const workoutDbRows = db
    .select()
    .from(workouts)
    .where(and(...workoutConds))
    .all()
    .map((row) => ({ row, date: toUtcDateFromTimestamp(row.startedAt) }))
    .filter(
      (entry): entry is { row: typeof workouts.$inferSelect; date: string } =>
        entry.date !== null && entry.date >= windowStartDate && entry.date <= windowEndDate,
    )
    .sort((a, b) => compareUtf16(a.row.startedAt, b.row.startedAt) || compareUtf16(a.row.id, b.row.id));

  const setDbRows = loadWorkoutSetsChunked(
    db,
    workoutDbRows.map((entry) => entry.row.id),
  );
  const setCountByWorkoutId = new Map<string, number>();
  const setsByWorkoutId = new Map<string, Array<typeof workoutSets.$inferSelect>>();
  for (const s of setDbRows) {
    setCountByWorkoutId.set(s.workoutId, (setCountByWorkoutId.get(s.workoutId) ?? 0) + 1);
    const list = setsByWorkoutId.get(s.workoutId) ?? [];
    list.push(s);
    setsByWorkoutId.set(s.workoutId, list);
  }

  const exportWorkouts: ExportWorkoutRow[] = [];
  const exportSets: ExportWorkoutSetRow[] = [];
  for (const { row, date } of workoutDbRows) {
    const muscleGroups = parseMuscleGroupsJson(row.muscleGroupsJson);
    const wSets = (setsByWorkoutId.get(row.id) ?? []).sort(
      (a, b) => a.setOrder - b.setOrder || compareUtf16(a.id, b.id),
    );
    exportWorkouts.push({
      id: row.id,
      date,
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
        date,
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

  // Deduplicated non-Fitbod Google Health Activities
  const activityConds: SQL[] = [
    eq(activities.isDuplicate, false),
    ne(activities.source, 'fitbod'),
    lt(activities.startedAt, bounds.upperBoundExclusive),
  ];
  if (bounds.lowerBound !== null) {
    activityConds.push(gte(activities.startedAt, bounds.lowerBound));
  }
  const exportActivities: ExportActivityRow[] = db
    .select()
    .from(activities)
    .where(and(...activityConds))
    .all()
    .map((row) => ({ row, date: toUtcDateFromTimestamp(row.startedAt) }))
    .filter(
      (entry): entry is { row: typeof activities.$inferSelect; date: string } =>
        entry.date !== null && entry.date >= windowStartDate && entry.date <= windowEndDate,
    )
    .sort((a, b) => compareUtf16(a.row.startedAt, b.row.startedAt) || compareUtf16(a.row.id, b.row.id))
    .map(({ row, date }) => ({
      id: row.id,
      date,
      startedAt: row.startedAt,
      name: row.name,
      durationSec: finiteOrNull(row.durationSec) ?? 0,
      distanceM: finiteOrNull(row.distanceM),
      caloriesKcal: finiteOrNull(row.caloriesKcal),
      source: row.source,
    }));

  // Personal Records in window
  const prConds: SQL[] = [lt(personalRecords.achievedAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) {
    prConds.push(gte(personalRecords.achievedAt, bounds.lowerBound));
  }
  const exportPrs: ExportPrRow[] = db
    .select()
    .from(personalRecords)
    .where(and(...prConds))
    .all()
    .map((row) => ({ row, date: toUtcDateFromTimestamp(row.achievedAt) }))
    .filter(
      (entry): entry is { row: typeof personalRecords.$inferSelect; date: string } =>
        entry.date !== null &&
        entry.date >= windowStartDate &&
        entry.date <= windowEndDate &&
        Number.isFinite(entry.row.value),
    )
    .sort((a, b) => compareUtf16(b.row.achievedAt, a.row.achievedAt) || compareUtf16(a.row.id, b.row.id))
    .map(({ row, date }) => ({
      id: row.id,
      date,
      achievedAt: row.achievedAt,
      exerciseName: row.exerciseName,
      metricType: row.metricType,
      value: row.value,
      unit: row.unit,
      workoutId: row.workoutId,
    }));

  // Daily health metrics (extended back for 30-day Personal Baseline Range)
  const baselineSpan = resolveTrailingUtcDateWindow(windowEndDate, BASELINE_LOOKBACK_DAYS);
  const dailyQueryStart =
    baselineSpan.startDate < windowStartDate ? baselineSpan.startDate : windowStartDate;
  const dailyAllRows = db
    .select()
    .from(dailyHealthMetrics)
    .where(
      and(
        gte(dailyHealthMetrics.date, dailyQueryStart),
        lte(dailyHealthMetrics.date, windowEndDate),
      ),
    )
    .all()
    .sort((a, b) => compareUtf16(a.date, b.date));
  const dailyInWindow = dailyAllRows.filter(
    (row) => row.date >= windowStartDate && row.date <= windowEndDate,
  );
  const dailyByDate = new Map(dailyInWindow.map((row) => [row.date, row]));

  const baselineDailyRows = dailyAllRows.filter(
    (row) => row.date >= baselineSpan.startDate && row.date <= windowEndDate,
  );
  const rhrSamples = baselineDailyRows
    .map((r) => finiteOrNull(r.restingHeartRateBpm))
    .filter((v): v is number => v !== null);
  const hrvSamples = baselineDailyRows
    .map((r) => finiteOrNull(r.hrvMs))
    .filter((v): v is number => v !== null);
  const latestRhrRow = [...baselineDailyRows]
    .reverse()
    .find((r) => finiteOrNull(r.restingHeartRateBpm) !== null);
  const latestHrvRow = [...baselineDailyRows]
    .reverse()
    .find((r) => finiteOrNull(r.hrvMs) !== null);

  const rhrBaseline = computeBiometricBaseline({
    latestValue: latestRhrRow?.restingHeartRateBpm ?? null,
    latestRawJson: latestRhrRow?.rawJson,
    rawKey: 'daily-resting-heart-rate',
    trailingSamples: rhrSamples,
    lookbackDays: BASELINE_LOOKBACK_DAYS,
  });
  const hrvBaseline = computeBiometricBaseline({
    latestValue: latestHrvRow?.hrvMs ?? null,
    latestRawJson: latestHrvRow?.rawJson,
    rawKey: 'daily-heart-rate-variability',
    trailingSamples: hrvSamples,
    lookbackDays: BASELINE_LOOKBACK_DAYS,
  });

  // Sleep sessions (keep primary longest session per UTC wake date)
  const sleepConds: SQL[] = [lt(sleepSessions.endedAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) {
    sleepConds.push(gte(sleepSessions.endedAt, bounds.lowerBound));
  }
  const sleepByDate = new Map<string, typeof sleepSessions.$inferSelect>();
  const sleepsInWindow = db
    .select()
    .from(sleepSessions)
    .where(and(...sleepConds))
    .all()
    .map((row) => ({ row, date: toUtcDateFromTimestamp(row.endedAt) }))
    .filter(
      (entry): entry is { row: typeof sleepSessions.$inferSelect; date: string } =>
        entry.date !== null && entry.date >= windowStartDate && entry.date <= windowEndDate,
    )
    .sort((a, b) => compareUtf16(a.row.endedAt, b.row.endedAt) || compareUtf16(a.row.id, b.row.id));

  for (const { row, date } of sleepsInWindow) {
    const prev = sleepByDate.get(date);
    if (!prev || row.durationSec > prev.durationSec) {
      sleepByDate.set(date, row);
    }
  }

  // Body measurements (up to windowEndDate for latest value + in-window delta)
  const bodyUpToEnd = db
    .select()
    .from(bodyMeasurements)
    .where(lt(bodyMeasurements.measuredAt, bounds.upperBoundExclusive))
    .all()
    .map((row) => ({ row, date: toUtcDateFromTimestamp(row.measuredAt) }))
    .filter(
      (entry): entry is { row: typeof bodyMeasurements.$inferSelect; date: string } =>
        entry.date !== null && entry.date <= windowEndDate,
    )
    .sort((a, b) => compareUtf16(a.row.measuredAt, b.row.measuredAt) || compareUtf16(a.row.id, b.row.id));

  const bodyInWindow = bodyUpToEnd.filter((e) => e.date >= windowStartDate);
  const bodyByDate = new Map<string, { weightKg: number | null; bodyFatPct: number | null }>();
  for (const { row, date } of bodyInWindow) {
    const prev = bodyByDate.get(date) ?? { weightKg: null, bodyFatPct: null };
    bodyByDate.set(date, {
      weightKg: finiteOrNull(row.weightKg) ?? prev.weightKg,
      bodyFatPct: finiteOrNull(row.bodyFatPct) ?? prev.bodyFatPct,
    });
  }

  const latestWeightEntry = [...bodyUpToEnd].reverse().find((e) => finiteOrNull(e.row.weightKg) !== null);
  const firstWeightInWindow = bodyInWindow.find((e) => finiteOrNull(e.row.weightKg) !== null);
  const latestWeightKg = latestWeightEntry ? finiteOrNull(latestWeightEntry.row.weightKg) : null;
  const weightDeltaKg =
    latestWeightKg !== null && firstWeightInWindow && firstWeightInWindow.row.id !== latestWeightEntry?.row.id
      ? latestWeightKg - (finiteOrNull(firstWeightInWindow.row.weightKg) ?? latestWeightKg)
      : null;
  const latestBodyFatEntry = [...bodyUpToEnd].reverse().find((e) => finiteOrNull(e.row.bodyFatPct) !== null);
  const latestBodyFatPct = latestBodyFatEntry ? finiteOrNull(latestBodyFatEntry.row.bodyFatPct) : null;

  // Strength score & muscle balance snapshots
  const strengthRows = db
    .select()
    .from(strengthScoreSnapshots)
    .where(lt(strengthScoreSnapshots.capturedAt, bounds.upperBoundExclusive))
    .all()
    .map((row) => ({ row, date: toUtcDateFromTimestamp(row.capturedAt) }))
    .filter(
      (entry): entry is { row: typeof strengthScoreSnapshots.$inferSelect; date: string } =>
        entry.date !== null && entry.date <= windowEndDate && Number.isFinite(entry.row.overallScore),
    )
    .sort((a, b) => compareUtf16(a.row.capturedAt, b.row.capturedAt) || compareUtf16(a.row.id, b.row.id));
  const latestStrengthScore =
    strengthRows.length > 0 ? strengthRows[strengthRows.length - 1]!.row.overallScore : null;

  const muscleSnapshots = db
    .select()
    .from(muscleBalanceSnapshots)
    .where(inArray(muscleBalanceSnapshots.windowKey, ['4w', '52w']))
    .all();
  const muscleLoad = computeMuscleLoad({
    range: request.dateMode === 'custom' ? (windowDays <= 30 ? '30D' : '90D') : request.range,
    workoutsInWindow: workoutDbRows.map((entry) => entry.row),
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
    fitbodRowsInRange: exportWorkouts.length + exportPrs.length,
    googleHealthRowsInRange:
      dailyInWindow.length + sleepsInWindow.length + exportActivities.length + bodyInWindow.length,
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
      [...sleepByDate.values()]
        .map((s) => finiteOrNull(s.durationSec))
        .filter((v): v is number => v !== null),
    ),
    avgSleepEfficiencyPct: meanOf(
      [...sleepByDate.values()]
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
