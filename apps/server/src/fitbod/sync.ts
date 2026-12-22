import { eq, sql } from 'drizzle-orm';
import type { SyncRunResult, SyncTriggerMode } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  muscleBalanceSnapshots,
  personalRecords,
  strengthScoreSnapshots,
  syncState,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import { recomputeDeduplication } from '../dedup/engine.js';
import type { ServerFetch } from '../shared/oauth-common.js';
import { defaultSleep } from '../shared/sleep.js';
import { createDbSingleFlight, recordSyncState } from '../shared/sync-state.js';
import {
  createFitbodMcpClient,
  FITBOD_DETAIL_CONCURRENCY,
  FITBOD_MAX_RETRIES,
  mapWithConcurrency,
  type FitbodMcpClient,
} from './client.js';
import type { FitbodOAuthConfig } from './config.js';
import { classifyFitbodError } from './errors.js';
import {
  parseFitbodMuscleBalance,
  parseFitbodPersonalRecords,
  parseFitbodStrengthScore,
  parseFitbodWorkoutDetails,
  parseFitbodWorkoutList,
  type FitbodWorkoutSummary,
} from './parsers.js';

const INITIAL_BACKFILL_DAYS = 365;
const INCREMENTAL_LOOKBACK_DAYS = 7;
const FULL_HISTORY_FROM_ISO = '2010-01-01T00:00:00Z';
const MAX_WORKOUT_PAGES = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const LARGE_BACKFILL_PACING_THRESHOLD = 10;
const DEFAULT_LARGE_BACKFILL_PACING_MS = 200;

export interface FitbodSyncOptions {
  mode?: SyncTriggerMode;
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  detailConcurrency?: number;
  detailPacingMs?: number;
  mcpClientFactory?: () => Promise<FitbodMcpClient>;
}

const runSingleFlightFitbodSync = createDbSingleFlight<SyncRunResult>();

export async function syncFitbod(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  options?: FitbodSyncOptions,
): Promise<SyncRunResult> {
  return runSingleFlightFitbodSync(db, () => runFitbodSync(db, config, options));
}

async function runFitbodSync(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  options?: FitbodSyncOptions,
): Promise<SyncRunResult> {
  const nowDate = options?.now ? options.now() : new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const triggerMode: SyncTriggerMode = options?.mode ?? 'default';

  const existingState = db
    .select()
    .from(syncState)
    .where(eq(syncState.source, 'fitbod'))
    .get();

  const resolvedMode: 'backfill' | 'incremental' | 'full' =
    triggerMode === 'full'
      ? 'full'
      : existingState?.lastSyncedAt
        ? 'incremental'
        : 'backfill';

  const toIso = nowIso;
  let fromIso: string;
  if (resolvedMode === 'full') {
    fromIso = FULL_HISTORY_FROM_ISO;
  } else if (resolvedMode === 'backfill') {
    fromIso = new Date(nowMs - INITIAL_BACKFILL_DAYS * DAY_MS).toISOString();
  } else {
    const lastMs = existingState?.lastSyncedAt ? Date.parse(existingState.lastSyncedAt) : nowMs;
    const anchorMs = Number.isFinite(lastMs) ? Math.min(lastMs, nowMs) : nowMs;
    fromIso = new Date(anchorMs - INCREMENTAL_LOOKBACK_DAYS * DAY_MS).toISOString();
  }

  recordSyncState(db, 'fitbod', {
    status: 'syncing',
    lastAttemptAt: nowIso,
    lastErrorCode: null,
    lastErrorMessage: null,
    updatedAt: nowIso,
  });

  let client: FitbodMcpClient | null = null;
  try {
    client = options?.mcpClientFactory
      ? await options.mcpClientFactory()
      : await createFitbodMcpClient(db, config, {
          fetchFn: options?.fetchFn,
          now: options?.now,
          sleep: options?.sleep,
          maxRetries: options?.maxRetries ?? FITBOD_MAX_RETRIES,
        });

    // 1. Paginate workout summaries within the requested RFC3339 window
    const seenIds = new Set<string>();
    const allSummaries: FitbodWorkoutSummary[] = [];
    let cursor: string | null = null;

    for (let page = 0; page < MAX_WORKOUT_PAGES; page += 1) {
      const listArgs: Record<string, unknown> = {
        from: fromIso,
        to: toIso,
        limit: 200,
        ...(cursor ? { cursor } : {}),
      };
      const rawList = await client.callTool('get_workout_history', listArgs);
      const { summaries, nextCursor } = parseFitbodWorkoutList(rawList, nowIso);
      for (const summary of summaries) {
        if (!seenIds.has(summary.externalId)) {
          seenIds.add(summary.externalId);
          allSummaries.push(summary);
        }
      }
      if (!nextCursor || nextCursor === cursor || summaries.length === 0) {
        break;
      }
      cursor = nextCursor;
    }

    // 2. Skip already-cached unchanged historical workouts during backfill/full sync so Retry Sync resumes cleanly
    const existingWorkoutRows = db
      .select({
        id: workouts.id,
        durationSec: workouts.durationSec,
      })
      .from(workouts)
      .all();
    const existingById = new Map(existingWorkoutRows.map((row) => [row.id, row]));

    const setCountRows = db
      .select({
        workoutId: workoutSets.workoutId,
        count: sql<number>`count(*)`,
      })
      .from(workoutSets)
      .groupBy(workoutSets.workoutId)
      .all();
    const setCountByWorkoutId = new Map(
      setCountRows.map((row) => [row.workoutId, Number(row.count)]),
    );

    const recentCutoffMs = nowMs - INCREMENTAL_LOOKBACK_DAYS * DAY_MS;
    const summariesToFetch = allSummaries.filter((summary) => {
      if (resolvedMode === 'incremental') {
        return true;
      }
      const startedMs = Date.parse(summary.startedAt);
      if (!Number.isFinite(startedMs) || startedMs >= recentCutoffMs) {
        return true;
      }
      const cached = existingById.get(`fitbod:${summary.externalId}`);
      if (!cached) {
        return true;
      }
      if (cached.durationSec !== summary.durationSec) {
        return true;
      }
      const existingSets = setCountByWorkoutId.get(cached.id) ?? 0;
      return existingSets === 0 && summary.totalVolumeKg > 0;
    });

    // 3. Fetch set-level workout details capped at concurrency 2, checkpointing each workout immediately to SQLite
    const concurrency = options?.detailConcurrency ?? FITBOD_DETAIL_CONCURRENCY;
    const pacingSleep = options?.sleep ?? defaultSleep;
    const effectivePacingMs =
      options?.detailPacingMs !== undefined
        ? options.detailPacingMs
        : summariesToFetch.length > LARGE_BACKFILL_PACING_THRESHOLD
          ? DEFAULT_LARGE_BACKFILL_PACING_MS
          : 0;

    let fetchedWorkoutsCount = 0;
    let workoutSetsCount = 0;

    await mapWithConcurrency(summariesToFetch, concurrency, async (summary, idx) => {
      if (effectivePacingMs > 0 && idx > 0) {
        await pacingSleep(effectivePacingMs);
      }
      const numericId = Number(summary.externalId);
      const workoutIdArg =
        Number.isSafeInteger(numericId) && numericId > 0 ? numericId : summary.externalId;
      const rawDetail = await client!.callTool('get_workout_details', {
        workout_id: workoutIdArg,
      });
      const { workout, sets } = parseFitbodWorkoutDetails(rawDetail, summary, nowIso);

      db.transaction((tx) => {
        tx.insert(workouts)
          .values(workout)
          .onConflictDoUpdate({
            target: workouts.id,
            set: {
              externalId: workout.externalId,
              startedAt: workout.startedAt,
              endedAt: workout.endedAt,
              durationSec: workout.durationSec,
              totalVolumeKg: workout.totalVolumeKg,
              muscleGroupsJson: workout.muscleGroupsJson,
              rawJson: workout.rawJson,
              updatedAt: nowIso,
            },
          })
          .run();

        tx.delete(workoutSets).where(eq(workoutSets.workoutId, workout.id)).run();
        for (const setRow of sets) {
          tx.insert(workoutSets).values(setRow).run();
        }
      });

      fetchedWorkoutsCount += 1;
      workoutSetsCount += sets.length;
    });

    // 4. Fetch PRs, muscle-group balance, and muscle strength scores using live Fitbod MCP tool contracts
    const prWeeks = resolvedMode === 'incremental' ? 12 : 52;
    const rawPrs = await client.callTool('get_personal_records', {
      weeks: prWeeks,
      limit: 100,
    });
    const prRows = parseFitbodPersonalRecords(rawPrs, nowIso);

    const balanceWeeks = resolvedMode === 'incremental' ? 4 : 52;
    const balanceWindowKey = resolvedMode === 'incremental' ? '4w' : '52w';
    const rawBalance = await client.callTool('get_muscle_group_balance', {
      weeks: balanceWeeks,
      top_n: 20,
    });
    const balanceRows = parseFitbodMuscleBalance(rawBalance, balanceWindowKey, nowIso);

    const rawStrength = await client.callTool('get_muscle_strength_scores', {});
    const strengthRow = parseFitbodStrengthScore(rawStrength, nowIso);

    // 5. Persist PRs, muscle-group balance, and strength score atomically
    db.transaction((tx) => {
      const knownWorkoutIds = new Set<string>(
        tx.select({ id: workouts.id }).from(workouts).all().map((row) => row.id),
      );

      for (const pr of prRows) {
        const safeWorkoutId =
          pr.workoutId && knownWorkoutIds.has(pr.workoutId) ? pr.workoutId : null;
        tx.insert(personalRecords)
          .values({
            ...pr,
            workoutId: safeWorkoutId,
          })
          .onConflictDoUpdate({
            target: personalRecords.id,
            set: {
              exerciseName: pr.exerciseName,
              metricType: pr.metricType,
              value: pr.value,
              unit: pr.unit,
              achievedAt: pr.achievedAt,
              workoutId: safeWorkoutId,
              rawJson: pr.rawJson,
              updatedAt: nowIso,
            },
          })
          .run();
      }

      for (const snap of balanceRows) {
        tx.insert(muscleBalanceSnapshots)
          .values(snap)
          .onConflictDoUpdate({
            target: muscleBalanceSnapshots.id,
            set: {
              windowKey: snap.windowKey,
              muscleGroup: snap.muscleGroup,
              volumeKg: snap.volumeKg,
              setsCount: snap.setsCount,
              percentage: snap.percentage,
              rawJson: snap.rawJson,
              capturedAt: snap.capturedAt,
            },
          })
          .run();
      }

      if (strengthRow) {
        tx.insert(strengthScoreSnapshots)
          .values(strengthRow)
          .onConflictDoUpdate({
            target: strengthScoreSnapshots.id,
            set: {
              overallScore: strengthRow.overallScore,
              muscleScoresJson: strengthRow.muscleScoresJson,
              rawJson: strengthRow.rawJson,
              capturedAt: strengthRow.capturedAt,
            },
          })
          .run();
      }
    });

    recomputeDeduplication(db);

    recordSyncState(db, 'fitbod', {
      status: 'connected',
      lastSyncedAt: nowIso,
      lastAttemptAt: nowIso,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: nowIso,
    });

    const statuses = getSyncSourceStatuses(db, {
      nowMs,
      fitbodOAuthConfigured: true,
    });

    return {
      source: 'fitbod',
      mode: resolvedMode,
      status: statuses.find((s) => s.source === 'fitbod')!,
      counts: {
        dailyMetrics: 0,
        sleepSessions: 0,
        activities: 0,
        bodyMeasurements: 0,
        workouts: fetchedWorkoutsCount,
        workoutSets: workoutSetsCount,
        personalRecords: prRows.length,
        muscleBalanceSnapshots: balanceRows.length,
        strengthScoreSnapshots: strengthRow ? 1 : 0,
      },
    };
  } catch (err) {
    const classified = classifyFitbodError(err);
    recordSyncState(db, 'fitbod', {
      status: classified.requiresReconnect ? 'needs-reconnect' : 'error',
      lastAttemptAt: nowIso,
      lastErrorCode: classified.code,
      lastErrorMessage: classified.userMessage,
      updatedAt: nowIso,
    });
    throw classified;
  } finally {
    if (client) {
      await client.close().catch(() => undefined);
    }
  }
}
