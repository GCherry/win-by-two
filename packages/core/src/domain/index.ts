import type {
  AppSettings,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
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


