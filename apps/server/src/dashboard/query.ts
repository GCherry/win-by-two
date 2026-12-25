import { and, eq, gte, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import {
  BASELINE_LOOKBACK_DAYS,
  getCurrentMonthIso,
  scaleWeeklyTarget,
} from '@wb2/core/domain';
import type {
  DashboardAvailability,
  DashboardMuscleLoad,
  DashboardPersonalRecord,
  DashboardResponse,
  TimeRange,
} from '@wb2/core/types';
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
import { getOrInitAppSettings, getSyncSourceStatuses } from '../db/settings.js';
import { computeBiometricBaseline } from '../domain/biometric-baseline.js';
import { computeMuscleLoad } from '../domain/muscle-load.js';
import {
  getSqlPaddedIsoWindowBounds,
  normalizePositiveTarget,
  parseDatePrefix,
  resolveTrailingUtcDateWindow,
  resolveUtcDateWindow,
  toUtcDateStr,
} from '../domain/window.js';
import {
  buildAttendanceMonth,
  buildWaveSeries,
  compareUtf16,
  DashboardQueryError,
  findEarliestCachedDate,
  getMonthDateSpan,
  hasAnyFitbodCacheRow,
  hasAnyGoogleHealthCacheRow,
  meanOf,
  roundTo,
  validateDashboardQueryParams,
  type ValidatedDashboardParams,
} from './builders.js';

export { DashboardQueryError, validateDashboardQueryParams, type ValidatedDashboardParams };

export interface QueryDashboardOptions {
  range: TimeRange;
  month?: string;
  now?: Date;
  googleOAuthConfigured?: boolean;
  fitbodOAuthConfigured?: boolean;
}

export function queryDashboard(
  db: Wb2Database,
  options: QueryDashboardOptions,
): DashboardResponse {
  const nowDate = options.now ?? new Date();
  const today = toUtcDateStr(nowDate);
  const settings = getOrInitAppSettings(db);
  const sourceStatuses = getSyncSourceStatuses(db, {
    nowMs: nowDate.getTime(),
    googleOAuthConfigured: options.googleOAuthConfigured,
    fitbodOAuthConfigured: options.fitbodOAuthConfigured,
  });

  const fitbodStatus = sourceStatuses.find((s) => s.source === 'fitbod')!;
  const googleStatus = sourceStatuses.find((s) => s.source === 'google-health')!;

  const earliestDate = options.range === 'All' ? findEarliestCachedDate(db) : undefined;
  const { windowStartDate, windowEndDate, windowDays } = resolveUtcDateWindow(
    options.range,
    nowDate,
    earliestDate,
  );
  const targetMonth = options.month ?? getCurrentMonthIso(nowDate);
  const monthSpan = getMonthDateSpan(targetMonth);

  // Include both the active range window and the requested attendance calendar month
  const workoutQueryStart =
    monthSpan.startDate < windowStartDate ? monthSpan.startDate : windowStartDate;
  const workoutQueryEnd =
    monthSpan.endDate > windowEndDate ? monthSpan.endDate : windowEndDate;
  const workoutBounds = getSqlPaddedIsoWindowBounds(
    options.range === 'All' ? null : workoutQueryStart,
    workoutQueryEnd,
  );
  const workoutConds: SQL[] = [
    eq(workouts.isDuplicate, false),
    lt(workouts.startedAt, workoutBounds.upperBoundExclusive),
  ];
  if (workoutBounds.lowerBound !== null) {
    workoutConds.push(gte(workouts.startedAt, workoutBounds.lowerBound));
  }
  const nonDupWorkouts = db
    .select()
    .from(workouts)
    .where(and(...workoutConds))
    .all()
    .map((w) => ({ ...w, date: parseDatePrefix(w.startedAt) ?? today }));

  const activityConds: SQL[] = [
    eq(activities.isDuplicate, false),
    lt(activities.startedAt, workoutBounds.upperBoundExclusive),
  ];
  if (workoutBounds.lowerBound !== null) {
    activityConds.push(gte(activities.startedAt, workoutBounds.lowerBound));
  }
  const nonDupActivities = db
    .select()
    .from(activities)
    .where(and(...activityConds))
    .all()
    .map((a) => ({ ...a, date: parseDatePrefix(a.startedAt) ?? today }));

  const baselineSpan = resolveTrailingUtcDateWindow(windowEndDate, BASELINE_LOOKBACK_DAYS);
  const dailyQueryStart =
    baselineSpan.startDate < windowStartDate ? baselineSpan.startDate : windowStartDate;
  const dailyMetricRows = db
    .select()
    .from(dailyHealthMetrics)
    .where(and(gte(dailyHealthMetrics.date, dailyQueryStart), lte(dailyHealthMetrics.date, windowEndDate)))
    .all()
    .sort((a, b) => compareUtf16(a.date, b.date));

  const windowBounds = getSqlPaddedIsoWindowBounds(
    options.range === 'All' ? null : windowStartDate,
    windowEndDate,
  );
  const sleepConds: SQL[] = [lt(sleepSessions.endedAt, windowBounds.upperBoundExclusive)];
  if (windowBounds.lowerBound !== null) {
    sleepConds.push(gte(sleepSessions.endedAt, windowBounds.lowerBound));
  }
  const sleepsInWindow = db
    .select()
    .from(sleepSessions)
    .where(and(...sleepConds))
    .all()
    .map((s) => ({ ...s, date: parseDatePrefix(s.endedAt) ?? today }))
    .filter((s) => s.date >= windowStartDate && s.date <= windowEndDate);

  // Body composition & strength snapshots need rows prior to windowStartDate for "latest up to end"
  const bodyUpToEnd = db
    .select()
    .from(bodyMeasurements)
    .where(lt(bodyMeasurements.measuredAt, windowBounds.upperBoundExclusive))
    .all()
    .map((b) => ({ ...b, date: parseDatePrefix(b.measuredAt) ?? today }))
    .filter((b) => b.date <= windowEndDate)
    .sort((a, b) => compareUtf16(a.measuredAt, b.measuredAt) || compareUtf16(a.id, b.id));

  const prConds: SQL[] = [lt(personalRecords.achievedAt, windowBounds.upperBoundExclusive)];
  if (windowBounds.lowerBound !== null) {
    prConds.push(gte(personalRecords.achievedAt, windowBounds.lowerBound));
  }
  const allPrsInWindow = db
    .select()
    .from(personalRecords)
    .where(and(...prConds))
    .all()
    .sort((a, b) => compareUtf16(b.achievedAt, a.achievedAt) || compareUtf16(a.id, b.id));

  const strengthUpToEnd = db
    .select()
    .from(strengthScoreSnapshots)
    .where(lt(strengthScoreSnapshots.capturedAt, windowBounds.upperBoundExclusive))
    .all()
    .filter((s) => (parseDatePrefix(s.capturedAt) ?? today) <= windowEndDate)
    .sort((a, b) => compareUtf16(a.capturedAt, b.capturedAt) || compareUtf16(a.id, b.id));

  const allBalanceSnapshots = db.select().from(muscleBalanceSnapshots).all();

  // Filter records to exact active window
  const workoutsInWindow = nonDupWorkouts.filter(
    (w) => w.date >= windowStartDate && w.date <= windowEndDate,
  );
  const dailyInWindow = dailyMetricRows.filter(
    (m) => m.date >= windowStartDate && m.date <= windowEndDate,
  );
  const bodyInWindow = bodyUpToEnd.filter((b) => b.date >= windowStartDate);

  const workoutIdsInWindow = workoutsInWindow.map((w) => w.id);
  const setCountsByWorkoutId = new Map<string, number>();
  if (workoutIdsInWindow.length > 0) {
    const setCountRows = db
      .select({
        workoutId: workoutSets.workoutId,
        count: sql<number>`count(*)`,
      })
      .from(workoutSets)
      .where(inArray(workoutSets.workoutId, workoutIdsInWindow))
      .groupBy(workoutSets.workoutId)
      .all();
    for (const row of setCountRows) {
      setCountsByWorkoutId.set(row.workoutId, Number(row.count));
    }
  }

  const hasFitbodData = workoutsInWindow.length > 0;
  const hasGoogleHealthData =
    dailyInWindow.length > 0 ||
    sleepsInWindow.length > 0 ||
    bodyInWindow.length > 0 ||
    nonDupActivities.some((a) => a.date >= windowStartDate && a.date <= windowEndDate);

  const hasAnyFitbodCache =
    nonDupWorkouts.length > 0 ||
    allPrsInWindow.length > 0 ||
    strengthUpToEnd.length > 0 ||
    allBalanceSnapshots.length > 0 ||
    hasAnyFitbodCacheRow(db);
  const hasAnyGoogleHealthCache =
    dailyMetricRows.length > 0 ||
    sleepsInWindow.length > 0 ||
    nonDupActivities.length > 0 ||
    bodyUpToEnd.length > 0 ||
    hasAnyGoogleHealthCacheRow(db);

  const availability: DashboardAvailability = {
    hasFitbodData,
    hasGoogleHealthData,
    fitbodWorkoutCount: workoutsInWindow.length,
    googleHealthDayCount: dailyInWindow.length,
    hasAnyFitbodCache,
    hasAnyGoogleHealthCache,
  };

  // Overview aggregates
  const workoutsCount = workoutsInWindow.length;
  const totalVolumeKg = hasFitbodData
    ? roundTo(
        workoutsInWindow.reduce((sum, w) => sum + w.totalVolumeKg, 0),
        1,
      )
    : null;
  const weeksInWindow = windowDays / 7;
  const workoutsWeeklyAvg =
    hasAnyFitbodCache || workoutsCount > 0 ? roundTo(workoutsCount / weeksInWindow, 1) : null;

  const latestStrength =
    strengthUpToEnd.length > 0 ? strengthUpToEnd[strengthUpToEnd.length - 1]! : null;
  const strengthInWindow = strengthUpToEnd.filter(
    (s) => (parseDatePrefix(s.capturedAt) ?? today) >= windowStartDate,
  );
  const strengthScoreDelta =
    strengthInWindow.length >= 2
      ? roundTo(
          strengthInWindow[strengthInWindow.length - 1]!.overallScore -
            strengthInWindow[0]!.overallScore,
          1,
        )
      : null;

  const stepValues = dailyInWindow
    .map((m) => m.steps)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgDailyStepsRaw = meanOf(stepValues);
  const avgDailySteps = avgDailyStepsRaw !== null ? Math.round(avgDailyStepsRaw) : null;

  const azmValues = dailyInWindow
    .map((m) => m.activeZoneMinutes)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const totalAzm = azmValues.length > 0 ? Math.round(azmValues.reduce((s, v) => s + v, 0)) : null;
  const azmWeeklyAvg = totalAzm !== null ? roundTo(totalAzm / weeksInWindow, 1) : null;

  // Body composition
  const weightsUpToEnd = bodyUpToEnd.filter((b) => b.weightKg !== null);
  const bodyFatUpToEnd = bodyUpToEnd.filter((b) => b.bodyFatPct !== null);
  const weightsInWindow = bodyInWindow.filter((b) => b.weightKg !== null);
  const bodyFatInWindow = bodyInWindow.filter((b) => b.bodyFatPct !== null);

  const latestWeightRow =
    weightsUpToEnd.length > 0 ? weightsUpToEnd[weightsUpToEnd.length - 1]! : null;
  const latestBodyFatRow =
    bodyFatUpToEnd.length > 0 ? bodyFatUpToEnd[bodyFatUpToEnd.length - 1]! : null;

  const weightDeltaKg =
    weightsInWindow.length >= 2
      ? roundTo(
          weightsInWindow[weightsInWindow.length - 1]!.weightKg! - weightsInWindow[0]!.weightKg!,
          2,
        )
      : null;
  const bodyFatDeltaPct =
    bodyFatInWindow.length >= 2
      ? roundTo(
          bodyFatInWindow[bodyFatInWindow.length - 1]!.bodyFatPct! -
            bodyFatInWindow[0]!.bodyFatPct!,
          1,
        )
      : null;

  const measuredAt = (() => {
    const wAt = latestWeightRow?.measuredAt ?? null;
    const bfAt = latestBodyFatRow?.measuredAt ?? null;
    if (wAt && bfAt) return wAt >= bfAt ? wAt : bfAt;
    return wAt ?? bfAt;
  })();

  // Sleep summary (raw averages, zero synthetic sleep score)
  const sleepDurMean = meanOf(sleepsInWindow.map((s) => s.durationSec));
  const sleepEffMean = meanOf(
    sleepsInWindow.map((s) => s.efficiency).filter((v): v is number => v !== null),
  );
  const sleepDeepMean = meanOf(
    sleepsInWindow.map((s) => s.deepSec).filter((v): v is number => v !== null),
  );
  const sleepLightMean = meanOf(
    sleepsInWindow.map((s) => s.lightSec).filter((v): v is number => v !== null),
  );
  const sleepRemMean = meanOf(
    sleepsInWindow.map((s) => s.remSec).filter((v): v is number => v !== null),
  );
  const sleepAwakeMean = meanOf(
    sleepsInWindow.map((s) => s.awakeSec).filter((v): v is number => v !== null),
  );

  // Recovery biometrics (raw values vs personal baseline ranges, zero synthetic readiness score)
  const hrvInWindowRows = dailyInWindow.filter(
    (m) => m.hrvMs !== null && Number.isFinite(m.hrvMs),
  );
  const rhrInWindowRows = dailyInWindow.filter(
    (m) => m.restingHeartRateBpm !== null && Number.isFinite(m.restingHeartRateBpm),
  );
  const latestHrvRow =
    hrvInWindowRows.length > 0 ? hrvInWindowRows[hrvInWindowRows.length - 1]! : null;
  const latestRhrRow =
    rhrInWindowRows.length > 0 ? rhrInWindowRows[rhrInWindowRows.length - 1]! : null;

  const avgHrvRaw = meanOf(hrvInWindowRows.map((m) => m.hrvMs!));
  const avgRhrRaw = meanOf(rhrInWindowRows.map((m) => m.restingHeartRateBpm!));

  const trailingRows = dailyMetricRows.filter(
    (m) => m.date >= baselineSpan.startDate && m.date <= baselineSpan.endDate,
  );
  const trailingHrvValues = trailingRows
    .map((m) => m.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const trailingRhrValues = trailingRows
    .map((m) => m.restingHeartRateBpm)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const hrvRange = computeBiometricBaseline({
    latestValue: latestHrvRow?.hrvMs ?? null,
    latestRawJson: latestHrvRow?.rawJson,
    rawKey: 'daily-heart-rate-variability',
    trailingSamples: trailingHrvValues,
    lookbackDays: BASELINE_LOOKBACK_DAYS,
  });
  const rhrRange = computeBiometricBaseline({
    latestValue: latestRhrRow?.restingHeartRateBpm ?? null,
    latestRawJson: latestRhrRow?.rawJson,
    rawKey: 'daily-resting-heart-rate',
    trailingSamples: trailingRhrValues,
    lookbackDays: BASELINE_LOOKBACK_DAYS,
  });

  const recoveryDaysCount = dailyInWindow.filter(
    (m) => m.hrvMs !== null || m.restingHeartRateBpm !== null,
  ).length;

  // Calories
  const calorieValues = dailyInWindow
    .map((m) => m.caloriesKcal)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgCalRaw = meanOf(calorieValues);

  // Dual-Wave chart series
  const hrvByDate = new Map<string, number>();
  for (const row of dailyInWindow) {
    if (row.hrvMs !== null && Number.isFinite(row.hrvMs)) {
      hrvByDate.set(row.date, row.hrvMs);
    }
  }
  const { granularity: waveGranularity, series: waveSeries } = buildWaveSeries(
    options.range,
    windowStartDate,
    windowEndDate,
    hasFitbodData,
    workoutsInWindow,
    hrvByDate,
  );

  // Recent PRs in window
  const recentPrs: DashboardPersonalRecord[] = allPrsInWindow
    .filter((pr) => {
      const d = parseDatePrefix(pr.achievedAt);
      return d !== null && d >= windowStartDate && d <= windowEndDate;
    })
    .slice(0, 5)
    .map((pr) => ({
      id: pr.id,
      exerciseName: pr.exerciseName,
      metricType: pr.metricType,
      value: pr.value,
      unit: pr.unit,
      achievedAt: pr.achievedAt,
    }));

  // Canonical muscle load (rank/neglect across all groups before capping display bars at top 8)
  const computedMuscleLoad = computeMuscleLoad({
    range: options.range,
    workoutsInWindow,
    setCountsByWorkoutId,
    snapshotRows: allBalanceSnapshots,
  });
  const muscleLoad: DashboardMuscleLoad = {
    source: computedMuscleLoad.source,
    items: computedMuscleLoad.allItems.slice(0, 8),
    neglected: computedMuscleLoad.neglected,
  };

  // Monthly Attendance Calendar
  const attendance = buildAttendanceMonth(targetMonth, nonDupWorkouts, nonDupActivities);

  const workoutsTargetWeekly = normalizePositiveTarget(settings.targets.workoutsPerWeek);
  const stepsTargetDaily = normalizePositiveTarget(settings.targets.dailySteps);
  const azmTargetWeekly = normalizePositiveTarget(settings.targets.weeklyAzm);

  return {
    range: options.range,
    windowStartDate,
    windowEndDate,
    windowDays,
    generatedAt: nowDate.toISOString(),
    sources: {
      fitbod: fitbodStatus,
      googleHealth: googleStatus,
    },
    availability,
    overview: {
      totalVolumeKg,
      workoutsCount,
      workoutsTargetWeekly,
      workoutsTargetPeriod: scaleWeeklyTarget(workoutsTargetWeekly, windowDays),
      workoutsWeeklyAvg,
      strengthScore: latestStrength ? roundTo(latestStrength.overallScore, 1) : null,
      strengthScoreDelta,
      strengthScoreCapturedAt: latestStrength?.capturedAt ?? null,
      avgDailySteps,
      stepsTargetDaily,
      totalAzm,
      azmTargetWeekly,
      azmTargetPeriod: scaleWeeklyTarget(azmTargetWeekly, windowDays),
      azmWeeklyAvg,
      weightDeltaKg,
    },
    dailyTargets: {
      sleep: {
        avgDurationSec: sleepDurMean !== null ? Math.round(sleepDurMean) : null,
        avgEfficiencyPct: sleepEffMean !== null ? roundTo(sleepEffMean, 1) : null,
        avgDeepSec: sleepDeepMean !== null ? Math.round(sleepDeepMean) : null,
        avgLightSec: sleepLightMean !== null ? Math.round(sleepLightMean) : null,
        avgRemSec: sleepRemMean !== null ? Math.round(sleepRemMean) : null,
        avgAwakeSec: sleepAwakeMean !== null ? Math.round(sleepAwakeMean) : null,
        targetSec: normalizePositiveTarget(settings.targets.sleepSec),
        nightsCount: sleepsInWindow.length,
      },
      recovery: {
        latestHrvMs: latestHrvRow?.hrvMs ?? null,
        avgHrvMs: avgHrvRaw !== null ? roundTo(avgHrvRaw, 1) : null,
        hrvRange,
        latestRhrBpm: latestRhrRow?.restingHeartRateBpm ?? null,
        avgRhrBpm: avgRhrRaw !== null ? roundTo(avgRhrRaw, 1) : null,
        rhrRange,
        daysCount: recoveryDaysCount,
      },
      body: {
        latestWeightKg: latestWeightRow?.weightKg ?? null,
        weightDeltaKg,
        latestBodyFatPct: latestBodyFatRow?.bodyFatPct ?? null,
        bodyFatDeltaPct,
        targetWeightKg: normalizePositiveTarget(settings.targets.weightKg),
        targetBodyFatPct: normalizePositiveTarget(settings.targets.bodyFatPct),
        measuredAt,
      },
      calories: {
        avgDailyKcal: avgCalRaw !== null ? Math.round(avgCalRaw) : null,
        targetDailyKcal: normalizePositiveTarget(settings.targets.dailyCaloriesKcal),
        daysCount: calorieValues.length,
      },
    },
    waveGranularity,
    waveSeries,
    recentPrs,
    muscleLoad,
    attendance,
  };
}
