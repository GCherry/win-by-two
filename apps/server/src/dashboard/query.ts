import { and, eq, gte, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import {
  BASELINE_LOOKBACK_DAYS,
  getCurrentMonthIso,
  scaleWeeklyTarget,
  TIME_RANGES,
} from '@wb2/core/domain';
import { formatMonthLabel } from '@wb2/core/format';
import type {
  AttendanceCalendarDay,
  AttendanceCalendarMonth,
  DashboardAvailability,
  DashboardMuscleLoad,
  DashboardPersonalRecord,
  DashboardResponse,
  DualWavePoint,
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
import { computeBiometricBaseline } from '../domain/biometric-baseline.js';
import { computeMuscleLoad } from '../domain/muscle-load.js';
import {
  addDaysToUtcDateStr,
  DATE_PREFIX_RE,
  getSqlPaddedIsoWindowBounds,
  normalizePositiveTarget,
  parseDatePrefix,
  resolveTrailingUtcDateWindow,
  resolveUtcDateWindow,
  toUtcDateStr,
} from '../domain/window.js';

const MONTH_ISO_RE = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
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

function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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

function getMonthDateSpan(targetMonth: string): { startDate: string; endDate: string; daysInMonth: number } {
  const [y, m] = targetMonth.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  return {
    startDate: `${targetMonth}-01`,
    endDate: `${targetMonth}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth,
  };
}

function hasAnyFitbodCacheRow(db: Wb2Database): boolean {
  return (
    db.select({ id: workouts.id }).from(workouts).where(eq(workouts.isDuplicate, false)).limit(1).get() !== undefined ||
    db.select({ id: personalRecords.id }).from(personalRecords).limit(1).get() !== undefined ||
    db.select({ id: strengthScoreSnapshots.id }).from(strengthScoreSnapshots).limit(1).get() !== undefined ||
    db.select({ id: muscleBalanceSnapshots.id }).from(muscleBalanceSnapshots).limit(1).get() !== undefined
  );
}

function hasAnyGoogleHealthCacheRow(db: Wb2Database): boolean {
  return (
    db.select({ date: dailyHealthMetrics.date }).from(dailyHealthMetrics).limit(1).get() !== undefined ||
    db.select({ id: sleepSessions.id }).from(sleepSessions).limit(1).get() !== undefined ||
    db.select({ id: activities.id }).from(activities).where(eq(activities.isDuplicate, false)).limit(1).get() !== undefined ||
    db.select({ id: bodyMeasurements.id }).from(bodyMeasurements).limit(1).get() !== undefined
  );
}

function findEarliestCachedDate(db: Wb2Database): string | undefined {
  const candidates = [
    parseDatePrefix(
      db.select({ minVal: sql<string | null>`min(${workouts.startedAt})` })
        .from(workouts)
        .where(eq(workouts.isDuplicate, false))
        .get()?.minVal,
    ),
    parseDatePrefix(
      db.select({ minVal: sql<string | null>`min(${activities.startedAt})` })
        .from(activities)
        .where(eq(activities.isDuplicate, false))
        .get()?.minVal,
    ),
    parseDatePrefix(
      db.select({ minVal: sql<string | null>`min(${dailyHealthMetrics.date})` })
        .from(dailyHealthMetrics)
        .get()?.minVal,
    ),
    parseDatePrefix(
      db.select({ minVal: sql<string | null>`min(${sleepSessions.endedAt})` })
        .from(sleepSessions)
        .get()?.minVal,
    ),
    parseDatePrefix(
      db.select({ minVal: sql<string | null>`min(${bodyMeasurements.measuredAt})` })
        .from(bodyMeasurements)
        .get()?.minVal,
    ),
  ].filter((d): d is string => d !== null && DATE_PREFIX_RE.test(d));

  if (candidates.length === 0) {
    return undefined;
  }
  candidates.sort(compareUtf16);
  return candidates[0];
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
  let granularity: WaveGranularity;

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
      cursor = addDaysToUtcDateStr(cursor, 1);
    }
  } else if (range === '90D' || range === 'YTD') {
    granularity = 'week';
    let cursor = windowStartDate;
    while (cursor <= windowEndDate) {
      const candidateEnd = addDaysToUtcDateStr(cursor, 6);
      const endDate = candidateEnd > windowEndDate ? windowEndDate : candidateEnd;
      buckets.push({
        bucketKey: `${cursor}_${endDate}`,
        label: formatShortDayLabel(cursor),
        startDate: cursor,
        endDate,
      });
      cursor = addDaysToUtcDateStr(cursor, 7);
    }
  } else {
    granularity = 'month';
    const endMonth = windowEndDate.slice(0, 7);
    let cursorMonth = windowStartDate.slice(0, 7);
    while (cursorMonth <= endMonth) {
      const [y, m] = cursorMonth.split('-').map(Number);
      const { daysInMonth } = getMonthDateSpan(cursorMonth);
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
      dateCursor = addDaysToUtcDateStr(dateCursor, 1);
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
  nonDupWorkouts: ReadonlyArray<{ date: string }>,
  nonDupActivities: ReadonlyArray<{ date: string }>,
): AttendanceCalendarMonth {
  const [y, m] = targetMonth.split('-').map(Number);
  const firstDate = new Date(Date.UTC(y!, m! - 1, 1));
  const firstWeekday = firstDate.getUTCDay();
  const { daysInMonth } = getMonthDateSpan(targetMonth);

  const workoutCounts = new Map<string, number>();
  for (const w of nonDupWorkouts) {
    if (w.date.startsWith(targetMonth)) {
      workoutCounts.set(w.date, (workoutCounts.get(w.date) ?? 0) + 1);
    }
  }

  const activityCounts = new Map<string, number>();
  for (const a of nonDupActivities) {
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
