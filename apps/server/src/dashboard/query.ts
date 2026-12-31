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
  createCachedFitnessReader,
  type FitnessReadWindow,
} from '../db/fitness-reader/index.js';
import { getOrInitAppSettings, getSyncSourceStatuses } from '../db/settings.js';
import { computeMuscleLoad } from '../domain/muscle-load.js';
import {
  compareTimestampsAsc,
  normalizePositiveTarget,
  resolveUtcDateWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import { evaluateDedupSnapshot } from '../dedup/engine.js';
import {
  loadPelotonMatchCandidates,
  matchPelotonWorkoutsToDedupSnapshot,
} from '../peloton/matching.js';
import {
  buildAttendanceMonth,
  buildWaveSeries,
  DashboardQueryError,
  getMonthDateSpan,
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
  const reader = createCachedFitnessReader(db);
  const settings = getOrInitAppSettings(db);
  const sourceStatuses = getSyncSourceStatuses(db, {
    nowMs: nowDate.getTime(),
    googleOAuthConfigured: options.googleOAuthConfigured,
    fitbodOAuthConfigured: options.fitbodOAuthConfigured,
  });

  const fitbodStatus = sourceStatuses.find((s) => s.source === 'fitbod')!;
  const googleStatus = sourceStatuses.find((s) => s.source === 'google-health')!;

  const earliestDate = options.range === 'All' ? reader.findEarliestCachedDate() : undefined;
  const { windowStartDate, windowEndDate, windowDays } = resolveUtcDateWindow(
    options.range,
    nowDate,
    earliestDate,
  );
  const targetMonth = options.month ?? getCurrentMonthIso(nowDate);
  const monthSpan = getMonthDateSpan(targetMonth);
  const dashWindow: FitnessReadWindow = {
    kind: 'utc-dates',
    startDate: windowStartDate,
    endDate: windowEndDate,
    unboundedSqlStart: options.range === 'All',
  };

  // Use disjoint OR ranges when ?month= is far from the active range window
  const nonDupWorkouts = reader.readWorkouts(dashWindow, { extraDateSpan: monthSpan });
  const nonDupActivities = reader.readActivities(dashWindow, { extraDateSpan: monthSpan });
  const dailySlice = reader.readDailyMetrics(dashWindow, {
    baselineDays: BASELINE_LOOKBACK_DAYS,
  });
  const sleepSlice = reader.readSleepSessions(dashWindow);
  const bodySlice = reader.readBodyMeasurements(dashWindow, {
    includePriorToWindowStart: true,
  });
  const prsInWindow = reader.readPersonalRecords(dashWindow, {
    requireFiniteValue: true,
    order: 'desc',
  });
  const strengthSlice = reader.readStrengthScoreSnapshots(dashWindow, {
    includePriorToWindowStart: true,
    requireFiniteScore: true,
  });
  const allBalanceSnapshots = reader.readMuscleBalanceSnapshots();

  // Filter records to exact active window (whole UTC calendar day per ADR-0004)
  const workoutsInWindow = nonDupWorkouts.filter(
    (w) => w.date >= windowStartDate && w.date <= windowEndDate,
  );
  const dailyInWindow = dailySlice.inWindow;
  const bodyInWindow = bodySlice.inWindow;
  const primarySleeps = sleepSlice.primarySessions;

  const setCountsByWorkoutId = reader.readWorkoutSetCountsByWorkoutIds(
    workoutsInWindow.map((w) => w.id),
  );

  const hasFitbodData = workoutsInWindow.length > 0;
  const hasGoogleHealthData =
    dailyInWindow.length > 0 ||
    primarySleeps.length > 0 ||
    bodyInWindow.length > 0 ||
    nonDupActivities.some((a) => a.date >= windowStartDate && a.date <= windowEndDate);

  const hasAnyFitbodCache =
    nonDupWorkouts.length > 0 ||
    prsInWindow.length > 0 ||
    strengthSlice.upToEnd.length > 0 ||
    allBalanceSnapshots.length > 0 ||
    reader.hasAnyFitbodCacheRow();
  const hasAnyGoogleHealthCache =
    dailySlice.rows.length > 0 ||
    sleepSlice.rawRows.length > 0 ||
    nonDupActivities.length > 0 ||
    bodySlice.upToEnd.length > 0 ||
    reader.hasAnyGoogleHealthCacheRow();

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
        workoutsInWindow.reduce(
          (sum, w) => sum + (Number.isFinite(w.totalVolumeKg) ? w.totalVolumeKg : 0),
          0,
        ),
        1,
      )
    : null;
  const weeksInWindow = windowDays / 7;
  const workoutsWeeklyAvg =
    hasAnyFitbodCache || workoutsCount > 0 ? roundTo(workoutsCount / weeksInWindow, 1) : null;

  const latestStrength =
    strengthSlice.upToEnd.length > 0
      ? strengthSlice.upToEnd[strengthSlice.upToEnd.length - 1]!
      : null;
  const strengthInWindow = strengthSlice.inWindow;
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
  const weightsUpToEnd = bodySlice.upToEnd.filter((b) => isFiniteNum(b.weightKg));
  const bodyFatUpToEnd = bodySlice.upToEnd.filter((b) => isFiniteNum(b.bodyFatPct));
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
  const measuredAt =
    wAt && bfAt ? (compareTimestampsAsc(wAt, bfAt) >= 0 ? wAt : bfAt) : (wAt ?? bfAt);

  // Sleep summary (primary longest session per UTC wake date, zero synthetic sleep score)
  const sleepDurMean = meanOf(primarySleeps.map((s) => s.durationSec));
  const sleepEffMean = meanOf(primarySleeps.map((s) => s.efficiency).filter(isFiniteNum));
  const sleepDeepMean = meanOf(primarySleeps.map((s) => s.deepSec).filter(isFiniteNum));
  const sleepLightMean = meanOf(primarySleeps.map((s) => s.lightSec).filter(isFiniteNum));
  const sleepRemMean = meanOf(primarySleeps.map((s) => s.remSec).filter(isFiniteNum));
  const sleepAwakeMean = meanOf(primarySleeps.map((s) => s.awakeSec).filter(isFiniteNum));

  // Recovery biometrics (raw values vs personal baseline ranges, zero synthetic readiness score)
  const hrvInWindowRows = dailyInWindow.filter((m) => isFiniteNum(m.hrvMs));
  const rhrInWindowRows = dailyInWindow.filter((m) => isFiniteNum(m.restingHeartRateBpm));
  const avgHrvRaw = meanOf(hrvInWindowRows.map((m) => m.hrvMs!));
  const avgRhrRaw = meanOf(rhrInWindowRows.map((m) => m.restingHeartRateBpm!));
  const hrvRange = dailySlice.hrvBaseline!;
  const rhrRange = dailySlice.rhrBaseline!;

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
  const recentPrs: DashboardPersonalRecord[] = prsInWindow.slice(0, 5).map((pr) => ({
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

  // Monthly Attendance Calendar (including unmatched standalone Peloton Activities)
  let attendanceActivities: ReadonlyArray<{ date: string }> = nonDupActivities;
  if (reader.hasAnyPelotonCacheRow()) {
    const pelotonMatch = matchPelotonWorkoutsToDedupSnapshot(
      evaluateDedupSnapshot(db),
      loadPelotonMatchCandidates(db),
    );
    const standaloneDates: Array<{ date: string }> = [];
    for (const standalone of pelotonMatch.standaloneRecords) {
      const date = toUtcDateFromTimestamp(standalone.record.startedAt);
      if (date && date.startsWith(targetMonth)) {
        standaloneDates.push({ date });
      }
    }
    if (standaloneDates.length > 0) {
      attendanceActivities = [...nonDupActivities, ...standaloneDates];
    }
  }
  const attendance = buildAttendanceMonth(targetMonth, nonDupWorkouts, attendanceActivities);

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
        nightsCount: primarySleeps.length,
      },
      recovery: {
        latestHrvMs: dailySlice.latestHrvRow?.hrvMs ?? null,
        avgHrvMs: avgHrvRaw !== null ? roundTo(avgHrvRaw, 1) : null,
        hrvRange,
        latestRhrBpm: dailySlice.latestRhrRow?.restingHeartRateBpm ?? null,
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
