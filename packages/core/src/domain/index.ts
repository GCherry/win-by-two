import { kgToDisplayVolume } from '../format/index.js';
import type {
  AppSettings,
  BaselineRangeStatus,
  DualWavePoint,
  SyncSourceStatus,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
  UpdateAppSettingsInput,
  UserTargets,
} from '../types/index.js';

export const TIME_RANGES: readonly TimeRange[] = ['7D', '30D', '90D', 'YTD', 'All'];

export const DEFAULT_TIME_RANGE: TimeRange = '7D';

export const THEME_PALETTES: readonly { id: ThemePalette; label: string }[] = [
  { id: 'mint-gold-black', label: 'Mint · Gold · Black' },
  { id: 'gold-black-white', label: 'Gold · Black · White' },
];

export const THEME_MODES: readonly ThemeMode[] = ['dark', 'light'];

export const DEFAULT_THEME_PALETTE: ThemePalette = 'mint-gold-black';

export const DEFAULT_THEME_MODE: ThemeMode = 'dark';

export const DEFAULT_UNIT_SYSTEM: UnitSystem = 'imperial';

export const DEFAULT_USER_TARGETS: UserTargets = {
  workoutsPerWeek: 4,
  dailySteps: 10000,
  weeklyAzm: 150,
  sleepSec: 28800,
  weightKg: null,
  bodyFatPct: null,
  dailyCaloriesKcal: null,
};

export interface ShellPreferences {
  palette: ThemePalette;
  mode: ThemeMode;
  units: UnitSystem;
  timeRange: TimeRange;
}

export function getInitialShellPreferences(): ShellPreferences {
  return {
    palette: DEFAULT_THEME_PALETTE,
    mode: DEFAULT_THEME_MODE,
    units: DEFAULT_UNIT_SYSTEM,
    timeRange: DEFAULT_TIME_RANGE,
  };
}

export function getDefaultAppSettings(updatedAt = new Date().toISOString()): AppSettings {
  return {
    unitSystem: DEFAULT_UNIT_SYSTEM,
    themePalette: DEFAULT_THEME_PALETTE,
    themeMode: DEFAULT_THEME_MODE,
    timeRange: DEFAULT_TIME_RANGE,
    targets: { ...DEFAULT_USER_TARGETS },
    updatedAt,
  };
}

export const DEFAULT_SYNC_SOURCES: readonly SyncSourceStatus[] = Object.freeze([
  Object.freeze({
    source: 'fitbod' as const,
    label: 'Fitbod MCP',
    state: 'disconnected' as const,
    lastSyncedAt: null,
    detail: 'Not connected yet',
  }),
  Object.freeze({
    source: 'google-health' as const,
    label: 'Google Health',
    state: 'disconnected' as const,
    lastSyncedAt: null,
    detail: 'Not connected yet',
  }),
]);

// Use empty updatedAt default so callers never stamp synthetic client timestamps into optimistic cache entries.
export function normalizeAppSettings(candidate?: Partial<AppSettings> | null): AppSettings {
  const defaults = getDefaultAppSettings('');
  if (!candidate) {
    return defaults;
  }
  return {
    unitSystem: candidate.unitSystem ?? defaults.unitSystem,
    themePalette: candidate.themePalette ?? defaults.themePalette,
    themeMode: candidate.themeMode ?? defaults.themeMode,
    timeRange: candidate.timeRange ?? defaults.timeRange,
    targets: {
      ...defaults.targets,
      ...(candidate.targets ?? {}),
    },
    updatedAt: candidate.updatedAt ?? defaults.updatedAt,
  };
}

export function mergeAppSettings(
  current: AppSettings,
  patch: UpdateAppSettingsInput,
): AppSettings {
  return {
    unitSystem: patch.unitSystem ?? current.unitSystem,
    themePalette: patch.themePalette ?? current.themePalette,
    themeMode: patch.themeMode ?? current.themeMode,
    timeRange: patch.timeRange ?? current.timeRange,
    targets: {
      ...current.targets,
      ...(patch.targets ?? {}),
    },
    updatedAt: current.updatedAt,
  };
}

export const SYNC_STALE_THRESHOLD_MS = 60 * 60 * 1000;
export const REFRESH_EXPIRY_WARNING_MS = 24 * 60 * 60 * 1000;

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function isRefreshTokenExpired(
  refreshTokenExpiresAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const expiresMs = parseIsoMs(refreshTokenExpiresAt);
  if (expiresMs === null) return false;
  return expiresMs <= nowMs;
}

export function isRefreshTokenExpiringSoon(
  refreshTokenExpiresAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const expiresMs = parseIsoMs(refreshTokenExpiresAt);
  if (expiresMs === null) return false;
  const remaining = expiresMs - nowMs;
  return remaining > 0 && remaining <= REFRESH_EXPIRY_WARNING_MS;
}

export function getRefreshTokenRemainingHours(
  refreshTokenExpiresAt: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  const expiresMs = parseIsoMs(refreshTokenExpiresAt);
  if (expiresMs === null) return null;
  return Math.max(0, Math.ceil((expiresMs - nowMs) / (60 * 60 * 1000)));
}

export function isSourceStale(
  lastSyncedAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const syncedMs = parseIsoMs(lastSyncedAt);
  if (syncedMs === null) return true;
  return nowMs - syncedMs > SYNC_STALE_THRESHOLD_MS;
}

export function formatSyncFreshness(
  lastSyncedAt: string | null | undefined,
  nowMs = Date.now(),
): string {
  const syncedMs = parseIsoMs(lastSyncedAt);
  if (syncedMs === null) return 'Never synced';
  const diffSec = Math.max(0, Math.floor((nowMs - syncedMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export const DEDUP_CROSS_SOURCE_START_WINDOW_MS = 15 * 60 * 1000;
export const DEDUP_CROSS_SOURCE_DURATION_TOLERANCE = 0.2;
export const DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS = 5 * 60 * 1000;

export const BASELINE_MIN_SAMPLES = 5;
export const BASELINE_LOOKBACK_DAYS = 30;
export const MUSCLE_NEGLECTED_THRESHOLD_PCT = 60;

/**
 * Canonical set volume formula shared across Fitbod ingestion, read-time extraction,
 * workout detail, and query views. Requires finite non-negative weight, strictly
 * positive reps (`reps > 0`), and a finite product.
 */
export function computeSetVolumeKg(
  weightKg: number | null,
  reps: number | null,
): number | null {
  if (
    weightKg === null ||
    !Number.isFinite(weightKg) ||
    weightKg < 0 ||
    reps === null ||
    !Number.isFinite(reps) ||
    reps <= 0
  ) {
    return null;
  }
  const volume = weightKg * reps;
  return Number.isFinite(volume) ? volume : null;
}

export interface TargetRingProgress {
  ratio: number;
  percent: number | null;
  hasTarget: boolean;
}

export function computeTargetRingProgress(
  actual: number | null,
  target: number | null,
): TargetRingProgress {
  if (target === null || !Number.isFinite(target) || target <= 0) {
    return { ratio: 0, percent: null, hasTarget: false };
  }
  if (actual === null || !Number.isFinite(actual)) {
    return { ratio: 0, percent: null, hasTarget: true };
  }
  const rawRatio = Math.max(0, actual) / target;
  return {
    ratio: Math.min(1, rawRatio),
    percent: Math.round(rawRatio * 100),
    hasTarget: true,
  };
}

export function scaleWeeklyTarget(
  weeklyTarget: number | null,
  windowDays: number,
): number | null {
  if (
    weeklyTarget === null ||
    !Number.isFinite(weeklyTarget) ||
    !Number.isFinite(windowDays) ||
    windowDays <= 0
  ) {
    return null;
  }
  if (weeklyTarget <= 0) {
    return 0;
  }
  if (windowDays <= 7) {
    return weeklyTarget;
  }
  const scaled = weeklyTarget * (windowDays / 7);
  if (!Number.isFinite(scaled)) {
    return null;
  }
  return Math.max(1, Math.round(scaled));
}

function interpolateSorted(sorted: readonly number[], percentile: number): number {
  if (sorted.length === 1) {
    return sorted[0]!;
  }
  const clamped = Math.min(1, Math.max(0, percentile));
  const idx = (sorted.length - 1) * clamped;
  const lowIdx = Math.floor(idx);
  const highIdx = Math.ceil(idx);
  if (lowIdx === highIdx) {
    return sorted[lowIdx]!;
  }
  const weight = idx - lowIdx;
  // Blend weights separately so opposite-sign extremes (e.g. -1e308, 1e308) do not overflow on subtraction.
  return sorted[lowIdx]! * (1 - weight) + sorted[highIdx]! * weight;
}

function roundTenthsSafe(value: number): number {
  const scaled = value * 10;
  return Number.isFinite(scaled) ? Math.round(scaled) / 10 : value;
}

export function computePercentileRange(
  values: readonly number[],
  lowPercentile = 0.1,
  highPercentile = 0.9,
): { min: number; max: number } | null {
  if (!Number.isFinite(lowPercentile) || !Number.isFinite(highPercentile)) {
    return null;
  }
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return null;
  }
  const clampedLow = Math.min(1, Math.max(0, lowPercentile));
  const clampedHigh = Math.min(1, Math.max(0, highPercentile));
  const low = Math.min(clampedLow, clampedHigh);
  const high = Math.max(clampedLow, clampedHigh);
  const sorted = [...finite].sort((a, b) => a - b);
  const min = roundTenthsSafe(interpolateSorted(sorted, low));
  const max = roundTenthsSafe(interpolateSorted(sorted, high));
  return min <= max ? { min, max } : { min: max, max: min };
}

export function evaluateBaselineStatus(
  value: number | null,
  min: number | null,
  max: number | null,
  sampleCount: number,
  minRequiredSamples = BASELINE_MIN_SAMPLES,
): BaselineRangeStatus {
  if (value === null || !Number.isFinite(value)) {
    return 'no-data';
  }
  if (min === null || max === null || !Number.isFinite(min) || !Number.isFinite(max)) {
    return sampleCount < minRequiredSamples ? 'building' : 'no-data';
  }
  if (value < min) {
    return 'below';
  }
  if (value > max) {
    return 'above';
  }
  return 'in-range';
}

export interface ShapedDualWavePoint {
  bucketKey: string;
  label: string;
  startDate: string;
  endDate: string;
  volumeDisplay: number | null;
  hrvMs: number | null;
  workoutCount: number;
}

export interface ShapedDualWaveSeries {
  points: ShapedDualWavePoint[];
  volumeUnitLabel: 'lb' | 'kg';
  hasVolumeData: boolean;
  hasHrvData: boolean;
}

export function shapeDualWaveSeries(
  points: readonly DualWavePoint[],
  units: UnitSystem,
): ShapedDualWaveSeries {
  let hasVolumeData = false;
  let hasHrvData = false;

  const shaped = points.map((point) => {
    const volumeDisplay =
      point.volumeKg !== null && Number.isFinite(point.volumeKg)
        ? kgToDisplayVolume(point.volumeKg, units)
        : null;
    if (volumeDisplay !== null && volumeDisplay > 0) {
      hasVolumeData = true;
    }
    const hrvMs = point.hrvMs !== null && Number.isFinite(point.hrvMs) ? point.hrvMs : null;
    if (hrvMs !== null) {
      hasHrvData = true;
    }
    return {
      bucketKey: point.bucketKey,
      label: point.label,
      startDate: point.startDate,
      endDate: point.endDate,
      volumeDisplay,
      hrvMs,
      workoutCount: point.workoutCount,
    };
  });

  return {
    points: shaped,
    volumeUnitLabel: units === 'imperial' ? 'lb' : 'kg',
    hasVolumeData,
    hasHrvData,
  };
}

export function getCurrentMonthIso(date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function shiftMonthIso(monthIso: string, deltaMonths: number): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthIso);
  if (!match || !Number.isFinite(deltaMonths)) {
    return monthIso;
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const totalMonths = year * 12 + monthIndex + Math.trunc(deltaMonths);
  if (!Number.isSafeInteger(totalMonths)) {
    return monthIso;
  }
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  if (targetYear < 0 || targetYear > 9999) {
    return monthIso;
  }
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}`;
}


export * from './conversations.js';
export * from './export.js';
export * from './peloton.js';
export * from './personal-records-search.js';
