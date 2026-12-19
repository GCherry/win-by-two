import { eq } from 'drizzle-orm';
import type { SyncRunCounts, SyncRunResult } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  sleepSessions,
  syncState,
} from '../db/schema.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import { recomputeDeduplication } from '../dedup/engine.js';
import {
  GoogleHealthClient,
  isExpiredSyncTokenError,
  toCivilDate,
  type DailyRollUpDataType,
  type ReconcileDataType,
} from './client.js';
import type { GoogleOAuthConfig } from './config.js';
import { classifyGoogleError, createMissingCredentialsError } from './errors.js';
import { getValidGoogleAccessToken, recordGoogleSyncState } from './oauth.js';
import {
  parseBodyMeasurementDataPoint,
  parseDailyBiometricPoint,
  parseDailyRollUpPoint,
  parseExerciseDataPoint,
  parseSleepDataPoint,
  type ParsedActivity,
  type ParsedBodyMeasurement,
  type ParsedDailyMetricPatch,
  type ParsedSleepSession,
} from './parsers.js';

export const INITIAL_BACKFILL_DAYS = 365;
export const INCREMENTAL_LOOKBACK_DAYS = 7;

const DAILY_ROLLUP_TYPES: readonly DailyRollUpDataType[] = [
  'steps',
  'active-zone-minutes',
  'total-calories',
];

const RECONCILE_TYPES: readonly ReconcileDataType[] = [
  'sleep',
  'exercise',
  'weight',
  'body-fat',
  'daily-resting-heart-rate',
  'daily-heart-rate-variability',
];

export interface GoogleSyncDeps {
  fetchFn?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  apiBaseUrl?: string;
}

type CursorMap = Partial<Record<ReconcileDataType, string>>;

function parseCursorMap(raw: string | null | undefined): CursorMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as CursorMap;
    }
    return {};
  } catch {
    return {};
  }
}

function buildReconcileFilter(dataType: ReconcileDataType, startIso: string): string {
  const civilDate = startIso.slice(0, 10);
  const civilDateTime = startIso.slice(0, 19);
  switch (dataType) {
    case 'sleep':
      return `sleep.interval.end_time >= "${startIso}"`;
    case 'exercise':
      return `exercise.interval.civil_start_time >= "${civilDateTime}"`;
    case 'weight':
      return `weight.sample_time.physical_time >= "${startIso}"`;
    case 'body-fat':
      return `body_fat.sample_time.physical_time >= "${startIso}"`;
    case 'daily-resting-heart-rate':
      return `daily_resting_heart_rate.date >= "${civilDate}"`;
    case 'daily-heart-rate-variability':
      return `daily_heart_rate_variability.date >= "${civilDate}"`;
  }
}

function safeParseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const activeSyncs = new WeakMap<Wb2Database, Promise<SyncRunResult>>();

export async function syncGoogleHealth(
  db: Wb2Database,
  config: GoogleOAuthConfig | null,
  deps?: GoogleSyncDeps,
): Promise<SyncRunResult> {
  const existingRun = activeSyncs.get(db);
  if (existingRun) {
    return existingRun;
  }

  const runPromise = runGoogleHealthSync(db, config, deps).finally(() => {
    if (activeSyncs.get(db) === runPromise) {
      activeSyncs.delete(db);
    }
  });
  activeSyncs.set(db, runPromise);
  return runPromise;
}

async function runGoogleHealthSync(
  db: Wb2Database,
  config: GoogleOAuthConfig | null,
  deps?: GoogleSyncDeps,
): Promise<SyncRunResult> {
  const nowDate = deps?.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  if (!config) {
    const err = createMissingCredentialsError();
    recordGoogleSyncState(db, {
      status: 'disconnected',
      lastAttemptAt: nowIso,
      lastErrorCode: err.code,
      lastErrorMessage: err.userMessage,
      updatedAt: nowIso,
    });
    throw err;
  }

  const existingState = db
    .select()
    .from(syncState)
    .where(eq(syncState.source, 'google-health'))
    .get();

  const mode: 'backfill' | 'incremental' = existingState?.lastSyncedAt
    ? 'incremental'
    : 'backfill';
  const lookbackDays = mode === 'backfill' ? INITIAL_BACKFILL_DAYS : INCREMENTAL_LOOKBACK_DAYS;
  const startDateObj = new Date(nowMs - lookbackDays * 24 * 60 * 60 * 1000);
  const startIso = startDateObj.toISOString();
  const startCivil = toCivilDate(startDateObj);
  const endCivil = toCivilDate(nowDate);

  recordGoogleSyncState(db, {
    status: 'syncing',
    lastAttemptAt: nowIso,
    updatedAt: nowIso,
  });

  try {
    const accessToken = await getValidGoogleAccessToken(db, config, {
      fetchFn: deps?.fetchFn,
      now: () => nowDate,
    });

    const client = new GoogleHealthClient({
      apiBaseUrl: deps?.apiBaseUrl,
      fetchFn: deps?.fetchFn,
      sleep: deps?.sleep,
    });

    const dailyPatches: ParsedDailyMetricPatch[] = [];
    const parsedSleeps: ParsedSleepSession[] = [];
    const parsedActivities: ParsedActivity[] = [];
    const parsedMeasurements: ParsedBodyMeasurement[] = [];

    for (const dataType of DAILY_ROLLUP_TYPES) {
      const points = await client.fetchDailyRollUp(accessToken, {
        dataType,
        startDate: startCivil,
        endDate: endCivil,
      });
      for (const point of points) {
        const parsed = parseDailyRollUpPoint(dataType, point);
        if (parsed) {
          dailyPatches.push(parsed);
        }
      }
    }

    const cursors: CursorMap = parseCursorMap(existingState?.syncCursor);
    const nextCursors: CursorMap = { ...cursors };

    for (const dataType of RECONCILE_TYPES) {
      const existingToken = cursors[dataType];
      const fallbackFilter = buildReconcileFilter(
        dataType,
        existingToken
          ? new Date(nowMs - INCREMENTAL_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString()
          : startIso,
      );

      let result;
      try {
        result = await client.fetchReconcile(accessToken, {
          dataType,
          syncToken: existingToken ?? null,
          filter: existingToken ? undefined : fallbackFilter,
        });
      } catch (err) {
        if (existingToken && isExpiredSyncTokenError(err)) {
          result = await client.fetchReconcile(accessToken, {
            dataType,
            syncToken: null,
            filter: fallbackFilter,
          });
        } else {
          throw err;
        }
      }

      if (result.nextSyncToken) {
        nextCursors[dataType] = result.nextSyncToken;
      }

      for (const point of result.dataPoints) {
        if (dataType === 'sleep') {
          const parsed = parseSleepDataPoint(point);
          if (parsed) parsedSleeps.push(parsed);
        } else if (dataType === 'exercise') {
          const parsed = parseExerciseDataPoint(point);
          if (parsed) parsedActivities.push(parsed);
        } else if (dataType === 'weight' || dataType === 'body-fat') {
          const parsed = parseBodyMeasurementDataPoint(dataType, point);
          if (parsed) parsedMeasurements.push(parsed);
        } else {
          const parsed = parseDailyBiometricPoint(dataType, point);
          if (parsed) dailyPatches.push(parsed);
        }
      }
    }

    const touchedDates = new Set<string>();

    db.transaction((tx) => {
      // Group daily patches by date so each date performs one merged upsert
      const byDate = new Map<string, ParsedDailyMetricPatch[]>();
      for (const patch of dailyPatches) {
        const list = byDate.get(patch.date) ?? [];
        list.push(patch);
        byDate.set(patch.date, list);
      }

      for (const [date, patches] of byDate.entries()) {
        touchedDates.add(date);
        const existingRow = tx
          .select()
          .from(dailyHealthMetrics)
          .where(eq(dailyHealthMetrics.date, date))
          .get();

        let steps = existingRow?.steps ?? null;
        let activeZoneMinutes = existingRow?.activeZoneMinutes ?? null;
        let caloriesKcal = existingRow?.caloriesKcal ?? null;
        let restingHeartRateBpm = existingRow?.restingHeartRateBpm ?? null;
        let hrvMs = existingRow?.hrvMs ?? null;
        const mergedRaw = safeParseJsonObject(existingRow?.rawJson);

        for (const p of patches) {
          if (p.steps !== undefined) steps = p.steps;
          if (p.activeZoneMinutes !== undefined) activeZoneMinutes = p.activeZoneMinutes;
          if (p.caloriesKcal !== undefined) caloriesKcal = p.caloriesKcal;
          if (p.restingHeartRateBpm !== undefined) restingHeartRateBpm = p.restingHeartRateBpm;
          if (p.hrvMs !== undefined) hrvMs = p.hrvMs;
          mergedRaw[p.rawKey] = p.raw;
        }

        tx.insert(dailyHealthMetrics)
          .values({
            date,
            steps,
            activeZoneMinutes,
            caloriesKcal,
            restingHeartRateBpm,
            hrvMs,
            rawJson: JSON.stringify(mergedRaw),
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: dailyHealthMetrics.date,
            set: {
              steps,
              activeZoneMinutes,
              caloriesKcal,
              restingHeartRateBpm,
              hrvMs,
              rawJson: JSON.stringify(mergedRaw),
              updatedAt: nowIso,
            },
          })
          .run();
      }

      for (const sleep of parsedSleeps) {
        tx.insert(sleepSessions)
          .values({
            id: sleep.id,
            startedAt: sleep.startedAt,
            endedAt: sleep.endedAt,
            durationSec: sleep.durationSec,
            deepSec: sleep.deepSec,
            lightSec: sleep.lightSec,
            remSec: sleep.remSec,
            awakeSec: sleep.awakeSec,
            efficiency: sleep.efficiency,
            rawJson: sleep.rawJson,
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: sleepSessions.id,
            set: {
              startedAt: sleep.startedAt,
              endedAt: sleep.endedAt,
              durationSec: sleep.durationSec,
              deepSec: sleep.deepSec,
              lightSec: sleep.lightSec,
              remSec: sleep.remSec,
              awakeSec: sleep.awakeSec,
              efficiency: sleep.efficiency,
              rawJson: sleep.rawJson,
              updatedAt: nowIso,
            },
          })
          .run();
      }

      for (const activity of parsedActivities) {
        tx.insert(activities)
          .values({
            id: activity.id,
            source: activity.source,
            externalId: activity.externalId,
            name: activity.name,
            startedAt: activity.startedAt,
            endedAt: activity.endedAt,
            durationSec: activity.durationSec,
            distanceM: activity.distanceM,
            caloriesKcal: activity.caloriesKcal,
            dedupGroupId: null,
            isDuplicate: false,
            rawJson: activity.rawJson,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: activities.id,
            set: {
              externalId: activity.externalId,
              name: activity.name,
              startedAt: activity.startedAt,
              endedAt: activity.endedAt,
              durationSec: activity.durationSec,
              distanceM: activity.distanceM,
              caloriesKcal: activity.caloriesKcal,
              rawJson: activity.rawJson,
              updatedAt: nowIso,
            },
          })
          .run();
      }

      for (const measurement of parsedMeasurements) {
        tx.insert(bodyMeasurements)
          .values({
            id: measurement.id,
            measuredAt: measurement.measuredAt,
            weightKg: measurement.weightKg,
            bodyFatPct: measurement.bodyFatPct,
            source: measurement.source,
            rawJson: measurement.rawJson,
            updatedAt: nowIso,
          })
          .onConflictDoUpdate({
            target: bodyMeasurements.id,
            set: {
              measuredAt: measurement.measuredAt,
              weightKg: measurement.weightKg,
              bodyFatPct: measurement.bodyFatPct,
              rawJson: measurement.rawJson,
              updatedAt: nowIso,
            },
          })
          .run();
      }
    });

    recomputeDeduplication(db);

    recordGoogleSyncState(db, {
      status: 'connected',
      syncCursor: JSON.stringify(nextCursors),
      lastSyncedAt: nowIso,
      lastAttemptAt: nowIso,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: nowIso,
    });

    const statuses = getSyncSourceStatuses(db, {
      nowMs,
      googleOAuthConfigured: true,
    });
    const status = statuses.find((s) => s.source === 'google-health')!;

    const counts: SyncRunCounts = {
      dailyMetrics: touchedDates.size,
      sleepSessions: parsedSleeps.length,
      activities: parsedActivities.length,
      bodyMeasurements: parsedMeasurements.length,
    };

    return {
      source: 'google-health',
      mode,
      status,
      counts,
    };
  } catch (err) {
    const classified = classifyGoogleError(err);
    recordGoogleSyncState(db, {
      status: classified.requiresReconnect ? 'needs-reconnect' : 'error',
      lastAttemptAt: nowIso,
      lastErrorCode: classified.code,
      lastErrorMessage: classified.userMessage,
      updatedAt: nowIso,
    });
    throw classified;
  }
}
