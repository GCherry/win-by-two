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
  PelotonFreshness,
  QueryFreshnessMetadata,
  SourceFreshness,
  SyncConnectionState,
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
  pelotonWorkouts,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import {
  getSyncSourceStatuses,
  readSyncStateAndTokenRows,
  rowToAppSettings,
  type SyncStateAndTokenRows,
} from '../db/settings.js';

const SETTINGS_ROW_ID = 1;
const BEARER_EXPIRING_SOON_MS = 24 * 60 * 60 * 1000;
const VALID_SYNC_STATES: readonly SyncConnectionState[] = [
  'connected',
  'syncing',
  'needs-reconnect',
  'disconnected',
  'error',
];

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
    pelotonWorkouts: countRows(db, pelotonWorkouts),
  };
}

/**
 * Reads Peloton sidecar freshness using preloaded sync/token rows and a LIMIT 1 cache probe unless knownCount is supplied.
 */
function buildPelotonFreshness(
  preloaded: SyncStateAndTokenRows,
  nowMs: number,
  reader: CachedFitnessReader,
  knownCount?: number,
  hasPelotonData?: boolean,
): PelotonFreshness | undefined {
  const token = preloaded.tokenRows.find((t) => t.source === 'peloton') ?? null;
  const row = preloaded.syncStateRows.find((r) => r.source === 'peloton');
  const hasData =
    knownCount !== undefined
      ? knownCount > 0
      : (hasPelotonData ?? reader.hasAnyPelotonCacheRow());

  let state: SyncConnectionState =
    row && VALID_SYNC_STATES.includes(row.status as SyncConnectionState)
      ? (row.status as SyncConnectionState)
      : token
        ? 'connected'
        : 'disconnected';
  if (!token && state !== 'disconnected') {
    state = 'needs-reconnect';
  }
  if (state === 'disconnected' && !hasData) {
    return undefined;
  }

  const hasRefreshToken = Boolean(token?.refreshToken);
  const expiresMs = token?.expiresAt ? Date.parse(token.expiresAt) : NaN;
  const bearerExpired =
    Boolean(token) && !hasRefreshToken && Number.isFinite(expiresMs) && expiresMs <= nowMs;
  const expiringSoon =
    Boolean(token) &&
    !hasRefreshToken &&
    !bearerExpired &&
    Number.isFinite(expiresMs) &&
    expiresMs - nowMs <= BEARER_EXPIRING_SOON_MS &&
    state !== 'disconnected';
  if (bearerExpired && state !== 'disconnected') {
    state = 'needs-reconnect';
  }

  const lastSyncedAt = row?.lastSyncedAt ?? null;
  const stale = isSourceStale(lastSyncedAt, nowMs);
  const freshnessLabel = formatSyncFreshness(lastSyncedAt, nowMs);
  let warning: string | null = null;
  if (state === 'needs-reconnect') {
    const detail = bearerExpired
      ? 'Bearer token expired — reconnect or paste a fresh token.'
      : (row?.lastErrorMessage ?? row?.lastErrorCode ?? 'token expired');
    warning = `Peloton requires reconnect (${detail}).`;
  } else if (state === 'error') {
    warning = `Peloton last sync failed (${row?.lastErrorMessage ?? row?.lastErrorCode ?? 'error'}).`;
  } else if (expiringSoon) {
    warning = 'Peloton Bearer token expires soon — reconnect or paste a fresh token.';
  } else if (hasData && stale) {
    warning = `Peloton cache is stale (last synced ${freshnessLabel}).`;
  }

  return {
    source: 'peloton',
    label: 'Peloton',
    state,
    lastSyncedAt,
    freshnessLabel,
    isStale: stale,
    hasData,
    ...(knownCount !== undefined
      ? { cachedWorkoutsCount: knownCount }
      : !hasData
        ? { cachedWorkoutsCount: 0 }
        : {}),
    warning,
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
  readonly pelotonFreshness?: PelotonFreshness;
  readonly syncAndTokens?: SyncStateAndTokenRows;
}

export interface CreateQueryExecutionContextOptions {
  now?: Date;
  settings?: AppSettings;
  statuses?: readonly SyncSourceStatus[];
  tableCounts?: CacheTableCounts;
  hasDataBySource?: Readonly<Record<DataSourceId, boolean>>;
  reader?: CachedFitnessReader;
  pelotonFreshness?: PelotonFreshness;
}

export function createQueryExecutionContext(
  db: Wb2Database,
  options?: CreateQueryExecutionContextOptions,
): QueryExecutionContext {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const reader = options?.reader ?? createCachedFitnessReader(db);
  const settings = options?.settings ?? readActiveSettingsReadOnly(db);
  const needPreloaded =
    options?.statuses === undefined || options?.pelotonFreshness === undefined;
  const preloaded = needPreloaded ? readSyncStateAndTokenRows(db) : undefined;
  const statuses =
    options?.statuses ?? getSyncSourceStatuses(db, { nowMs, preloaded });
  const hasDataBySource =
    options?.hasDataBySource ??
    (options?.tableCounts
      ? tableCountsToHasData(options.tableCounts)
      : reader.hasAnyCacheRowsBySource({ includeDuplicates: true }));
  const pelotonFreshness =
    options?.pelotonFreshness !== undefined
      ? options.pelotonFreshness
      : buildPelotonFreshness(preloaded!, nowMs, reader, options?.tableCounts?.pelotonWorkouts);

  return {
    now,
    nowMs,
    settings,
    statuses,
    hasDataBySource,
    reader,
    pelotonFreshness,
    syncAndTokens: preloaded,
  };
}

function projectFreshnessMetadata(
  requiredSources: readonly DataSourceId[],
  params: {
    nowMs: number;
    unitSystem: UnitSystem;
    statuses: readonly SyncSourceStatus[];
    hasDataBySource: Readonly<Record<DataSourceId, boolean>>;
    pelotonFreshness?: PelotonFreshness;
  },
): QueryFreshnessMetadata {
  const { nowMs, unitSystem, statuses, hasDataBySource, pelotonFreshness } = params;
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

  if (pelotonFreshness?.warning) {
    warnings.push(pelotonFreshness.warning);
  }

  return {
    queriedAt: new Date(nowMs).toISOString(),
    unitSystem,
    partialSource,
    warnings,
    sources: {
      fitbod,
      'google-health': googleHealth,
    },
    ...(pelotonFreshness ? { peloton: pelotonFreshness } : {}),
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
    pelotonFreshness: context.pelotonFreshness,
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
  pelotonFreshness?: PelotonFreshness;
  hasPelotonData?: boolean;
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
  const canReuseContextSync = Boolean(ctx && ctx.nowMs === nowMs);
  const needStatusesFromDb = options?.statuses === undefined && !canReuseContextSync;
  const needPelotonSyncFromDb =
    options?.pelotonFreshness === undefined &&
    !(
      canReuseContextSync &&
      (options?.tableCounts === undefined || ctx?.syncAndTokens !== undefined)
    );
  const preloaded =
    needStatusesFromDb || needPelotonSyncFromDb ? readSyncStateAndTokenRows(db) : undefined;
  const statuses =
    options?.statuses ??
    (canReuseContextSync
      ? ctx!.statuses
      : getSyncSourceStatuses(db, { nowMs, preloaded }));
  const reader = options?.reader ?? ctx?.reader ?? createCachedFitnessReader(db);

  const hasDataBySource =
    options?.hasDataBySource ??
    (options?.tableCounts
      ? tableCountsToHasData(options.tableCounts)
      : (ctx?.hasDataBySource ?? reader.hasAnyCacheRowsBySource({ includeDuplicates: true })));
  const pelotonFreshness =
    options?.pelotonFreshness !== undefined
      ? options.pelotonFreshness
      : canReuseContextSync && options?.tableCounts === undefined
        ? ctx!.pelotonFreshness
        : buildPelotonFreshness(
            canReuseContextSync && ctx?.syncAndTokens ? ctx.syncAndTokens : preloaded!,
            nowMs,
            reader,
            options?.tableCounts?.pelotonWorkouts,
            options?.hasPelotonData,
          );

  return projectFreshnessMetadata(requiredSources, {
    nowMs,
    unitSystem,
    statuses,
    hasDataBySource,
    pelotonFreshness,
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
          hasPelotonData: ctx ? Boolean(ctx.pelotonFreshness?.hasData) : undefined,
        });

  return { nowDate, reader, settings, unitSystem, freshness };
}
