import type { DailyRollUpDataType } from './client.js';
import {
  asNumber,
  asRecord,
  asString,
  extractCivilDateString,
  extractIsoTimestamp,
  roundFinite,
  safeParseJson,
  type BiometricRawKey,
  type ParsedBodyMeasurement,
  type ParsedDailyMetricPatch,
} from './parser-utils.js';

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
