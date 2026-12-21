import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  DedupGroupsResponse,
  DedupOverride,
  UnifiedFeedResponse,
} from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { activities, workouts, workoutSets } from '../db/schema.js';
import {
  buildDedupGroupId,
  buildDedupOverrideId,
  isCrossSourceOverlap,
  isInSourceCardioDuplicate,
  recomputeDeduplication,
} from '../dedup/engine.js';

function seedWorkout(
  dbHandle: Wb2DbHandle,
  overrides: Partial<typeof workouts.$inferInsert> & { id: string; startedAt: string },
) {
  const durationSec = overrides.durationSec ?? 3600;
  const startedMs = Date.parse(overrides.startedAt);
  const endedAt = overrides.endedAt ?? new Date(startedMs + durationSec * 1000).toISOString();
  dbHandle.db
    .insert(workouts)
    .values({
      id: overrides.id,
      externalId: overrides.externalId ?? overrides.id,
      startedAt: overrides.startedAt,
      endedAt,
      durationSec,
      totalVolumeKg: overrides.totalVolumeKg ?? 5000,
      muscleGroupsJson: overrides.muscleGroupsJson ?? JSON.stringify(['Chest', 'Triceps']),
      dedupGroupId: overrides.dedupGroupId ?? null,
      isDuplicate: overrides.isDuplicate ?? false,
      rawJson: overrides.rawJson ?? JSON.stringify({ source: 'fitbod', id: overrides.id }),
      createdAt: overrides.createdAt ?? '2026-12-01T00:00:00.000Z',
      updatedAt: overrides.updatedAt ?? '2026-12-01T00:00:00.000Z',
    })
    .run();
}

function seedActivity(
  dbHandle: Wb2DbHandle,
  overrides: Partial<typeof activities.$inferInsert> & { id: string; startedAt: string },
) {
  const durationSec = overrides.durationSec ?? 3600;
  const startedMs = Date.parse(overrides.startedAt);
  const endedAt = overrides.endedAt ?? new Date(startedMs + durationSec * 1000).toISOString();
  dbHandle.db
    .insert(activities)
    .values({
      id: overrides.id,
      source: overrides.source ?? 'google-health',
      externalId: overrides.externalId ?? overrides.id,
      name: overrides.name ?? 'Strength Training',
      startedAt: overrides.startedAt,
      endedAt,
      durationSec,
      distanceM: overrides.distanceM ?? null,
      caloriesKcal: overrides.caloriesKcal ?? 420,
      dedupGroupId: overrides.dedupGroupId ?? null,
      isDuplicate: overrides.isDuplicate ?? false,
      rawJson: overrides.rawJson ?? JSON.stringify({ source: 'google-health', id: overrides.id }),
      createdAt: overrides.createdAt ?? '2026-12-01T00:00:00.000Z',
      updatedAt: overrides.updatedAt ?? '2026-12-01T00:00:00.000Z',
    })
    .run();
}

function seedWorkoutSet(
  dbHandle: Wb2DbHandle,
  id: string,
  workoutId: string,
  setOrder = 1,
) {
  dbHandle.db
    .insert(workoutSets)
    .values({
      id,
      workoutId,
      exerciseName: 'Running',
      setOrder,
      reps: null,
      weightKg: null,
      durationSec: 600,
      distanceM: 1609,
      rawJson: JSON.stringify({ id }),
    })
    .run();
}

describe('dedup boundary rules', () => {
  const baseMs = Date.parse('2026-12-10T10:00:00.000Z');

  it('matches cross-source overlaps within inclusive ±15m start and ±20% duration windows', () => {
    expect(
      isCrossSourceOverlap(
        { startedAtMs: baseMs, durationSec: 3600 },
        { startedAtMs: baseMs + 15 * 60 * 1000, durationSec: 3000 },
      ),
    ).toBe(true);
    // Exact 20% difference: |3600 - 2880| = 720 = 0.20 * 3600
    expect(
      isCrossSourceOverlap(
        { startedAtMs: baseMs, durationSec: 3600 },
        { startedAtMs: baseMs - 15 * 60 * 1000, durationSec: 2880 },
      ),
    ).toBe(true);
    // 1 second past ±15m window
    expect(
      isCrossSourceOverlap(
        { startedAtMs: baseMs, durationSec: 3600 },
        { startedAtMs: baseMs + 15 * 60 * 1000 + 1000, durationSec: 3600 },
      ),
    ).toBe(false);
    // 1 second past ±20% duration window
    expect(
      isCrossSourceOverlap(
        { startedAtMs: baseMs, durationSec: 3600 },
        { startedAtMs: baseMs, durationSec: 2879 },
      ),
    ).toBe(false);
    // Zero-duration edge cases
    expect(
      isCrossSourceOverlap(
        { startedAtMs: baseMs, durationSec: 0 },
        { startedAtMs: baseMs, durationSec: 0 },
      ),
    ).toBe(true);
    expect(
      isCrossSourceOverlap(
        { startedAtMs: baseMs, durationSec: 0 },
        { startedAtMs: baseMs, durationSec: 60 },
      ),
    ).toBe(false);
  });

  it('matches in-source cardio duplicates only when both have totalVolumeKg === 0 and ±5m start', () => {
    expect(
      isInSourceCardioDuplicate(
        { startedAtMs: baseMs, totalVolumeKg: 0 },
        { startedAtMs: baseMs + 5 * 60 * 1000, totalVolumeKg: 0 },
      ),
    ).toBe(true);
    expect(
      isInSourceCardioDuplicate(
        { startedAtMs: baseMs, totalVolumeKg: 0 },
        { startedAtMs: baseMs + 5 * 60 * 1000 + 1000, totalVolumeKg: 0 },
      ),
    ).toBe(false);
    expect(
      isInSourceCardioDuplicate(
        { startedAtMs: baseMs, totalVolumeKg: 0 },
        { startedAtMs: baseMs, totalVolumeKg: 10 },
      ),
    ).toBe(false);
    expect(
      isInSourceCardioDuplicate(
        { startedAtMs: baseMs, totalVolumeKg: 2500 },
        { startedAtMs: baseMs, totalVolumeKg: 2500 },
      ),
    ).toBe(false);
  });
});

describe('dedup engine & API routes', () => {
  let dbHandle: Wb2DbHandle;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    dbHandle = createDb(':memory:');
    app = createApp({
      dbHandle,
      now: () => new Date('2026-12-19T08:00:00.000Z'),
    });
  });

  afterEach(() => {
    dbHandle.close();
  });

  it('groups cross-source and in-source duplicates losslessly with deterministic default winners', () => {
    // Cross-source pair: Fitbod strength workout + Google Health activity (10m apart, 10% diff)
    seedWorkout(dbHandle, {
      id: 'fitbod:workout:1',
      startedAt: '2026-12-10T10:00:00.000Z',
      durationSec: 3600,
      totalVolumeKg: 4200,
      rawJson: JSON.stringify({ note: 'keep-me-fitbod' }),
    });
    seedActivity(dbHandle, {
      id: 'google-health:exercise:1',
      startedAt: '2026-12-10T10:10:00.000Z',
      durationSec: 3240,
      rawJson: JSON.stringify({ note: 'keep-me-google' }),
    });

    // In-source zero-volume cardio pair (3m apart): longer duration wins
    seedWorkout(dbHandle, {
      id: 'fitbod:cardio:short',
      startedAt: '2026-12-11T07:00:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 0,
      muscleGroupsJson: JSON.stringify(['Cardio']),
    });
    seedWorkout(dbHandle, {
      id: 'fitbod:cardio:long',
      startedAt: '2026-12-11T07:03:00.000Z',
      durationSec: 2100,
      totalVolumeKg: 0,
      muscleGroupsJson: JSON.stringify(['Cardio']),
    });
    seedWorkoutSet(dbHandle, 'set-1', 'fitbod:cardio:long', 1);

    // Non-matching strength workouts 2m apart (volume > 0) must stay separate
    seedWorkout(dbHandle, {
      id: 'fitbod:strength:a',
      startedAt: '2026-12-12T08:00:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 500,
    });
    seedWorkout(dbHandle, {
      id: 'fitbod:strength:b',
      startedAt: '2026-12-12T08:02:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 600,
    });

    const summary = recomputeDeduplication(dbHandle.db);
    expect(summary.groupCount).toBe(2);
    expect(summary.duplicateCount).toBe(2);

    // All 6 raw rows remain intact in SQLite
    const allWorkouts = dbHandle.db.select().from(workouts).all();
    const allActivities = dbHandle.db.select().from(activities).all();
    expect(allWorkouts).toHaveLength(5);
    expect(allActivities).toHaveLength(1);
    expect(allWorkouts.find((w) => w.id === 'fitbod:workout:1')?.rawJson).toContain(
      'keep-me-fitbod',
    );
    expect(allActivities[0]?.rawJson).toContain('keep-me-google');

    const crossGroupId = buildDedupGroupId(['fitbod:workout:1', 'google-health:exercise:1']);
    expect(allWorkouts.find((w) => w.id === 'fitbod:workout:1')?.dedupGroupId).toBe(crossGroupId);
    expect(allWorkouts.find((w) => w.id === 'fitbod:workout:1')?.isDuplicate).toBe(false);
    expect(allActivities[0]?.dedupGroupId).toBe(crossGroupId);
    expect(allActivities[0]?.isDuplicate).toBe(true);

    const cardioGroupId = buildDedupGroupId(['fitbod:cardio:short', 'fitbod:cardio:long']);
    expect(allWorkouts.find((w) => w.id === 'fitbod:cardio:long')?.dedupGroupId).toBe(
      cardioGroupId,
    );
    expect(allWorkouts.find((w) => w.id === 'fitbod:cardio:long')?.isDuplicate).toBe(false);
    expect(allWorkouts.find((w) => w.id === 'fitbod:cardio:short')?.isDuplicate).toBe(true);
  });

  it('persists overrides via API, supports choose primary & keep both, and preserves across re-sync', async () => {
    seedWorkout(dbHandle, {
      id: 'fitbod:workout:1',
      startedAt: '2026-12-10T10:00:00.000Z',
      durationSec: 3600,
      totalVolumeKg: 4200,
    });
    seedActivity(dbHandle, {
      id: 'google-health:exercise:1',
      startedAt: '2026-12-10T10:05:00.000Z',
      durationSec: 3500,
      name: 'Morning Weights',
    });

    recomputeDeduplication(dbHandle.db);

    // 1. Default unified feed excludes duplicates and exposes linked duplicate metadata
    const feedRes1 = await app.request('/api/workouts-activities');
    expect(feedRes1.status).toBe(200);
    const feed1 = (await feedRes1.json()) as UnifiedFeedResponse;
    expect(feed1.includeDuplicates).toBe(false);
    expect(feed1.counts).toEqual({
      totalRaw: 2,
      totalDeduplicated: 1,
      hiddenDuplicates: 1,
      workouts: 1,
      activities: 0,
    });
    expect(feed1.items[0]?.id).toBe('fitbod:workout:1');
    expect(feed1.items[0]?.duplicateCount).toBe(1);
    expect(feed1.items[0]?.linkedDuplicates[0]?.id).toBe('google-health:exercise:1');
    expect(feed1.items[0]?.matchReason).toBe('cross-source-overlap');

    // 2. Override to prefer Google Health
    const putGoogleRes = await app.request('/api/dedup/overrides', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryRecordId: 'fitbod:workout:1',
        secondaryRecordId: 'google-health:exercise:1',
        action: 'prefer-google-health',
      }),
    });
    expect(putGoogleRes.status).toBe(200);
    const putGoogleBody = (await putGoogleRes.json()) as {
      override: DedupOverride;
      group: { primary: { id: string }; duplicates: { id: string }[] };
    };
    expect(putGoogleBody.override.id).toBe(
      buildDedupOverrideId('fitbod:workout:1', 'google-health:exercise:1'),
    );
    expect(putGoogleBody.override.primaryRecordId).toBe('google-health:exercise:1');
    expect(putGoogleBody.group.primary.id).toBe('google-health:exercise:1');
    expect(putGoogleBody.group.duplicates[0]?.id).toBe('fitbod:workout:1');

    // 3. Re-syncing / recomputing must preserve the override
    recomputeDeduplication(dbHandle.db);
    const feedAfterResyncRes = await app.request('/api/workouts-activities');
    const feedAfterResync = (await feedAfterResyncRes.json()) as UnifiedFeedResponse;
    expect(feedAfterResync.items).toHaveLength(1);
    expect(feedAfterResync.items[0]?.id).toBe('google-health:exercise:1');
    expect(feedAfterResync.items[0]?.activeOverride?.action).toBe('prefer-google-health');

    // 4. includeDuplicates=true returns both records
    const feedAllRes = await app.request('/api/workouts-activities?includeDuplicates=true');
    const feedAll = (await feedAllRes.json()) as UnifiedFeedResponse;
    expect(feedAll.items).toHaveLength(2);
    expect(feedAll.counts.hiddenDuplicates).toBe(1);

    // 5. Override to keep-both separates both records
    const keepBothRes = await app.request('/api/dedup/overrides', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryRecordId: 'fitbod:workout:1',
        secondaryRecordId: 'google-health:exercise:1',
        action: 'keep-both',
      }),
    });
    expect(keepBothRes.status).toBe(200);

    const groupsRes = await app.request('/api/dedup/groups');
    const groupsBody = (await groupsRes.json()) as DedupGroupsResponse;
    expect(groupsBody.groups).toHaveLength(0);
    expect(groupsBody.suppressedPairs).toHaveLength(1);
    expect(groupsBody.suppressedPairs[0]?.action).toBe('keep-both');

    const feedBothRes = await app.request('/api/workouts-activities');
    const feedBoth = (await feedBothRes.json()) as UnifiedFeedResponse;
    expect(feedBoth.items).toHaveLength(2);
    expect(feedBoth.counts.hiddenDuplicates).toBe(0);

    // 6. Delete override restores default Fitbod-primary grouping
    const deleteRes = await app.request(`/api/dedup/overrides/${putGoogleBody.override.id}`, {
      method: 'DELETE',
    });
    expect(deleteRes.status).toBe(200);

    const feedRestoredRes = await app.request('/api/workouts-activities');
    const feedRestored = (await feedRestoredRes.json()) as UnifiedFeedResponse;
    expect(feedRestored.items).toHaveLength(1);
    expect(feedRestored.items[0]?.id).toBe('fitbod:workout:1');
  });

  it('rejects invalid override payloads and missing records with fail-closed HTTP codes', async () => {
    seedWorkout(dbHandle, {
      id: 'fitbod:cardio:1',
      startedAt: '2026-12-10T10:00:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 0,
    });
    seedWorkout(dbHandle, {
      id: 'fitbod:cardio:2',
      startedAt: '2026-12-10T10:02:00.000Z',
      durationSec: 1900,
      totalVolumeKg: 0,
    });

    const badContentType = await app.request('/api/dedup/overrides', {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    expect(badContentType.status).toBe(415);

    const missingRecord = await app.request('/api/dedup/overrides', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryRecordId: 'fitbod:cardio:1',
        secondaryRecordId: 'does-not-exist',
        action: 'keep-both',
      }),
    });
    expect(missingRecord.status).toBe(404);

    const sameSourceAction = await app.request('/api/dedup/overrides', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryRecordId: 'fitbod:cardio:1',
        secondaryRecordId: 'fitbod:cardio:2',
        action: 'prefer-google-health',
      }),
    });
    expect(sameSourceAction.status).toBe(400);

    const sameRecord = await app.request('/api/dedup/overrides', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryRecordId: 'fitbod:cardio:1',
        secondaryRecordId: 'fitbod:cardio:1',
        action: 'keep-both',
      }),
    });
    expect(sameRecord.status).toBe(400);

    const missingDelete = await app.request('/api/dedup/overrides/nope', {
      method: 'DELETE',
    });
    expect(missingDelete.status).toBe(404);
  });

  it('preserves cross-source dedup grouping when filtering by source and range', async () => {
    // Fixed now is 2026-12-19T08:00:00.000Z -> 7D window is 2026-12-13..2026-12-19
    seedWorkout(dbHandle, {
      id: 'fitbod:recent:1',
      startedAt: '2026-12-17T10:00:00.000Z',
      durationSec: 3600,
      totalVolumeKg: 4200,
    });
    seedActivity(dbHandle, {
      id: 'google-health:recent:dup',
      startedAt: '2026-12-17T10:05:00.000Z',
      durationSec: 3500,
      name: 'Strength Training',
    });
    seedActivity(dbHandle, {
      id: 'google-health:recent:solo',
      startedAt: '2026-12-16T07:00:00.000Z',
      durationSec: 2400,
      name: 'Morning Run',
    });
    seedActivity(dbHandle, {
      id: 'google-health:old:solo',
      startedAt: '2026-12-01T07:00:00.000Z',
      durationSec: 2400,
      name: 'Older Run',
    });

    recomputeDeduplication(dbHandle.db);

    // source=google-health must NOT resurrect the duplicate whose primary is Fitbod
    const google7dRes = await app.request('/api/workouts-activities?range=7D&source=google-health');
    expect(google7dRes.status).toBe(200);
    const google7d = (await google7dRes.json()) as UnifiedFeedResponse;
    expect(google7d.counts).toEqual({
      totalRaw: 2,
      totalDeduplicated: 1,
      hiddenDuplicates: 1,
      workouts: 0,
      activities: 1,
    });
    expect(google7d.items.map((i) => i.id)).toEqual(['google-health:recent:solo']);

    // includeDuplicates=true still shows the deduped Google Health row linked to Fitbod primary
    const google7dDupRes = await app.request(
      '/api/workouts-activities?range=7D&source=google-health&includeDuplicates=true',
    );
    const google7dDup = (await google7dDupRes.json()) as UnifiedFeedResponse;
    expect(google7dDup.items.map((i) => i.id)).toEqual([
      'google-health:recent:dup',
      'google-health:recent:solo',
    ]);
    const dupRow = google7dDup.items.find((i) => i.id === 'google-health:recent:dup');
    expect(dupRow?.isDuplicate).toBe(true);
    expect(dupRow?.linkedDuplicates[0]?.id).toBe('fitbod:recent:1');

    // range=All includes the older activity
    const googleAllRes = await app.request('/api/workouts-activities?range=All&source=google-health');
    const googleAll = (await googleAllRes.json()) as UnifiedFeedResponse;
    expect(googleAll.items.map((i) => i.id)).toEqual([
      'google-health:recent:solo',
      'google-health:old:solo',
    ]);

    // source=fitbod returns only Fitbod workouts
    const fitbodRes = await app.request('/api/workouts-activities?range=7D&source=fitbod');
    const fitbod = (await fitbodRes.json()) as UnifiedFeedResponse;
    expect(fitbod.items.map((i) => i.id)).toEqual(['fitbod:recent:1']);
  });

  it('populates keptBothLinks on both records after keep-both and clears them after delete', async () => {
    seedWorkout(dbHandle, {
      id: 'fitbod:kb:1',
      startedAt: '2026-12-15T10:00:00.000Z',
      durationSec: 3000,
      totalVolumeKg: 3000,
    });
    seedActivity(dbHandle, {
      id: 'google-health:kb:1',
      startedAt: '2026-12-15T10:04:00.000Z',
      durationSec: 2950,
      name: 'Strength',
    });
    recomputeDeduplication(dbHandle.db);

    const putRes = await app.request('/api/dedup/overrides', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primaryRecordId: 'fitbod:kb:1',
        secondaryRecordId: 'google-health:kb:1',
        action: 'keep-both',
      }),
    });
    expect(putRes.status).toBe(200);
    const { override } = (await putRes.json()) as { override: DedupOverride };

    const feedRes = await app.request('/api/workouts-activities?range=7D');
    expect(feedRes.status).toBe(200);
    const feed = (await feedRes.json()) as UnifiedFeedResponse;
    expect(feed.items).toHaveLength(2);

    const fitbodItem = feed.items.find((i) => i.id === 'fitbod:kb:1');
    const googleItem = feed.items.find((i) => i.id === 'google-health:kb:1');
    expect(fitbodItem?.keptBothLinks).toHaveLength(1);
    expect(fitbodItem?.keptBothLinks?.[0]?.linkedRecord.id).toBe('google-health:kb:1');
    expect(fitbodItem?.keptBothLinks?.[0]?.matchReason).toBe('cross-source-overlap');
    expect(fitbodItem?.keptBothLinks?.[0]?.override.id).toBe(override.id);

    expect(googleItem?.keptBothLinks).toHaveLength(1);
    expect(googleItem?.keptBothLinks?.[0]?.linkedRecord.id).toBe('fitbod:kb:1');
    expect(googleItem?.keptBothLinks?.[0]?.matchReason).toBe('cross-source-overlap');
    expect(googleItem?.keptBothLinks?.[0]?.override.id).toBe(override.id);

    const delRes = await app.request(`/api/dedup/overrides/${override.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);

    const afterDeleteRes = await app.request('/api/workouts-activities?range=7D');
    const afterDelete = (await afterDeleteRes.json()) as UnifiedFeedResponse;
    expect(afterDelete.items).toHaveLength(1);
    expect(afterDelete.items[0]?.id).toBe('fitbod:kb:1');
    expect(afterDelete.items[0]?.keptBothLinks).toEqual([]);
  });

  it('rejects invalid query params on GET /api/workouts-activities with 400', async () => {
    const badQueries = [
      'range=14D',
      'source=apple-health',
      'from=not-a-date',
      'to=not-a-date',
      'from=2026-12-20T00:00:00.000Z&to=2026-12-10T00:00:00.000Z',
      'limit=0',
      'limit=-1',
      'limit=12abc',
    ];

    for (const query of badQueries) {
      const res = await app.request(`/api/workouts-activities?${query}`);
      expect(res.status, `expected 400 for ?${query}`).toBe(400);
    }
  });
});
