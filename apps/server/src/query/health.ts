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
import { evaluateDedupSnapshot } from '../dedup/engine.js';
import { computeBiometricBaseline, type ExplicitPersonalRange } from '../domain/biometric-baseline.js';
import { isPreferredSleepSession } from '../domain/sleep.js';
import {
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
  clampLookbackDays,
  compareTimestampsAsc,
  inDateWindow,
  inIsoWindow,
  normalizePositiveTarget,
  parseTimestampMs,
  resolveQueryWindow,
  resolveTrailingUtcDateWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import { extractGooglePersonalRange } from '../google/parsers.js';
import { buildUnifiedFeedItems, compareRecordsNewestFirst } from '../workouts/feed.js';
import { buildQueryFreshness, readActiveSettingsReadOnly } from './freshness.js';
import {
  averageOrNull,
  clampLimit,
  compareUtf16,
  getWindowSqlBounds,
  maxFinite,
  minFinite,
  roundTo,
  type ActivityBalanceQueryParams,
  type RecoveryQueryParams,
} from './shared.js';

function buildBaselineMetric(
  windowValues: readonly number[],
  baselineValues: readonly number[],
  latestValue: number | null,
  explicitRange: ExplicitPersonalRange | null,
  baselineDays: number,
): RecoveryMetricRange {
  const avg = averageOrNull(windowValues, 1);
  const rawMin = minFinite(windowValues);
  const rawMax = maxFinite(windowValues);
  const min = rawMin !== null ? roundTo(rawMin, 1) : null;
  const max = rawMax !== null ? roundTo(rawMax, 1) : null;

  const baseline = computeBiometricBaseline({
    latestValue,
    explicitRange,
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
  const baselineDays = clampLookbackDays(
    params?.baselineDays,
    BASELINE_LOOKBACK_DAYS,
    BASELINE_LOOKBACK_MIN_DAYS,
    BASELINE_LOOKBACK_MAX_DAYS,
  );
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
    .sort((a, b) => compareTimestampsAsc(a.endedAt, b.endedAt) || compareUtf16(a.id, b.id));

  const sleepDurations = sleepRows
    .map((s) => s.durationSec)
    .filter((v) => Number.isFinite(v));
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

  const sleepByDate = new Map<string, typeof sleepSessions.$inferSelect>();
  for (const s of sleepRows) {
    const date = toUtcDateFromTimestamp(s.endedAt);
    if (!date) continue;
    if (isPreferredSleepSession(s, sleepByDate.get(date))) {
      sleepByDate.set(date, s);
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
      const hrvMs = m?.hrvMs !== null && m?.hrvMs !== undefined && Number.isFinite(m.hrvMs) ? m.hrvMs : null;
      const restingHeartRateBpm =
        m?.restingHeartRateBpm !== null &&
        m?.restingHeartRateBpm !== undefined &&
        Number.isFinite(m.restingHeartRateBpm)
          ? m.restingHeartRateBpm
          : null;
      const sleepDurationSec = sl && Number.isFinite(sl.durationSec) ? sl.durationSec : null;
      const sleepEfficiencyPct =
        sl?.efficiency !== null && sl?.efficiency !== undefined && Number.isFinite(sl.efficiency)
          ? roundTo(sl.efficiency, 1)
          : null;
      return {
        date,
        hrvMs,
        restingHeartRateBpm,
        sleepDurationSec,
        sleepDurationLabel: sleepDurationSec !== null ? formatSleepHours(sleepDurationSec) : null,
        sleepEfficiencyPct,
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
        minDurationSec: minFinite(sleepDurations),
        maxDurationSec: maxFinite(sleepDurations),
        avgEfficiencyPct: averageOrNull(sleepEfficiencies, 1),
        targetSec,
        targetLabel: targetSec !== null ? formatSleepHours(targetSec) : null,
        targetDeltaSec,
      },
      hrv: buildBaselineMetric(
        windowHrv,
        baselineHrv,
        latestHrvRow?.value ?? null,
        extractGooglePersonalRange(latestHrvRow?.rawJson, 'daily-heart-rate-variability'),
        baselineDays,
      ),
      rhr: buildBaselineMetric(
        windowRhr,
        baselineRhr,
        latestRhrRow?.value ?? null,
        extractGooglePersonalRange(latestRhrRow?.rawJson, 'daily-resting-heart-rate'),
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

  const snapshot = evaluateDedupSnapshot(db);
  const fromMs = window.from !== null ? parseTimestampMs(window.from) : null;
  const toMs = parseTimestampMs(window.to);
  const filtered = snapshot.records.filter((rec) => {
    if (!Number.isFinite(rec.startedAtMs)) {
      return false;
    }
    if (fromMs !== null && rec.startedAtMs < fromMs) {
      return false;
    }
    if (toMs !== null && rec.startedAtMs > toMs) {
      return false;
    }
    return true;
  });

  const totalRaw = filtered.length;
  const deduplicated = filtered.filter((rec) => {
    const state = snapshot.computed.assignments.get(rec.id);
    return !(state?.isDuplicate ?? false);
  });
  const totalDeduplicated = deduplicated.length;
  const hiddenDuplicates = totalRaw - totalDeduplicated;
  const visibleRecords = (includeDuplicates ? filtered : deduplicated).sort(
    compareRecordsNewestFirst,
  );

  const fitbodItems = visibleRecords.filter((i) => i.source === 'fitbod');
  const googleItems = visibleRecords.filter((i) => i.source === 'google-health');

  const fitbodDurationSec = fitbodItems.reduce(
    (sum, i) => sum + (Number.isFinite(i.durationSec) ? i.durationSec : 0),
    0,
  );
  const fitbodVolumeKg = roundTo(
    fitbodItems.reduce(
      (sum, i) => sum + (i.totalVolumeKg !== null && Number.isFinite(i.totalVolumeKg) ? i.totalVolumeKg : 0),
      0,
    ),
    2,
  );
  const googleDurationSec = googleItems.reduce(
    (sum, i) => sum + (Number.isFinite(i.durationSec) ? i.durationSec : 0),
    0,
  );
  const googleDistanceM = roundTo(
    googleItems.reduce(
      (sum, i) => sum + (i.distanceM !== null && Number.isFinite(i.distanceM) ? i.distanceM : 0),
      0,
    ),
    1,
  );
  const googleCaloriesKcal = googleItems.reduce(
    (sum, i) => sum + (i.caloriesKcal !== null && Number.isFinite(i.caloriesKcal) ? i.caloriesKcal : 0),
    0,
  );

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

  const recentItems = buildUnifiedFeedItems(snapshot, visibleRecords.slice(0, limit), db);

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
        totalRaw,
        totalDeduplicated,
        hiddenDuplicates,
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
      recentItems,
    },
  };
}
