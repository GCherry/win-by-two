import { and, gte, lt, lte, type SQL } from 'drizzle-orm';
import { BASELINE_LOOKBACK_DAYS } from '@wb2/core/domain';
import {
  formatDistance,
  formatDuration,
  formatSleepHours,
  formatVolume,
} from '@wb2/core/format';
import type {
  ActivityBalanceQueryData,
  QueryEnvelope,
  RecoveryDailyEntry,
  RecoveryMetricRange,
  RecoveryQueryData,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { dailyHealthMetrics, sleepSessions } from '../db/schema.js';
import { queryUnifiedFeed } from '../dedup/engine.js';
import { computeBiometricBaseline, type BiometricRawKey } from '../domain/biometric-baseline.js';
import {
  clampLookbackDays,
  inDateWindow,
  inIsoWindow,
  normalizePositiveTarget,
  parseDatePrefix,
  resolveQueryWindow,
  resolveTrailingUtcDateWindow,
} from '../domain/window.js';
import { buildQueryFreshness, readActiveSettingsReadOnly } from './freshness.js';
import {
  averageOrNull,
  clampLimit,
  compareUtf16,
  getWindowSqlBounds,
  roundTo,
  type ActivityBalanceQueryParams,
  type RecoveryQueryParams,
} from './shared.js';

function buildBaselineMetric(
  windowValues: readonly number[],
  baselineValues: readonly number[],
  latestRow: { value: number; rawJson: string } | null,
  rawKey: BiometricRawKey,
  baselineDays: number,
): RecoveryMetricRange {
  const avg = averageOrNull(windowValues, 1);
  const min = windowValues.length > 0 ? roundTo(Math.min(...windowValues), 1) : null;
  const max = windowValues.length > 0 ? roundTo(Math.max(...windowValues), 1) : null;
  const latestValue = latestRow?.value ?? null;

  const baseline = computeBiometricBaseline({
    latestValue,
    latestRawJson: latestRow?.rawJson,
    rawKey,
    trailingSamples: baselineValues,
    lookbackDays: baselineDays,
  });

  return {
    latest: latestValue !== null ? roundTo(latestValue, 1) : null,
    avg,
    min,
    max,
    baseline,
  };
}

export function queryRecovery(
  db: Wb2Database,
  params?: RecoveryQueryParams,
): QueryEnvelope<RecoveryQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const baselineDays = clampLookbackDays(params?.baselineDays, BASELINE_LOOKBACK_DAYS, 7, 365);
  const limit = clampLimit(params?.limit, 30);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['google-health'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const toDate = window.to.slice(0, 10);
  const baselineSpan = resolveTrailingUtcDateWindow(toDate, baselineDays);
  const dailyConds: SQL[] = [lte(dailyHealthMetrics.date, toDate)];
  if (window.from !== null) {
    const windowFromDate = window.from.slice(0, 10);
    const earliestNeeded =
      windowFromDate < baselineSpan.startDate ? windowFromDate : baselineSpan.startDate;
    dailyConds.push(gte(dailyHealthMetrics.date, earliestNeeded));
  }

  const allDaily = db
    .select()
    .from(dailyHealthMetrics)
    .where(and(...dailyConds))
    .all()
    .sort((a, b) => compareUtf16(a.date, b.date));

  const windowDaily = allDaily.filter((d) => inDateWindow(d.date, window));
  const baselineDaily = allDaily.filter(
    (d) => d.date >= baselineSpan.startDate && d.date <= baselineSpan.endDate,
  );

  const windowHrvRows = windowDaily.filter(
    (d) => d.hrvMs !== null && Number.isFinite(d.hrvMs),
  );
  const windowHrv = windowHrvRows.map((d) => d.hrvMs!);
  const baselineHrv = baselineDaily
    .map((d) => d.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const latestHrvRow =
    windowHrvRows.length > 0
      ? { value: windowHrvRows[windowHrvRows.length - 1]!.hrvMs!, rawJson: windowHrvRows[windowHrvRows.length - 1]!.rawJson }
      : null;

  const windowRhrRows = windowDaily.filter(
    (d) => d.restingHeartRateBpm !== null && Number.isFinite(d.restingHeartRateBpm),
  );
  const windowRhr = windowRhrRows.map((d) => d.restingHeartRateBpm!);
  const baselineRhr = baselineDaily
    .map((d) => d.restingHeartRateBpm)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const latestRhrRow =
    windowRhrRows.length > 0
      ? {
          value: windowRhrRows[windowRhrRows.length - 1]!.restingHeartRateBpm!,
          rawJson: windowRhrRows[windowRhrRows.length - 1]!.rawJson,
        }
      : null;

  const sleepBounds = getWindowSqlBounds(window);
  const sleepConds: SQL[] = [lt(sleepSessions.endedAt, sleepBounds.upperBoundExclusive)];
  if (sleepBounds.lowerBound !== null) {
    sleepConds.push(gte(sleepSessions.endedAt, sleepBounds.lowerBound));
  }
  const sleepRows = db
    .select()
    .from(sleepSessions)
    .where(and(...sleepConds))
    .all()
    .filter((s) => inIsoWindow(s.endedAt, window))
    .sort((a, b) => compareUtf16(a.endedAt, b.endedAt) || compareUtf16(a.id, b.id));

  const sleepDurations = sleepRows.map((s) => s.durationSec);
  const sleepEfficiencies = sleepRows
    .map((s) => s.efficiency)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgSleepSec =
    sleepDurations.length > 0
      ? Math.round(sleepDurations.reduce((a, b) => a + b, 0) / sleepDurations.length)
      : null;

  const targetSec = normalizePositiveTarget(settings.targets.sleepSec);
  const targetDeltaSec =
    avgSleepSec !== null && targetSec !== null ? avgSleepSec - targetSec : null;

  const sleepByDate = new Map<string, { durationSec: number; efficiency: number | null }>();
  for (const s of sleepRows) {
    const date = parseDatePrefix(s.endedAt);
    if (!date) continue;
    const prev = sleepByDate.get(date);
    if (!prev || s.durationSec > prev.durationSec) {
      sleepByDate.set(date, { durationSec: s.durationSec, efficiency: s.efficiency });
    }
  }

  const dailyByDate = new Map(windowDaily.map((d) => [d.date, d]));
  const allDates = new Set<string>([...dailyByDate.keys(), ...sleepByDate.keys()]);
  const daily: RecoveryDailyEntry[] = [...allDates]
    .sort((a, b) => compareUtf16(b, a))
    .slice(0, limit)
    .map((date) => {
      const m = dailyByDate.get(date);
      const sl = sleepByDate.get(date);
      return {
        date,
        hrvMs: m?.hrvMs ?? null,
        restingHeartRateBpm: m?.restingHeartRateBpm ?? null,
        sleepDurationSec: sl?.durationSec ?? null,
        sleepDurationLabel: sl ? formatSleepHours(sl.durationSec) : null,
        sleepEfficiencyPct:
          sl?.efficiency !== null && sl?.efficiency !== undefined ? roundTo(sl.efficiency, 1) : null,
      };
    });

  return {
    query: 'recovery',
    params: {
      range: window.range,
      from: window.from,
      to: window.to,
      baselineDays,
      units: unitSystem,
      limit,
    },
    freshness,
    data: {
      window,
      baselineDays,
      sleep: {
        nightsCount: sleepRows.length,
        avgDurationSec: avgSleepSec,
        avgDurationLabel: avgSleepSec !== null ? formatSleepHours(avgSleepSec) : null,
        minDurationSec: sleepDurations.length > 0 ? Math.min(...sleepDurations) : null,
        maxDurationSec: sleepDurations.length > 0 ? Math.max(...sleepDurations) : null,
        avgEfficiencyPct: averageOrNull(sleepEfficiencies, 1),
        targetSec,
        targetLabel: targetSec !== null ? formatSleepHours(targetSec) : null,
        targetDeltaSec,
      },
      hrv: buildBaselineMetric(
        windowHrv,
        baselineHrv,
        latestHrvRow,
        'daily-heart-rate-variability',
        baselineDays,
      ),
      rhr: buildBaselineMetric(
        windowRhr,
        baselineRhr,
        latestRhrRow,
        'daily-resting-heart-rate',
        baselineDays,
      ),
      daily,
    },
  };
}

export function queryActivityBalance(
  db: Wb2Database,
  params?: ActivityBalanceQueryParams,
): QueryEnvelope<ActivityBalanceQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const includeDuplicates = params?.includeDuplicates ?? false;
  const limit = clampLimit(params?.limit, 25);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['fitbod', 'google-health'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const feed = queryUnifiedFeed(db, {
    from: window.from ?? undefined,
    to: window.to,
    includeDuplicates,
    limit: 1000,
  });

  const fitbodItems = feed.items.filter((i) => i.source === 'fitbod');
  const googleItems = feed.items.filter((i) => i.source === 'google-health');

  const fitbodDurationSec = fitbodItems.reduce((sum, i) => sum + i.durationSec, 0);
  const fitbodVolumeKg = roundTo(
    fitbodItems.reduce((sum, i) => sum + (i.totalVolumeKg ?? 0), 0),
    2,
  );
  const googleDurationSec = googleItems.reduce((sum, i) => sum + i.durationSec, 0);
  const googleDistanceM = roundTo(
    googleItems.reduce((sum, i) => sum + (i.distanceM ?? 0), 0),
    1,
  );
  const googleCaloriesKcal = googleItems.reduce((sum, i) => sum + (i.caloriesKcal ?? 0), 0);

  const dailyConds: SQL[] = [lte(dailyHealthMetrics.date, window.to.slice(0, 10))];
  if (window.from !== null) {
    dailyConds.push(gte(dailyHealthMetrics.date, window.from.slice(0, 10)));
  }
  const dailyRows = db
    .select()
    .from(dailyHealthMetrics)
    .where(and(...dailyConds))
    .all()
    .filter((d) => inDateWindow(d.date, window));

  const stepValues = dailyRows
    .map((d) => d.steps)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const totalSteps = stepValues.reduce((sum, v) => sum + v, 0);
  const avgDailySteps =
    stepValues.length > 0 ? Math.round(totalSteps / stepValues.length) : null;

  const azmValues = dailyRows
    .map((d) => d.activeZoneMinutes)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const totalAzm = azmValues.reduce((sum, v) => sum + v, 0);
  const avgDailyAzm = azmValues.length > 0 ? roundTo(totalAzm / azmValues.length, 1) : null;

  return {
    query: 'activity-balance',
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
      fitbodWorkoutsCount: fitbodItems.length,
      fitbodDurationSec,
      fitbodDurationLabel: formatDuration(fitbodDurationSec),
      fitbodVolumeKg,
      fitbodVolumeLabel: formatVolume(fitbodVolumeKg, unitSystem),
      googleActivitiesCount: googleItems.length,
      googleDurationSec,
      googleDurationLabel: formatDuration(googleDurationSec),
      googleDistanceM,
      googleDistanceLabel: formatDistance(googleDistanceM, unitSystem),
      googleCaloriesKcal,
      dedup: {
        totalRaw: feed.counts.totalRaw,
        totalDeduplicated: feed.counts.totalDeduplicated,
        hiddenDuplicates: feed.counts.hiddenDuplicates,
      },
      dailyActivity: {
        daysCount: dailyRows.length,
        avgDailySteps,
        totalSteps,
        stepsTargetDaily: normalizePositiveTarget(settings.targets.dailySteps),
        totalAzm,
        avgDailyAzm,
        azmTargetWeekly: normalizePositiveTarget(settings.targets.weeklyAzm),
      },
      recentItems: feed.items.slice(0, limit),
    },
  };
}
