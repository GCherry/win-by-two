import { eq, sql } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  formatSyncFreshness,
  getDefaultAppSettings,
  isSourceStale,
} from '@wb2/core/domain';
import type {
  AppSettings,
  CacheTableCounts,
  DataSourceId,
  QueryFreshnessMetadata,
  SourceFreshness,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  activities,
  appSettings,
  bodyMeasurements,
  dailyHealthMetrics,
  muscleBalanceSnapshots,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { getSyncSourceStatuses } from '../db/settings.js';

const SETTINGS_ROW_ID = 1;

function countRows(db: Wb2Database, table: SQLiteTable): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(table)
    .get();
  return Number(row?.count ?? 0);
}

export function readTableCounts(db: Wb2Database): CacheTableCounts {
  return {
    workouts: countRows(db, workouts),
    workoutSets: countRows(db, workoutSets),
    personalRecords: countRows(db, personalRecords),
    muscleBalanceSnapshots: countRows(db, muscleBalanceSnapshots),
    strengthScoreSnapshots: countRows(db, strengthScoreSnapshots),
    dailyHealthMetrics: countRows(db, dailyHealthMetrics),
    sleepSessions: countRows(db, sleepSessions),
    activities: countRows(db, activities),
    bodyMeasurements: countRows(db, bodyMeasurements),
  };
}

/**
 * Reads app_settings without inserting a default row so query calls remain strictly read-only.
 */
export function readActiveSettingsReadOnly(db: Wb2Database): AppSettings {
  const row = db
    .select()
    .from(appSettings)
    .where(eq(appSettings.id, SETTINGS_ROW_ID))
    .get();

  if (!row) {
    return getDefaultAppSettings();
  }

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

export interface BuildQueryFreshnessOptions {
  unitSystem?: UnitSystem;
  nowMs?: number;
  tableCounts?: CacheTableCounts;
}

export function buildQueryFreshness(
  db: Wb2Database,
  requiredSources: readonly DataSourceId[],
  options?: BuildQueryFreshnessOptions,
): QueryFreshnessMetadata {
  const nowMs = options?.nowMs ?? Date.now();
  const settings = readActiveSettingsReadOnly(db);
  const unitSystem = options?.unitSystem ?? settings.unitSystem;
  const counts = options?.tableCounts ?? readTableCounts(db);
  const statuses = getSyncSourceStatuses(db, { nowMs });
  const statusBySource = new Map(statuses.map((s) => [s.source, s]));

  const hasDataBySource: Record<DataSourceId, boolean> = {
    fitbod:
      counts.workouts > 0 ||
      counts.personalRecords > 0 ||
      counts.muscleBalanceSnapshots > 0 ||
      counts.strengthScoreSnapshots > 0,
    'google-health':
      counts.dailyHealthMetrics > 0 ||
      counts.sleepSessions > 0 ||
      counts.activities > 0 ||
      counts.bodyMeasurements > 0,
  };

  const warnings: string[] = [];
  const requiredSet = new Set<DataSourceId>(requiredSources);

  const buildSourceEntry = (source: DataSourceId): SourceFreshness => {
    const status = statusBySource.get(source)!;
    const hasData = hasDataBySource[source];
    const stale = isSourceStale(status.lastSyncedAt, nowMs);
    const freshnessLabel = formatSyncFreshness(status.lastSyncedAt, nowMs);

    let warning: string | null = null;
    if (status.state === 'needs-reconnect') {
      warning = `${status.label} requires reconnect (${status.detail ?? status.errorCode ?? 'token expired'}).`;
    } else if (status.state === 'error') {
      warning = `${status.label} last sync failed (${status.detail ?? status.errorCode ?? 'error'}).`;
    } else if (status.state === 'disconnected' && !hasData) {
      warning = `${status.label} is disconnected with no cached data.`;
    } else if (!hasData) {
      warning = `${status.label} has no cached records in SQLite.`;
    } else if (stale) {
      warning = `${status.label} cache is stale (last synced ${freshnessLabel}).`;
    }

    if (requiredSet.has(source) && warning) {
      warnings.push(warning);
    }

    return {
      source,
      label: status.label,
      state: status.state,
      lastSyncedAt: status.lastSyncedAt,
      freshnessLabel,
      isStale: stale,
      hasData,
      warning,
    };
  };

  const fitbod = buildSourceEntry('fitbod');
  const googleHealth = buildSourceEntry('google-health');

  const partialSource =
    warnings.length > 0 ||
    requiredSources.some((src) => !(src === 'fitbod' ? fitbod.hasData : googleHealth.hasData));

  return {
    queriedAt: new Date(nowMs).toISOString(),
    unitSystem,
    partialSource,
    warnings,
    sources: {
      fitbod,
      'google-health': googleHealth,
    },
  };
}
