import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { queryDashboard } from '../dashboard/query.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  createCachedFitnessReader,
  type FitnessReadWindow,
} from '../db/fitness-reader/index.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  personalRecords,
  sleepSessions,
  workouts,
  workoutSets,
} from '../db/schema.js';
import { loadExportData } from '../export/data-loader.js';
import { validateExportWorkbookRequest } from '../export/validation.js';
import { buildStructuredSnapshot } from '../llm/snapshot.js';
import {
  buildQueryFreshness,
  queryCacheStatus,
  queryRecovery,
  queryRollup,
} from '../query/index.js';
import { meanOf, parseStringArray } from '../shared/stats.js';
import { queryBiometrics, queryPersonalRecords } from '../workouts/query.js';

const NOW = new Date('2026-12-19T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();
const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Cached Fitness Reader regression tests (#97)', () => {
  const handles: Wb2DbHandle[] = [];

  function openMemDb(): Wb2DbHandle {
    const handle = createDb(':memory:');
    handles.push(handle);
    return handle;
  }

  function recordSqlStatements(handle: Wb2DbHandle): string[] {
    const recorded: string[] = [];
    const origPrepare = handle.sqlite.prepare.bind(handle.sqlite);
    handle.sqlite.prepare = ((source: string) => {
      recorded.push(source);
      return origPrepare(source);
    }) as typeof handle.sqlite.prepare;
    return recorded;
  }

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.close();
    }
  });

  it('reduces sleep sessions to primary longest per UTC wake date across Dashboard, Recovery, Export, Biometrics, and Rollup', () => {
    const { db } = openMemDb();

    db.insert(sleepSessions)
      .values([
        {
          id: 'sleep-main-18',
          startedAt: '2026-12-17T23:00:00.000Z',
          endedAt: '2026-12-18T07:00:00.000Z',
          durationSec: 28800,
          deepSec: 5400,
          lightSec: 14400,
          remSec: 7200,
          awakeSec: 1800,
          efficiency: 92,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'sleep-nap-18',
          startedAt: '2026-12-18T14:00:00.000Z',
          endedAt: '2026-12-18T14:30:00.000Z',
          durationSec: 1800,
          deepSec: 0,
          lightSec: 1500,
          remSec: 300,
          awakeSec: 0,
          efficiency: 70,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'sleep-main-19',
          startedAt: '2026-12-18T23:30:00.000Z',
          endedAt: '2026-12-19T06:30:00.000Z',
          durationSec: 25200,
          deepSec: 4200,
          lightSec: 13200,
          remSec: 6000,
          awakeSec: 1800,
          efficiency: 88,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const dash = queryDashboard(db, { range: '7D', now: NOW });
    const rec = queryRecovery(db, { range: '7D', now: NOW });
    const exportReq = validateExportWorkbookRequest({ preset: 'full', range: '7D' }, 'metric', '7D');
    const exp = loadExportData(db, exportReq, { now: NOW });
    const bio = queryBiometrics(db, { range: '7D', now: NOW });
    const rollup = queryRollup(db, { period: 'monthly', range: '7D', now: NOW });

    expect(dash.dailyTargets.sleep.nightsCount).toBe(2);
    expect(dash.dailyTargets.sleep.avgDurationSec).toBe(27000);
    expect(dash.dailyTargets.sleep.avgEfficiencyPct).toBe(90);

    expect(rec.data.sleep.nightsCount).toBe(2);
    expect(rec.data.sleep.avgDurationSec).toBe(27000);
    expect(rec.data.sleep.avgEfficiencyPct).toBe(90);
    expect(rec.data.sleep.minDurationSec).toBe(25200);
    expect(rec.data.sleep.maxDurationSec).toBe(28800);

    expect(exp.avgSleepSec).toBe(27000);
    expect(exp.avgSleepEfficiencyPct).toBe(90);
    expect(exp.googleHealthRowsInRange).toBe(3);

    expect(bio.days).toHaveLength(2);
    expect(bio.days.find((d) => d.date === '2026-12-18')?.sleepDurationSec).toBe(28800);
    expect(bio.days.find((d) => d.date === '2026-12-19')?.sleepDurationSec).toBe(25200);

    expect(rollup.data.buckets).toHaveLength(1);
    expect(rollup.data.buckets[0]?.avgSleepSec).toBe(27000);
  });

  it('selects Personal Baseline Range latest readings strictly from in-window daily rows across Dashboard, Recovery, and Export', () => {
    const { db } = openMemDb();

    // Six trailing-30D rows BEFORE the 7D window (2026-12-13..2026-12-19), newest carries Google personalRange
    db.insert(dailyHealthMetrics)
      .values(
        [1, 2, 3, 4, 5, 6].map((day) => ({
          date: `2026-12-0${day}`,
          steps: 9000,
          activeZoneMinutes: 30,
          caloriesKcal: 2400,
          restingHeartRateBpm: 50 + day,
          hrvMs: 55 + day,
          rawJson:
            day === 6
              ? JSON.stringify({
                  'daily-heart-rate-variability': {
                    dailyHeartRateVariability: {
                      personalRange: { lowerBound: 45, upperBound: 70 },
                    },
                  },
                  'daily-resting-heart-rate': {
                    dailyRestingHeartRate: {
                      personalRange: { lowerBound: 48, upperBound: 60 },
                    },
                  },
                })
              : '{}',
          updatedAt: NOW_ISO,
        })),
      )
      .run();

    const exportReq = validateExportWorkbookRequest({ preset: 'full', range: '7D' }, 'metric', '7D');
    const dashPre = queryDashboard(db, { range: '7D', now: NOW });
    const recPre = queryRecovery(db, { range: '7D', now: NOW });
    const expPre = loadExportData(db, exportReq, { now: NOW });

    expect(dashPre.dailyTargets.recovery.hrvRange).toMatchObject({
      source: 'derived-30d',
      status: 'no-data',
      sampleCount: 6,
    });
    expect(recPre.data.hrv.baseline).toEqual(dashPre.dailyTargets.recovery.hrvRange);
    expect(expPre.hrvBaseline).toEqual(dashPre.dailyTargets.recovery.hrvRange);
    expect(expPre.rhrBaseline).toEqual(dashPre.dailyTargets.recovery.rhrRange);

    // Adding an in-window row with Google personalRange switches all three engines to source: 'google'
    db.insert(dailyHealthMetrics)
      .values({
        date: '2026-12-18',
        steps: 10000,
        activeZoneMinutes: 40,
        caloriesKcal: 2500,
        restingHeartRateBpm: 52,
        hrvMs: 74,
        rawJson: JSON.stringify({
          'daily-heart-rate-variability': {
            dailyHeartRateVariability: {
              personalRange: { lowerBound: 52, upperBound: 68 },
            },
          },
          'daily-resting-heart-rate': {
            dailyRestingHeartRate: {
              personalRange: { lowerBound: 50, upperBound: 58 },
            },
          },
        }),
        updatedAt: NOW_ISO,
      })
      .run();

    const dashIn = queryDashboard(db, { range: '7D', now: NOW });
    const recIn = queryRecovery(db, { range: '7D', now: NOW });
    const expIn = loadExportData(db, exportReq, { now: NOW });

    expect(dashIn.dailyTargets.recovery.hrvRange).toMatchObject({
      source: 'google',
      min: 52,
      max: 68,
      status: 'above',
    });
    expect(recIn.data.hrv.baseline).toEqual(dashIn.dailyTargets.recovery.hrvRange);
    expect(expIn.hrvBaseline).toEqual(dashIn.dailyTargets.recovery.hrvRange);
    expect(expIn.rhrBaseline).toEqual(dashIn.dailyTargets.recovery.rhrRange);
  });

  it('issues zero unbounded full-table SELECT scans in queryPersonalRecords and queryBiometrics', () => {
    const handle = openMemDb();
    const { db } = handle;

    db.insert(personalRecords)
      .values({
        id: 'pr-1',
        exerciseName: 'Bench Press',
        metricType: 'max_weight',
        value: 100,
        unit: 'kg',
        achievedAt: '2026-12-18T10:00:00.000Z',
        workoutId: null,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();
    db.insert(dailyHealthMetrics)
      .values({
        date: '2026-12-18',
        steps: 8000,
        activeZoneMinutes: 25,
        caloriesKcal: 2300,
        restingHeartRateBpm: 54,
        hrvMs: 60,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();
    db.insert(sleepSessions)
      .values({
        id: 'sl-1',
        startedAt: '2026-12-17T23:00:00.000Z',
        endedAt: '2026-12-18T07:00:00.000Z',
        durationSec: 28800,
        deepSec: 5000,
        lightSec: 15000,
        remSec: 7000,
        awakeSec: 1800,
        efficiency: 92,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();
    db.insert(bodyMeasurements)
      .values({
        id: 'bm-1',
        measuredAt: '2026-12-18T07:30:00.000Z',
        weightKg: 80,
        bodyFatPct: 15,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      })
      .run();

    const sqlLog = recordSqlStatements(handle);
    queryPersonalRecords(db, { range: '7D', limit: 20, now: NOW });
    queryBiometrics(db, { range: '7D', now: NOW });

    const boundedTables = [
      'personal_records',
      'daily_health_metrics',
      'sleep_sessions',
      'body_measurements',
    ];
    for (const table of boundedTables) {
      const selects = sqlLog.filter((stmt) =>
        new RegExp(`\\bselect\\b.*\\bfrom\\s+["\`]?${table}["\`]?\\b`, 'i').test(stmt),
      );
      expect(selects.length, `expected at least one query against ${table}`).toBeGreaterThan(0);
      const unbounded = selects.filter((stmt) => !/\bwhere\b/i.test(stmt));
      expect(unbounded, `expected zero unbounded SELECT scans against ${table}`).toEqual([]);
    }
  });

  it('uses LIMIT 1 probes with zero count(*) queries in buildQueryFreshness and buildStructuredSnapshot while preserving queryCacheStatus counts', () => {
    const handle = openMemDb();
    const { db } = handle;

    db.insert(workouts)
      .values({
        id: 'fitbod:dup-only',
        externalId: 'dup-only',
        startedAt: '2026-12-18T10:00:00.000Z',
        endedAt: '2026-12-18T11:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 1000,
        muscleGroupsJson: '["Chest"]',
        isDuplicate: true,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();
    db.insert(activities)
      .values({
        id: 'google-health:act-1',
        externalId: 'act-1',
        source: 'google-health',
        name: 'Run',
        startedAt: '2026-12-18T12:00:00.000Z',
        endedAt: '2026-12-18T12:30:00.000Z',
        durationSec: 1800,
        distanceM: 5000,
        caloriesKcal: 350,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    const freshnessSql = recordSqlStatements(handle);
    const freshness = buildQueryFreshness(db, ['fitbod', 'google-health'], {
      nowMs: NOW.getTime(),
    });
    expect(freshness.sources.fitbod.hasData).toBe(true);
    expect(freshness.sources['google-health'].hasData).toBe(true);
    expect(freshnessSql.filter((s) => /count\s*\(/i.test(s))).toEqual([]);
    expect(freshnessSql.some((s) => /\blimit\b/i.test(s))).toBe(true);

    const snapshotSql = recordSqlStatements(handle);
    const snapshot = buildStructuredSnapshot(db, { range: '7D', units: 'metric', now: NOW });
    expect(snapshot.queries).toHaveLength(5);
    expect(snapshotSql.filter((s) => /count\s*\(/i.test(s))).toEqual([]);

    const status = queryCacheStatus(db, { units: 'metric', now: NOW });
    expect(status.data.tableCounts.workouts).toBe(1);
    expect(status.data.tableCounts.activities).toBe(1);
    expect(status.data.tableCounts.sleepSessions).toBe(0);
  });

  it('forbids lateral imports from dashboard/ inside export/', () => {
    const exportDir = path.join(SRC_ROOT, 'export');
    const files = fs
      .readdirSync(exportDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
      .map((entry) => entry.name);

    expect(files.length).toBeGreaterThan(0);
    for (const fileName of files) {
      const content = fs.readFileSync(path.join(exportDir, fileName), 'utf8');
      expect(content, `export/${fileName} must not import from ../dashboard/`).not.toMatch(
        /from\s+['"]\.\.\/dashboard\//,
      );
    }
  });

  it('supports utc-dates vs iso-window cutoffs, +-1d padding, extraDateSpan, includeDuplicates, and excludeFitbod', () => {
    const { db } = openMemDb();
    const reader = createCachedFitnessReader(db);

    db.insert(workouts)
      .values([
        {
          id: 'w-dup',
          externalId: 'w-dup',
          startedAt: '2026-12-18T10:00:00Z',
          endedAt: '2026-12-18T11:00:00Z',
          durationSec: 3600,
          totalVolumeKg: 500,
          muscleGroupsJson: '["Chest"]',
          isDuplicate: true,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-later-same-day',
          externalId: 'w-later-same-day',
          startedAt: '2026-12-19T18:00:00Z', // after NOW (12:00Z), still on UTC day 2026-12-19
          endedAt: '2026-12-19T19:00:00Z',
          durationSec: 3600,
          totalVolumeKg: 600,
          muscleGroupsJson: '["Back"]',
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-offset-edge',
          externalId: 'w-offset-edge',
          startedAt: '2026-12-13T01:00:00+02:00', // 2026-12-12T23:00:00Z -> excluded from 2026-12-13..19
          endedAt: '2026-12-13T02:00:00+02:00',
          durationSec: 3600,
          totalVolumeKg: 400,
          muscleGroupsJson: '["Legs"]',
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-non-frac-z',
          externalId: 'w-non-frac-z',
          startedAt: '2026-12-13T00:00:00Z', // non-fractional Z on start boundary
          endedAt: '2026-12-13T01:00:00Z',
          durationSec: 3600,
          totalVolumeKg: 700,
          muscleGroupsJson: '["Shoulders"]',
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'w-old-month',
          externalId: 'w-old-month',
          startedAt: '2024-06-15T09:00:00.000Z',
          endedAt: '2024-06-15T10:00:00.000Z',
          durationSec: 3600,
          totalVolumeKg: 800,
          muscleGroupsJson: '["Arms"]',
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    db.insert(activities)
      .values([
        {
          id: 'act-fitbod',
          externalId: 'act-fitbod',
          source: 'fitbod',
          name: 'Strength',
          startedAt: '2026-12-18T10:00:00.000Z',
          endedAt: '2026-12-18T11:00:00.000Z',
          durationSec: 3600,
          distanceM: null,
          caloriesKcal: 300,
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'act-google',
          externalId: 'act-google',
          source: 'google-health',
          name: 'Run',
          startedAt: '2026-12-18T12:00:00.000Z',
          endedAt: '2026-12-18T12:30:00.000Z',
          durationSec: 1800,
          distanceM: 5000,
          caloriesKcal: 350,
          isDuplicate: false,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
        {
          id: 'act-google-dup',
          externalId: 'act-google-dup',
          source: 'google-health',
          name: 'Run Dup',
          startedAt: '2026-12-18T12:05:00.000Z',
          endedAt: '2026-12-18T12:35:00.000Z',
          durationSec: 1800,
          distanceM: 5000,
          caloriesKcal: 350,
          isDuplicate: true,
          rawJson: '{}',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const utcWin: FitnessReadWindow = {
      kind: 'utc-dates',
      startDate: '2026-12-13',
      endDate: '2026-12-19',
    };
    const isoWin: FitnessReadWindow = {
      kind: 'iso-window',
      window: {
        range: '7D',
        from: '2026-12-13T00:00:00.000Z',
        to: NOW_ISO,
      },
    };

    expect(reader.readWorkouts(utcWin).map((w) => w.id)).toEqual([
      'w-non-frac-z',
      'w-later-same-day',
    ]);
    expect(reader.readWorkouts(isoWin).map((w) => w.id)).toEqual(['w-non-frac-z']);
    expect(reader.readWorkouts(utcWin, { includeDuplicates: true }).map((w) => w.id)).toEqual([
      'w-non-frac-z',
      'w-dup',
      'w-later-same-day',
    ]);
    expect(
      reader
        .readWorkouts(utcWin, { extraDateSpan: { startDate: '2024-06-01', endDate: '2024-06-30' } })
        .map((w) => w.id),
    ).toEqual(['w-old-month', 'w-non-frac-z', 'w-later-same-day']);
    expect(
      reader.readWorkouts({ ...utcWin, unboundedSqlStart: true }).map((w) => w.id),
    ).toEqual(['w-non-frac-z', 'w-later-same-day']);

    expect(reader.readActivities(utcWin).map((a) => a.id)).toEqual(['act-fitbod', 'act-google']);
    expect(reader.readActivities(utcWin, { excludeFitbod: true }).map((a) => a.id)).toEqual([
      'act-google',
    ]);
    expect(
      reader.readActivities(utcWin, { excludeFitbod: true, includeDuplicates: true }).map((a) => a.id),
    ).toEqual(['act-google', 'act-google-dup']);
  });

  it('chunks >500 workout IDs, applies GLOB and selective tables in findEarliestCachedDate, and distinguishes duplicate-aware LIMIT 1 probes', () => {
    const { db } = openMemDb();
    const reader = createCachedFitnessReader(db);

    const workoutRows = Array.from({ length: 505 }, (_, idx) => {
      const id = `w-${String(idx).padStart(3, '0')}`;
      return {
        id,
        externalId: id,
        startedAt: '2026-12-18T10:00:00.000Z',
        endedAt: '2026-12-18T10:30:00.000Z',
        durationSec: 1800,
        totalVolumeKg: 100,
        muscleGroupsJson: '["Chest"]',
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      };
    });
    db.insert(workouts).values(workoutRows).run();
    db.insert(workoutSets)
      .values(
        workoutRows.map((w, idx) => ({
          id: `s-${String(idx).padStart(3, '0')}`,
          workoutId: w.id,
          exerciseName: 'Bench Press',
          setOrder: 1,
          reps: 5,
          weightKg: 80,
          rawJson: '{}',
        })),
      )
      .run();

    const ids = workoutRows.map((w) => w.id);
    expect(reader.readWorkoutSetsByWorkoutIds(ids)).toHaveLength(505);
    const counts = reader.readWorkoutSetCountsByWorkoutIds(ids);
    expect(counts.size).toBe(505);
    expect(counts.get('w-504')).toBe(1);

    // Duplicate-only activity + malformed/valid earliest dates across selective tables
    db.insert(activities)
      .values({
        id: 'act-dup-only',
        externalId: 'act-dup-only',
        source: 'google-health',
        name: 'Dup Walk',
        startedAt: '2026-12-18T09:00:00.000Z',
        endedAt: '2026-12-18T09:30:00.000Z',
        durationSec: 1800,
        distanceM: 2000,
        caloriesKcal: 120,
        isDuplicate: true,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();
    db.insert(personalRecords)
      .values([
        {
          id: 'pr-bad',
          exerciseName: 'Squat',
          metricType: 'max_weight',
          value: 100,
          unit: 'kg',
          achievedAt: 'bad-date',
          workoutId: null,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'pr-early',
          exerciseName: 'Squat',
          metricType: 'max_weight',
          value: 140,
          unit: 'kg',
          achievedAt: '2023-05-01T12:00:00.000Z',
          workoutId: null,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    expect(reader.hasAnyGoogleHealthCacheRow()).toBe(false);
    expect(reader.hasAnyGoogleHealthCacheRow({ includeDuplicates: true })).toBe(true);
    expect(reader.hasAnyFitbodCacheRow()).toBe(true);

    expect(reader.findEarliestCachedDate()).toBe('2026-12-18');
    expect(reader.findEarliestCachedDate({ tables: ['personalRecords'] })).toBe('2023-05-01');
  });

  it('filters non-finite sleep durations, breaks equal-duration ties canonically, and computes shared stats safely', () => {
    const handle = openMemDb();
    const { db } = handle;
    const reader = createCachedFitnessReader(db);

    handle.sqlite
      .prepare(
        `INSERT INTO sleep_sessions
          (id, started_at, ended_at, duration_sec, deep_sec, light_sec, rem_sec, awake_sec, efficiency, raw_json, updated_at)
         VALUES (?, ?, ?, 9e999, 0, 0, 0, 0, 50, '{}', ?)`,
      )
      .run('sl-inf', '2026-12-18T00:00:00.000Z', '2026-12-18T08:00:00.000Z', NOW_ISO);

    db.insert(sleepSessions)
      .values([
        {
          id: 'sl-b',
          startedAt: '2026-12-17T23:00:00.000Z',
          endedAt: '2026-12-18T07:00:00.000Z',
          durationSec: 28800,
          deepSec: 5000,
          lightSec: 15000,
          remSec: 7000,
          awakeSec: 1800,
          efficiency: 91,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
        {
          id: 'sl-a',
          startedAt: '2026-12-18T01:00:00+02:00',
          endedAt: '2026-12-18T09:00:00+02:00', // same instant as 07:00Z, smaller id wins
          durationSec: 28800,
          deepSec: 5000,
          lightSec: 15000,
          remSec: 7000,
          awakeSec: 1800,
          efficiency: 94,
          rawJson: '{}',
          updatedAt: NOW_ISO,
        },
      ])
      .run();

    const slice = reader.readSleepSessions({
      kind: 'utc-dates',
      startDate: '2026-12-13',
      endDate: '2026-12-19',
    });
    expect(slice.rawRows).toHaveLength(3);
    expect(slice.primarySessions).toHaveLength(1);
    expect(slice.primarySessions[0]?.id).toBe('sl-a');
    expect(slice.primaryByDate.get('2026-12-18')?.efficiency).toBe(94);

    expect(meanOf([10, Number.NaN, Number.POSITIVE_INFINITY, 20])).toBe(15);
    expect(meanOf([Number.NaN])).toBeNull();
    expect(parseStringArray('[" Chest ", "", 42, "Back"]', { trim: true })).toEqual([
      'Chest',
      'Back',
    ]);
    expect(parseStringArray('[" Chest ", ""]', { trim: false })).toEqual([' Chest ', '']);
    expect(parseStringArray('{not-json')).toEqual([]);
  });
});
