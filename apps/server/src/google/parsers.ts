import type { ActivitySessionMetrics } from '@wb2/core/types';
import type { DailyRollUpDataType } from './client.js';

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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNumber(value: unknown): number | null {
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

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function roundFinite(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  return Number.isFinite(scaled) ? Math.round(scaled) / factor : value;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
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

function parseDurationSec(value: unknown): number | null {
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

function extractCivilDateString(value: unknown): string | null {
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

function extractIsoTimestamp(value: unknown): string | null {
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

export function parseDailyRollUpPoint(
  dataType: DailyRollUpDataType,
  raw: Record<string, unknown>,
): ParsedDailyMetricPatch | null {
  const startTime = asRecord(raw.startTime) ?? asRecord(raw.civilStartTime);
  const interval = asRecord(raw.interval);
  const date =
    extractCivilDateString(startTime) ??
    extractCivilDateString(interval?.civilStartTime) ??
    extractCivilDateString(interval?.startTime) ??
    extractCivilDateString(raw.date);

  if (!date) {
    return null;
  }

  if (dataType === 'steps') {
    const stepsObj = asRecord(raw.steps) ?? asRecord(raw.value);
    const val =
      asNumber(stepsObj?.countSum) ??
      asNumber(stepsObj?.count) ??
      asNumber(raw.countSum) ??
      asNumber(raw.count);
    if (val === null) return null;
    return {
      date,
      steps: Math.round(val),
      rawKey: 'steps',
      raw,
    };
  }

  if (dataType === 'active-zone-minutes') {
    const azmObj = asRecord(raw.activeZoneMinutes) ?? asRecord(raw.value);
    const val =
      asNumber(azmObj?.activeZoneMinutesSum) ??
      asNumber(azmObj?.activeZoneMinutes) ??
      asNumber(azmObj?.minutesSum) ??
      asNumber(azmObj?.minutes) ??
      asNumber(raw.activeZoneMinutesSum);
    if (val === null) return null;
    return {
      date,
      activeZoneMinutes: Math.round(val),
      rawKey: 'active-zone-minutes',
      raw,
    };
  }

  const calObj = asRecord(raw.totalCalories) ?? asRecord(raw.calories) ?? asRecord(raw.value);
  const val =
    asNumber(calObj?.kcalSum) ??
    asNumber(calObj?.kcal) ??
    asNumber(calObj?.caloriesSum) ??
    asNumber(calObj?.calories) ??
    asNumber(raw.kcalSum);
  if (val === null) return null;
  return {
    date,
    caloriesKcal: Math.round(val),
    rawKey: 'total-calories',
    raw,
  };
}

export function parseDailyBiometricPoint(
  dataType: 'daily-resting-heart-rate' | 'daily-heart-rate-variability',
  raw: Record<string, unknown>,
): ParsedDailyMetricPatch | null {
  if (dataType === 'daily-resting-heart-rate') {
    const inner = asRecord(raw.dailyRestingHeartRate) ?? raw;
    const date =
      extractCivilDateString(inner.date) ??
      extractCivilDateString(raw.date) ??
      extractCivilDateString(inner.sampleTime) ??
      extractCivilDateString(raw.sampleTime);
    const bpm =
      asNumber(inner.beatsPerMinute) ??
      asNumber(inner.restingHeartRateBpm) ??
      asNumber(inner.bpm);
    if (!date || bpm === null) return null;
    return {
      date,
      restingHeartRateBpm: roundFinite(bpm, 1),
      rawKey: 'daily-resting-heart-rate',
      raw,
    };
  }

  const inner = asRecord(raw.dailyHeartRateVariability) ?? raw;
  const date =
    extractCivilDateString(inner.date) ??
    extractCivilDateString(raw.date) ??
    extractCivilDateString(inner.sampleTime) ??
    extractCivilDateString(raw.sampleTime);
  const hrv =
    asNumber(inner.dailyRmssd) ??
    asNumber(inner.rmssdMs) ??
    asNumber(inner.averageRmssdMs) ??
    asNumber(inner.hrvMs);
  if (!date || hrv === null) return null;
  return {
    date,
    hrvMs: roundFinite(hrv, 1),
    rawKey: 'daily-heart-rate-variability',
    raw,
  };
}

export function parseSleepDataPoint(raw: Record<string, unknown>): ParsedSleepSession | null {
  const inner = asRecord(raw.sleep) ?? raw;
  const interval = asRecord(inner.interval) ?? asRecord(raw.interval);
  const startedAt =
    extractIsoTimestamp(interval?.startTime) ?? extractIsoTimestamp(inner.startTime);
  const endedAt = extractIsoTimestamp(interval?.endTime) ?? extractIsoTimestamp(inner.endTime);

  if (!startedAt || !endedAt) {
    return null;
  }

  const rawComputedDuration = Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
  const computedDuration = Number.isFinite(rawComputedDuration) ? Math.max(0, rawComputedDuration) : 0;
  const durationSec = parseDurationSec(inner.duration) ?? computedDuration;

  const summary = asRecord(inner.stagesSummary) ?? asRecord(inner.summary);
  let deepSec = parseDurationSec(summary?.deepDuration) ?? asNumber(summary?.deepSec);
  let lightSec = parseDurationSec(summary?.lightDuration) ?? asNumber(summary?.lightSec);
  let remSec = parseDurationSec(summary?.remDuration) ?? asNumber(summary?.remSec);
  let awakeSec = parseDurationSec(summary?.awakeDuration) ?? asNumber(summary?.awakeSec);

  if (
    deepSec === null &&
    lightSec === null &&
    remSec === null &&
    awakeSec === null &&
    Array.isArray(inner.stages)
  ) {
    let deep = 0;
    let light = 0;
    let rem = 0;
    let awake = 0;
    let sawStage = false;

    for (const rawStage of inner.stages) {
      const stage = asRecord(rawStage);
      if (!stage) continue;
      const stageType = asString(stage.type ?? stage.stage)?.toUpperCase();
      const stageInterval = asRecord(stage.interval);
      const sStart = extractIsoTimestamp(stageInterval?.startTime ?? stage.startTime);
      const sEnd = extractIsoTimestamp(stageInterval?.endTime ?? stage.endTime);
      const stageDelta =
        sStart && sEnd ? Math.round((Date.parse(sEnd) - Date.parse(sStart)) / 1000) : 0;
      const sec =
        parseDurationSec(stage.duration) ?? (Number.isFinite(stageDelta) ? Math.max(0, stageDelta) : 0);

      if (!stageType) continue;
      sawStage = true;
      if (stageType.includes('DEEP')) deep += sec;
      else if (stageType.includes('LIGHT')) light += sec;
      else if (stageType.includes('REM')) rem += sec;
      else if (stageType.includes('AWAKE')) awake += sec;
    }

    if (sawStage) {
      deepSec = deep;
      lightSec = light;
      remSec = rem;
      awakeSec = awake;
    }
  }

  const metadata = asRecord(inner.metadata);
  let efficiency =
    asNumber(inner.efficiency) ??
    asNumber(metadata?.efficiency) ??
    asNumber(summary?.efficiency);

  if (
    efficiency === null &&
    durationSec > 0 &&
    (deepSec !== null || lightSec !== null || remSec !== null)
  ) {
    const asleep = (deepSec ?? 0) + (lightSec ?? 0) + (remSec ?? 0);
    const ratioPct = (asleep / durationSec) * 100;
    efficiency = Number.isFinite(ratioPct) ? roundFinite(ratioPct, 1) : null;
  }

  if (efficiency !== null) {
    efficiency = Math.min(100, Math.max(0, efficiency));
  }

  const externalId = asString(raw.name) ?? asString(raw.id) ?? `${startedAt}_${endedAt}`;
  return {
    id: `google-health:sleep:${externalId}`,
    startedAt,
    endedAt,
    durationSec,
    deepSec: deepSec !== null ? Math.round(deepSec) : null,
    lightSec: lightSec !== null ? Math.round(lightSec) : null,
    remSec: remSec !== null ? Math.round(remSec) : null,
    awakeSec: awakeSec !== null ? Math.round(awakeSec) : null,
    efficiency,
    rawJson: JSON.stringify(raw),
  };
}

export function parseExerciseDataPoint(raw: Record<string, unknown>): ParsedActivity | null {
  const inner = asRecord(raw.exercise) ?? raw;
  const interval = asRecord(inner.interval) ?? asRecord(raw.interval);
  const startedAt =
    extractIsoTimestamp(interval?.startTime) ?? extractIsoTimestamp(inner.startTime);
  const endedAt = extractIsoTimestamp(interval?.endTime) ?? extractIsoTimestamp(inner.endTime);

  if (!startedAt || !endedAt) {
    return null;
  }

  const rawComputedDuration = Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
  const computedDuration = Number.isFinite(rawComputedDuration) ? Math.max(0, rawComputedDuration) : 0;
  const durationSec =
    parseDurationSec(inner.activeDuration) ??
    parseDurationSec(inner.duration) ??
    computedDuration;

  const metrics = asRecord(inner.metricsSummary) ?? asRecord(inner.metrics);
  const distanceMm = asNumber(metrics?.distanceMillimeters);
  const distanceM =
    distanceMm !== null
      ? roundFinite(distanceMm / 1000, 2)
      : (asNumber(metrics?.distanceMeters) ?? asNumber(inner.distanceM));

  const calories =
    asNumber(metrics?.caloriesKcal) ??
    asNumber(metrics?.calories) ??
    asNumber(inner.caloriesKcal);

  const name =
    asString(inner.displayName) ??
    asString(inner.exerciseType) ??
    asString(inner.activityName) ??
    'Activity';

  const externalId = asString(raw.name) ?? asString(raw.id) ?? `${startedAt}_${name}`;
  return {
    id: `google-health:exercise:${externalId}`,
    source: 'google-health',
    externalId,
    name,
    startedAt,
    endedAt,
    durationSec,
    distanceM,
    caloriesKcal: calories !== null ? Math.round(calories) : null,
    rawJson: JSON.stringify(raw),
  };
}

export function parseBodyMeasurementDataPoint(
  dataType: 'weight' | 'body-fat',
  raw: Record<string, unknown>,
): ParsedBodyMeasurement | null {
  if (dataType === 'weight') {
    const inner = asRecord(raw.weight) ?? raw;
    const measuredAt =
      extractIsoTimestamp(inner.sampleTime) ??
      extractIsoTimestamp(raw.sampleTime) ??
      extractIsoTimestamp(inner.measuredAt);
    const weightGrams = asNumber(inner.weightGrams);
    const weightKg =
      weightGrams !== null
        ? roundFinite(weightGrams / 1000, 3)
        : (asNumber(inner.weightKg) ?? asNumber(inner.kilograms));

    if (!measuredAt || weightKg === null) {
      return null;
    }

    const externalId = asString(raw.name) ?? asString(raw.id) ?? measuredAt;
    return {
      id: `google-health:weight:${externalId}`,
      measuredAt,
      weightKg,
      bodyFatPct: null,
      source: 'google-health',
      rawJson: JSON.stringify(raw),
    };
  }

  const inner = asRecord(raw.bodyFat) ?? raw;
  const measuredAt =
    extractIsoTimestamp(inner.sampleTime) ??
    extractIsoTimestamp(raw.sampleTime) ??
    extractIsoTimestamp(inner.measuredAt);
  const bodyFatPct =
    asNumber(inner.percentage) ?? asNumber(inner.bodyFatPct) ?? asNumber(inner.percent);

  if (!measuredAt || bodyFatPct === null) {
    return null;
  }

  const externalId = asString(raw.name) ?? asString(raw.id) ?? measuredAt;
  return {
    id: `google-health:body-fat:${externalId}`,
    measuredAt,
    weightKg: null,
    bodyFatPct: roundFinite(bodyFatPct, 2),
    source: 'google-health',
    rawJson: JSON.stringify(raw),
  };
}

function safeParseJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function extractGooglePersonalRange(
  rawJson: string | null | undefined,
  rawKey: BiometricRawKey,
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
  const min = asNumber(rangeObj.lowerBound) ?? asNumber(rangeObj.min) ?? asNumber(rangeObj.low);
  const max = asNumber(rangeObj.upperBound) ?? asNumber(rangeObj.max) ?? asNumber(rangeObj.high);
  if (min === null || max === null || min < 0 || max < 0 || min > max) return null;
  return { min: roundFinite(min, 1), max: roundFinite(max, 1) };
}

export function extractActivitySessionMetrics(rawJson: string): ActivitySessionMetrics {
  const root = safeParseJson(rawJson);
  if (!root) {
    return {
      exerciseType: null,
      avgHeartRateBpm: null,
      maxHeartRateBpm: null,
      activeZoneMinutes: null,
      steps: null,
      elevationGainM: null,
    };
  }
  const inner = asRecord(root.exercise) ?? root;
  const metricsSummary = asRecord(inner.metricsSummary) ?? asRecord(inner.metrics);
  const elevDirect = asNumber(
    metricsSummary?.elevationGainMeters ?? inner.elevationGainM ?? inner.elevationGainMeters,
  );
  const elevMm = asNumber(
    metricsSummary?.elevationGainMillimeters ?? inner.elevationGainMillimeters,
  );
  const elevationGainM =
    elevDirect !== null ? elevDirect : elevMm !== null ? roundFinite(elevMm / 1000, 2) : null;
  return {
    exerciseType: asString(inner.exerciseType ?? inner.activityType ?? root.exerciseType),
    avgHeartRateBpm: asNumber(
      metricsSummary?.averageHeartRateBeatsPerMinute ??
        metricsSummary?.avgHeartRateBpm ??
        inner.averageHeartRate ??
        inner.avgHeartRateBpm,
    ),
    maxHeartRateBpm: asNumber(
      metricsSummary?.maxHeartRateBeatsPerMinute ??
        metricsSummary?.maxHeartRateBpm ??
        inner.maxHeartRate ??
        inner.maxHeartRateBpm,
    ),
    activeZoneMinutes: asNumber(metricsSummary?.activeZoneMinutes ?? inner.activeZoneMinutes),
    steps: asNumber(metricsSummary?.steps ?? inner.steps),
    elevationGainM,
  };
}
