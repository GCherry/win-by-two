export type BiometricRawKey = 'daily-heart-rate-variability' | 'daily-resting-heart-rate';

export interface ParsedDailyMetricPatch {
  date: string;
  steps?: number;
  activeZoneMinutes?: number;
  caloriesKcal?: number;
  restingHeartRateBpm?: number;
  hrvMs?: number;
  rawKey: string;
  raw: Record<string, unknown>;
}

export interface ParsedSleepSession {
  id: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  deepSec: number | null;
  lightSec: number | null;
  remSec: number | null;
  awakeSec: number | null;
  efficiency: number | null;
  rawJson: string;
}

export interface ParsedActivity {
  id: string;
  source: 'google-health';
  externalId: string;
  name: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  distanceM: number | null;
  caloriesKcal: number | null;
  rawJson: string;
}

export interface ParsedBodyMeasurement {
  id: string;
  measuredAt: string;
  weightKg: number | null;
  bodyFatPct: number | null;
  source: 'google-health';
  rawJson: string;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asNumber(value: unknown): number | null {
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

export function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export function roundFinite(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  return Number.isFinite(scaled) ? Math.round(scaled) / factor : value;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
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
  // Date.UTC maps years 0..99 into 1900..1999; restore exact year before round-tripping.
  dt.setUTCFullYear(year);
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function parseDurationSec(value: unknown): number | null {
  const num = asNumber(value);
  if (num !== null) {
    return num >= 0 ? Math.round(num) : null;
  }
  const str = asString(value);
  if (!str) return null;
  // Protobuf Duration format e.g. "28800s" or "28800.5s"
  const secMatch = /^(\d+(?:\.\d+)?)s$/i.exec(str);
  if (secMatch) {
    const parsed = Number(secMatch[1]);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
  }
  return null;
}

export function extractCivilDateString(value: unknown): string | null {
  const direct = asString(value);
  if (direct) {
    const isoDate = /^(\d{4})-(\d{2})-(\d{2})/.exec(direct);
    if (isoDate) {
      const year = Number(isoDate[1]);
      const month = Number(isoDate[2]);
      const day = Number(isoDate[3]);
      if (isValidCalendarDate(year, month, day)) {
        return `${isoDate[1]!}-${isoDate[2]!}-${isoDate[3]!}`;
      }
    }
  }

  const obj = asRecord(value);
  if (!obj) return null;

  const year = asNumber(obj.year);
  const month = asNumber(obj.month);
  const day = asNumber(obj.day);
  if (year !== null && month !== null && day !== null && isValidCalendarDate(year, month, day)) {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  if (obj.date) {
    return extractCivilDateString(obj.date);
  }
  return null;
}

export function extractIsoTimestamp(value: unknown): string | null {
  const direct = asString(value);
  if (direct) {
    const ms = Date.parse(direct);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  const obj = asRecord(value);
  if (!obj) return null;
  return (
    extractIsoTimestamp(obj.physicalTime) ??
    extractIsoTimestamp(obj.startTime) ??
    extractIsoTimestamp(obj.time)
  );
}

export function safeParseJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}
