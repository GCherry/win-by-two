import {
  BASELINE_LOOKBACK_DAYS,
  BASELINE_MIN_SAMPLES,
  computePercentileRange,
  evaluateBaselineStatus,
} from '@wb2/core/domain';
import type { BiometricBaselineRange } from '@wb2/core/types';
import { clampLookbackDays } from './window.js';

export type BiometricRawKey = 'daily-heart-rate-variability' | 'daily-resting-heart-rate';

function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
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

  const min =
    asFiniteNumber(rangeObj.lowerBound) ??
    asFiniteNumber(rangeObj.min) ??
    asFiniteNumber(rangeObj.low);
  const max =
    asFiniteNumber(rangeObj.upperBound) ??
    asFiniteNumber(rangeObj.max) ??
    asFiniteNumber(rangeObj.high);

  if (min === null || max === null || min < 0 || max < 0 || min > max) {
    return null;
  }
  return { min: roundTo(min, 1), max: roundTo(max, 1) };
}

export interface ComputeBiometricBaselineOptions {
  latestValue: number | null;
  latestRawJson?: string | null;
  rawKey: BiometricRawKey;
  trailingSamples: readonly number[];
  lookbackDays?: number;
  minRequiredSamples?: number;
}

/**
 * Canonical biometric baseline calculation shared by Dashboard and Query layers.
 * Prefers Google's explicit `personalRange`, falls back to trailing p10-p90 labeled
 * `derived-${lookbackDays}d`, and always evaluates status against `latestValue`.
 */
export function computeBiometricBaseline(
  options: ComputeBiometricBaselineOptions,
): BiometricBaselineRange {
  const lookbackDays = clampLookbackDays(options.lookbackDays, BASELINE_LOOKBACK_DAYS, 1);
  const minRequiredSamples = options.minRequiredSamples ?? BASELINE_MIN_SAMPLES;
  const latestValue =
    options.latestValue !== null && Number.isFinite(options.latestValue)
      ? options.latestValue
      : null;
  const finiteSamples = options.trailingSamples.filter((v) => Number.isFinite(v));
  const sampleCount = finiteSamples.length;

  const explicit = extractGooglePersonalRange(options.latestRawJson, options.rawKey);
  if (explicit) {
    return {
      min: explicit.min,
      max: explicit.max,
      source: 'google',
      sampleCount,
      minRequiredSamples,
      status: evaluateBaselineStatus(
        latestValue,
        explicit.min,
        explicit.max,
        sampleCount,
        minRequiredSamples,
      ),
    };
  }

  if (sampleCount >= minRequiredSamples) {
    const derived = computePercentileRange(finiteSamples, 0.1, 0.9);
    if (derived) {
      return {
        min: derived.min,
        max: derived.max,
        source: `derived-${lookbackDays}d`,
        sampleCount,
        minRequiredSamples,
        status: evaluateBaselineStatus(
          latestValue,
          derived.min,
          derived.max,
          sampleCount,
          minRequiredSamples,
        ),
      };
    }
  }

  return {
    min: null,
    max: null,
    source: 'insufficient',
    sampleCount,
    minRequiredSamples,
    status: latestValue === null ? 'no-data' : 'building',
  };
}
