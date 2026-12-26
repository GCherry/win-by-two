import { TIME_RANGES } from '@wb2/core/domain';
import type { QueryWindow, TimeRange } from '@wb2/core/types';
import { compareUtf16 } from '../shared/sort.js';

export const DAY_MS = 86_400_000;
export const DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
const LEADING_CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
export const MAX_LOOKBACK_DAYS = 3650;
export const BASELINE_LOOKBACK_MIN_DAYS = 7;
export const BASELINE_LOOKBACK_MAX_DAYS = 365;

export class QueryWindowValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'QueryWindowValidationError';
  }
}

function isValidCalendarDatePrefix(trimmed: string): boolean {
  const match = LEADING_CALENDAR_DATE_RE.exec(trimmed);
  if (!match) {
    return true;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  dt.setUTCFullYear(year);
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function toUtcDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = DATE_PREFIX_RE.exec(trimmed);
  if (!match) return null;
  return isValidCalendarDatePrefix(trimmed) ? match[0] : null;
}

export function parseUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
}

export function clampLookbackDays(
  days: number | undefined,
  fallback: number,
  min = 1,
  max = MAX_LOOKBACK_DAYS,
): number {
  if (days === undefined || !Number.isFinite(days)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.floor(days)));
}

export function addDaysToUtcDateStr(dateStr: string, days: number): string {
  if (!Number.isFinite(days)) {
    return dateStr;
  }
  const dt = parseUtcDate(dateStr);
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(days));
  return toUtcDateStr(dt);
}

export function diffDaysInclusive(startStr: string, endStr: string): number {
  const startMs = parseUtcDate(startStr).getTime();
  const endMs = parseUtcDate(endStr).getTime();
  return Math.max(1, Math.round((endMs - startMs) / DAY_MS) + 1);
}

export function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (LEADING_CALENDAR_DATE_RE.test(trimmed) && !isValidCalendarDatePrefix(trimmed)) {
    return null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Converts a timestamp string (including non-UTC offsets crossing midnight) into its UTC `YYYY-MM-DD` date.
 * Returns `null` for empty or malformed timestamps.
 */
export function toUtcDateFromTimestamp(raw: string | null | undefined): string | null {
  const ms = parseTimestampMs(raw);
  return ms === null ? null : toUtcDateStr(new Date(ms));
}

/**
 * Compares two timestamp strings chronologically by parsed epoch ms, falling back
 * to UTF-16 ordering for ties or unparseable values.
 */
export function compareTimestampsAsc(a: string, b: string): number {
  const aMs = parseTimestampMs(a);
  const bMs = parseTimestampMs(b);
  if (aMs !== null && bMs !== null && aMs !== bMs) {
    return aMs - bMs;
  }
  if (aMs !== null && bMs === null) return -1;
  if (aMs === null && bMs !== null) return 1;
  return compareUtf16(a, b);
}

function normalizeEndBound(rawTo: string): string {
  const trimmed = rawTo.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T23:59:59.999Z`;
  }
  return trimmed;
}

/**
 * Parses a user-supplied `from`/`to` query window bound strictly (requires a `YYYY-MM-DD` prefix
 * and a valid calendar date). Expands date-only `to` bounds to `23:59:59.999Z`.
 */
export function parseQueryWindowBoundMs(raw: string, bound: 'from' | 'to'): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !DATE_PREFIX_RE.test(trimmed)) {
    return null;
  }
  const candidate = bound === 'to' ? normalizeEndBound(trimmed) : trimmed;
  return parseTimestampMs(candidate);
}

/**
 * Resolves inclusive UTC `[windowStartDate, windowEndDate]` and inclusive `windowDays`.
 * `7D` spans `today - 6` through `today` (7 calendar days inclusive).
 */
export function resolveUtcDateWindow(
  range: TimeRange,
  now: Date,
  earliestDate?: string,
): { windowStartDate: string; windowEndDate: string; windowDays: number } {
  const today = toUtcDateStr(now);
  let windowStartDate: string;

  if (range === '7D') {
    windowStartDate = addDaysToUtcDateStr(today, -6);
  } else if (range === '30D') {
    windowStartDate = addDaysToUtcDateStr(today, -29);
  } else if (range === '90D') {
    windowStartDate = addDaysToUtcDateStr(today, -89);
  } else if (range === 'YTD') {
    windowStartDate = `${today.slice(0, 4)}-01-01`;
  } else {
    const sevenDayFloor = addDaysToUtcDateStr(today, -6);
    const parsedEarliest = parseDatePrefix(earliestDate);
    const minDate = parsedEarliest ?? sevenDayFloor;
    const clampedMin = minDate > today ? today : minDate;
    windowStartDate = clampedMin > sevenDayFloor ? sevenDayFloor : clampedMin;
  }

  return {
    windowStartDate,
    windowEndDate: today,
    windowDays: diffDaysInclusive(windowStartDate, today),
  };
}

/**
 * Resolves an inclusive trailing UTC calendar window ending on `endDate`.
 */
export function resolveTrailingUtcDateWindow(
  endDate: string,
  days: number,
): { startDate: string; endDate: string; days: number } {
  const safeDays = clampLookbackDays(days, 1, 1, MAX_LOOKBACK_DAYS);
  return {
    startDate: addDaysToUtcDateStr(endDate, -(safeDays - 1)),
    endDate,
    days: safeDays,
  };
}

/**
 * Resolves a typed-query ISO timestamp window aligned with inclusive UTC calendar semantics.
 * Fails closed with `QueryWindowValidationError` on malformed or inverted `from`/`to` bounds.
 */
export function resolveQueryWindow(
  params: { range?: TimeRange; from?: string; to?: string } | undefined,
  defaultRange: TimeRange,
  nowDate: Date,
): QueryWindow {
  const range: TimeRange =
    params?.range && TIME_RANGES.includes(params.range) ? params.range : defaultRange;

  let toMs: number;
  if (params?.to !== undefined) {
    const parsedTo = parseQueryWindowBoundMs(params.to, 'to');
    if (parsedTo === null) {
      throw new QueryWindowValidationError(`Invalid "to" timestamp "${params.to}"`);
    }
    toMs = parsedTo;
  } else {
    toMs = nowDate.getTime();
  }
  const toDate = new Date(toMs);

  if (params?.from !== undefined) {
    const fromMs = parseQueryWindowBoundMs(params.from, 'from');
    if (fromMs === null) {
      throw new QueryWindowValidationError(`Invalid "from" timestamp "${params.from}"`);
    }
    if (fromMs > toMs) {
      throw new QueryWindowValidationError(
        'Invalid date window: "from" must be earlier than or equal to "to"',
      );
    }
    return {
      range,
      from: new Date(fromMs).toISOString(),
      to: toDate.toISOString(),
    };
  }

  const from =
    range === 'All'
      ? null
      : `${resolveUtcDateWindow(range, toDate).windowStartDate}T00:00:00.000Z`;

  return {
    range,
    from,
    to: toDate.toISOString(),
  };
}

export function inIsoWindow(ts: string, window: QueryWindow): boolean {
  const ms = parseTimestampMs(ts);
  const toMs = parseTimestampMs(window.to) ?? Number.POSITIVE_INFINITY;
  if (ms === null || ms > toMs) return false;
  if (window.from !== null) {
    const fromMs = parseTimestampMs(window.from);
    if (fromMs !== null && ms < fromMs) return false;
  }
  return true;
}

export function inDateWindow(dateStr: string, window: QueryWindow): boolean {
  const toDate = window.to.slice(0, 10);
  if (dateStr > toDate) return false;
  if (window.from !== null) {
    const fromDate = window.from.slice(0, 10);
    if (dateStr < fromDate) return false;
  }
  return true;
}

/**
 * Pads SQLite ISO-string pre-filter bounds by +/-1 UTC day so lexical ordering
 * (`'Z'` > `'.'`) and non-UTC timezone offsets never drop valid boundary rows before JS checks.
 */
export function getSqlPaddedIsoWindowBounds(
  startDate: string | null,
  endDate: string,
): { lowerBound: string | null; upperBoundExclusive: string } {
  return {
    lowerBound: startDate ? addDaysToUtcDateStr(startDate, -1) : null,
    upperBoundExclusive: addDaysToUtcDateStr(endDate, 2),
  };
}

/**
 * Normalizes non-positive or non-finite targets identically to `null`.
 */
export function normalizePositiveTarget(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}
