import * as fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { activities, pelotonWorkouts, workouts } from '../db/schema.js';
import {
  compareDefaultPrimary,
  computeDedupState,
  type DedupInputRecord,
} from '../dedup/core.js';
import { evaluateDedupSnapshot, upsertDedupOverride } from '../dedup/engine.js';
import {
  loadPelotonMatchCandidates,
  matchPelotonWorkoutsToDedupSnapshot,
} from '../peloton/matching.js';

const NOW_ISO = '2026-12-30T18:00:00.000Z';

const handles: Wb2DbHandle[] = [];

function makeDb(): Wb2DbHandle {
  const h = createDb(':memory:');
  handles.push(h);
  return h;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('Dedup empty-cardio tie-break & Option A2 Peloton matching', () => {
  it('yields zero-volume zero-set Fitbod cardio to overlapping Google Health Activity while keeping strength Workouts and explicit overrides primary', () => {
    const emptyCardio: DedupInputRecord = {
      id: 'fitbod:cardio-1',
      kind: 'workout',
      source: 'fitbod',
      name: 'Fitbod Cardio',
      startedAt: '2026-12-29T10:00:00.000Z',
      endedAt: '2026-12-29T10:30:00.000Z',
      durationSec: 1800,
      totalVolumeKg: 0,
      muscleGroups: [],
      distanceM: null,
      caloriesKcal: null,
      setsCount: 0,
      dedupGroupId: null,
      isDuplicate: false,
      startedAtMs: Date.parse('2026-12-29T10:00:00.000Z'),
      rawJsonLength: 100,
    };
    const googleActivity: DedupInputRecord = {
      id: 'google-health:act-1',
      kind: 'activity',
      source: 'google-health',
      name: 'Cycling',
      startedAt: '2026-12-29T10:02:00.000Z',
      endedAt: '2026-12-29T10:32:00.000Z',
      durationSec: 1800,
      totalVolumeKg: null,
      muscleGroups: [],
      distanceM: 12000,
      caloriesKcal: 380,
      setsCount: 0,
      dedupGroupId: null,
      isDuplicate: false,
      startedAtMs: Date.parse('2026-12-29T10:02:00.000Z'),
      rawJsonLength: 200,
    };
    const strengthWorkout: DedupInputRecord = {
      ...emptyCardio,
      id: 'fitbod:strength-1',
      name: 'Fitbod: Chest',
      totalVolumeKg: 4500,
      setsCount: 12,
    };

    expect(compareDefaultPrimary(emptyCardio, googleActivity)).toBeGreaterThan(0);
    expect(compareDefaultPrimary(googleActivity, emptyCardio)).toBeLessThan(0);
    expect(compareDefaultPrimary(strengthWorkout, googleActivity)).toBeLessThan(0);

    const state = computeDedupState([emptyCardio, googleActivity], []);
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0]!.primary.id).toBe('google-health:act-1');
    expect(state.groups[0]!.duplicates[0]!.id).toBe('fitbod:cardio-1');

    // Explicit prefer-fitbod override still wins!
    const handle = makeDb();
    handle.db
      .insert(workouts)
      .values({
        id: emptyCardio.id,
        startedAt: emptyCardio.startedAt,
        endedAt: emptyCardio.endedAt,
        durationSec: 1800,
        totalVolumeKg: 0,
        muscleGroupsJson: '[]',
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();
    handle.db
      .insert(activities)
      .values({
        id: googleActivity.id,
        source: 'google-health',
        name: 'Cycling',
        startedAt: googleActivity.startedAt,
        endedAt: googleActivity.endedAt,
        durationSec: 1800,
        distanceM: 12000,
        caloriesKcal: 380,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    const overridden = upsertDedupOverride(
      handle.db,
      {
        primaryRecordId: emptyCardio.id,
        secondaryRecordId: googleActivity.id,
        action: 'prefer-fitbod',
      },
      new Date(NOW_ISO),
    );
    expect(overridden.group?.primary.id).toBe(emptyCardio.id);
  });

  it('matches Peloton workouts 1-to-1 in place without creating 3rd duplicate rows and surfaces unmatched workouts as standalone Activities', () => {
    const handle = makeDb();
    handle.db
      .insert(workouts)
      .values({
        id: 'fitbod:c1',
        startedAt: '2026-12-29T10:00:00.000Z',
        endedAt: '2026-12-29T10:30:00.000Z',
        durationSec: 1800,
        totalVolumeKg: 0,
        muscleGroupsJson: '[]',
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();
    handle.db
      .insert(activities)
      .values({
        id: 'google-health:g1',
        source: 'google-health',
        name: 'Indoor Cycling',
        startedAt: '2026-12-29T10:01:00.000Z',
        endedAt: '2026-12-29T10:31:00.000Z',
        durationSec: 1800,
        distanceM: 10000,
        caloriesKcal: 350,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();
    handle.db
      .insert(pelotonWorkouts)
      .values([
        {
          id: 'peloton:matched-1',
          externalId: 'matched-1',
          discipline: 'cycling',
          startedAt: '2026-12-29T10:00:30.000Z',
          endedAt: '2026-12-29T10:30:30.000Z',
          durationSec: 1800,
          classTitle: '30 min Power Zone Ride',
          instructorName: 'Matt Wilpers',
          totalOutputKj: 310,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'peloton:standalone-1',
          externalId: 'standalone-1',
          discipline: 'running',
          startedAt: '2026-12-28T07:00:00.000Z',
          endedAt: '2026-12-28T07:20:00.000Z',
          durationSec: 1200,
          classTitle: '20 min Pop Run',
          instructorName: 'Becs Gentry',
          distanceM: 3200,
          caloriesKcal: 260,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const snapshot = evaluateDedupSnapshot(handle.db);
    const candidates = loadPelotonMatchCandidates(handle.db);
    const matched = matchPelotonWorkoutsToDedupSnapshot(snapshot, candidates);

    expect(matched.enrichmentByPrimaryId.get('google-health:g1')?.pelotonWorkoutId).toBe(
      'peloton:matched-1',
    );
    expect(matched.enrichmentByPrimaryId.get('google-health:g1')?.standalone).toBe(false);
    expect(matched.standaloneRecords).toHaveLength(1);
    expect(matched.standaloneRecords[0]!.record.id).toBe('peloton:standalone-1');
    expect(matched.standaloneRecords[0]!.record.source).toBe('peloton');
  });

  it('produces identical 1-to-1 assignments regardless of Peloton row ordering (fast-check PBT)', () => {
    const handle = makeDb();
    handle.db
      .insert(activities)
      .values([
        {
          id: 'google-health:a1',
          source: 'google-health',
          name: 'Ride 1',
          startedAt: '2026-12-29T10:00:00.000Z',
          endedAt: '2026-12-29T10:30:00.000Z',
          durationSec: 1800,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'google-health:a2',
          source: 'google-health',
          name: 'Ride 2',
          startedAt: '2026-12-29T10:05:00.000Z',
          endedAt: '2026-12-29T10:35:00.000Z',
          durationSec: 1800,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();
    const snapshot = evaluateDedupSnapshot(handle.db);
    const basePeloton = [
      {
        id: 'peloton:p1',
        externalId: 'p1',
        discipline: 'cycling',
        startedAt: '2026-12-29T10:01:00.000Z',
        endedAt: '2026-12-29T10:31:00.000Z',
        durationSec: 1800,
        classTitle: 'Ride A',
        instructorName: null,
        totalOutputKj: 200,
        isTotalWorkPr: false,
        avgOutputWatts: null,
        avgCadenceRpm: null,
        avgResistancePct: null,
        distanceM: null,
        caloriesKcal: null,
        striveScore: null,
        ftpWatts: null,
        leaderboardRank: null,
        totalLeaderboardUsers: null,
      },
      {
        id: 'peloton:p2',
        externalId: 'p2',
        discipline: 'cycling',
        startedAt: '2026-12-29T10:04:00.000Z',
        endedAt: '2026-12-29T10:34:00.000Z',
        durationSec: 1800,
        classTitle: 'Ride B',
        instructorName: null,
        totalOutputKj: 220,
        isTotalWorkPr: false,
        avgOutputWatts: null,
        avgCadenceRpm: null,
        avgResistancePct: null,
        distanceM: null,
        caloriesKcal: null,
        striveScore: null,
        ftpWatts: null,
        leaderboardRank: null,
        totalLeaderboardUsers: null,
      },
      {
        id: 'peloton:p3',
        externalId: 'p3',
        discipline: 'cycling',
        startedAt: '2026-12-29T10:02:00.000Z',
        endedAt: '2026-12-29T10:32:00.000Z',
        durationSec: 1800,
        classTitle: 'Ride C',
        instructorName: null,
        totalOutputKj: 240,
        isTotalWorkPr: false,
        avgOutputWatts: null,
        avgCadenceRpm: null,
        avgResistancePct: null,
        distanceM: null,
        caloriesKcal: null,
        striveScore: null,
        ftpWatts: null,
        leaderboardRank: null,
        totalLeaderboardUsers: null,
      },
    ];

    const baseline = matchPelotonWorkoutsToDedupSnapshot(snapshot, basePeloton);
    const baselinePairs = [...baseline.enrichmentByPrimaryId.entries()]
      .map(([k, v]) => `${k}=>${v.pelotonWorkoutId}`)
      .sort();

    fc.assert(
      fc.property(fc.shuffledSubarray(basePeloton, { minLength: 3, maxLength: 3 }), (perm) => {
        const run = matchPelotonWorkoutsToDedupSnapshot(snapshot, perm);
        const pairs = [...run.enrichmentByPrimaryId.entries()]
          .map(([k, v]) => `${k}=>${v.pelotonWorkoutId}`)
          .sort();
        expect(pairs).toEqual(baselinePairs);
        expect(run.standaloneRecords.map((s) => s.record.id)).toEqual(
          baseline.standaloneRecords.map((s) => s.record.id),
        );
      }),
    );
  });
});
