import {
  BASELINE_LOOKBACK_DAYS,
  BASELINE_MIN_SAMPLES,
  computePercentileRange,
  evaluateBaselineStatus,
} from '@wb2/core/domain';
import type { BiometricBaselineRange } from '@wb2/core/types';
import {
  extractGooglePersonalRange,
  type BiometricRawKey,
} from '../google/parsers.js';
import { clampLookbackDays } from './window.js';

export { extractGooglePersonalRange, type BiometricRawKey };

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
