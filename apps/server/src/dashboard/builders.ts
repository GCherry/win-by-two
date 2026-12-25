import { eq, sql } from 'drizzle-orm';
import { getCurrentMonthIso, TIME_RANGES } from '@wb2/core/domain';
import { formatMonthLabel } from '@wb2/core/format';
import type {
  AttendanceCalendarDay,
  AttendanceCalendarMonth,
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
} from '../db/schema.js';
import {
  addDaysToUtcDateStr,
  DATE_PREFIX_RE,
  parseDatePrefix,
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

export function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function formatShortDayLabel(dateStr: string): string {
  const [, monthStr, dayStr] = dateStr.split('-');
  const monthIdx = Number(monthStr) - 1;
  return `${SHORT_MONTHS[monthIdx] ?? monthStr} ${Number(dayStr)}`;
}

export function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return sum / values.length;
}

export function getMonthDateSpan(targetMonth: string): { startDate: string; endDate: string; daysInMonth: number } {
  const [y, m] = targetMonth.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  return {
    startDate: `${targetMonth}-01`,
    endDate: `${targetMonth}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth,
  };
}

export function hasAnyFitbodCacheRow(db: Wb2Database): boolean {
  return (
    db.select({ id: workouts.id }).from(workouts).where(eq(workouts.isDuplicate, false)).limit(1).get() !== undefined ||
    db.select({ id: personalRecords.id }).from(personalRecords).limit(1).get() !== undefined ||
    db.select({ id: strengthScoreSnapshots.id }).from(strengthScoreSnapshots).limit(1).get() !== undefined ||
    db.select({ id: muscleBalanceSnapshots.id }).from(muscleBalanceSnapshots).limit(1).get() !== undefined
  );
}

export function hasAnyGoogleHealthCacheRow(db: Wb2Database): boolean {
  return (
    db.select({ date: dailyHealthMetrics.date }).from(dailyHealthMetrics).limit(1).get() !== undefined ||
    db.select({ id: sleepSessions.id }).from(sleepSessions).limit(1).get() !== undefined ||
    db.select({ id: activities.id }).from(activities).where(eq(activities.isDuplicate, false)).limit(1).get() !== undefined ||
    db.select({ id: bodyMeasurements.id }).from(bodyMeasurements).limit(1).get() !== undefined
  );
}

export function findEarliestCachedDate(db: Wb2Database): string | undefined {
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

export function buildWaveSeries(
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

export function buildAttendanceMonth(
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
