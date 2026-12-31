import { BASELINE_LOOKBACK_DAYS } from '@wb2/core/domain';
import {
  formatDistance,
  formatDuration,
  formatSleepHours,
  formatVolume,
} from '@wb2/core/format';
import type {
  ActivityBalanceQueryData,
  BiometricBaselineRange,
  QueryEnvelope,
  RecoveryDailyEntry,
  RecoveryMetricRange,
  RecoveryQueryData,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import type { FitnessReadWindow } from '../db/fitness-reader/index.js';
import { evaluateDedupSnapshot } from '../dedup/engine.js';
import {
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
  clampLookbackDays,
  normalizePositiveTarget,
  parseTimestampMs,
  resolveQueryWindow,
} from '../domain/window.js';
import {
  loadPelotonMatchCandidates,
  matchPelotonWorkoutsToDedupSnapshot,
} from '../peloton/matching.js';
import { buildUnifiedFeedItems, compareRecordsNewestFirst } from '../workouts/feed.js';
import { resolveQueryRuntime, type QueryExecutionContext } from './freshness.js';
import {
  averageOrNull,
  clampLimit,
  compareUtf16,
  maxFinite,
  minFinite,
  roundTo,
  type ActivityBalanceQueryParams,
  type RecoveryQueryParams,
} from './shared.js';

function buildBaselineMetric(
  windowValues: readonly number[],
  latestValue: number | null,
  baseline: BiometricBaselineRange,
): RecoveryMetricRange {
  const avg = averageOrNull(windowValues, 1);
  const rawMin = minFinite(windowValues);
  const rawMax = maxFinite(windowValues);
  return {
    latest: latestValue !== null ? roundTo(latestValue, 1) : null,
    avg,
    min: rawMin !== null ? roundTo(rawMin, 1) : null,
    max: rawMax !== null ? roundTo(rawMax, 1) : null,
    baseline,
  };
}

export function queryRecovery(
  db: Wb2Database,
  params?: RecoveryQueryParams,
  context?: QueryExecutionContext,
): QueryEnvelope<RecoveryQueryData> {
  const { nowDate, reader, settings, unitSystem, freshness } = resolveQueryRuntime(
    db,
    ['google-health'],
    { now: params?.now, units: params?.units, context },
  );
  const baselineDays = clampLookbackDays(
    params?.baselineDays,
    BASELINE_LOOKBACK_DAYS,
    BASELINE_LOOKBACK_MIN_DAYS,
    BASELINE_LOOKBACK_MAX_DAYS,
  );
  const limit = clampLimit(params?.limit, 30);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);
  const readWindow: FitnessReadWindow = { kind: 'iso-window', window };

  const dailySlice = reader.readDailyMetrics(readWindow, { baselineDays });
  const windowDaily = dailySlice.inWindow;
  const windowHrv = windowDaily
    .map((d) => d.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const windowRhr = windowDaily
    .map((d) => d.restingHeartRateBpm)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  // Primary longest sleep session per UTC wake date (matches Dashboard, Export, Biometrics, Rollup)
  const sleepSlice = reader.readSleepSessions(readWindow);
  const primarySleeps = sleepSlice.primarySessions;
  const sleepDurations = primarySleeps
    .map((s) => s.durationSec)
    .filter((v) => Number.isFinite(v));
  const sleepEfficiencies = primarySleeps
    .map((s) => s.efficiency)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgSleepSec =
    sleepDurations.length > 0
      ? Math.round(sleepDurations.reduce((a, b) => a + b, 0) / sleepDurations.length)
      : null;

  const targetSec = normalizePositiveTarget(settings.targets.sleepSec);
  const targetDeltaSec =
    avgSleepSec !== null && targetSec !== null ? avgSleepSec - targetSec : null;

  const dailyByDate = new Map(windowDaily.map((d) => [d.date, d]));
  const allDates = new Set<string>([...dailyByDate.keys(), ...sleepSlice.primaryByDate.keys()]);
  const daily: RecoveryDailyEntry[] = [...allDates]
    .sort((a, b) => compareUtf16(b, a))
    .slice(0, limit)
    .map((date) => {
      const m = dailyByDate.get(date);
      const sl = sleepSlice.primaryByDate.get(date);
      const hrvMs =
        m?.hrvMs !== null && m?.hrvMs !== undefined && Number.isFinite(m.hrvMs) ? m.hrvMs : null;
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
        nightsCount: primarySleeps.length,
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
        dailySlice.latestHrvRow?.hrvMs ?? null,
        dailySlice.hrvBaseline!,
      ),
      rhr: buildBaselineMetric(
        windowRhr,
        dailySlice.latestRhrRow?.restingHeartRateBpm ?? null,
        dailySlice.rhrBaseline!,
      ),
      daily,
    },
  };
}

export function queryActivityBalance(
  db: Wb2Database,
  params?: ActivityBalanceQueryParams,
  context?: QueryExecutionContext,
): QueryEnvelope<ActivityBalanceQueryData> {
  const { nowDate, reader, settings, unitSystem, freshness } = resolveQueryRuntime(
    db,
    ['fitbod', 'google-health'],
    { now: params?.now, units: params?.units, context },
  );
  const includeDuplicates = params?.includeDuplicates ?? false;
  const limit = clampLimit(params?.limit, 25);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);

  const snapshot = evaluateDedupSnapshot(db);
  const pelotonMatch = matchPelotonWorkoutsToDedupSnapshot(
    snapshot,
    freshness.peloton?.hasData ? loadPelotonMatchCandidates(db) : [],
  );
  const standaloneById = new Map(pelotonMatch.standaloneRecords.map((s) => [s.record.id, s]));
  const combinedRecords = [
    ...snapshot.records,
    ...pelotonMatch.standaloneRecords.map((s) => s.record),
  ];

  const fromMs = window.from !== null ? parseTimestampMs(window.from) : null;
  const toMs = parseTimestampMs(window.to);
  const filtered = combinedRecords.filter((rec) => {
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

  const seenPelotonIds = new Set<string>();
  let pelotonEnrichedCount = 0;
  let pelotonStandaloneCount = 0;
  let pelotonOutputSum = 0;
  let pelotonHasOutput = false;
  for (const rec of visibleRecords) {
    const standalone = standaloneById.get(rec.id);
    if (standalone) {
      if (!seenPelotonIds.has(standalone.summary.pelotonWorkoutId)) {
        seenPelotonIds.add(standalone.summary.pelotonWorkoutId);
        pelotonStandaloneCount += 1;
        if (standalone.summary.totalOutputKj !== null) {
          pelotonOutputSum += standalone.summary.totalOutputKj;
          pelotonHasOutput = true;
        }
      }
      continue;
    }
    const summary = pelotonMatch.enrichmentByPrimaryId.get(rec.id);
    if (summary && !seenPelotonIds.has(summary.pelotonWorkoutId)) {
      seenPelotonIds.add(summary.pelotonWorkoutId);
      pelotonEnrichedCount += 1;
      if (summary.totalOutputKj !== null) {
        pelotonOutputSum += summary.totalOutputKj;
        pelotonHasOutput = true;
      }
    }
  }

  const fitbodDurationSec = fitbodItems.reduce(
    (sum, i) => sum + (Number.isFinite(i.durationSec) ? i.durationSec : 0),
    0,
  );
  const fitbodVolumeKg = roundTo(
    fitbodItems.reduce(
      (sum, i) =>
        sum + (i.totalVolumeKg !== null && Number.isFinite(i.totalVolumeKg) ? i.totalVolumeKg : 0),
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
    (sum, i) =>
      sum + (i.caloriesKcal !== null && Number.isFinite(i.caloriesKcal) ? i.caloriesKcal : 0),
    0,
  );

  const dailyRows = reader.readDailyMetrics({ kind: 'iso-window', window }).inWindow;

  const stepValues = dailyRows
    .map((d) => d.steps)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const totalSteps = stepValues.reduce((sum, v) => sum + v, 0);
  const avgDailySteps = stepValues.length > 0 ? Math.round(totalSteps / stepValues.length) : null;

  const azmValues = dailyRows
    .map((d) => d.activeZoneMinutes)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const totalAzm = azmValues.reduce((sum, v) => sum + v, 0);
  const avgDailyAzm = azmValues.length > 0 ? roundTo(totalAzm / azmValues.length, 1) : null;

  const recentItems = buildUnifiedFeedItems(
    snapshot,
    visibleRecords.slice(0, limit),
    db,
    pelotonMatch,
  );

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
      ...(pelotonEnrichedCount > 0 || pelotonStandaloneCount > 0
        ? {
            pelotonEnrichedCount,
            pelotonStandaloneCount,
            pelotonTotalOutputKj: pelotonHasOutput ? roundTo(pelotonOutputSum, 1) : null,
          }
        : {}),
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
