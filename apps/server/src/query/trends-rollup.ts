import { and, eq, gte, lt, lte, type SQL } from 'drizzle-orm';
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
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  sleepSessions,
  workouts,
} from '../db/schema.js';
import {
  compareTimestampsAsc,
  DAY_MS,
  inDateWindow,
  inIsoWindow,
  normalizePositiveTarget,
  parseTimestampMs,
  resolveQueryWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import {
  buildQueryFreshness,
  readActiveSettingsReadOnly,
  readTableCounts,
} from './freshness.js';
import {
  averageOrNull,
  clampLimit,
  compareUtf16,
  getWindowSqlBounds,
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
): QueryEnvelope<BodyTrendsQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const limit = clampLimit(params?.limit, 90);
  const window = resolveQueryWindow(params, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['google-health'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const bounds = getWindowSqlBounds(window);
  const bodyConds: SQL[] = [lt(bodyMeasurements.measuredAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) {
    bodyConds.push(gte(bodyMeasurements.measuredAt, bounds.lowerBound));
  }
  const bodyRows = db
    .select()
    .from(bodyMeasurements)
    .where(and(...bodyConds))
    .all()
    .filter((b) => inIsoWindow(b.measuredAt, window))
    .sort((a, b) => compareTimestampsAsc(a.measuredAt, b.measuredAt) || compareUtf16(a.id, b.id));

  const dailyConds: SQL[] = [lte(dailyHealthMetrics.date, window.to.slice(0, 10))];
  if (window.from !== null) {
    dailyConds.push(gte(dailyHealthMetrics.date, window.from.slice(0, 10)));
  }
  const dailyRows = db
    .select()
    .from(dailyHealthMetrics)
    .where(and(...dailyConds))
    .all()
    .filter((d) => inDateWindow(d.date, window))
    .sort((a, b) => compareUtf16(a.date, b.date));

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
    const date = toUtcDateFromTimestamp(b.measuredAt);
    if (!date) continue;
    const prev = byDate.get(date) ?? {
      date,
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
    byDate.set(date, prev);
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
): QueryEnvelope<RollupQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const period: RollupPeriod = params?.period === 'monthly' ? 'monthly' : 'weekly';
  const includeDuplicates = params?.includeDuplicates ?? false;
  const defaultRange: TimeRange = period === 'monthly' ? '90D' : '30D';
  const limit = clampLimit(params?.limit, 12);
  const window = resolveQueryWindow(params, defaultRange, nowDate);
  const freshness = buildQueryFreshness(db, ['fitbod', 'google-health'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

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

  const bounds = getWindowSqlBounds(window);

  const workoutConds: SQL[] = [lt(workouts.startedAt, bounds.upperBoundExclusive)];
  if (!includeDuplicates) workoutConds.push(eq(workouts.isDuplicate, false));
  if (bounds.lowerBound !== null) workoutConds.push(gte(workouts.startedAt, bounds.lowerBound));
  for (const w of db.select().from(workouts).where(and(...workoutConds)).all()) {
    if (!inIsoWindow(w.startedAt, window)) continue;
    const date = toUtcDateFromTimestamp(w.startedAt);
    if (!date) continue;
    const b = ensureBucket(date);
    b.workoutsCount += 1;
    if (Number.isFinite(w.durationSec)) b.workoutDurationSec += w.durationSec;
    if (Number.isFinite(w.totalVolumeKg)) b.workoutVolumeKg += w.totalVolumeKg;
  }

  const activityConds: SQL[] = [lt(activities.startedAt, bounds.upperBoundExclusive)];
  if (!includeDuplicates) activityConds.push(eq(activities.isDuplicate, false));
  if (bounds.lowerBound !== null) activityConds.push(gte(activities.startedAt, bounds.lowerBound));
  for (const a of db.select().from(activities).where(and(...activityConds)).all()) {
    if (!inIsoWindow(a.startedAt, window)) continue;
    const date = toUtcDateFromTimestamp(a.startedAt);
    if (!date) continue;
    const b = ensureBucket(date);
    b.activitiesCount += 1;
    if (Number.isFinite(a.durationSec)) b.activityDurationSec += a.durationSec;
    if (a.distanceM !== null && Number.isFinite(a.distanceM)) b.activityDistanceM += a.distanceM;
    if (a.caloriesKcal !== null && Number.isFinite(a.caloriesKcal)) {
      b.activityCaloriesKcal += a.caloriesKcal;
    }
  }

  const dailyConds: SQL[] = [lte(dailyHealthMetrics.date, window.to.slice(0, 10))];
  if (window.from !== null) dailyConds.push(gte(dailyHealthMetrics.date, window.from.slice(0, 10)));
  for (const d of db.select().from(dailyHealthMetrics).where(and(...dailyConds)).all()) {
    if (!inDateWindow(d.date, window)) continue;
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

  const sleepConds: SQL[] = [lt(sleepSessions.endedAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) sleepConds.push(gte(sleepSessions.endedAt, bounds.lowerBound));
  for (const s of db.select().from(sleepSessions).where(and(...sleepConds)).all()) {
    if (!inIsoWindow(s.endedAt, window)) continue;
    const date = toUtcDateFromTimestamp(s.endedAt);
    if (!date) continue;
    const b = ensureBucket(date);
    if (Number.isFinite(s.durationSec)) b.sleepSecs.push(s.durationSec);
  }

  const bodyConds: SQL[] = [lt(bodyMeasurements.measuredAt, bounds.upperBoundExclusive)];
  if (bounds.lowerBound !== null) bodyConds.push(gte(bodyMeasurements.measuredAt, bounds.lowerBound));
  for (const m of db.select().from(bodyMeasurements).where(and(...bodyConds)).all()) {
    if (!inIsoWindow(m.measuredAt, window) || m.weightKg === null || !Number.isFinite(m.weightKg)) {
      continue;
    }
    const measuredAtMs = parseTimestampMs(m.measuredAt);
    if (measuredAtMs === null) continue;
    const date = toUtcDateFromTimestamp(m.measuredAt);
    if (!date) continue;
    const b = ensureBucket(date);
    const isNewer =
      b.latestWeightAtMs === null ||
      measuredAtMs > b.latestWeightAtMs ||
      (measuredAtMs === b.latestWeightAtMs &&
        compareUtf16(m.id, b.latestWeightId ?? '') > 0);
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
): QueryEnvelope<CacheStatusQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const tableCounts = readTableCounts(db);
  const freshness = buildQueryFreshness(db, ['fitbod', 'google-health'], {
    unitSystem,
    nowMs: nowDate.getTime(),
    tableCounts,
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
