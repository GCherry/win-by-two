import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  activities,
  bodyMeasurements,
  dailyHealthMetrics,
  personalRecords,
  sleepSessions,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';
import {
  buildExportWorkbook,
  ExportValidationError,
  loadExportData,
  parseStrictCalendarDate,
  sanitizeSpreadsheetText,
  validateExportWorkbookRequest,
} from '../export/index.js';

const NOW_ISO = '2026-12-25T18:00:00.000Z';
const NOW = new Date(NOW_ISO);

const handles: Wb2DbHandle[] = [];

function makeMemoryDb(): Wb2DbHandle {
  const handle = createDb(':memory:');
  handles.push(handle);
  return handle;
}

function seedFixture(handle: Wb2DbHandle): void {
  const { db } = handle;
  db.insert(workouts)
    .values([
      {
        id: 'fitbod:w-1',
        externalId: 'w-1',
        startedAt: '2026-12-22T15:00:00.000Z',
        endedAt: '2026-12-22T16:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 1000,
        muscleGroupsJson: JSON.stringify(['Chest', 'Triceps']),
        isDuplicate: false,
        rawJson: JSON.stringify({
          exercises: [
            { exercise_name: 'Bench Press', muscle_group_name: 'Chest' },
            { exercise_name: '=CMD|calc', muscle_group_name: '+Triceps' },
          ],
        }),
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'fitbod:w-dup',
        externalId: 'w-dup',
        startedAt: '2026-12-23T15:00:00.000Z',
        endedAt: '2026-12-23T15:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 500,
        muscleGroupsJson: JSON.stringify(['Back']),
        isDuplicate: true,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(workoutSets)
    .values([
      {
        id: 'set-1',
        workoutId: 'fitbod:w-1',
        exerciseName: 'Bench Press',
        setOrder: 1,
        reps: 10,
        weightKg: 100,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      },
      {
        id: 'set-2',
        workoutId: 'fitbod:w-1',
        exerciseName: '=CMD|calc',
        setOrder: 2,
        reps: 8,
        weightKg: 20,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      },
      {
        id: 'set-dup',
        workoutId: 'fitbod:w-dup',
        exerciseName: 'Hidden Row',
        setOrder: 1,
        reps: 10,
        weightKg: 50,
        durationSec: null,
        distanceM: null,
        rawJson: '{}',
      },
    ])
    .run();

  db.insert(activities)
    .values([
      {
        id: 'google:a-1',
        source: 'google-health',
        externalId: 'a-1',
        name: '-SUM(A1:A2)',
        startedAt: '2026-12-21T14:00:00.000Z',
        endedAt: '2026-12-21T14:30:00.000Z',
        durationSec: 1800,
        distanceM: 5000,
        caloriesKcal: 350,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'google:a-dup',
        source: 'google-health',
        externalId: 'a-dup',
        name: 'Duplicate Run',
        startedAt: '2026-12-22T15:05:00.000Z',
        endedAt: '2026-12-22T15:35:00.000Z',
        durationSec: 1800,
        distanceM: 4000,
        caloriesKcal: 300,
        isDuplicate: true,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
      {
        id: 'fitbod:a-ignored',
        source: 'fitbod',
        externalId: 'a-ignored',
        name: 'Fitbod Cardio',
        startedAt: '2026-12-24T12:00:00.000Z',
        endedAt: '2026-12-24T12:20:00.000Z',
        durationSec: 1200,
        distanceM: null,
        caloriesKcal: 150,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(personalRecords)
    .values([
      {
        id: 'pr-1',
        exerciseName: 'Bench Press',
        metricType: 'max_weight',
        value: 100,
        unit: 'kg',
        achievedAt: '2026-12-22T16:00:00.000Z',
        workoutId: 'fitbod:w-1',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
      {
        id: 'pr-2',
        exerciseName: '@Mile',
        metricType: 'fastest_distance',
        value: 1609.344,
        unit: 'm',
        achievedAt: '2026-12-21T14:30:00.000Z',
        workoutId: null,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(dailyHealthMetrics)
    .values([
      {
        date: '2026-12-22',
        steps: 10500,
        activeZoneMinutes: 45,
        caloriesKcal: 2600,
        restingHeartRateBpm: 54,
        hrvMs: 62,
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
      {
        date: '2026-12-23',
        steps: 8000,
        activeZoneMinutes: 20,
        caloriesKcal: 2200,
        restingHeartRateBpm: 55,
        hrvMs: 58,
        rawJson: JSON.stringify({
          'daily-resting-heart-rate': { personalRange: { lowerBound: 51, upperBound: 58 } },
          'daily-heart-rate-variability': { personalRange: { lowerBound: 50, upperBound: 75 } },
        }),
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(sleepSessions)
    .values({
      id: 'sl-1',
      startedAt: '2026-12-22T06:00:00.000Z',
      endedAt: '2026-12-22T14:00:00.000Z',
      durationSec: 28800,
      deepSec: 5400,
      lightSec: 15000,
      remSec: 6600,
      awakeSec: 1800,
      efficiency: 92,
      rawJson: '{}',
      updatedAt: NOW_ISO,
    })
    .run();

  db.insert(bodyMeasurements)
    .values([
      {
        id: 'bm-1',
        measuredAt: '2026-12-20T08:00:00.000Z',
        weightKg: 82,
        bodyFatPct: 16.2,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
      {
        id: 'bm-2',
        measuredAt: '2026-12-24T08:00:00.000Z',
        weightKg: 80,
        bodyFatPct: 15.8,
        source: 'google-health',
        rawJson: '{}',
        updatedAt: NOW_ISO,
      },
    ])
    .run();

  db.insert(strengthScoreSnapshots)
    .values({
      id: 'ss-1',
      overallScore: 78.4,
      muscleScoresJson: '{}',
      rawJson: '{}',
      capturedAt: '2026-12-22T16:10:00.000Z',
    })
    .run();
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('export validation and formula sanitization', () => {
  it('validates strict calendar dates and fails closed on invalid requests', () => {
    expect(parseStrictCalendarDate('2026-02-28')).toBe('2026-02-28');
    expect(parseStrictCalendarDate('2026-02-30')).toBeNull();
    expect(parseStrictCalendarDate('2026-13-01')).toBeNull();
    expect(parseStrictCalendarDate('2026-12-1')).toBeNull();

    expect(() =>
      validateExportWorkbookRequest({ tabs: [] }, 'imperial', '7D'),
    ).toThrow(ExportValidationError);
    expect(() =>
      validateExportWorkbookRequest({ tabs: ['conversations'] }, 'imperial', '7D'),
    ).toThrow(ExportValidationError);
    expect(() =>
      validateExportWorkbookRequest({ preset: 'custom' }, 'imperial', '7D'),
    ).toThrow(ExportValidationError);
    expect(() =>
      validateExportWorkbookRequest(
        { dateMode: 'custom', from: '2026-02-30', to: '2026-03-01' },
        'imperial',
        '7D',
      ),
    ).toThrow(ExportValidationError);
    expect(() =>
      validateExportWorkbookRequest(
        { dateMode: 'custom', from: '2026-12-25', to: '2026-12-20' },
        'imperial',
        '7D',
      ),
    ).toThrow(ExportValidationError);
    expect(() =>
      validateExportWorkbookRequest({ range: '10Y' }, 'imperial', '7D'),
    ).toThrow(ExportValidationError);
  });

  it('neutralizes leading formula trigger characters on untrusted text', () => {
    expect(sanitizeSpreadsheetText('=CMD|calc')).toBe("'=CMD|calc");
    expect(sanitizeSpreadsheetText('+Triceps')).toBe("'+Triceps");
    expect(sanitizeSpreadsheetText('-SUM(A1:A2)')).toBe("'-SUM(A1:A2)");
    expect(sanitizeSpreadsheetText('@SUM(1,2)')).toBe("'@SUM(1,2)");
    expect(sanitizeSpreadsheetText('\tfoo')).toBe("'\tfoo");
    expect(sanitizeSpreadsheetText('\rfoo')).toBe("'\rfoo");
    expect(sanitizeSpreadsheetText('Bench Press')).toBe('Bench Press');
    expect(sanitizeSpreadsheetText(null)).toBeNull();
  });
});

describe('exceljs 6-tab workbook builder', () => {
  it('builds a valid 6-tab imperial workbook honoring dedup overrides, native types, formula guards, and muscle groups', async () => {
    const handle = makeMemoryDb();
    seedFixture(handle);

    const request = validateExportWorkbookRequest(
      { preset: 'full', range: '7D', unitSystem: 'imperial' },
      'imperial',
      '7D',
    );
    const data = loadExportData(handle.db, request, { now: NOW, googleOAuthConfigured: true });
    const built = await buildExportWorkbook(data);

    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(built.buffer as unknown as ExcelJS.Buffer);

    expect(loaded.worksheets.map((ws) => ws.name)).toEqual([
      'Summary Report',
      'Daily Rollup',
      'Workouts',
      'Workout Sets',
      'Activities',
      'PRs',
    ]);

    for (const ws of loaded.worksheets) {
      expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
      if (ws.name !== 'Summary Report') {
        expect(ws.autoFilter).toBeTruthy();
      }
    }

    // Summary keeps negative weight delta as a native number
    const summary = loaded.getWorksheet('Summary Report')!;
    const summaryRows: unknown[][] = [];
    summary.eachRow((row) => {
      summaryRows.push(row.values as unknown[]);
    });
    const weightChangeRow = summaryRows.find((r) => r[1] === 'Weight Change in Range (lb)');
    expect(typeof weightChangeRow?.[2]).toBe('number');
    expect(weightChangeRow?.[2] as number).toBeLessThan(0);

    // Daily Rollup: chronological ascending, 7 rows for 7D, native Date & numbers
    const rollup = loaded.getWorksheet('Daily Rollup')!;
    expect(rollup.rowCount).toBe(8);
    expect(rollup.getRow(1).getCell(17).value).toBe('Weight (lb)');
    expect(rollup.getRow(2).getCell(1).value).toBeInstanceOf(Date);
    expect(rollup.getRow(2).getCell(1).type).toBe(ExcelJS.ValueType.Date);
    // 7D ends 2026-12-25 -> row 2 is 2026-12-19, row 5 is 2026-12-22
    expect((rollup.getRow(5).getCell(1).value as Date).toISOString().slice(0, 10)).toBe('2026-12-22');
    expect(rollup.getRow(5).getCell(2).value).toBe(10500);
    expect(rollup.getRow(5).getCell(2).type).toBe(ExcelJS.ValueType.Number);
    expect(rollup.getRow(5).getCell(6).value).toBe(51);
    expect(rollup.getRow(5).getCell(7).value).toBe(58);
    // Verify no unsynced placeholder columns exist
    const rollupHeaders = rollup.getRow(1).values as unknown[];
    expect(rollupHeaders.join('|')).not.toMatch(/SpO2|Respiratory|Skin Temp|VO2/i);

    // Workouts: duplicate excluded
    const wsWorkouts = loaded.getWorksheet('Workouts')!;
    expect(wsWorkouts.rowCount).toBe(2);
    expect(wsWorkouts.getRow(1).getCell(4).value).toBe('Total Volume (lb)');
    expect(wsWorkouts.getRow(2).getCell(4).value).toBe(2205);

    // Workout Sets: duplicate workout sets excluded, muscle group extracted, formula neutralized
    const wsSets = loaded.getWorksheet('Workout Sets')!;
    expect(wsSets.rowCount).toBe(3);
    expect(wsSets.getRow(2).getCell(3).value).toBe('Bench Press');
    expect(wsSets.getRow(2).getCell(4).value).toBe('Chest');
    expect(wsSets.getRow(2).getCell(7).value).toBe(220.5);
    expect(wsSets.getRow(3).getCell(3).value).toBe("'=CMD|calc");
    expect(wsSets.getRow(3).getCell(4).value).toBe("'+Triceps");

    // Activities: duplicate and fitbod-source activities excluded, formula neutralized
    const wsActivities = loaded.getWorksheet('Activities')!;
    expect(wsActivities.rowCount).toBe(2);
    expect(wsActivities.getRow(1).getCell(5).value).toBe('Distance (mi)');
    expect(wsActivities.getRow(2).getCell(3).value).toBe("'-SUM(A1:A2)");
    expect(wsActivities.getRow(2).getCell(5).value).toBe(3.11);

    // PRs: unit-converted numeric values, formula neutralized
    const wsPrs = loaded.getWorksheet('PRs')!;
    expect(wsPrs.rowCount).toBe(3);
    expect(wsPrs.getRow(2).getCell(4).value).toBe(220.5);
    expect(wsPrs.getRow(2).getCell(5).value).toBe('lb');
    expect(wsPrs.getRow(3).getCell(2).value).toBe("'@Mile");
    expect(wsPrs.getRow(3).getCell(4).value).toBe(1);
    expect(wsPrs.getRow(3).getCell(5).value).toBe('mi');
  });

  it('supports Shareable Report preset, custom subsets, metric units, and empty cache gracefully', async () => {
    const handle = makeMemoryDb();
    seedFixture(handle);

    const shareableReq = validateExportWorkbookRequest(
      { preset: 'shareable', range: '7D', unitSystem: 'metric' },
      'metric',
      '7D',
    );
    const shareableData = loadExportData(handle.db, shareableReq, { now: NOW });
    const shareableBuilt = await buildExportWorkbook(shareableData);
    const loadedShareable = new ExcelJS.Workbook();
    await loadedShareable.xlsx.load(shareableBuilt.buffer as unknown as ExcelJS.Buffer);
    expect(loadedShareable.worksheets.map((ws) => ws.name)).toEqual([
      'Summary Report',
      'Daily Rollup',
      'PRs',
    ]);
    expect(loadedShareable.getWorksheet('Daily Rollup')!.getRow(1).getCell(17).value).toBe('Weight (kg)');
    expect(loadedShareable.getWorksheet('PRs')!.getRow(2).getCell(4).value).toBe(100);
    expect(loadedShareable.getWorksheet('PRs')!.getRow(2).getCell(5).value).toBe('kg');

    // Empty database succeeds with explicit "No cached data in range" metadata
    const emptyDb = makeMemoryDb();
    const emptyReq = validateExportWorkbookRequest({ preset: 'full', range: '7D' }, 'imperial', '7D');
    const emptyData = loadExportData(emptyDb.db, emptyReq, { now: NOW });
    const emptyBuilt = await buildExportWorkbook(emptyData);
    const loadedEmpty = new ExcelJS.Workbook();
    await loadedEmpty.xlsx.load(emptyBuilt.buffer as unknown as ExcelJS.Buffer);
    expect(loadedEmpty.worksheets).toHaveLength(6);
    const summaryText = JSON.stringify(loadedEmpty.getWorksheet('Summary Report')!.getSheetValues());
    expect(summaryText).toContain('No cached data in range');
  });

  it('chunks workout_sets queries across more than 500 workouts without hitting SQLite variable limits', async () => {
    const handle = makeMemoryDb();
    const workoutRows = Array.from({ length: 550 }, (_, idx) => ({
      id: `fitbod:bulk-${idx}`,
      externalId: `bulk-${idx}`,
      startedAt: '2026-12-22T12:00:00.000Z',
      endedAt: '2026-12-22T12:10:00.000Z',
      durationSec: 600,
      totalVolumeKg: 100,
      muscleGroupsJson: '["Core"]',
      isDuplicate: false,
      rawJson: '{}',
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    }));
    handle.db.insert(workouts).values(workoutRows).run();
    handle.db
      .insert(workoutSets)
      .values(
        workoutRows.map((w, idx) => ({
          id: `bulk-set-${idx}`,
          workoutId: w.id,
          exerciseName: 'Plank',
          setOrder: 1,
          reps: 1,
          weightKg: 0,
          durationSec: 60,
          distanceM: null,
          rawJson: '{}',
        })),
      )
      .run();

    const req = validateExportWorkbookRequest(
      { preset: 'custom', tabs: ['workouts', 'workout-sets'], range: '7D' },
      'imperial',
      '7D',
    );
    const data = loadExportData(handle.db, req, { now: NOW });
    expect(data.workouts).toHaveLength(550);
    expect(data.workoutSets).toHaveLength(550);
  });
});
