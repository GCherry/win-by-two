import { eq, inArray, isNotNull } from 'drizzle-orm';
import type { PelotonSyncRunResult, SyncTriggerMode } from '@wb2/core/types';
import { queryInChunks } from '../db/chunks.js';
import type { Wb2Database } from '../db/client.js';
import { pelotonWorkouts, syncState } from '../db/schema.js';
import { mapWithConcurrency } from '../shared/concurrency.js';
import type { ServerFetch } from '../shared/oauth-common.js';
import { defaultSleep } from '../shared/sleep.js';
import { createDbSingleFlight, recordSyncState } from '../shared/sync-state.js';
import { createPelotonApiClient, PELOTON_DETAIL_CONCURRENCY } from './client.js';
import type { PelotonConfig } from './config.js';
import { classifyPelotonError } from './errors.js';
import { decodeJwtPayloadUnsafe, getPelotonConnectionStatus } from './oauth.js';
import {
  parsePelotonMe,
  parsePelotonWorkoutList,
  parsePelotonWorkoutRecord,
  type PelotonWorkoutSummaryItem,
} from './parsers.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const INITIAL_BACKFILL_DAYS = 365;
const INCREMENTAL_LOOKBACK_DAYS = 7;
const PAGE_LIMIT = 50;
const MAX_PAGES_BACKFILL = 50;
const MAX_PAGES_INCREMENTAL = 20;
const MAX_PAGES_FULL = 200;

export interface PelotonSyncOptions {
  mode?: SyncTriggerMode;
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  detailConcurrency?: number;
  signal?: AbortSignal;
}

const runSingleFlightPelotonSync = createDbSingleFlight<PelotonSyncRunResult>();

export async function syncPeloton(
  db: Wb2Database,
  config: PelotonConfig,
  options?: PelotonSyncOptions,
): Promise<PelotonSyncRunResult> {
  return runSingleFlightPelotonSync(db, () => runPelotonSync(db, config, options));
}

async function runPelotonSync(
  db: Wb2Database,
  config: PelotonConfig,
  options?: PelotonSyncOptions,
): Promise<PelotonSyncRunResult> {
  const getNow = () => (options?.now ? options.now() : new Date());
  const nowDate = getNow();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const triggerMode: SyncTriggerMode = options?.mode ?? 'default';

  const existingState = db.select().from(syncState).where(eq(syncState.source, 'peloton')).get();
  const resolvedMode: 'backfill' | 'incremental' | 'full' =
    triggerMode === 'full'
      ? 'full'
      : existingState?.lastSyncedAt
        ? 'incremental'
        : 'backfill';

  let cutoffMs: number | null;
  let maxPages: number;
  if (resolvedMode === 'full') {
    cutoffMs = null;
    maxPages = MAX_PAGES_FULL;
  } else if (resolvedMode === 'backfill') {
    cutoffMs = nowMs - INITIAL_BACKFILL_DAYS * DAY_MS;
    maxPages = MAX_PAGES_BACKFILL;
  } else {
    const lastMs = existingState?.lastSyncedAt ? Date.parse(existingState.lastSyncedAt) : nowMs;
    const anchorMs = Number.isFinite(lastMs) ? Math.min(lastMs, nowMs) : nowMs;
    cutoffMs = anchorMs - INCREMENTAL_LOOKBACK_DAYS * DAY_MS;
    maxPages = MAX_PAGES_INCREMENTAL;
  }

  recordSyncState(db, 'peloton', {
    status: 'syncing',
    lastAttemptAt: nowIso,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });

  try {
    const client = await createPelotonApiClient(db, config, {
      fetchFn: options?.fetchFn,
      now: getNow,
      sleep: options?.sleep ?? defaultSleep,
      maxRetries: options?.maxRetries,
      signal: options?.signal,
    });

    let userId = decodeJwtPayloadUnsafe(client.getAccessToken()).userId;
    if (!userId) {
      const meRaw = await client.getMe();
      userId = parsePelotonMe(meRaw).userId;
    }

    // 1. Paginate completed workout summaries within bounded window & page caps
    const seenIds = new Set<string>();
    const completeSummaries: PelotonWorkoutSummaryItem[] = [];

    for (let page = 0; page < maxPages; page += 1) {
      const rawPage = await client.listWorkoutsPage(userId, page, PAGE_LIMIT);
      const { items, pageCount } = parsePelotonWorkoutList(rawPage);
      if (items.length === 0) {
        break;
      }

      let hitCutoff = false;
      for (const item of items) {
        if (item.status !== 'COMPLETE') {
          continue;
        }
        const startedMs = Date.parse(item.startedAt);
        if (cutoffMs !== null && Number.isFinite(startedMs) && startedMs < cutoffMs) {
          hitCutoff = true;
          continue;
        }
        if (!seenIds.has(item.externalId)) {
          seenIds.add(item.externalId);
          completeSummaries.push(item);
        }
      }

      if (hitCutoff) {
        break;
      }
      if (pageCount > 0 && page + 1 >= pageCount) {
        break;
      }
    }

    // 2. Skip unchanged cached completed workouts with populated curves during backfill/full sync
    const cachedById = new Map<string, { durationSec: number; hasSeries: boolean }>();
    if (resolvedMode !== 'incremental' && completeSummaries.length > 0) {
      const candidateIds = completeSummaries.map((s) => `peloton:${s.externalId}`);
      const cachedRows = queryInChunks(candidateIds, (chunk) =>
        db
          .select({
            id: pelotonWorkouts.id,
            durationSec: pelotonWorkouts.durationSec,
            hasSeries: isNotNull(pelotonWorkouts.performanceSeriesJson),
          })
          .from(pelotonWorkouts)
          .where(inArray(pelotonWorkouts.id, chunk))
          .all(),
      );
      for (const row of cachedRows) {
        cachedById.set(row.id, { durationSec: row.durationSec, hasSeries: Boolean(row.hasSeries) });
      }
    }

    const recentCutoffMs = nowMs - INCREMENTAL_LOOKBACK_DAYS * DAY_MS;
    let workoutsSkippedCached = 0;
    const toFetch = completeSummaries.filter((summary) => {
      if (resolvedMode === 'incremental') {
        return true;
      }
      const startedMs = Date.parse(summary.startedAt);
      if (!Number.isFinite(startedMs) || startedMs >= recentCutoffMs) {
        return true;
      }
      const cached = cachedById.get(`peloton:${summary.externalId}`);
      if (cached && cached.durationSec === summary.durationSec && cached.hasSeries) {
        workoutsSkippedCached += 1;
        return false;
      }
      return true;
    });

    // 3. Fetch detail + performance_graph with bounded concurrency, checkpointing each row immediately
    const concurrency = options?.detailConcurrency ?? PELOTON_DETAIL_CONCURRENCY;
    let workoutsFetched = 0;

    await mapWithConcurrency(toFetch, concurrency, async (summary) => {
      const detail = await client.getWorkoutDetail(summary.externalId);
      const graph = await client.getPerformanceGraph(summary.externalId, 60);
      const writeNowIso = getNow().toISOString();
      const record = parsePelotonWorkoutRecord(summary.raw, detail, graph);

      db.insert(pelotonWorkouts)
        .values({
          ...record,
          createdAt: writeNowIso,
          updatedAt: writeNowIso,
        })
        .onConflictDoUpdate({
          target: pelotonWorkouts.id,
          set: {
            externalId: record.externalId,
            rideId: record.rideId,
            discipline: record.discipline,
            deviceType: record.deviceType,
            startedAt: record.startedAt,
            endedAt: record.endedAt,
            durationSec: record.durationSec,
            classTitle: record.classTitle,
            instructorName: record.instructorName,
            difficultyRating: record.difficultyRating,
            totalOutputKj: record.totalOutputKj,
            isTotalWorkPr: record.isTotalWorkPr,
            avgOutputWatts: record.avgOutputWatts,
            maxOutputWatts: record.maxOutputWatts,
            avgCadenceRpm: record.avgCadenceRpm,
            maxCadenceRpm: record.maxCadenceRpm,
            avgResistancePct: record.avgResistancePct,
            maxResistancePct: record.maxResistancePct,
            avgHeartRateBpm: record.avgHeartRateBpm,
            maxHeartRateBpm: record.maxHeartRateBpm,
            distanceM: record.distanceM,
            elevationGainM: record.elevationGainM,
            avgSpeedMps: record.avgSpeedMps,
            maxSpeedMps: record.maxSpeedMps,
            avgInclinePct: record.avgInclinePct,
            maxInclinePct: record.maxInclinePct,
            avgStrokeRateSpm: record.avgStrokeRateSpm,
            maxStrokeRateSpm: record.maxStrokeRateSpm,
            caloriesKcal: record.caloriesKcal,
            activeCaloriesKcal: record.activeCaloriesKcal,
            striveScore: record.striveScore,
            hrZonesSecJson: record.hrZonesSecJson,
            ftpWatts: record.ftpWatts,
            leaderboardRank: record.leaderboardRank,
            totalLeaderboardUsers: record.totalLeaderboardUsers,
            achievementsJson: record.achievementsJson,
            performanceSeriesJson: record.performanceSeriesJson,
            rawJson: record.rawJson,
            updatedAt: writeNowIso,
          },
        })
        .run();
      workoutsFetched += 1;
    });

    const finishedAt = getNow();
    recordSyncState(db, 'peloton', {
      status: 'connected',
      lastSyncedAt: finishedAt.toISOString(),
      lastAttemptAt: nowIso,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: finishedAt.toISOString(),
    });

    return {
      source: 'peloton',
      mode: resolvedMode,
      status: getPelotonConnectionStatus(db, { nowMs: finishedAt.getTime() }),
      counts: {
        workoutsFetched,
        workoutsSkippedCached,
        workoutsTotalCompleteSeen: completeSummaries.length,
      },
    };
  } catch (err) {
    const classified = classifyPelotonError(err);
    const failedAt = getNow().toISOString();
    recordSyncState(db, 'peloton', {
      status: classified.requiresReconnect ? 'needs-reconnect' : 'error',
      lastAttemptAt: failedAt,
      lastErrorCode: classified.code,
      lastErrorMessage: classified.userMessage,
      updatedAt: failedAt,
    });
    throw classified;
  }
}
