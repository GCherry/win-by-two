import {
  BASELINE_MIN_SAMPLES,
  computePercentileRange,
  evaluateBaselineStatus,
  MUSCLE_NEGLECTED_THRESHOLD_PCT,
  TIME_RANGES,
} from '@wb2/core/domain';
import {
  formatDistance,
  formatDuration,
  formatPersonalRecordValue,
  formatSleepHours,
  formatVolume,
  formatWeight,
} from '@wb2/core/format';
import type {
  ActivityBalanceQueryData,
  BiometricBaselineRange,
  BodyTrendMetricSummary,
  BodyTrendsQueryData,
  BodyTrendSeriesPoint,
  CacheStatusQueryData,
  DataSourceId,
  ExerciseProgressQueryData,
  ExerciseProgressSessionPoint,
  MuscleBalanceQueryData,
  MuscleLoadItem,
  MuscleLoadSource,
  QueryEnvelope,
  QueryName,
  QueryPersonalRecordItem,
  QueryTopExercise,
  QueryWindow,
  QueryWorkoutSummary,
  RecentTrainingQueryData,
  RecoveryDailyEntry,
  RecoveryMetricRange,
  RecoveryQueryData,
  RollupBucket,
  RollupPeriod,
  RollupQueryData,
  StrengthScoreSnapshot,
  TimeRange,
  UnitSystem,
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
import { queryUnifiedFeed } from '../dedup/engine.js';
import {
  buildQueryFreshness,
  readActiveSettingsReadOnly,
  readTableCounts,
} from './freshness.js';

export interface QueryCatalogEntry {
  name: QueryName;
  description: string;
  requiredSources: readonly DataSourceId[];
}

export const QUERY_CATALOG: readonly QueryCatalogEntry[] = [
  {
    name: 'recent-training',
    description: 'Recent Fitbod workouts, volume, top exercises, and personal records',
    requiredSources: ['fitbod'],
  },
  {
    name: 'muscle-balance',
    description: 'Muscle group volume/set distribution, neglected muscles, and strength score',
    requiredSources: ['fitbod'],
  },
  {
    name: 'exercise-progress',
    description: 'Per-exercise weight, volume, estimated 1RM progression, and matching PRs',
    requiredSources: ['fitbod'],
  },
  {
    name: 'recovery',
    description: 'Sleep, HRV, and resting heart rate compared against personal baseline ranges',
    requiredSources: ['google-health'],
  },
  {
    name: 'activity-balance',
    description: 'Deduplicated Fitbod workouts vs. Google Health activities, steps, and AZM',
    requiredSources: ['fitbod', 'google-health'],
  },
  {
    name: 'body-trends',
    description: 'Weight, body-fat percentage, and daily calorie trends vs. targets',
    requiredSources: ['google-health'],
  },
  {
    name: 'rollup',
    description: 'Weekly or monthly cross-source training, activity, recovery, and body rollups',
    requiredSources: ['fitbod', 'google-health'],
  },
  {
    name: 'status',
    description: 'Local SQLite cache table counts, sync freshness, and active settings',
    requiredSources: ['fitbod', 'google-health'],
  },
] as const;

export const QUERY_NAMES: readonly QueryName[] = QUERY_CATALOG.map((q) => q.name);

export interface BaseQueryParams {
  range?: TimeRange;
  from?: string;
  to?: string;
  units?: UnitSystem;
  limit?: number;
  now?: Date;
}

export interface RecentTrainingQueryParams extends BaseQueryParams {
  includeDuplicates?: boolean;
}

export interface MuscleBalanceQueryParams {
  range?: TimeRange;
  windowKey?: string;
  units?: UnitSystem;
  now?: Date;
}

export interface RecoveryQueryParams extends BaseQueryParams {
  baselineDays?: number;
}

export interface ActivityBalanceQueryParams extends BaseQueryParams {
  includeDuplicates?: boolean;
}

export type BodyTrendsQueryParams = BaseQueryParams;

export interface RollupQueryParams extends BaseQueryParams {
  period?: RollupPeriod;
  includeDuplicates?: boolean;
}

export type CacheStatusQueryParams = Pick<BaseQueryParams, 'units' | 'now'>;

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function toUtcDateStr(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseDatePrefix(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = DATE_PREFIX_RE.exec(iso);
  return m ? m[0] : null;
}

function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function normalizeEndBound(rawTo: string): string {
  const trimmed = rawTo.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T23:59:59.999Z`;
  }
  return trimmed;
}

function resolveWindow(
  params: Pick<BaseQueryParams, 'range' | 'from' | 'to'> | undefined,
  defaultRange: TimeRange,
  nowDate: Date,
): QueryWindow {
  const range: TimeRange =
    params?.range && TIME_RANGES.includes(params.range) ? params.range : defaultRange;
  const toIso = params?.to ? normalizeEndBound(params.to) : nowDate.toISOString();
  const toMs = parseTimestampMs(toIso) ?? nowDate.getTime();

  if (params?.from) {
    const fromMs = parseTimestampMs(params.from);
    if (fromMs !== null) {
      return {
        range,
        from: new Date(fromMs).toISOString(),
        to: new Date(toMs).toISOString(),
      };
    }
  }

  let from: string | null = null;
  switch (range) {
    case '7D':
      from = new Date(toMs - 7 * DAY_MS).toISOString();
      break;
    case '30D':
      from = new Date(toMs - 30 * DAY_MS).toISOString();
      break;
    case '90D':
      from = new Date(toMs - 90 * DAY_MS).toISOString();
      break;
    case 'YTD': {
      const year = new Date(toMs).getUTCFullYear();
      from = `${year}-01-01T00:00:00.000Z`;
      break;
    }
    case 'All':
      from = null;
      break;
  }

  return {
    range,
    from,
    to: new Date(toMs).toISOString(),
  };
}

function inIsoWindow(ts: string, window: QueryWindow): boolean {
  const ms = parseTimestampMs(ts);
  const toMs = parseTimestampMs(window.to) ?? Number.POSITIVE_INFINITY;
  if (ms === null || ms > toMs) return false;
  if (window.from !== null) {
    const fromMs = parseTimestampMs(window.from);
    if (fromMs !== null && ms < fromMs) return false;
  }
  return true;
}

function inDateWindow(dateStr: string, window: QueryWindow): boolean {
  const toDate = window.to.slice(0, 10);
  if (dateStr > toDate) return false;
  if (window.from !== null) {
    const fromDate = window.from.slice(0, 10);
    if (dateStr < fromDate) return false;
  }
  return true;
}

function parseStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    // ignore malformed JSON
  }
  return [];
}

function parseNumberRecord(json: string): Record<string, number> {
  try {
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          out[k] = v;
        }
      }
      return out;
    }
  } catch {
    // ignore malformed JSON
  }
  return {};
}

function averageOrNull(values: readonly number[], decimals = 1): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return roundTo(sum / values.length, decimals);
}

function clampLimit(limit: number | undefined, fallback: number, max = 500): number {
  if (limit === undefined || !Number.isFinite(limit)) return fallback;
  return Math.min(Math.max(1, Math.floor(limit)), max);
}

export function queryRecentTraining(
  db: Wb2Database,
  params?: RecentTrainingQueryParams,
): QueryEnvelope<RecentTrainingQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const includeDuplicates = params?.includeDuplicates ?? false;
  const limit = clampLimit(params?.limit, 20);
  const window = resolveWindow(params, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['fitbod'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const allWorkouts = db
    .select()
    .from(workouts)
    .all()
    .filter((w) => inIsoWindow(w.startedAt, window));

  const hiddenDuplicates = allWorkouts.filter((w) => w.isDuplicate).length;
  const visibleWorkouts = allWorkouts
    .filter((w) => includeDuplicates || !w.isDuplicate)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));

  const visibleWorkoutIds = new Set(visibleWorkouts.map((w) => w.id));
  const sets = db
    .select()
    .from(workoutSets)
    .all()
    .filter((s) => visibleWorkoutIds.has(s.workoutId));

  const setsByWorkout = new Map<string, typeof sets>();
  const exerciseAgg = new Map<
    string,
    { setsCount: number; totalReps: number; totalVolumeKg: number; maxWeightKg: number | null }
  >();

  for (const s of sets) {
    const bucket = setsByWorkout.get(s.workoutId);
    if (bucket) bucket.push(s);
    else setsByWorkout.set(s.workoutId, [s]);

    const prev = exerciseAgg.get(s.exerciseName) ?? {
      setsCount: 0,
      totalReps: 0,
      totalVolumeKg: 0,
      maxWeightKg: null,
    };
    prev.setsCount += 1;
    const reps = s.reps ?? 0;
    prev.totalReps += reps;
    if (s.weightKg !== null && Number.isFinite(s.weightKg)) {
      prev.totalVolumeKg += s.weightKg * Math.max(1, reps);
      prev.maxWeightKg =
        prev.maxWeightKg === null ? s.weightKg : Math.max(prev.maxWeightKg, s.weightKg);
    }
    exerciseAgg.set(s.exerciseName, prev);
  }

  const totalDurationSec = visibleWorkouts.reduce((sum, w) => sum + w.durationSec, 0);
  const totalVolumeKg = roundTo(
    visibleWorkouts.reduce((sum, w) => sum + w.totalVolumeKg, 0),
    2,
  );

  const workoutSummaries: QueryWorkoutSummary[] = visibleWorkouts.slice(0, limit).map((w) => {
    const wSets = setsByWorkout.get(w.id) ?? [];
    const exercisesCount = new Set(wSets.map((s) => s.exerciseName)).size;
    return {
      id: w.id,
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      durationSec: w.durationSec,
      durationLabel: formatDuration(w.durationSec),
      totalVolumeKg: w.totalVolumeKg,
      totalVolumeLabel: formatVolume(w.totalVolumeKg, unitSystem),
      muscleGroups: parseStringArray(w.muscleGroupsJson),
      setsCount: wSets.length,
      exercisesCount,
      isDuplicate: w.isDuplicate,
    };
  });

  const topExercises: QueryTopExercise[] = [...exerciseAgg.entries()]
    .map(([exerciseName, agg]) => ({
      exerciseName,
      setsCount: agg.setsCount,
      totalReps: agg.totalReps,
      totalVolumeKg: roundTo(agg.totalVolumeKg, 2),
      totalVolumeLabel: formatVolume(agg.totalVolumeKg, unitSystem),
      maxWeightKg: agg.maxWeightKg !== null ? roundTo(agg.maxWeightKg, 2) : null,
      maxWeightLabel:
        agg.maxWeightKg !== null ? formatWeight(agg.maxWeightKg, unitSystem) : null,
    }))
    .sort((a, b) => b.totalVolumeKg - a.totalVolumeKg || b.setsCount - a.setsCount)
    .slice(0, 10);

  const prRows = db
    .select()
    .from(personalRecords)
    .all()
    .filter((pr) => inIsoWindow(pr.achievedAt, window))
    .sort((a, b) => b.achievedAt.localeCompare(a.achievedAt) || a.id.localeCompare(b.id))
    .slice(0, limit);

  const prItems: QueryPersonalRecordItem[] = prRows.map((pr) => ({
    id: pr.id,
    exerciseName: pr.exerciseName,
    metricType: pr.metricType,
    value: pr.value,
    unit: pr.unit,
    formattedValue: formatPersonalRecordValue(pr.value, pr.unit, unitSystem),
    achievedAt: pr.achievedAt,
    workoutId: pr.workoutId,
  }));

  return {
    query: 'recent-training',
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
      workoutCount: visibleWorkouts.length,
      hiddenDuplicates,
      totalDurationSec,
      totalDurationLabel: formatDuration(totalDurationSec),
      totalVolumeKg,
      totalVolumeLabel: formatVolume(totalVolumeKg, unitSystem),
      workouts: workoutSummaries,
      topExercises,
      personalRecords: prItems,
    },
  };
}

export function queryMuscleBalance(
  db: Wb2Database,
  params?: MuscleBalanceQueryParams,
): QueryEnvelope<MuscleBalanceQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const range = params?.range ?? settings.timeRange;
  const windowKey =
    params?.windowKey ?? (range === '7D' || range === '30D' ? '4w' : '52w');
  const freshness = buildQueryFreshness(db, ['fitbod'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const snapshotRows = db.select().from(muscleBalanceSnapshots).all();
  const matchingSnapshots = snapshotRows.filter((r) => r.windowKey === windowKey);

  let source: MuscleLoadSource = 'none';
  let muscles: MuscleLoadItem[] = [];

  if (matchingSnapshots.length > 0) {
    const latestCapturedAt = matchingSnapshots
      .map((r) => r.capturedAt)
      .sort((a, b) => b.localeCompare(a))[0]!;
    const latestRows = matchingSnapshots.filter((r) => r.capturedAt === latestCapturedAt);
    const maxPct = Math.max(...latestRows.map((r) => r.percentage), 0);
    const neglectedThreshold = maxPct * (MUSCLE_NEGLECTED_THRESHOLD_PCT / 100);

    source = windowKey === '52w' ? 'snapshot-52w' : 'snapshot-4w';
    muscles = latestRows
      .map((r) => ({
        muscleGroup: r.muscleGroup,
        volumeKg: roundTo(r.volumeKg, 2),
        setsCount: r.setsCount,
        percentage: roundTo(r.percentage, 1),
        neglected: r.setsCount === 0 || (maxPct > 0 && r.percentage < neglectedThreshold),
      }))
      .sort((a, b) => b.volumeKg - a.volumeKg || a.muscleGroup.localeCompare(b.muscleGroup));
  } else {
    const window = resolveWindow({ range }, settings.timeRange, nowDate);
    const visibleWorkouts = db
      .select()
      .from(workouts)
      .all()
      .filter((w) => !w.isDuplicate && inIsoWindow(w.startedAt, window));

    if (visibleWorkouts.length > 0) {
      const sets = db.select().from(workoutSets).all();
      const setCountByWorkout = new Map<string, number>();
      for (const s of sets) {
        setCountByWorkout.set(s.workoutId, (setCountByWorkout.get(s.workoutId) ?? 0) + 1);
      }

      const agg = new Map<string, { volumeKg: number; setsCount: number }>();
      for (const w of visibleWorkouts) {
        const groups = parseStringArray(w.muscleGroupsJson);
        if (groups.length === 0) continue;
        const shareVol = w.totalVolumeKg / groups.length;
        const shareSets = Math.max(1, Math.round((setCountByWorkout.get(w.id) ?? 0) / groups.length));
        for (const group of groups) {
          const prev = agg.get(group) ?? { volumeKg: 0, setsCount: 0 };
          prev.volumeKg += shareVol;
          prev.setsCount += shareSets;
          agg.set(group, prev);
        }
      }

      const totalVol = [...agg.values()].reduce((sum, item) => sum + item.volumeKg, 0);
      const rawItems = [...agg.entries()].map(([muscleGroup, item]) => ({
        muscleGroup,
        volumeKg: roundTo(item.volumeKg, 2),
        setsCount: item.setsCount,
        percentage: totalVol > 0 ? roundTo((item.volumeKg / totalVol) * 100, 1) : 0,
      }));
      const maxPct = Math.max(...rawItems.map((i) => i.percentage), 0);
      const neglectedThreshold = maxPct * (MUSCLE_NEGLECTED_THRESHOLD_PCT / 100);

      source = 'workouts';
      muscles = rawItems
        .map((item) => ({
          ...item,
          neglected: item.setsCount === 0 || (maxPct > 0 && item.percentage < neglectedThreshold),
        }))
        .sort((a, b) => b.volumeKg - a.volumeKg || a.muscleGroup.localeCompare(b.muscleGroup));
    }
  }

  const neglectedMuscles = muscles.filter((m) => m.neglected);

  const latestStrengthRow = db
    .select()
    .from(strengthScoreSnapshots)
    .all()
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0];

  const strengthScore: StrengthScoreSnapshot | null = latestStrengthRow
    ? {
        id: latestStrengthRow.id,
        overallScore: latestStrengthRow.overallScore,
        muscleScores: parseNumberRecord(latestStrengthRow.muscleScoresJson),
        capturedAt: latestStrengthRow.capturedAt,
      }
    : null;

  return {
    query: 'muscle-balance',
    params: { range, windowKey, units: unitSystem },
    freshness,
    data: {
      windowKey,
      source,
      muscles,
      neglectedMuscles,
      strengthScore,
    },
  };
}

function buildBaselineMetric(
  windowValues: readonly number[],
  baselineValues: readonly number[],
  latestValue: number | null,
): RecoveryMetricRange {
  const avg = averageOrNull(windowValues, 1);
  const min = windowValues.length > 0 ? roundTo(Math.min(...windowValues), 1) : null;
  const max = windowValues.length > 0 ? roundTo(Math.max(...windowValues), 1) : null;
  const range =
    baselineValues.length >= BASELINE_MIN_SAMPLES
      ? computePercentileRange(baselineValues, 0.1, 0.9)
      : null;

  const baseline: BiometricBaselineRange = {
    min: range?.min ?? null,
    max: range?.max ?? null,
    source: baselineValues.length >= BASELINE_MIN_SAMPLES ? 'derived-30d' : 'insufficient',
    sampleCount: baselineValues.length,
    minRequiredSamples: BASELINE_MIN_SAMPLES,
    status: evaluateBaselineStatus(
      avg,
      range?.min ?? null,
      range?.max ?? null,
      baselineValues.length,
      BASELINE_MIN_SAMPLES,
    ),
  };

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
  const baselineDays = Math.max(7, Math.floor(params?.baselineDays ?? 90));
  const limit = clampLimit(params?.limit, 30);
  const window = resolveWindow(params, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['google-health'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const toMs = parseTimestampMs(window.to) ?? nowDate.getTime();
  const baselineFromDate = toUtcDateStr(toMs - baselineDays * DAY_MS);
  const toDate = window.to.slice(0, 10);

  const allDaily = db
    .select()
    .from(dailyHealthMetrics)
    .all()
    .sort((a, b) => a.date.localeCompare(b.date));

  const windowDaily = allDaily.filter((d) => inDateWindow(d.date, window));
  const baselineDaily = allDaily.filter(
    (d) => d.date >= baselineFromDate && d.date <= toDate,
  );

  const windowHrv = windowDaily
    .map((d) => d.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const baselineHrv = baselineDaily
    .map((d) => d.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const latestHrv = windowHrv.length > 0 ? windowHrv[windowHrv.length - 1]! : null;

  const windowRhr = windowDaily
    .map((d) => d.restingHeartRateBpm)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const baselineRhr = baselineDaily
    .map((d) => d.restingHeartRateBpm)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const latestRhr = windowRhr.length > 0 ? windowRhr[windowRhr.length - 1]! : null;

  const sleepRows = db
    .select()
    .from(sleepSessions)
    .all()
    .filter((s) => inIsoWindow(s.endedAt, window))
    .sort((a, b) => a.endedAt.localeCompare(b.endedAt));

  const sleepDurations = sleepRows.map((s) => s.durationSec);
  const sleepEfficiencies = sleepRows
    .map((s) => s.efficiency)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgSleepSec =
    sleepDurations.length > 0
      ? Math.round(sleepDurations.reduce((a, b) => a + b, 0) / sleepDurations.length)
      : null;

  const targetSec = settings.targets.sleepSec;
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
    .sort((a, b) => b.localeCompare(a))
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
        sleepEfficiencyPct: sl?.efficiency !== null && sl?.efficiency !== undefined ? roundTo(sl.efficiency, 1) : null,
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
      hrv: buildBaselineMetric(windowHrv, baselineHrv, latestHrv),
      rhr: buildBaselineMetric(windowRhr, baselineRhr, latestRhr),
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
  const window = resolveWindow(params, settings.timeRange, nowDate);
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

  const dailyRows = db
    .select()
    .from(dailyHealthMetrics)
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
        stepsTargetDaily: settings.targets.dailySteps,
        totalAzm,
        avgDailyAzm,
        azmTargetWeekly: settings.targets.weeklyAzm,
      },
      recentItems: feed.items.slice(0, limit),
    },
  };
}

function summarizeTrendMetric(
  values: readonly number[],
  formatFn: (val: number) => string,
  target: number | null,
  decimals = 1,
): BodyTrendMetricSummary {
  if (values.length === 0) {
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
  const start = roundTo(values[0]!, decimals);
  const latest = roundTo(values[values.length - 1]!, decimals);
  const delta = roundTo(latest - start, decimals);
  return {
    sampleCount: values.length,
    start,
    latest,
    delta,
    min: roundTo(Math.min(...values), decimals),
    max: roundTo(Math.max(...values), decimals),
    avg: averageOrNull(values, decimals),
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
  const window = resolveWindow(params, settings.timeRange, nowDate);
  const freshness = buildQueryFreshness(db, ['google-health'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const bodyRows = db
    .select()
    .from(bodyMeasurements)
    .all()
    .filter((b) => inIsoWindow(b.measuredAt, window))
    .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));

  const dailyRows = db
    .select()
    .from(dailyHealthMetrics)
    .all()
    .filter((d) => inDateWindow(d.date, window))
    .sort((a, b) => a.date.localeCompare(b.date));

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
    const date = parseDatePrefix(b.measuredAt);
    if (!date) continue;
    const prev = byDate.get(date) ?? {
      date,
      weightKg: null,
      weightLabel: null,
      bodyFatPct: null,
      caloriesKcal: null,
    };
    if (b.weightKg !== null) {
      prev.weightKg = roundTo(b.weightKg, 2);
      prev.weightLabel = formatWeight(b.weightKg, unitSystem);
    }
    if (b.bodyFatPct !== null) {
      prev.bodyFatPct = roundTo(b.bodyFatPct, 1);
    }
    byDate.set(date, prev);
  }
  for (const d of dailyRows) {
    if (d.caloriesKcal === null) continue;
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
    .sort((a, b) => a.date.localeCompare(b.date))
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
        settings.targets.weightKg,
        2,
      ),
      bodyFatPct: summarizeTrendMetric(
        bodyFatValues,
        (pct) => `${pct.toFixed(1)}%`,
        settings.targets.bodyFatPct,
        1,
      ),
      dailyCaloriesKcal: summarizeTrendMetric(
        calorieValues,
        (kcal) => `${Math.round(kcal).toLocaleString('en-US')} kcal`,
        settings.targets.dailyCaloriesKcal,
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
  latestWeightAt: string | null;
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
  const window = resolveWindow(params, defaultRange, nowDate);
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
      latestWeightAt: null,
      latestWeightKg: null,
    };
    accMap.set(key, created);
    return created;
  };

  for (const w of db.select().from(workouts).all()) {
    if (!includeDuplicates && w.isDuplicate) continue;
    if (!inIsoWindow(w.startedAt, window)) continue;
    const date = parseDatePrefix(w.startedAt);
    if (!date) continue;
    const b = ensureBucket(date);
    b.workoutsCount += 1;
    b.workoutDurationSec += w.durationSec;
    b.workoutVolumeKg += w.totalVolumeKg;
  }

  for (const a of db.select().from(activities).all()) {
    if (!includeDuplicates && a.isDuplicate) continue;
    if (!inIsoWindow(a.startedAt, window)) continue;
    const date = parseDatePrefix(a.startedAt);
    if (!date) continue;
    const b = ensureBucket(date);
    b.activitiesCount += 1;
    b.activityDurationSec += a.durationSec;
    b.activityDistanceM += a.distanceM ?? 0;
    b.activityCaloriesKcal += a.caloriesKcal ?? 0;
  }

  for (const d of db.select().from(dailyHealthMetrics).all()) {
    if (!inDateWindow(d.date, window)) continue;
    const b = ensureBucket(d.date);
    if (d.steps !== null) b.steps.push(d.steps);
    if (d.activeZoneMinutes !== null) b.totalAzm += d.activeZoneMinutes;
    if (d.restingHeartRateBpm !== null) b.rhrs.push(d.restingHeartRateBpm);
    if (d.hrvMs !== null) b.hrvs.push(d.hrvMs);
    if (d.caloriesKcal !== null) b.calories.push(d.caloriesKcal);
  }

  for (const s of db.select().from(sleepSessions).all()) {
    if (!inIsoWindow(s.endedAt, window)) continue;
    const date = parseDatePrefix(s.endedAt);
    if (!date) continue;
    const b = ensureBucket(date);
    b.sleepSecs.push(s.durationSec);
  }

  for (const m of db.select().from(bodyMeasurements).all()) {
    if (!inIsoWindow(m.measuredAt, window) || m.weightKg === null) continue;
    const date = parseDatePrefix(m.measuredAt);
    if (!date) continue;
    const b = ensureBucket(date);
    if (!b.latestWeightAt || m.measuredAt > b.latestWeightAt) {
      b.latestWeightAt = m.measuredAt;
      b.latestWeightKg = m.weightKg;
    }
  }

  const buckets: RollupBucket[] = [...accMap.values()]
    .sort((a, b) => b.periodKey.localeCompare(a.periodKey))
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

export interface ExerciseProgressQueryParams extends BaseQueryParams {
  exercise?: string;
  includeDuplicates?: boolean;
}

function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function computeEpley1RmKg(weightKg: number | null, reps: number | null): number | null {
  if (
    weightKg === null ||
    !Number.isFinite(weightKg) ||
    weightKg <= 0 ||
    reps === null ||
    !Number.isFinite(reps) ||
    reps < 1 ||
    reps > 15
  ) {
    return null;
  }
  if (reps === 1) {
    return roundTo(weightKg, 2);
  }
  return roundTo(weightKg * (1 + reps / 30), 2);
}

export function queryExerciseProgress(
  db: Wb2Database,
  params?: ExerciseProgressQueryParams,
): QueryEnvelope<ExerciseProgressQueryData> {
  const nowDate = params?.now ?? new Date();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = params?.units ?? settings.unitSystem;
  const includeDuplicates = params?.includeDuplicates ?? false;
  const limit = clampLimit(params?.limit, 50);
  const exerciseQuery = params?.exercise?.trim() ?? '';
  const window = resolveWindow(params, '90D', nowDate);
  const freshness = buildQueryFreshness(db, ['fitbod'], {
    unitSystem,
    nowMs: nowDate.getTime(),
  });

  const allSets = db.select().from(workoutSets).all();
  const distinctNames = new Set<string>();
  for (const s of allSets) {
    if (s.exerciseName.trim()) {
      distinctNames.add(s.exerciseName);
    }
  }
  const availableExercises = [...distinctNames].sort(compareUtf16);

  const normalizedQuery = exerciseQuery.toLowerCase();
  let matchedExercises: string[] = [];
  if (normalizedQuery.length > 0) {
    const exactMatches = availableExercises.filter(
      (name) => name.toLowerCase() === normalizedQuery,
    );
    matchedExercises =
      exactMatches.length > 0
        ? exactMatches
        : availableExercises.filter((name) => name.toLowerCase().includes(normalizedQuery));
  }
  const matchedSet = new Set(matchedExercises);

  const workoutsById = new Map(
    db
      .select()
      .from(workouts)
      .all()
      .filter((w) => (includeDuplicates || !w.isDuplicate) && inIsoWindow(w.startedAt, window))
      .map((w) => [w.id, w]),
  );

  interface SessionAcc {
    workoutId: string;
    startedAt: string;
    date: string;
    exerciseName: string;
    setsCount: number;
    totalReps: number;
    maxWeightKg: number | null;
    totalVolumeKg: number;
    estimated1RmKg: number | null;
  }
  const sessionMap = new Map<string, SessionAcc>();

  if (matchedSet.size > 0) {
    for (const s of allSets) {
      if (!matchedSet.has(s.exerciseName)) continue;
      const workout = workoutsById.get(s.workoutId);
      if (!workout) continue;
      const date = parseDatePrefix(workout.startedAt) ?? workout.startedAt.slice(0, 10);
      const key = `${workout.id}::${s.exerciseName}`;
      const acc = sessionMap.get(key) ?? {
        workoutId: workout.id,
        startedAt: workout.startedAt,
        date,
        exerciseName: s.exerciseName,
        setsCount: 0,
        totalReps: 0,
        maxWeightKg: null,
        totalVolumeKg: 0,
        estimated1RmKg: null,
      };
      acc.setsCount += 1;
      const reps = s.reps !== null && Number.isFinite(s.reps) && s.reps > 0 ? s.reps : 0;
      acc.totalReps += reps;
      if (s.weightKg !== null && Number.isFinite(s.weightKg) && s.weightKg >= 0) {
        acc.totalVolumeKg += s.weightKg * Math.max(1, reps);
        acc.maxWeightKg =
          acc.maxWeightKg === null ? s.weightKg : Math.max(acc.maxWeightKg, s.weightKg);
      }
      const est = computeEpley1RmKg(s.weightKg, s.reps);
      if (est !== null) {
        acc.estimated1RmKg =
          acc.estimated1RmKg === null ? est : Math.max(acc.estimated1RmKg, est);
      }
      sessionMap.set(key, acc);
    }
  }

  const fullSessions: ExerciseProgressSessionPoint[] = [...sessionMap.values()]
    .sort(
      (a, b) =>
        compareUtf16(a.startedAt, b.startedAt) ||
        compareUtf16(a.workoutId, b.workoutId) ||
        compareUtf16(a.exerciseName, b.exerciseName),
    )
    .map((s) => {
      const totalVolumeKg = roundTo(s.totalVolumeKg, 2);
      const maxWeightKg = s.maxWeightKg !== null ? roundTo(s.maxWeightKg, 2) : null;
      const estimated1RmKg = s.estimated1RmKg !== null ? roundTo(s.estimated1RmKg, 2) : null;
      return {
        workoutId: s.workoutId,
        date: s.date,
        startedAt: s.startedAt,
        exerciseName: s.exerciseName,
        setsCount: s.setsCount,
        totalReps: s.totalReps,
        maxWeightKg,
        maxWeightLabel: maxWeightKg !== null ? formatWeight(maxWeightKg, unitSystem) : null,
        totalVolumeKg,
        totalVolumeLabel: formatVolume(totalVolumeKg, unitSystem),
        estimated1RmKg,
        estimated1RmLabel:
          estimated1RmKg !== null ? formatWeight(estimated1RmKg, unitSystem) : null,
      };
    });

  const maxWeights = fullSessions
    .map((s) => s.maxWeightKg)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const bestWeightKg = maxWeights.length > 0 ? roundTo(Math.max(...maxWeights), 2) : null;
  const weightDeltaKg =
    maxWeights.length >= 2
      ? roundTo(maxWeights[maxWeights.length - 1]! - maxWeights[0]!, 2)
      : null;

  const estValues = fullSessions
    .map((s) => s.estimated1RmKg)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const bestEstimated1RmKg = estValues.length > 0 ? roundTo(Math.max(...estValues), 2) : null;

  const totalVolumeKg = roundTo(
    fullSessions.reduce((sum, s) => sum + s.totalVolumeKg, 0),
    2,
  );
  const slicedSessions = fullSessions.slice(-limit);

  const prRows =
    matchedSet.size > 0
      ? db
          .select()
          .from(personalRecords)
          .all()
          .filter((pr) => matchedSet.has(pr.exerciseName) && inIsoWindow(pr.achievedAt, window))
          .sort((a, b) => compareUtf16(b.achievedAt, a.achievedAt) || compareUtf16(a.id, b.id))
          .slice(0, limit)
      : [];

  const prItems: QueryPersonalRecordItem[] = prRows.map((pr) => ({
    id: pr.id,
    exerciseName: pr.exerciseName,
    metricType: pr.metricType,
    value: pr.value,
    unit: pr.unit,
    formattedValue: formatPersonalRecordValue(pr.value, pr.unit, unitSystem),
    achievedAt: pr.achievedAt,
    workoutId: pr.workoutId,
  }));

  return {
    query: 'exercise-progress',
    params: {
      exercise: exerciseQuery || null,
      range: window.range,
      from: window.from,
      to: window.to,
      units: unitSystem,
      includeDuplicates,
      limit,
    },
    freshness,
    data: {
      exerciseQuery,
      matchedExercises,
      availableExercises: availableExercises.slice(0, 100),
      window,
      sessionsCount: fullSessions.length,
      bestWeightKg,
      bestWeightLabel: bestWeightKg !== null ? formatWeight(bestWeightKg, unitSystem) : null,
      bestEstimated1RmKg,
      bestEstimated1RmLabel:
        bestEstimated1RmKg !== null ? formatWeight(bestEstimated1RmKg, unitSystem) : null,
      weightDeltaKg,
      totalVolumeKg,
      totalVolumeLabel: formatVolume(totalVolumeKg, unitSystem),
      sessions: slicedSessions,
      personalRecords: prItems,
    },
  };
}

export function runNamedQuery(
  db: Wb2Database,
  name: QueryName,
  params?: Record<string, unknown> & BaseQueryParams,
): QueryEnvelope<unknown> {
  switch (name) {
    case 'recent-training':
      return queryRecentTraining(db, params as RecentTrainingQueryParams);
    case 'muscle-balance':
      return queryMuscleBalance(db, params as MuscleBalanceQueryParams);
    case 'exercise-progress':
      return queryExerciseProgress(db, params as ExerciseProgressQueryParams);
    case 'recovery':
      return queryRecovery(db, params as RecoveryQueryParams);
    case 'activity-balance':
      return queryActivityBalance(db, params as ActivityBalanceQueryParams);
    case 'body-trends':
      return queryBodyTrends(db, params as BodyTrendsQueryParams);
    case 'rollup':
      return queryRollup(db, params as RollupQueryParams);
    case 'status':
      return queryCacheStatus(db, params as CacheStatusQueryParams);
  }
}
