import { eq, sql } from 'drizzle-orm';
import {
  BASELINE_LOOKBACK_DAYS,
  BASELINE_MIN_SAMPLES,
  computePercentileRange,
  evaluateBaselineStatus,
  getCurrentMonthIso,
  MUSCLE_NEGLECTED_THRESHOLD_PCT,
  scaleWeeklyTarget,
  TIME_RANGES,
} from '@wb2/core/domain';
import { formatMonthLabel } from '@wb2/core/format';
import type {
  AttendanceCalendarDay,
  AttendanceCalendarMonth,
  BiometricBaselineRange,
  DashboardAvailability,
  DashboardMuscleLoad,
  DashboardPersonalRecord,
  DashboardResponse,
  DualWavePoint,
  MuscleLoadItem,
  MuscleLoadSource,
  TimeRange,
  WaveGranularity,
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

const MONTH_ISO_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
const LB_TO_KG = 0.45359237;
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export class DashboardQueryError extends Error {
  constructor(
    message: string,
    readonly status: 400 = 400,
  ) {
    super(message);
    this.name = 'DashboardQueryError';
  }
}

export interface ValidatedDashboardParams {
  range: TimeRange;
  month?: string;
}

export function validateDashboardQueryParams(
  rawRange?: string | null,
  rawMonth?: string | null,
): ValidatedDashboardParams {
  let range: TimeRange = '7D';
  if (rawRange !== undefined && rawRange !== null && rawRange.trim() !== '') {
    const trimmed = rawRange.trim() as TimeRange;
    if (!TIME_RANGES.includes(trimmed)) {
      throw new DashboardQueryError(
        `Invalid range "${rawRange}". Expected one of: ${TIME_RANGES.join(', ')}`,
      );
    }
    range = trimmed;
  }

  let month: string | undefined;
  if (rawMonth !== undefined && rawMonth !== null && rawMonth.trim() !== '') {
    const trimmed = rawMonth.trim();
    if (!MONTH_ISO_RE.test(trimmed)) {
      throw new DashboardQueryError(`Invalid month "${rawMonth}". Expected format YYYY-MM`);
    }
    month = trimmed;
  }

  return { range, month };
}

function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function toUtcDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = DATE_PREFIX_RE.exec(raw);
  return match ? match[0] : null;
}

function parseUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const dt = parseUtcDate(dateStr);
  dt.setUTCDate(dt.getUTCDate() + days);
  return toUtcDateStr(dt);
}

function diffDaysInclusive(startStr: string, endStr: string): number {
  const startMs = parseUtcDate(startStr).getTime();
  const endMs = parseUtcDate(endStr).getTime();
  return Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
}

function formatShortDayLabel(dateStr: string): string {
  const [, monthStr, dayStr] = dateStr.split('-');
  const monthIdx = Number(monthStr) - 1;
  return `${SHORT_MONTHS[monthIdx] ?? monthStr} ${Number(dayStr)}`;
}

function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return sum / values.length;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function safeParseJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function extractExplicitRange(
  rawJson: string | null | undefined,
  rawKey: 'daily-heart-rate-variability' | 'daily-resting-heart-rate',
): { min: number; max: number } | null {
  const root = safeParseJson(rawJson);
  if (!root) return null;

  const entry = asRecord(root[rawKey]) ?? root;
  const innerKey =
    rawKey === 'daily-heart-rate-variability'
      ? 'dailyHeartRateVariability'
      : 'dailyRestingHeartRate';
  const inner = asRecord(entry[innerKey]) ?? entry;

  const rangeObj =
    asRecord(inner.personalRange) ??
    asRecord(inner.baselineRange) ??
    asRecord(inner.range) ??
    asRecord(entry.personalRange) ??
    asRecord(entry.baselineRange) ??
    asRecord(entry.range);

  if (!rangeObj) return null;

  const min =
    asFiniteNumber(rangeObj.lowerBound) ??
    asFiniteNumber(rangeObj.min) ??
    asFiniteNumber(rangeObj.low);
  const max =
    asFiniteNumber(rangeObj.upperBound) ??
    asFiniteNumber(rangeObj.max) ??
    asFiniteNumber(rangeObj.high);

  if (min === null || max === null || min > max) {
    return null;
  }
  return { min: roundTo(min, 1), max: roundTo(max, 1) };
}

function computeBaselineRange(
  latestValue: number | null,
  latestRawJson: string | null | undefined,
  rawKey: 'daily-heart-rate-variability' | 'daily-resting-heart-rate',
  trailingSamples: readonly number[],
): BiometricBaselineRange {
  const sampleCount = trailingSamples.length;
  const explicit = extractExplicitRange(latestRawJson, rawKey);
  if (explicit) {
    return {
      min: explicit.min,
      max: explicit.max,
      source: 'google',
      sampleCount,
      minRequiredSamples: BASELINE_MIN_SAMPLES,
      status: evaluateBaselineStatus(
        latestValue,
        explicit.min,
        explicit.max,
        sampleCount,
        BASELINE_MIN_SAMPLES,
      ),
    };
  }

  if (sampleCount >= BASELINE_MIN_SAMPLES) {
    const derived = computePercentileRange(trailingSamples, 0.1, 0.9);
    if (derived) {
      return {
        min: derived.min,
        max: derived.max,
        source: 'derived-30d',
        sampleCount,
        minRequiredSamples: BASELINE_MIN_SAMPLES,
        status: evaluateBaselineStatus(
          latestValue,
          derived.min,
          derived.max,
          sampleCount,
          BASELINE_MIN_SAMPLES,
        ),
      };
    }
  }

  return {
    min: null,
    max: null,
    source: 'insufficient',
    sampleCount,
    minRequiredSamples: BASELINE_MIN_SAMPLES,
    status: latestValue === null ? 'no-data' : 'building',
  };
}

function normalizeWorkoutExerciseWeightKg(
  setItem: Record<string, unknown>,
  fallbackUnit: string | null,
): number | null {
  const explicitKg = asFiniteNumber(setItem.weight_kg) ?? asFiniteNumber(setItem.weightKg);
  if (explicitKg !== null) return explicitKg;
  const explicitLb = asFiniteNumber(setItem.weight_lb) ?? asFiniteNumber(setItem.weight_lbs);
  if (explicitLb !== null) return explicitLb * LB_TO_KG;
  const generic = asFiniteNumber(setItem.weight);
  if (generic === null) return null;
  const unit = (
    typeof setItem.weight_unit === 'string'
      ? setItem.weight_unit
      : typeof setItem.unit === 'string'
        ? setItem.unit
        : fallbackUnit
  )
    ?.trim()
    .toLowerCase();
  if (unit === 'lb' || unit === 'lbs' || unit === 'pound' || unit === 'pounds') {
    return generic * LB_TO_KG;
  }
  return generic;
}

function extractMuscleLoadFromWorkoutRaw(rawJson: string): Map<string, { volumeKg: number; setsCount: number }> {
  const map = new Map<string, { volumeKg: number; setsCount: number }>();
  const extracted = safeParseJson(rawJson);
  if (!extracted) return map;

  const unitsMeta = asRecord(extracted.units);
  const root = asRecord(extracted.data) ?? asRecord(extracted.workout) ?? extracted;
  const exercisesRaw = Array.isArray(root.sets)
    ? root.sets
    : Array.isArray(root.exercises)
      ? root.exercises
      : Array.isArray(root.workout_exercises)
        ? root.workout_exercises
        : [];

  const defaultWeightUnit =
    typeof unitsMeta?.weight === 'string'
      ? unitsMeta.weight
      : typeof root.weight_unit === 'string'
        ? root.weight_unit
        : typeof root.unit === 'string'
          ? root.unit
          : null;

  for (const rawEx of exercisesRaw) {
    const ex = asRecord(rawEx);
    if (!ex) continue;
    const rawMuscle =
      ex.muscle_group_name ?? ex.muscle_group ?? ex.primary_muscle ?? ex.muscleGroup;
    const muscleGroup = typeof rawMuscle === 'string' ? rawMuscle.trim() : '';
    if (!muscleGroup) continue;

    const exWeightUnit =
      (typeof ex.weight_unit === 'string'
        ? ex.weight_unit
        : typeof ex.unit === 'string'
          ? ex.unit
          : defaultWeightUnit) ?? null;

    const breakdowns = Array.isArray(ex.breakdowns)
      ? ex.breakdowns
      : Array.isArray(ex.sets)
        ? ex.sets
        : [];

    let setsCount = 0;
    let volumeKg = 0;

    if (breakdowns.length > 0) {
      for (const rawSet of breakdowns) {
        const setItem = asRecord(rawSet);
        if (!setItem) continue;
        setsCount += 1;
        const reps = asFiniteNumber(setItem.reps);
        const weightKg = normalizeWorkoutExerciseWeightKg(setItem, exWeightUnit);
        if (reps !== null && reps > 0 && weightKg !== null && weightKg > 0) {
          volumeKg += weightKg * reps;
        }
      }
    } else {
      setsCount = 1;
    }

    const prev = map.get(muscleGroup) ?? { volumeKg: 0, setsCount: 0 };
    map.set(muscleGroup, {
      volumeKg: prev.volumeKg + volumeKg,
      setsCount: prev.setsCount + setsCount,
    });
  }

  return map;
}

function parseStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean);
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

function finalizeMuscleLoadItems(
  source: MuscleLoadSource,
  rawItems: ReadonlyArray<{ muscleGroup: string; volumeKg: number; setsCount: number; percentageHint?: number }>,
): DashboardMuscleLoad {
  if (rawItems.length === 0) {
    return { source: 'none', items: [], neglected: null };
  }

  const hasVolume = rawItems.some((item) => item.volumeKg > 0);
  const hasSets = rawItems.some((item) => item.setsCount > 0);
  const useHint = !hasVolume && !hasSets && rawItems.some((item) => (item.percentageHint ?? 0) > 0);

  const sorted = [...rawItems]
    .sort((a, b) => {
      if (useHint) {
        return (b.percentageHint ?? 0) - (a.percentageHint ?? 0) || a.muscleGroup.localeCompare(b.muscleGroup);
      }
      if (hasVolume && b.volumeKg !== a.volumeKg) {
        return b.volumeKg - a.volumeKg;
      }
      if (b.setsCount !== a.setsCount) {
        return b.setsCount - a.setsCount;
      }
      return a.muscleGroup.localeCompare(b.muscleGroup);
    })
    .slice(0, 8);

  const topMetric = useHint
    ? (sorted[0]!.percentageHint ?? 0)
    : hasVolume
      ? sorted[0]!.volumeKg
      : sorted[0]!.setsCount;

  const items: MuscleLoadItem[] = sorted.map((entry) => {
    const metricVal = useHint
      ? (entry.percentageHint ?? 0)
      : hasVolume
        ? entry.volumeKg
        : entry.setsCount;
    const percentage = topMetric > 0 ? Math.min(100, Math.round((metricVal / topMetric) * 100)) : 0;
    const neglected = sorted.length >= 2 && percentage < MUSCLE_NEGLECTED_THRESHOLD_PCT;
    return {
      muscleGroup: entry.muscleGroup,
      volumeKg: roundTo(entry.volumeKg, 1),
      setsCount: Math.round(entry.setsCount),
      percentage,
      neglected,
    };
  });

  const neglectedItems = items.filter((item) => item.neglected);
  const neglected =
    neglectedItems.length > 0
      ? [...neglectedItems].sort((a, b) => a.percentage - b.percentage)[0]!
      : null;

  return { source, items, neglected };
}

function buildMuscleLoad(
  range: TimeRange,
  workoutsInWindow: ReadonlyArray<{ id: string; rawJson: string; muscleGroupsJson: string; totalVolumeKg: number }>,
  setCountsByWorkoutId: ReadonlyMap<string, number>,
  snapshotRows: ReadonlyArray<typeof muscleBalanceSnapshots.$inferSelect>,
): DashboardMuscleLoad {
  const aggregate = new Map<string, { volumeKg: number; setsCount: number }>();

  for (const w of workoutsInWindow) {
    const fromRaw = extractMuscleLoadFromWorkoutRaw(w.rawJson);
    if (fromRaw.size > 0) {
      for (const [group, stats] of fromRaw.entries()) {
        const prev = aggregate.get(group) ?? { volumeKg: 0, setsCount: 0 };
        aggregate.set(group, {
          volumeKg: prev.volumeKg + stats.volumeKg,
          setsCount: prev.setsCount + stats.setsCount,
        });
      }
      continue;
    }

    const fallbackGroups = parseStringArray(w.muscleGroupsJson);
    if (fallbackGroups.length > 0) {
      const volShare = w.totalVolumeKg / fallbackGroups.length;
      const setsShare = (setCountsByWorkoutId.get(w.id) ?? 0) / fallbackGroups.length;
      for (const group of fallbackGroups) {
        const prev = aggregate.get(group) ?? { volumeKg: 0, setsCount: 0 };
        aggregate.set(group, {
          volumeKg: prev.volumeKg + volShare,
          setsCount: prev.setsCount + setsShare,
        });
      }
    }
  }

  if (aggregate.size > 0) {
    return finalizeMuscleLoadItems(
      'workouts',
      [...aggregate.entries()].map(([muscleGroup, stats]) => ({
        muscleGroup,
        volumeKg: stats.volumeKg,
        setsCount: stats.setsCount,
      })),
    );
  }

  const preferredKey = range === '7D' || range === '30D' ? '4w' : '52w';
  const fallbackKey = preferredKey === '4w' ? '52w' : '4w';
  const preferredRows = snapshotRows.filter((row) => row.windowKey === preferredKey);
  const chosenKey = preferredRows.length > 0 ? preferredKey : fallbackKey;
  const chosenRows =
    preferredRows.length > 0
      ? preferredRows
      : snapshotRows.filter((row) => row.windowKey === fallbackKey);

  if (chosenRows.length > 0) {
    const maxRawPct = Math.max(0, ...chosenRows.map((r) => r.percentage));
    const scaleFactor = maxRawPct > 0 && maxRawPct <= 1 ? 100 : 1;
    const source: MuscleLoadSource = chosenKey === '4w' ? 'snapshot-4w' : 'snapshot-52w';
    return finalizeMuscleLoadItems(
      source,
      chosenRows.map((row) => ({
        muscleGroup: row.muscleGroup,
        volumeKg: row.volumeKg,
        setsCount: row.setsCount,
        percentageHint: row.percentage * scaleFactor,
      })),
    );
  }

  return { source: 'none', items: [], neglected: null };
}

function buildWaveSeries(
  range: TimeRange,
  windowStartDate: string,
  windowEndDate: string,
  hasFitbodInWindow: boolean,
  workoutsInWindow: ReadonlyArray<{ date: string; totalVolumeKg: number }>,
  hrvByDate: ReadonlyMap<string, number>,
): { granularity: WaveGranularity; series: DualWavePoint[] } {
  const buckets: Array<{ bucketKey: string; label: string; startDate: string; endDate: string }> = [];
  let granularity: WaveGranularity = 'day';

  if (range === '7D' || range === '30D') {
    granularity = 'day';
    let cursor = windowStartDate;
    while (cursor <= windowEndDate) {
      buckets.push({
        bucketKey: cursor,
        label: formatShortDayLabel(cursor),
        startDate: cursor,
        endDate: cursor,
      });
      cursor = addDaysToDateStr(cursor, 1);
    }
  } else if (range === '90D' || range === 'YTD') {
    granularity = 'week';
    let cursor = windowStartDate;
    while (cursor <= windowEndDate) {
      const candidateEnd = addDaysToDateStr(cursor, 6);
      const endDate = candidateEnd > windowEndDate ? windowEndDate : candidateEnd;
      buckets.push({
        bucketKey: `${cursor}_${endDate}`,
        label: formatShortDayLabel(cursor),
        startDate: cursor,
        endDate,
      });
      cursor = addDaysToDateStr(cursor, 7);
    }
  } else {
    granularity = 'month';
    const endMonth = windowEndDate.slice(0, 7);
    let cursorMonth = windowStartDate.slice(0, 7);
    while (cursorMonth <= endMonth) {
      const [y, m] = cursorMonth.split('-').map(Number);
      const daysInMonth = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
      const rawStart = `${cursorMonth}-01`;
      const rawEnd = `${cursorMonth}-${String(daysInMonth).padStart(2, '0')}`;
      buckets.push({
        bucketKey: cursorMonth,
        label: formatMonthLabel(cursorMonth),
        startDate: rawStart < windowStartDate ? windowStartDate : rawStart,
        endDate: rawEnd > windowEndDate ? windowEndDate : rawEnd,
      });
      const nextDate = new Date(Date.UTC(y!, m!, 1));
      cursorMonth = getCurrentMonthIso(nextDate);
    }
  }

  const series: DualWavePoint[] = buckets.map((bucket) => {
    let volumeSum = 0;
    let workoutCount = 0;
    for (const w of workoutsInWindow) {
      if (w.date >= bucket.startDate && w.date <= bucket.endDate) {
        volumeSum += w.totalVolumeKg;
        workoutCount += 1;
      }
    }

    const hrvValues: number[] = [];
    let dateCursor = bucket.startDate;
    while (dateCursor <= bucket.endDate) {
      const hrv = hrvByDate.get(dateCursor);
      if (hrv !== undefined) {
        hrvValues.push(hrv);
      }
      dateCursor = addDaysToDateStr(dateCursor, 1);
    }
    const hrvMean = meanOf(hrvValues);

    return {
      bucketKey: bucket.bucketKey,
      label: bucket.label,
      startDate: bucket.startDate,
      endDate: bucket.endDate,
      volumeKg: hasFitbodInWindow ? roundTo(volumeSum, 1) : null,
      hrvMs: hrvMean !== null ? roundTo(hrvMean, 1) : null,
      workoutCount,
    };
  });

  return { granularity, series };
}

function buildAttendanceMonth(
  targetMonth: string,
  allNonDupWorkouts: ReadonlyArray<{ date: string }>,
  allNonDupActivities: ReadonlyArray<{ date: string }>,
): AttendanceCalendarMonth {
  const [y, m] = targetMonth.split('-').map(Number);
  const firstDate = new Date(Date.UTC(y!, m! - 1, 1));
  const firstWeekday = firstDate.getUTCDay();
  const daysInMonth = new Date(Date.UTC(y!, m!, 0)).getUTCDate();

  const workoutCounts = new Map<string, number>();
  for (const w of allNonDupWorkouts) {
    if (w.date.startsWith(targetMonth)) {
      workoutCounts.set(w.date, (workoutCounts.get(w.date) ?? 0) + 1);
    }
  }

  const activityCounts = new Map<string, number>();
  for (const a of allNonDupActivities) {
    if (a.date.startsWith(targetMonth)) {
      activityCounts.set(a.date, (activityCounts.get(a.date) ?? 0) + 1);
    }
  }

  const days: AttendanceCalendarDay[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${targetMonth}-${String(day).padStart(2, '0')}`;
    days.push({
      date,
      dayOfMonth: day,
      fitbodWorkouts: workoutCounts.get(date) ?? 0,
      cardioActivities: activityCounts.get(date) ?? 0,
    });
  }

  return {
    month: targetMonth,
    label: formatMonthLabel(targetMonth),
    daysInMonth,
    firstWeekday,
    days,
  };
}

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

  const nonDupWorkouts = db
    .select()
    .from(workouts)
    .where(eq(workouts.isDuplicate, false))
    .all()
    .map((w) => ({ ...w, date: parseDatePrefix(w.startedAt) ?? today }));

  const nonDupActivities = db
    .select()
    .from(activities)
    .where(eq(activities.isDuplicate, false))
    .all()
    .map((a) => ({ ...a, date: parseDatePrefix(a.startedAt) ?? today }));

  const allDailyMetrics = db.select().from(dailyHealthMetrics).all();
  const allSleepSessions = db
    .select()
    .from(sleepSessions)
    .all()
    .map((s) => ({ ...s, date: parseDatePrefix(s.endedAt) ?? today }));
  const allBodyMeasurements = db
    .select()
    .from(bodyMeasurements)
    .all()
    .map((b) => ({ ...b, date: parseDatePrefix(b.measuredAt) ?? today }))
    .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const allPrs = db
    .select()
    .from(personalRecords)
    .all()
    .sort((a, b) => b.achievedAt.localeCompare(a.achievedAt));
  const allStrengthSnapshots = db
    .select()
    .from(strengthScoreSnapshots)
    .all()
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  const allBalanceSnapshots = db.select().from(muscleBalanceSnapshots).all();

  const setCountRows = db
    .select({
      workoutId: workoutSets.workoutId,
      count: sql<number>`count(*)`,
    })
    .from(workoutSets)
    .groupBy(workoutSets.workoutId)
    .all();
  const setCountsByWorkoutId = new Map<string, number>(
    setCountRows.map((row) => [row.workoutId, Number(row.count)]),
  );

  // Resolve inclusive UTC window
  const windowEndDate = today;
  let windowStartDate: string;
  if (options.range === '7D') {
    windowStartDate = addDaysToDateStr(today, -6);
  } else if (options.range === '30D') {
    windowStartDate = addDaysToDateStr(today, -29);
  } else if (options.range === '90D') {
    windowStartDate = addDaysToDateStr(today, -89);
  } else if (options.range === 'YTD') {
    windowStartDate = `${today.slice(0, 4)}-01-01`;
  } else {
    const candidateDates: string[] = [
      ...nonDupWorkouts.map((w) => w.date),
      ...nonDupActivities.map((a) => a.date),
      ...allDailyMetrics.map((m) => m.date),
      ...allSleepSessions.map((s) => s.date),
      ...allBodyMeasurements.map((b) => b.date),
    ].filter((d) => DATE_PREFIX_RE.test(d));
    const minDate =
      candidateDates.length > 0 ? candidateDates.sort()[0]! : addDaysToDateStr(today, -6);
    const clampedMin = minDate > today ? today : minDate;
    const sevenDayFloor = addDaysToDateStr(today, -6);
    windowStartDate = clampedMin > sevenDayFloor ? sevenDayFloor : clampedMin;
  }
  const windowDays = diffDaysInclusive(windowStartDate, windowEndDate);

  // Filter records to active window
  const workoutsInWindow = nonDupWorkouts.filter(
    (w) => w.date >= windowStartDate && w.date <= windowEndDate,
  );
  const dailyInWindow = allDailyMetrics
    .filter((m) => m.date >= windowStartDate && m.date <= windowEndDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  const sleepsInWindow = allSleepSessions.filter(
    (s) => s.date >= windowStartDate && s.date <= windowEndDate,
  );
  const bodyUpToEnd = allBodyMeasurements.filter((b) => b.date <= windowEndDate);
  const bodyInWindow = bodyUpToEnd.filter((b) => b.date >= windowStartDate);

  const hasAnyFitbodCache =
    nonDupWorkouts.length > 0 ||
    allPrs.length > 0 ||
    allStrengthSnapshots.length > 0 ||
    allBalanceSnapshots.length > 0;
  const hasAnyGoogleHealthCache =
    allDailyMetrics.length > 0 ||
    allSleepSessions.length > 0 ||
    nonDupActivities.length > 0 ||
    allBodyMeasurements.length > 0;

  const hasFitbodData = workoutsInWindow.length > 0;
  const hasGoogleHealthData =
    dailyInWindow.length > 0 ||
    sleepsInWindow.length > 0 ||
    bodyInWindow.length > 0 ||
    nonDupActivities.some((a) => a.date >= windowStartDate && a.date <= windowEndDate);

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

  const strengthUpToEnd = allStrengthSnapshots.filter(
    (s) => (parseDatePrefix(s.capturedAt) ?? today) <= windowEndDate,
  );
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
  const hrvInWindowRows = dailyInWindow.filter((m) => m.hrvMs !== null);
  const rhrInWindowRows = dailyInWindow.filter((m) => m.restingHeartRateBpm !== null);
  const latestHrvRow =
    hrvInWindowRows.length > 0 ? hrvInWindowRows[hrvInWindowRows.length - 1]! : null;
  const latestRhrRow =
    rhrInWindowRows.length > 0 ? rhrInWindowRows[rhrInWindowRows.length - 1]! : null;

  const avgHrvRaw = meanOf(hrvInWindowRows.map((m) => m.hrvMs!));
  const avgRhrRaw = meanOf(rhrInWindowRows.map((m) => m.restingHeartRateBpm!));

  const baselineStartDate = addDaysToDateStr(windowEndDate, -(BASELINE_LOOKBACK_DAYS - 1));
  const trailing30Rows = allDailyMetrics.filter(
    (m) => m.date >= baselineStartDate && m.date <= windowEndDate,
  );
  const trailingHrvValues = trailing30Rows
    .map((m) => m.hrvMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const trailingRhrValues = trailing30Rows
    .map((m) => m.restingHeartRateBpm)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const hrvRange = computeBaselineRange(
    latestHrvRow?.hrvMs ?? null,
    latestHrvRow?.rawJson,
    'daily-heart-rate-variability',
    trailingHrvValues,
  );
  const rhrRange = computeBaselineRange(
    latestRhrRow?.restingHeartRateBpm ?? null,
    latestRhrRow?.rawJson,
    'daily-resting-heart-rate',
    trailingRhrValues,
  );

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
  const recentPrs: DashboardPersonalRecord[] = allPrs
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

  // Muscle Load Analysis (per Q3)
  const muscleLoad = buildMuscleLoad(
    options.range,
    workoutsInWindow,
    setCountsByWorkoutId,
    allBalanceSnapshots,
  );

  // Monthly Attendance Calendar
  const targetMonth = options.month ?? getCurrentMonthIso(nowDate);
  const attendance = buildAttendanceMonth(targetMonth, nonDupWorkouts, nonDupActivities);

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
      workoutsTargetWeekly: settings.targets.workoutsPerWeek,
      workoutsTargetPeriod: scaleWeeklyTarget(settings.targets.workoutsPerWeek, windowDays),
      workoutsWeeklyAvg,
      strengthScore: latestStrength ? roundTo(latestStrength.overallScore, 1) : null,
      strengthScoreDelta,
      strengthScoreCapturedAt: latestStrength?.capturedAt ?? null,
      avgDailySteps,
      stepsTargetDaily: settings.targets.dailySteps,
      totalAzm,
      azmTargetWeekly: settings.targets.weeklyAzm,
      azmTargetPeriod: scaleWeeklyTarget(settings.targets.weeklyAzm, windowDays),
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
        targetSec: settings.targets.sleepSec,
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
        targetWeightKg: settings.targets.weightKg,
        targetBodyFatPct: settings.targets.bodyFatPct,
        measuredAt,
      },
      calories: {
        avgDailyKcal: avgCalRaw !== null ? Math.round(avgCalRaw) : null,
        targetDailyKcal: settings.targets.dailyCaloriesKcal,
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
