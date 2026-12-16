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
