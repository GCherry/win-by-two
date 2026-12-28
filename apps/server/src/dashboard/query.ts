import { and, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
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
import { queryInChunks } from '../db/chunks.js';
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
import { computeMuscleLoad, VALID_MUSCLE_WINDOW_KEYS } from '../domain/muscle-load.js';
import {
  compareTimestampsAsc,
  getSqlPaddedIsoWindowBounds,
  normalizePositiveTarget,
  resolveTrailingUtcDateWindow,
  resolveUtcDateWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import { extractGooglePersonalRange } from '../google/parsers.js';
import {
  buildAttendanceMonth,
  buildDisjointDateWindowSql,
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

const isFiniteNum = (v: number | null): v is number => v !== null && Number.isFinite(v);

export function queryDashboard(
  db: Wb2Database,
  options: QueryDashboardOptions,
): DashboardResponse {
  const nowDate = options.now ?? new Date();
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
  const windowBounds = getSqlPaddedIsoWindowBounds(
    options.range === 'All' ? null : windowStartDate,
    windowEndDate,
  );
  const monthBounds = getSqlPaddedIsoWindowBounds(monthSpan.startDate, monthSpan.endDate);

  // Use disjoint OR ranges when ?month= is far from the active range window
  const nonDupWorkouts = db
    .select()
    .from(workouts)
    .where(
      and(
        eq(workouts.isDuplicate, false),
        buildDisjointDateWindowSql(workouts.startedAt, windowBounds, monthBounds),
      ),
    )
    .all()
    .flatMap((w) => {
      const date = toUtcDateFromTimestamp(w.startedAt);
      return date !== null ? [{ ...w, date }] : [];
    });

  const nonDupActivities = db
    .select()
    .from(activities)
    .where(
      and(
        eq(activities.isDuplicate, false),
        buildDisjointDateWindowSql(activities.startedAt, windowBounds, monthBounds),
      ),
    )
    .all()
    .flatMap((a) => {
      const date = toUtcDateFromTimestamp(a.startedAt);
      return date !== null ? [{ ...a, date }] : [];
    });

  const baselineSpan = resolveTrailingUtcDateWindow(windowEndDate, BASELINE_LOOKBACK_DAYS);
  const dailyQueryStart =
    baselineSpan.startDate < windowStartDate ? baselineSpan.startDate : windowStartDate;
  const dailyMetricRows = db
    .select()
    .from(dailyHealthMetrics)
    .where(and(gte(dailyHealthMetrics.date, dailyQueryStart), lte(dailyHealthMetrics.date, windowEndDate)))
    .all()
    .sort((a, b) => compareUtf16(a.date, b.date));

  const sleepConds = [lt(sleepSessions.endedAt, windowBounds.upperBoundExclusive)];
  if (windowBounds.lowerBound !== null) {
    sleepConds.push(gte(sleepSessions.endedAt, windowBounds.lowerBound));
  }
  const sleepsInWindow = db
    .select()
    .from(sleepSessions)
    .where(and(...sleepConds))
    .all()
    .flatMap((s) => {
      const date = toUtcDateFromTimestamp(s.endedAt);
      return date !== null && date >= windowStartDate && date <= windowEndDate ? [{ ...s, date }] : [];
    });

  // Body composition & strength snapshots need rows prior to windowStartDate for "latest up to end"
  const bodyUpToEnd = db
    .select()
    .from(bodyMeasurements)
    .where(lt(bodyMeasurements.measuredAt, windowBounds.upperBoundExclusive))
    .all()
    .flatMap((b) => {
      const date = toUtcDateFromTimestamp(b.measuredAt);
      return date !== null && date <= windowEndDate ? [{ ...b, date }] : [];
    })
    .sort((a, b) => compareTimestampsAsc(a.measuredAt, b.measuredAt) || compareUtf16(a.id, b.id));

  const prConds = [lt(personalRecords.achievedAt, windowBounds.upperBoundExclusive)];
  if (windowBounds.lowerBound !== null) {
    prConds.push(gte(personalRecords.achievedAt, windowBounds.lowerBound));
  }
  const allPrsInWindow = db
    .select()
    .from(personalRecords)
    .where(and(...prConds))
    .all()
    .flatMap((pr) => {
      const date = toUtcDateFromTimestamp(pr.achievedAt);
      return date !== null && Number.isFinite(pr.value) ? [{ ...pr, date }] : [];
    })
    .sort((a, b) => compareTimestampsAsc(b.achievedAt, a.achievedAt) || compareUtf16(a.id, b.id));

  const strengthUpToEnd = db
    .select()
    .from(strengthScoreSnapshots)
    .where(lt(strengthScoreSnapshots.capturedAt, windowBounds.upperBoundExclusive))
    .all()
    .flatMap((s) => {
      const date = toUtcDateFromTimestamp(s.capturedAt);
      return date !== null && date <= windowEndDate && Number.isFinite(s.overallScore)
        ? [{ ...s, date }]
        : [];
    })
    .sort((a, b) => compareTimestampsAsc(a.capturedAt, b.capturedAt) || compareUtf16(a.id, b.id));

  const allBalanceSnapshots = db
    .select()
    .from(muscleBalanceSnapshots)
    .where(inArray(muscleBalanceSnapshots.windowKey, [...VALID_MUSCLE_WINDOW_KEYS]))
    .all();

  // Filter records to exact active window (whole UTC calendar day per ADR-0004)
  const workoutsInWindow = nonDupWorkouts.filter(
    (w) => w.date >= windowStartDate && w.date <= windowEndDate,
  );
  const dailyInWindow = dailyMetricRows.filter(
    (m) => m.date >= windowStartDate && m.date <= windowEndDate,
  );
  const bodyInWindow = bodyUpToEnd.filter((b) => b.date >= windowStartDate);

  const workoutIdsInWindow = workoutsInWindow.map((w) => w.id);
  const setCountsByWorkoutId = new Map<string, number>();
  const setCountRows = queryInChunks(workoutIdsInWindow, (chunk) =>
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
  for (const row of setCountRows) {
    setCountsByWorkoutId.set(row.workoutId, (setCountsByWorkoutId.get(row.workoutId) ?? 0) + Number(row.count));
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
        workoutsInWindow.reduce((sum, w) => sum + (Number.isFinite(w.totalVolumeKg) ? w.totalVolumeKg : 0), 0),
        1,
      )
    : null;
  const weeksInWindow = windowDays / 7;
  const workoutsWeeklyAvg =
    hasAnyFitbodCache || workoutsCount > 0 ? roundTo(workoutsCount / weeksInWindow, 1) : null;

  const latestStrength =
    strengthUpToEnd.length > 0 ? strengthUpToEnd[strengthUpToEnd.length - 1]! : null;
  const strengthInWindow = strengthUpToEnd.filter((s) => s.date >= windowStartDate);
  const strengthScoreDelta =
    strengthInWindow.length >= 2
      ? roundTo(
          strengthInWindow[strengthInWindow.length - 1]!.overallScore -
            strengthInWindow[0]!.overallScore,
          1,
        )
      : null;

  const stepValues = dailyInWindow.map((m) => m.steps).filter(isFiniteNum);
  const avgDailyStepsRaw = meanOf(stepValues);
  const avgDailySteps = avgDailyStepsRaw !== null ? Math.round(avgDailyStepsRaw) : null;

  const azmValues = dailyInWindow.map((m) => m.activeZoneMinutes).filter(isFiniteNum);
  const totalAzm = azmValues.length > 0 ? Math.round(azmValues.reduce((s, v) => s + v, 0)) : null;
  const azmWeeklyAvg = totalAzm !== null ? roundTo(totalAzm / weeksInWindow, 1) : null;

  // Body composition
  const weightsUpToEnd = bodyUpToEnd.filter((b) => isFiniteNum(b.weightKg));
  const bodyFatUpToEnd = bodyUpToEnd.filter((b) => isFiniteNum(b.bodyFatPct));
  const weightsInWindow = bodyInWindow.filter((b) => isFiniteNum(b.weightKg));
  const bodyFatInWindow = bodyInWindow.filter((b) => isFiniteNum(b.bodyFatPct));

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

  const wAt = latestWeightRow?.measuredAt ?? null;
  const bfAt = latestBodyFatRow?.measuredAt ?? null;
  const measuredAt = wAt && bfAt ? (compareTimestampsAsc(wAt, bfAt) >= 0 ? wAt : bfAt) : (wAt ?? bfAt);

  // Sleep summary (raw averages, zero synthetic sleep score)
  const sleepDurMean = meanOf(sleepsInWindow.map((s) => s.durationSec));
  const sleepEffMean = meanOf(sleepsInWindow.map((s) => s.efficiency).filter(isFiniteNum));
  const sleepDeepMean = meanOf(sleepsInWindow.map((s) => s.deepSec).filter(isFiniteNum));
  const sleepLightMean = meanOf(sleepsInWindow.map((s) => s.lightSec).filter(isFiniteNum));
  const sleepRemMean = meanOf(sleepsInWindow.map((s) => s.remSec).filter(isFiniteNum));
  const sleepAwakeMean = meanOf(sleepsInWindow.map((s) => s.awakeSec).filter(isFiniteNum));

  // Recovery biometrics (raw values vs personal baseline ranges, zero synthetic readiness score)
  const hrvInWindowRows = dailyInWindow.filter((m) => isFiniteNum(m.hrvMs));
  const rhrInWindowRows = dailyInWindow.filter((m) => isFiniteNum(m.restingHeartRateBpm));
  const latestHrvRow =
    hrvInWindowRows.length > 0 ? hrvInWindowRows[hrvInWindowRows.length - 1]! : null;
  const latestRhrRow =
    rhrInWindowRows.length > 0 ? rhrInWindowRows[rhrInWindowRows.length - 1]! : null;

  const avgHrvRaw = meanOf(hrvInWindowRows.map((m) => m.hrvMs!));
  const avgRhrRaw = meanOf(rhrInWindowRows.map((m) => m.restingHeartRateBpm!));

  const trailingRows = dailyMetricRows.filter(
    (m) => m.date >= baselineSpan.startDate && m.date <= baselineSpan.endDate,
  );
  const trailingHrvValues = trailingRows.map((m) => m.hrvMs).filter(isFiniteNum);
  const trailingRhrValues = trailingRows.map((m) => m.restingHeartRateBpm).filter(isFiniteNum);

  const hrvRange = computeBiometricBaseline({
    latestValue: latestHrvRow?.hrvMs ?? null,
    explicitRange: extractGooglePersonalRange(
      latestHrvRow?.rawJson,
      'daily-heart-rate-variability',
    ),
    trailingSamples: trailingHrvValues,
    lookbackDays: BASELINE_LOOKBACK_DAYS,
  });
  const rhrRange = computeBiometricBaseline({
    latestValue: latestRhrRow?.restingHeartRateBpm ?? null,
    explicitRange: extractGooglePersonalRange(
      latestRhrRow?.rawJson,
      'daily-resting-heart-rate',
    ),
    trailingSamples: trailingRhrValues,
    lookbackDays: BASELINE_LOOKBACK_DAYS,
  });

  const recoveryDaysCount = dailyInWindow.filter(
    (m) => isFiniteNum(m.hrvMs) || isFiniteNum(m.restingHeartRateBpm),
  ).length;

  // Calories
  const calorieValues = dailyInWindow.map((m) => m.caloriesKcal).filter(isFiniteNum);
  const avgCalRaw = meanOf(calorieValues);

  // Dual-Wave chart series
  const hrvByDate = new Map<string, number>();
  for (const row of dailyInWindow) {
    if (isFiniteNum(row.hrvMs)) {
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
    .filter((pr) => pr.date >= windowStartDate && pr.date <= windowEndDate)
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
