import { eq } from 'drizzle-orm';
import {
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PALETTE,
  DEFAULT_TIME_RANGE,
  DEFAULT_UNIT_SYSTEM,
  DEFAULT_USER_TARGETS,
  THEME_MODES,
  THEME_PALETTES,
  TIME_RANGES,
} from '@wb2/core/domain';
import type {
  AppSettings,
  DataSourceId,
  SyncConnectionState,
  SyncErrorCode,
  SyncSourceStatus,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
  UpdateAppSettingsInput,
} from '@wb2/core/types';
import { projectOAuthTokenExpiry } from '../shared/oauth-lifecycle.js';
import type { Wb2Database } from './client.js';
import { appSettings, oauthTokens, syncState } from './schema.js';

const SETTINGS_ROW_ID = 1;
const VALID_UNITS: readonly UnitSystem[] = ['imperial', 'metric'];
const VALID_PALETTES: readonly ThemePalette[] = THEME_PALETTES.map((p) => p.id);
const VALID_MODES: readonly ThemeMode[] = THEME_MODES;
const VALID_RANGES: readonly TimeRange[] = TIME_RANGES;

const SOURCE_LABELS: Record<DataSourceId, string> = {
  fitbod: 'Fitbod MCP',
  'google-health': 'Google Health',
};

const VALID_SYNC_STATES: readonly SyncConnectionState[] = [
  'connected',
  'syncing',
  'needs-reconnect',
  'disconnected',
  'error',
];

export class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsValidationError';
  }
}

export function rowToAppSettings(row: typeof appSettings.$inferSelect): AppSettings {
  return {
    unitSystem: row.unitSystem as UnitSystem,
    themePalette: row.themePalette as ThemePalette,
    themeMode: row.themeMode as ThemeMode,
    timeRange: row.timeRange as TimeRange,
    targets: {
      workoutsPerWeek: row.targetWorkoutsPerWeek,
      dailySteps: row.targetDailySteps,
      weeklyAzm: row.targetWeeklyAzm,
      sleepSec: row.targetSleepSec,
      weightKg: row.targetWeightKg,
      bodyFatPct: row.targetBodyFatPct,
      dailyCaloriesKcal: row.targetDailyCaloriesKcal,
    },
    updatedAt: row.updatedAt,
  };
}

function assertNullableNumber(
  value: unknown,
  field: string,
  options: { min: number; max: number; integer?: boolean },
): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new SettingsValidationError(`${field} must be a finite number or null`);
  }
  if (options.integer && !Number.isInteger(value)) {
    throw new SettingsValidationError(`${field} must be an integer`);
  }
  if (value < options.min || value > options.max) {
    throw new SettingsValidationError(
      `${field} must be between ${options.min} and ${options.max}`,
    );
  }
  return value;
}

export function validateUpdateAppSettingsInput(raw: unknown): UpdateAppSettingsInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SettingsValidationError('Settings payload must be a JSON object');
  }
  const body = raw as Record<string, unknown>;
  const result: UpdateAppSettingsInput = {};

  if (body.unitSystem !== undefined) {
    if (!VALID_UNITS.includes(body.unitSystem as UnitSystem)) {
      throw new SettingsValidationError('unitSystem must be "imperial" or "metric"');
    }
    result.unitSystem = body.unitSystem as UnitSystem;
  }

  if (body.themePalette !== undefined) {
    if (!VALID_PALETTES.includes(body.themePalette as ThemePalette)) {
      throw new SettingsValidationError('Invalid themePalette');
    }
    result.themePalette = body.themePalette as ThemePalette;
  }

  if (body.themeMode !== undefined) {
    if (!VALID_MODES.includes(body.themeMode as ThemeMode)) {
      throw new SettingsValidationError('themeMode must be "dark" or "light"');
    }
    result.themeMode = body.themeMode as ThemeMode;
  }

  if (body.timeRange !== undefined) {
    if (!VALID_RANGES.includes(body.timeRange as TimeRange)) {
      throw new SettingsValidationError('Invalid timeRange');
    }
    result.timeRange = body.timeRange as TimeRange;
  }

  if (body.targets !== undefined) {
    if (!body.targets || typeof body.targets !== 'object' || Array.isArray(body.targets)) {
      throw new SettingsValidationError('targets must be an object');
    }
    const t = body.targets as Record<string, unknown>;
    const targets: NonNullable<UpdateAppSettingsInput['targets']> = {};

    const workoutsPerWeek = assertNullableNumber(t.workoutsPerWeek, 'targets.workoutsPerWeek', {
      min: 0,
      max: 21,
      integer: true,
    });
    if (workoutsPerWeek !== undefined) targets.workoutsPerWeek = workoutsPerWeek;

    const dailySteps = assertNullableNumber(t.dailySteps, 'targets.dailySteps', {
      min: 0,
      max: 100000,
      integer: true,
    });
    if (dailySteps !== undefined) targets.dailySteps = dailySteps;

    const weeklyAzm = assertNullableNumber(t.weeklyAzm, 'targets.weeklyAzm', {
      min: 0,
      max: 2000,
      integer: true,
    });
    if (weeklyAzm !== undefined) targets.weeklyAzm = weeklyAzm;

    const sleepSec = assertNullableNumber(t.sleepSec, 'targets.sleepSec', {
      min: 0,
      max: 86400,
      integer: true,
    });
    if (sleepSec !== undefined) targets.sleepSec = sleepSec;

    const weightKg = assertNullableNumber(t.weightKg, 'targets.weightKg', {
      min: 20,
      max: 350,
    });
    if (weightKg !== undefined) targets.weightKg = weightKg;

    const bodyFatPct = assertNullableNumber(t.bodyFatPct, 'targets.bodyFatPct', {
      min: 2,
      max: 70,
    });
    if (bodyFatPct !== undefined) targets.bodyFatPct = bodyFatPct;

    const dailyCaloriesKcal = assertNullableNumber(
      t.dailyCaloriesKcal,
      'targets.dailyCaloriesKcal',
      {
        min: 500,
        max: 10000,
        integer: true,
      },
    );
    if (dailyCaloriesKcal !== undefined) targets.dailyCaloriesKcal = dailyCaloriesKcal;

    result.targets = targets;
  }

  return result;
}

export function getOrInitAppSettings(db: Wb2Database): AppSettings {
  const existing = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, SETTINGS_ROW_ID))
    .get();

  if (existing) {
    return rowToAppSettings(existing);
  }

  const now = new Date().toISOString();
  db.insert(appSettings)
    .values({
      id: SETTINGS_ROW_ID,
      unitSystem: DEFAULT_UNIT_SYSTEM,
      themePalette: DEFAULT_THEME_PALETTE,
      themeMode: DEFAULT_THEME_MODE,
      timeRange: DEFAULT_TIME_RANGE,
      targetWorkoutsPerWeek: DEFAULT_USER_TARGETS.workoutsPerWeek,
      targetDailySteps: DEFAULT_USER_TARGETS.dailySteps,
      targetWeeklyAzm: DEFAULT_USER_TARGETS.weeklyAzm,
      targetSleepSec: DEFAULT_USER_TARGETS.sleepSec,
      targetWeightKg: DEFAULT_USER_TARGETS.weightKg,
      targetBodyFatPct: DEFAULT_USER_TARGETS.bodyFatPct,
      targetDailyCaloriesKcal: DEFAULT_USER_TARGETS.dailyCaloriesKcal,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .run();

  const initialized = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, SETTINGS_ROW_ID))
    .get();

  if (!initialized) {
    throw new Error('Failed to initialize app_settings row');
  }

  return rowToAppSettings(initialized);
}

export function updateAppSettings(
  db: Wb2Database,
  input: UpdateAppSettingsInput,
): AppSettings {
  const current = getOrInitAppSettings(db);
  const now = new Date().toISOString();

  const nextTargets = {
    workoutsPerWeek:
      input.targets?.workoutsPerWeek !== undefined
        ? input.targets.workoutsPerWeek
        : current.targets.workoutsPerWeek,
    dailySteps:
      input.targets?.dailySteps !== undefined
        ? input.targets.dailySteps
        : current.targets.dailySteps,
    weeklyAzm:
      input.targets?.weeklyAzm !== undefined
        ? input.targets.weeklyAzm
        : current.targets.weeklyAzm,
    sleepSec:
      input.targets?.sleepSec !== undefined
        ? input.targets.sleepSec
        : current.targets.sleepSec,
    weightKg:
      input.targets?.weightKg !== undefined
        ? input.targets.weightKg
        : current.targets.weightKg,
    bodyFatPct:
      input.targets?.bodyFatPct !== undefined
        ? input.targets.bodyFatPct
        : current.targets.bodyFatPct,
    dailyCaloriesKcal:
      input.targets?.dailyCaloriesKcal !== undefined
        ? input.targets.dailyCaloriesKcal
        : current.targets.dailyCaloriesKcal,
  };

  db.update(appSettings)
    .set({
      unitSystem: input.unitSystem ?? current.unitSystem,
      themePalette: input.themePalette ?? current.themePalette,
      themeMode: input.themeMode ?? current.themeMode,
      timeRange: input.timeRange ?? current.timeRange,
      targetWorkoutsPerWeek: nextTargets.workoutsPerWeek,
      targetDailySteps: nextTargets.dailySteps,
      targetWeeklyAzm: nextTargets.weeklyAzm,
      targetSleepSec: nextTargets.sleepSec,
      targetWeightKg: nextTargets.weightKg,
      targetBodyFatPct: nextTargets.bodyFatPct,
      targetDailyCaloriesKcal: nextTargets.dailyCaloriesKcal,
      updatedAt: now,
    })
    .where(eq(appSettings.id, SETTINGS_ROW_ID))
    .run();

  return getOrInitAppSettings(db);
}

export interface SyncStateAndTokenRows {
  syncStateRows: Array<typeof syncState.$inferSelect>;
  tokenRows: Array<typeof oauthTokens.$inferSelect>;
}

export function readSyncStateAndTokenRows(db: Wb2Database): SyncStateAndTokenRows {
  return {
    syncStateRows: db.select().from(syncState).all(),
    tokenRows: db.select().from(oauthTokens).all(),
  };
}

export interface SyncSourceStatusOptions {
  nowMs?: number;
  googleOAuthConfigured?: boolean;
  fitbodOAuthConfigured?: boolean;
  preloaded?: SyncStateAndTokenRows;
}

const VALID_ERROR_CODES: readonly SyncErrorCode[] = [
  'token_expired',
  'auth_revoked',
  'rate_limited',
  'upstream_error',
  'network_error',
  'missing_credentials',
];

export function getSyncSourceStatuses(
  db: Wb2Database,
  options?: SyncSourceStatusOptions,
): SyncSourceStatus[] {
  const nowMs = options?.nowMs ?? Date.now();
  const { syncStateRows: rows, tokenRows } =
    options?.preloaded ?? readSyncStateAndTokenRows(db);
  const bySource = new Map(rows.map((r) => [r.source, r]));
  const tokenBySource = new Map(tokenRows.map((t) => [t.source, t]));
  const sources: DataSourceId[] = ['fitbod', 'google-health'];

  return sources.map((source) => {
    const row = bySource.get(source);
    const token = tokenBySource.get(source);
    const oauthConfigured =
      source === 'google-health'
        ? options?.googleOAuthConfigured
        : (options?.fitbodOAuthConfigured ?? true);
    const { refreshTokenExpiresAt, expired, expiringSoon } = projectOAuthTokenExpiry(token, nowMs);

    if (!row && !token) {
      return {
        source,
        label: SOURCE_LABELS[source],
        state: 'disconnected',
        lastSyncedAt: null,
        lastAttemptAt: null,
        refreshTokenExpiresAt: null,
        expiringSoon: false,
        errorCode: null,
        detail: 'Not connected yet',
        ...(oauthConfigured !== undefined ? { oauthConfigured } : {}),
      };
    }

    let state: SyncConnectionState =
      row && VALID_SYNC_STATES.includes(row.status as SyncConnectionState)
        ? (row.status as SyncConnectionState)
        : token
          ? 'connected'
          : 'disconnected';

    let errorCode: SyncErrorCode | null =
      row?.lastErrorCode && VALID_ERROR_CODES.includes(row.lastErrorCode as SyncErrorCode)
        ? (row.lastErrorCode as SyncErrorCode)
        : null;

    let detail: string | null =
      row?.lastErrorMessage ??
      (state === 'connected' ? 'Synced' : state === 'syncing' ? 'Syncing…' : 'Not connected yet');

    if (expired && state !== 'disconnected') {
      state = 'needs-reconnect';
      errorCode = 'token_expired';
      detail = 'Token expired — Reconnect required';
    }

    return {
      source,
      label: SOURCE_LABELS[source],
      state,
      lastSyncedAt: row?.lastSyncedAt ?? null,
      lastAttemptAt: row?.lastAttemptAt ?? null,
      refreshTokenExpiresAt,
      expiringSoon: state !== 'disconnected' && state !== 'needs-reconnect' ? expiringSoon : false,
      errorCode,
      detail,
      ...(oauthConfigured !== undefined ? { oauthConfigured } : {}),
    };
  });
}
