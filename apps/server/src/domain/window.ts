import { TIME_RANGES } from '@wb2/core/domain';
import type { QueryWindow, TimeRange } from '@wb2/core/types';

export const DAY_MS = 86_400_000;
export const DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

export function toUtcDateStr(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = DATE_PREFIX_RE.exec(raw);
  return match ? match[0] : null;
}

export function parseUtcDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
}

export const MAX_LOOKBACK_DAYS = 3650;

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
 */
export function resolveQueryWindow(
  params: { range?: TimeRange; from?: string; to?: string } | undefined,
  defaultRange: TimeRange,
  nowDate: Date,
): QueryWindow {
  const range: TimeRange =
    params?.range && TIME_RANGES.includes(params.range) ? params.range : defaultRange;
  const toIso = params?.to ? normalizeEndBound(params.to) : nowDate.toISOString();
  const toMs = parseTimestampMs(toIso) ?? nowDate.getTime();
  const toDate = new Date(toMs);

  if (params?.from) {
    const fromMs = parseTimestampMs(params.from);
    if (fromMs !== null) {
      return {
        range,
        from: new Date(fromMs).toISOString(),
        to: toDate.toISOString(),
      };
    }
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
