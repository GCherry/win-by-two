import {
  formatDistance,
  formatSleepHours,
  formatVolume,
  formatWeight,
} from '@wb2/core/format';
import type {
  BodyTrendMetricSummary,
  BodyTrendSeriesPoint,
  BodyTrendsQueryData,
  CacheStatusQueryData,
  QueryEnvelope,
  RollupBucket,
  RollupPeriod,
  RollupQueryData,
  TimeRange,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import type { FitnessReadWindow } from '../db/fitness-reader/index.js';
import { evaluateDedupSnapshot } from '../dedup/engine.js';
import {
  DAY_MS,
  normalizePositiveTarget,
  parseTimestampMs,
  resolveQueryWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import {
  loadPelotonMatchCandidates,
  matchPelotonWorkoutsToDedupSnapshot,
} from '../peloton/matching.js';
import {
  buildQueryFreshness,
  readActiveSettingsReadOnly,
  readTableCounts,
  resolveQueryRuntime,
  type QueryExecutionContext,
} from './freshness.js';
import {
  averageOrNull,
  clampLimit,
  compareUtf16,
  maxFinite,
  minFinite,
  roundTo,
  type BodyTrendsQueryParams,
  type CacheStatusQueryParams,
  type RollupQueryParams,
} from './shared.js';

function summarizeTrendMetric(
  values: readonly number[],
  formatFn: (val: number) => string,
  target: number | null,
  decimals = 1,
): BodyTrendMetricSummary {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return {
      sampleCount: 0,
      start: null,
      latest: null,
      delta: null,
      min: null,
      max: null,
      avg: null,
      latestLabel: null,
      target,
      targetLabel: target !== null ? formatFn(target) : null,
    };
  }
  const start = roundTo(finite[0]!, decimals);
  const latest = roundTo(finite[finite.length - 1]!, decimals);
  const delta = roundTo(latest - start, decimals);
  const minVal = minFinite(finite)!;
  const maxVal = maxFinite(finite)!;
  return {
    sampleCount: finite.length,
    start,
    latest,
    delta,
    min: roundTo(minVal, decimals),
    max: roundTo(maxVal, decimals),
    avg: averageOrNull(finite, decimals),
    latestLabel: formatFn(latest),
    target,
    targetLabel: target !== null ? formatFn(target) : null,
  };
}

export function queryBodyTrends(
  db: Wb2Database,
  params?: BodyTrendsQueryParams,
  context?: QueryExecutionContext,
): QueryEnvelope<BodyTrendsQueryData> {
  const { nowDate, reader, settings, unitSystem, freshness } = resolveQueryRuntime(
    db,
    ['google-health'],
    { now: params?.now, units: params?.units, context },
  );
  const limit = clampLimit(params?.limit, 90);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);
  const readWindow: FitnessReadWindow = { kind: 'iso-window', window };

  const bodyRows = reader.readBodyMeasurements(readWindow).inWindow;
  const dailyRows = reader.readDailyMetrics(readWindow).inWindow;

  const weightValues = bodyRows
    .map((b) => b.weightKg)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const bodyFatValues = bodyRows
    .map((b) => b.bodyFatPct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const calorieValues = dailyRows
    .map((d) => d.caloriesKcal)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const byDate = new Map<string, BodyTrendSeriesPoint>();
  for (const b of bodyRows) {
    const prev = byDate.get(b.date) ?? {
      date: b.date,
      weightKg: null,
      weightLabel: null,
      bodyFatPct: null,
      caloriesKcal: null,
    };
    if (b.weightKg !== null && Number.isFinite(b.weightKg)) {
      prev.weightKg = roundTo(b.weightKg, 2);
      prev.weightLabel = formatWeight(b.weightKg, unitSystem);
    }
    if (b.bodyFatPct !== null && Number.isFinite(b.bodyFatPct)) {
      prev.bodyFatPct = roundTo(b.bodyFatPct, 1);
    }
    byDate.set(b.date, prev);
  }
  for (const d of dailyRows) {
    if (d.caloriesKcal === null || !Number.isFinite(d.caloriesKcal)) continue;
    const prev = byDate.get(d.date) ?? {
      date: d.date,
      weightKg: null,
      weightLabel: null,
      bodyFatPct: null,
      caloriesKcal: null,
    };
    prev.caloriesKcal = d.caloriesKcal;
    byDate.set(d.date, prev);
  }

  const series = [...byDate.values()]
    .sort((a, b) => compareUtf16(a.date, b.date))
    .slice(-limit);

  return {
    query: 'body-trends',
    params: {
      range: window.range,
      from: window.from,
      to: window.to,
      units: unitSystem,
      limit,
    },
    freshness,
    data: {
      window,
      weight: summarizeTrendMetric(
        weightValues,
        (kg) => formatWeight(kg, unitSystem),
        normalizePositiveTarget(settings.targets.weightKg),
        2,
      ),
      bodyFatPct: summarizeTrendMetric(
        bodyFatValues,
        (pct) => `${pct.toFixed(1)}%`,
        normalizePositiveTarget(settings.targets.bodyFatPct),
        1,
      ),
      dailyCaloriesKcal: summarizeTrendMetric(
        calorieValues,
        (kcal) => `${Math.round(kcal).toLocaleString('en-US')} kcal`,
        normalizePositiveTarget(settings.targets.dailyCaloriesKcal),
        0,
      ),
      series,
    },
  };
}

function getIsoWeekKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getPeriodKey(dateStr: string, period: RollupPeriod): string {
  return period === 'monthly' ? dateStr.slice(0, 7) : getIsoWeekKey(dateStr);
}

interface MutableRollupAccumulator {
  periodKey: string;
  startDate: string;
  endDate: string;
  workoutsCount: number;
  workoutDurationSec: number;
  workoutVolumeKg: number;
  activitiesCount: number;
  activityDurationSec: number;
  activityDistanceM: number;
  activityCaloriesKcal: number;
  pelotonSessionsCount: number;
  pelotonOutputKjSum: number;
  pelotonHasOutput: boolean;
  steps: number[];
  totalAzm: number;
  sleepSecs: number[];
  rhrs: number[];
  hrvs: number[];
  calories: number[];
  latestWeightAtMs: number | null;
  latestWeightId: string | null;
  latestWeightKg: number | null;
}

export function queryRollup(
  db: Wb2Database,
  params?: RollupQueryParams,
  context?: QueryExecutionContext,
): QueryEnvelope<RollupQueryData> {
  const { nowDate, reader, unitSystem, freshness } = resolveQueryRuntime(
    db,
    ['fitbod', 'google-health'],
    { now: params?.now, units: params?.units, context },
  );
  const period: RollupPeriod = params?.period === 'monthly' ? 'monthly' : 'weekly';
  const includeDuplicates = params?.includeDuplicates ?? false;
  const defaultRange: TimeRange = period === 'monthly' ? '90D' : '30D';
  const limit = clampLimit(params?.limit, 12);
  const window = resolveQueryWindow(params, defaultRange, nowDate);
  const readWindow: FitnessReadWindow = { kind: 'iso-window', window };

  const accMap = new Map<string, MutableRollupAccumulator>();
  const ensureBucket = (dateStr: string): MutableRollupAccumulator => {
    const key = getPeriodKey(dateStr, period);
    const existing = accMap.get(key);
    if (existing) {
      if (dateStr < existing.startDate) existing.startDate = dateStr;
      if (dateStr > existing.endDate) existing.endDate = dateStr;
      return existing;
    }
    const created: MutableRollupAccumulator = {
      periodKey: key,
      startDate: dateStr,
      endDate: dateStr,
      workoutsCount: 0,
      workoutDurationSec: 0,
      workoutVolumeKg: 0,
      activitiesCount: 0,
      activityDurationSec: 0,
      activityDistanceM: 0,
      activityCaloriesKcal: 0,
      pelotonSessionsCount: 0,
      pelotonOutputKjSum: 0,
      pelotonHasOutput: false,
      steps: [],
      totalAzm: 0,
      sleepSecs: [],
      rhrs: [],
      hrvs: [],
      calories: [],
      latestWeightAtMs: null,
      latestWeightId: null,
      latestWeightKg: null,
    };
    accMap.set(key, created);
    return created;
  };

  for (const w of reader.readWorkouts(readWindow, { includeDuplicates })) {
    const b = ensureBucket(w.date);
    b.workoutsCount += 1;
    if (Number.isFinite(w.durationSec)) b.workoutDurationSec += w.durationSec;
    if (Number.isFinite(w.totalVolumeKg)) b.workoutVolumeKg += w.totalVolumeKg;
  }

  for (const a of reader.readActivities(readWindow, { includeDuplicates })) {
    const b = ensureBucket(a.date);
    b.activitiesCount += 1;
    if (Number.isFinite(a.durationSec)) b.activityDurationSec += a.durationSec;
    if (a.distanceM !== null && Number.isFinite(a.distanceM)) b.activityDistanceM += a.distanceM;
    if (a.caloriesKcal !== null && Number.isFinite(a.caloriesKcal)) {
      b.activityCaloriesKcal += a.caloriesKcal;
    }
  }

  if (freshness.peloton?.hasData) {
    const snapshot = evaluateDedupSnapshot(db);
    const pelotonMatch = matchPelotonWorkoutsToDedupSnapshot(
      snapshot,
      loadPelotonMatchCandidates(db),
    );
    const fromMs = window.from !== null ? parseTimestampMs(window.from) : null;
    const toMs = parseTimestampMs(window.to);
    const inWindowMs = (ms: number) =>
      Number.isFinite(ms) && (fromMs === null || ms >= fromMs) && (toMs === null || ms <= toMs);

    for (const [primaryId, summary] of pelotonMatch.enrichmentByPrimaryId.entries()) {
      const primaryRec = snapshot.byId.get(primaryId);
      if (!primaryRec || !inWindowMs(primaryRec.startedAtMs)) continue;
      const date = toUtcDateFromTimestamp(primaryRec.startedAt);
      if (!date) continue;
      const b = ensureBucket(date);
      b.pelotonSessionsCount += 1;
      if (summary.totalOutputKj !== null) {
        b.pelotonOutputKjSum += summary.totalOutputKj;
        b.pelotonHasOutput = true;
      }
    }

    for (const standalone of pelotonMatch.standaloneRecords) {
      if (!inWindowMs(standalone.record.startedAtMs)) continue;
      const date = toUtcDateFromTimestamp(standalone.record.startedAt);
      if (!date) continue;
      const b = ensureBucket(date);
      b.activitiesCount += 1;
      if (Number.isFinite(standalone.record.durationSec)) {
        b.activityDurationSec += standalone.record.durationSec;
      }
      if (standalone.record.distanceM !== null && Number.isFinite(standalone.record.distanceM)) {
        b.activityDistanceM += standalone.record.distanceM;
      }
      if (
        standalone.record.caloriesKcal !== null &&
        Number.isFinite(standalone.record.caloriesKcal)
      ) {
        b.activityCaloriesKcal += standalone.record.caloriesKcal;
      }
      b.pelotonSessionsCount += 1;
      if (standalone.summary.totalOutputKj !== null) {
        b.pelotonOutputKjSum += standalone.summary.totalOutputKj;
        b.pelotonHasOutput = true;
      }
    }
  }

  for (const d of reader.readDailyMetrics(readWindow).inWindow) {
    const b = ensureBucket(d.date);
    if (d.steps !== null && Number.isFinite(d.steps)) b.steps.push(d.steps);
    if (d.activeZoneMinutes !== null && Number.isFinite(d.activeZoneMinutes)) {
      b.totalAzm += d.activeZoneMinutes;
    }
    if (d.restingHeartRateBpm !== null && Number.isFinite(d.restingHeartRateBpm)) {
      b.rhrs.push(d.restingHeartRateBpm);
    }
    if (d.hrvMs !== null && Number.isFinite(d.hrvMs)) b.hrvs.push(d.hrvMs);
    if (d.caloriesKcal !== null && Number.isFinite(d.caloriesKcal)) b.calories.push(d.caloriesKcal);
  }

  for (const s of reader.readSleepSessions(readWindow).primarySessions) {
    const b = ensureBucket(s.date);
    if (Number.isFinite(s.durationSec)) b.sleepSecs.push(s.durationSec);
  }

  for (const m of reader.readBodyMeasurements(readWindow).inWindow) {
    if (m.weightKg === null || !Number.isFinite(m.weightKg)) {
      continue;
    }
    const measuredAtMs = parseTimestampMs(m.measuredAt);
    if (measuredAtMs === null) continue;
    const b = ensureBucket(m.date);
    const isNewer =
      b.latestWeightAtMs === null ||
      measuredAtMs > b.latestWeightAtMs ||
      (measuredAtMs === b.latestWeightAtMs && compareUtf16(m.id, b.latestWeightId ?? '') > 0);
    if (isNewer) {
      b.latestWeightAtMs = measuredAtMs;
      b.latestWeightId = m.id;
      b.latestWeightKg = m.weightKg;
    }
  }

  const buckets: RollupBucket[] = [...accMap.values()]
    .sort((a, b) => compareUtf16(b.periodKey, a.periodKey))
    .slice(0, limit)
    .map((b) => {
      const avgSleepSec =
        b.sleepSecs.length > 0
          ? Math.round(b.sleepSecs.reduce((sum, v) => sum + v, 0) / b.sleepSecs.length)
          : null;
      const workoutVolumeKg = roundTo(b.workoutVolumeKg, 2);
      const activityDistanceM = roundTo(b.activityDistanceM, 1);
      const latestWeightKg = b.latestWeightKg !== null ? roundTo(b.latestWeightKg, 2) : null;
      return {
        periodKey: b.periodKey,
        startDate: b.startDate,
        endDate: b.endDate,
        workoutsCount: b.workoutsCount,
        workoutDurationSec: b.workoutDurationSec,
        workoutVolumeKg,
        workoutVolumeLabel: formatVolume(workoutVolumeKg, unitSystem),
        activitiesCount: b.activitiesCount,
        activityDurationSec: b.activityDurationSec,
        activityDistanceM,
        activityDistanceLabel: formatDistance(activityDistanceM, unitSystem),
        activityCaloriesKcal: b.activityCaloriesKcal,
        ...(b.pelotonSessionsCount > 0
          ? {
              pelotonSessionsCount: b.pelotonSessionsCount,
              pelotonOutputKj: b.pelotonHasOutput ? roundTo(b.pelotonOutputKjSum, 1) : null,
            }
          : {}),
        avgDailySteps: averageOrNull(b.steps, 0),
        totalAzm: b.totalAzm,
        avgSleepSec,
        avgSleepLabel: avgSleepSec !== null ? formatSleepHours(avgSleepSec) : null,
        avgRhrBpm: averageOrNull(b.rhrs, 1),
        avgHrvMs: averageOrNull(b.hrvs, 1),
        avgCaloriesKcal: averageOrNull(b.calories, 0),
        latestWeightKg,
        latestWeightLabel: latestWeightKg !== null ? formatWeight(latestWeightKg, unitSystem) : null,
      };
    });

  return {
    query: 'rollup',
    params: {
      period,
      range: window.range,
      from: window.from,
      to: window.to,
      units: unitSystem,
      includeDuplicates,
      limit,
    },
    freshness,
    data: {
      period,
      window,
      buckets,
    },
  };
}

export function queryCacheStatus(
  db: Wb2Database,
  params?: CacheStatusQueryParams,
  context?: QueryExecutionContext,
): QueryEnvelope<CacheStatusQueryData> {
  const nowDate = params?.now ?? context?.now ?? new Date();
  const nowMs = nowDate.getTime();
  const settings = context?.settings ?? readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const tableCounts = readTableCounts(db);
  const freshness = buildQueryFreshness(db, ['fitbod', 'google-health'], {
    unitSystem,
    nowMs,
    settings,
    statuses: context && context.nowMs === nowMs ? context.statuses : undefined,
    tableCounts,
    reader: context?.reader,
    context,
  });

  return {
    query: 'status',
    params: { units: unitSystem },
    freshness,
    data: {
      unitSystem,
      defaultTimeRange: settings.timeRange,
      targets: settings.targets,
      tableCounts,
    },
  };
}
