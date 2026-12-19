import { eq } from 'drizzle-orm';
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
import type { ServerFetch } from '../google/oauth.js';
import {
  createFitbodMcpClient,
  FITBOD_DETAIL_CONCURRENCY,
  FITBOD_MAX_RETRIES,
  mapWithConcurrency,
  type FitbodMcpClient,
} from './client.js';
import type { FitbodOAuthConfig } from './config.js';
import { classifyFitbodError } from './errors.js';
import { recordFitbodSyncState } from './oauth.js';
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
const MAX_WORKOUT_PAGES = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FitbodSyncOptions {
  mode?: SyncTriggerMode;
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  detailConcurrency?: number;
  mcpClientFactory?: () => Promise<FitbodMcpClient>;
}

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export async function syncFitbod(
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

  const endDate = toIsoDate(nowMs);
  let startDate: string | undefined;
  if (resolvedMode === 'backfill') {
    startDate = toIsoDate(nowMs - INITIAL_BACKFILL_DAYS * DAY_MS);
  } else if (resolvedMode === 'incremental') {
    const lastMs = existingState?.lastSyncedAt ? Date.parse(existingState.lastSyncedAt) : nowMs;
    const anchorMs = Number.isFinite(lastMs) ? Math.min(lastMs, nowMs) : nowMs;
    startDate = toIsoDate(anchorMs - INCREMENTAL_LOOKBACK_DAYS * DAY_MS);
  }

  recordFitbodSyncState(db, {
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

    // 1. Paginate workout summaries within the requested window
    const seenIds = new Set<string>();
    const allSummaries: FitbodWorkoutSummary[] = [];
    let cursor: string | null = null;

    for (let page = 0; page < MAX_WORKOUT_PAGES; page += 1) {
      const listArgs: Record<string, unknown> = {
        end_date: endDate,
        ...(startDate ? { start_date: startDate } : {}),
        ...(cursor ? { cursor } : {}),
      };
      const rawList = await client.callTool('get_workouts', listArgs);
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

    // 2. Fetch set-level workout details capped at concurrency 2
    const concurrency = options?.detailConcurrency ?? FITBOD_DETAIL_CONCURRENCY;
    const detailedWorkouts = await mapWithConcurrency(allSummaries, concurrency, async (summary) => {
      const rawDetail = await client!.callTool('get_workout_details', {
        workout_id: summary.externalId,
      });
      return parseFitbodWorkoutDetails(rawDetail, summary, nowIso);
    });

    // 3. Fetch PRs, muscle-group balance, and strength score
    const rawPrs = await client.callTool('get_personal_records', {});
    const prRows = parseFitbodPersonalRecords(rawPrs, nowIso);

    const balanceWindowKey =
      resolvedMode === 'full' ? 'all' : resolvedMode === 'backfill' ? '365d' : '30d';
    const rawBalance = await client.callTool('get_muscle_group_balance', {
      window: balanceWindowKey,
    });
    const balanceRows = parseFitbodMuscleBalance(rawBalance, balanceWindowKey, nowIso);

    const rawStrength = await client.callTool('get_strength_score', {});
    const strengthRow = parseFitbodStrengthScore(rawStrength, nowIso);

    // 4. Persist all normalized SI records + raw_json atomically
    let workoutSetsCount = 0;
    db.transaction((tx) => {
      const knownWorkoutIds = new Set<string>();

      for (const { workout, sets } of detailedWorkouts) {
        knownWorkoutIds.add(workout.id);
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
          workoutSetsCount += 1;
        }
      }

      // Check existing workout IDs so personal_records FK never fails if a PR references an older workout
      const existingWorkouts = tx.select({ id: workouts.id }).from(workouts).all();
      for (const row of existingWorkouts) {
        knownWorkoutIds.add(row.id);
      }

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

    recordFitbodSyncState(db, {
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
        workouts: detailedWorkouts.length,
        workoutSets: workoutSetsCount,
        personalRecords: prRows.length,
        muscleBalanceSnapshots: balanceRows.length,
        strengthScoreSnapshots: strengthRow ? 1 : 0,
      },
    };
  } catch (err) {
    const classified = classifyFitbodError(err);
    recordFitbodSyncState(db, {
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
