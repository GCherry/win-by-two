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
  SyncSourceStatus,
  UnitSystem,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  createCachedFitnessReader,
  type CachedFitnessReader,
} from '../db/fitness-reader/index.js';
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
import { getSyncSourceStatuses, rowToAppSettings } from '../db/settings.js';

const SETTINGS_ROW_ID = 1;

function countRows(db: Wb2Database, table: SQLiteTable): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(table)
    .get();
  return Number(row?.count ?? 0);
}

function tableCountsToHasData(counts: CacheTableCounts): Record<DataSourceId, boolean> {
  return {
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

  return rowToAppSettings(row);
}

export interface QueryExecutionContext {
  readonly now: Date;
  readonly nowMs: number;
  readonly settings: AppSettings;
  readonly statuses: readonly SyncSourceStatus[];
  readonly hasDataBySource: Readonly<Record<DataSourceId, boolean>>;
  readonly reader: CachedFitnessReader;
}

export interface CreateQueryExecutionContextOptions {
  now?: Date;
  settings?: AppSettings;
  statuses?: readonly SyncSourceStatus[];
  tableCounts?: CacheTableCounts;
  hasDataBySource?: Readonly<Record<DataSourceId, boolean>>;
  reader?: CachedFitnessReader;
}

export function createQueryExecutionContext(
  db: Wb2Database,
  options?: CreateQueryExecutionContextOptions,
): QueryExecutionContext {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const reader = options?.reader ?? createCachedFitnessReader(db);
  const settings = options?.settings ?? readActiveSettingsReadOnly(db);
  const statuses = options?.statuses ?? getSyncSourceStatuses(db, { nowMs });
  const hasDataBySource =
    options?.hasDataBySource ??
    (options?.tableCounts
      ? tableCountsToHasData(options.tableCounts)
      : reader.hasAnyCacheRowsBySource({ includeDuplicates: true }));

  return {
    now,
    nowMs,
    settings,
    statuses,
    hasDataBySource,
    reader,
  };
}

function projectFreshnessMetadata(
  requiredSources: readonly DataSourceId[],
  params: {
    nowMs: number;
    unitSystem: UnitSystem;
    statuses: readonly SyncSourceStatus[];
    hasDataBySource: Readonly<Record<DataSourceId, boolean>>;
  },
): QueryFreshnessMetadata {
  const { nowMs, unitSystem, statuses, hasDataBySource } = params;
  const statusBySource = new Map(statuses.map((s) => [s.source, s]));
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

/**
 * Pure in-memory projection of QueryFreshnessMetadata from an existing QueryExecutionContext.
 */
export function buildQueryFreshnessFromContext(
  context: QueryExecutionContext,
  requiredSources: readonly DataSourceId[],
  options?: { unitSystem?: UnitSystem },
): QueryFreshnessMetadata {
  return projectFreshnessMetadata(requiredSources, {
    nowMs: context.nowMs,
    unitSystem: options?.unitSystem ?? context.settings.unitSystem,
    statuses: context.statuses,
    hasDataBySource: context.hasDataBySource,
  });
}

export interface BuildQueryFreshnessOptions {
  unitSystem?: UnitSystem;
  nowMs?: number;
  settings?: AppSettings;
  statuses?: readonly SyncSourceStatus[];
  tableCounts?: CacheTableCounts;
  hasDataBySource?: Readonly<Record<DataSourceId, boolean>>;
  reader?: CachedFitnessReader;
  context?: QueryExecutionContext;
}

export function buildQueryFreshness(
  db: Wb2Database,
  requiredSources: readonly DataSourceId[],
  options?: BuildQueryFreshnessOptions,
): QueryFreshnessMetadata {
  const ctx = options?.context;
  const nowMs = options?.nowMs ?? ctx?.nowMs ?? Date.now();
  const unitSystem =
    options?.unitSystem ??
    options?.settings?.unitSystem ??
    ctx?.settings.unitSystem ??
    readActiveSettingsReadOnly(db).unitSystem;
  const statuses =
    options?.statuses ??
    (ctx && ctx.nowMs === nowMs ? ctx.statuses : getSyncSourceStatuses(db, { nowMs }));
  const reader = options?.reader ?? ctx?.reader ?? createCachedFitnessReader(db);

  const hasDataBySource =
    options?.hasDataBySource ??
    (options?.tableCounts
      ? tableCountsToHasData(options.tableCounts)
      : (ctx?.hasDataBySource ?? reader.hasAnyCacheRowsBySource({ includeDuplicates: true })));

  return projectFreshnessMetadata(requiredSources, {
    nowMs,
    unitSystem,
    statuses,
    hasDataBySource,
  });
}

export interface ResolvedQueryRuntime {
  nowDate: Date;
  reader: CachedFitnessReader;
  settings: AppSettings;
  unitSystem: UnitSystem;
  freshness: QueryFreshnessMetadata;
}

export function resolveQueryRuntime(
  db: Wb2Database,
  requiredSources: readonly DataSourceId[],
  options: { now?: Date; units?: UnitSystem; context?: QueryExecutionContext },
): ResolvedQueryRuntime {
  const ctx = options.context;
  const nowDate = options.now ?? ctx?.now ?? new Date();
  const nowMs = nowDate.getTime();
  const reader = ctx?.reader ?? createCachedFitnessReader(db);
  const settings = ctx?.settings ?? readActiveSettingsReadOnly(db);
  const unitSystem = options.units ?? settings.unitSystem;

  const freshness =
    ctx && ctx.nowMs === nowMs
      ? buildQueryFreshnessFromContext(ctx, requiredSources, { unitSystem })
      : buildQueryFreshness(db, requiredSources, {
          unitSystem,
          nowMs,
          settings,
          reader,
          hasDataBySource: ctx?.hasDataBySource,
        });

  return { nowDate, reader, settings, unitSystem, freshness };
}
