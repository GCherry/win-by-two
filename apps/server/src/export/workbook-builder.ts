import ExcelJS from 'exceljs';
import {
  convertPersonalRecordNumericValue,
  kgToDisplayVolume,
  kgToDisplayWeight,
  metersToDisplayDistance,
} from '@wb2/core/format';
import type { ExportTabId, UnitSystem } from '@wb2/core/types';
import type { LoadedExportData } from './data-loader.js';
import { formatPelotonActivityCells, PELOTON_ACTIVITY_COLUMNS } from './peloton-columns.js';
import { finiteOrNull, roundOrNull, sanitizeSpreadsheetText } from './validation.js';

export interface BuiltExportWorkbook {
  buffer: Buffer;
  filename: string;
  title: string;
  tabs: ExportTabId[];
  rangeLabel: string;
  exportedAt: string;
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF101312' },
};
const HEADER_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  color: { argb: 'FFF8FAFC' },
  size: 11,
};
const SECTION_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE6F1EC' },
};
const SECTION_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  color: { argb: 'FF070B09' },
  size: 11,
};

function toExcelDate(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    return null;
  }
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

function unitLabels(units: UnitSystem): { weight: 'lb' | 'kg'; distance: 'mi' | 'km' } {
  return units === 'imperial'
    ? { weight: 'lb', distance: 'mi' }
    : { weight: 'kg', distance: 'km' };
}

function formatBaselineText(
  min: number | null,
  max: number | null,
  unit: string,
  source: string,
): string {
  if (min === null || max === null) {
    return 'Building baseline';
  }
  return `${roundOrNull(min, 1)}–${roundOrNull(max, 1)} ${unit} (${source})`;
}

function applyTableChrome(
  sheet: ExcelJS.Worksheet,
  columnCount: number,
  options?: { autoFilter?: boolean },
): void {
  const headerRow = sheet.getRow(1);
  headerRow.font = HEADER_FONT;
  headerRow.fill = HEADER_FILL;
  headerRow.alignment = { vertical: 'middle' };
  headerRow.height = 22;

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  if (options?.autoFilter !== false && columnCount > 0) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: columnCount },
    };
  }
}

function autoFitColumns(sheet: ExcelJS.Worksheet, minWidth = 11, maxWidth = 42): void {
  for (const col of sheet.columns) {
    let maxLen = minWidth;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const value = cell.value;
      let len = 0;
      if (value instanceof Date) {
        len = 12;
      } else if (typeof value === 'string') {
        len = value.length;
      } else if (typeof value === 'number') {
        len = String(value).length + 2;
      }
      if (len > maxLen) {
        maxLen = len;
      }
    });
    col.width = Math.min(maxWidth, Math.max(minWidth, maxLen + 2));
  }
}

function buildSummarySheet(workbook: ExcelJS.Workbook, data: LoadedExportData): void {
  const units = data.request.unitSystem;
  const labels = unitLabels(units);
  const sheet = workbook.addWorksheet('Summary Report');
  sheet.columns = [
    { header: 'Section / Metric', key: 'metric' },
    { header: 'Value', key: 'value' },
    { header: 'Notes', key: 'notes' },
  ];

  const addSection = (title: string) => {
    const row = sheet.addRow([title, '', '']);
    row.font = SECTION_FONT;
    row.fill = SECTION_FILL;
  };

  addSection('Export Metadata');
  sheet.addRow(['Workbook Title', data.title, '']);
  sheet.addRow(['Date Range', `${data.windowStartDate} to ${data.windowEndDate}`, `${data.windowDays} days`]);
  sheet.addRow(['Range Label', data.request.rangeLabel, data.request.dateMode]);
  sheet.addRow(['Unit System', units === 'imperial' ? 'US Imperial (lb / mi)' : 'Metric (kg / km)', 'Active Settings units']);
  sheet.addRow(['Generated At (UTC)', data.exportedAt, '100% No-LLM native local SQLite cache export']);

  addSection('Sync Source Freshness');
  for (const src of data.sources) {
    const rowCount = src.source === 'fitbod' ? data.fitbodRowsInRange : data.googleHealthRowsInRange;
    const notes =
      rowCount === 0
        ? 'No cached data in range'
        : `${rowCount} cached record(s) in range · state: ${src.state}`;
    sheet.addRow([src.label, src.lastSyncedAt ?? 'Never synced', notes]);
  }
  const pelotonRows = data.pelotonRowsInRange ?? 0;
  if (
    data.pelotonStatus &&
    (data.pelotonStatus.state !== 'disconnected' || pelotonRows > 0)
  ) {
    const pelotonNotes =
      pelotonRows === 0
        ? `No Peloton sessions in range · state: ${data.pelotonStatus.state}`
        : `${pelotonRows} enriched/standalone session(s) in range · state: ${data.pelotonStatus.state}`;
    sheet.addRow([
      'Peloton (Sidecar)',
      data.pelotonStatus.lastSyncedAt ?? 'Never synced',
      pelotonNotes,
    ]);
  }

  addSection('Training Summary');
  const totalVolKg = data.workouts.reduce((sum, w) => sum + w.totalVolumeKg, 0);
  const totalActivitySec = data.activities.reduce((sum, a) => sum + a.durationSec, 0);
  const totalActivityDistM = data.activities.reduce((sum, a) => sum + (a.distanceM ?? 0), 0);
  const weeks = Math.max(1 / 7, data.windowDays / 7);
  sheet.addRow(['Workouts (Deduplicated)', data.workouts.length, 'Fitbod Workouts with isDuplicate = false']);
  sheet.addRow(['Weekly Workout Cadence', roundOrNull(data.workouts.length / weeks, 1), 'Workouts per week']);
  sheet.addRow([`Total Volume (${labels.weight})`, roundOrNull(kgToDisplayVolume(totalVolKg, units), 0), '']);
  sheet.addRow(['Total Workout Sets', data.workoutSets.length, '']);
  sheet.addRow(['Latest Strength Score', roundOrNull(data.latestStrengthScore, 1), 'Fitbod snapshot up to range end']);
  sheet.addRow(['Activities (Deduplicated)', data.activities.length, 'Non-Fitbod Google Health and standalone Peloton Activities']);
  sheet.addRow(['Activity Duration (min)', roundOrNull(totalActivitySec / 60, 1), '']);
  sheet.addRow([`Activity Distance (${labels.distance})`, roundOrNull(metersToDisplayDistance(totalActivityDistM, units), 2), '']);
  sheet.addRow(['Personal Records (PRs)', data.personalRecords.length, 'Achieved in range']);

  addSection('Recovery & Health Metrics');
  sheet.addRow(['Average Sleep (hrs)', data.avgSleepSec !== null ? roundOrNull(data.avgSleepSec / 3600, 2) : null, 'No synthetic Sleep Score']);
  sheet.addRow(['Average Sleep Efficiency (%)', roundOrNull(data.avgSleepEfficiencyPct, 1), '']);
  sheet.addRow([
    'Average HRV (ms)',
    roundOrNull(data.avgHrvMs, 1),
    formatBaselineText(data.hrvBaseline.min, data.hrvBaseline.max, 'ms', data.hrvBaseline.source),
  ]);
  sheet.addRow([
    'Average Resting HR (bpm)',
    roundOrNull(data.avgRhrBpm, 1),
    formatBaselineText(data.rhrBaseline.min, data.rhrBaseline.max, 'bpm', data.rhrBaseline.source),
  ]);
  sheet.addRow(['Average Steps / Day', roundOrNull(data.avgSteps, 0), '']);
  sheet.addRow(['Average Active Zone Minutes / Day', roundOrNull(data.avgAzm, 0), '']);
  sheet.addRow(['Average Total Calories / Day (kcal)', roundOrNull(data.avgCaloriesKcal, 0), '']);
  sheet.addRow([
    `Latest Weight (${labels.weight})`,
    data.latestWeightKg !== null ? kgToDisplayWeight(data.latestWeightKg, units) : null,
    '',
  ]);
  sheet.addRow([
    `Weight Change in Range (${labels.weight})`,
    data.weightDeltaKg !== null ? roundOrNull(kgToDisplayWeight(data.weightDeltaKg, units), 1) : null,
    'Latest minus first weight in window',
  ]);
  sheet.addRow(['Latest Body Fat (%)', roundOrNull(data.latestBodyFatPct, 1), '']);

  addSection('Muscle Balance Breakdown');
  if (data.muscleLoad.length === 0) {
    sheet.addRow(['No muscle load data in range', null, '']);
  } else {
    for (const item of data.muscleLoad) {
      sheet.addRow([
        sanitizeSpreadsheetText(item.muscleGroup),
        roundOrNull(item.percentage, 0),
        `${roundOrNull(kgToDisplayVolume(item.volumeKg, units), 0)} ${labels.weight} · ${item.setsCount} sets${item.neglected ? ' · <60% of top' : ''}`,
      ]);
    }
  }

  addSection('Notable PRs (Top 10 in Range)');
  const notablePrs = data.personalRecords.slice(0, 10);
  if (notablePrs.length === 0) {
    sheet.addRow(['No PRs in range', null, '']);
  } else {
    for (const pr of notablePrs) {
      const converted = convertPersonalRecordNumericValue(pr.value, pr.unit, units);
      sheet.addRow([
        sanitizeSpreadsheetText(pr.exerciseName),
        finiteOrNull(converted.value),
        `${converted.unit} · ${pr.metricType} · ${pr.date}`,
      ]);
    }
  }

  applyTableChrome(sheet, 3, { autoFilter: false });
  autoFitColumns(sheet, 18, 56);
}

function buildDailyRollupSheet(workbook: ExcelJS.Workbook, data: LoadedExportData): void {
  const units = data.request.unitSystem;
  const labels = unitLabels(units);
  const sheet = workbook.addWorksheet('Daily Rollup');
  const columns = [
    { header: 'Date', key: 'date', numFmt: 'yyyy-mm-dd' },
    { header: 'Steps', key: 'steps', numFmt: '#,##0' },
    { header: 'Active Zone Minutes', key: 'azm', numFmt: '#,##0' },
    { header: 'Calories (kcal)', key: 'calories', numFmt: '#,##0' },
    { header: 'Resting HR (bpm)', key: 'rhr', numFmt: '0.0' },
    { header: 'RHR Baseline Low (bpm)', key: 'rhrLow', numFmt: '0.0' },
    { header: 'RHR Baseline High (bpm)', key: 'rhrHigh', numFmt: '0.0' },
    { header: 'HRV (ms)', key: 'hrv', numFmt: '0.0' },
    { header: 'HRV Baseline Low (ms)', key: 'hrvLow', numFmt: '0.0' },
    { header: 'HRV Baseline High (ms)', key: 'hrvHigh', numFmt: '0.0' },
    { header: 'Sleep Duration (hrs)', key: 'sleepHrs', numFmt: '0.00' },
    { header: 'Sleep Efficiency (%)', key: 'sleepEff', numFmt: '0.0' },
    { header: 'Deep Sleep (min)', key: 'deepMin', numFmt: '#,##0' },
    { header: 'Light Sleep (min)', key: 'lightMin', numFmt: '#,##0' },
    { header: 'REM Sleep (min)', key: 'remMin', numFmt: '#,##0' },
    { header: 'Awake (min)', key: 'awakeMin', numFmt: '#,##0' },
    { header: `Weight (${labels.weight})`, key: 'weight', numFmt: '0.0' },
    { header: 'Body Fat (%)', key: 'bodyFat', numFmt: '0.0' },
    { header: 'Workouts', key: 'workouts', numFmt: '#,##0' },
    { header: `Workout Volume (${labels.weight})`, key: 'workoutVol', numFmt: '#,##0' },
    { header: 'Activities', key: 'activities', numFmt: '#,##0' },
    { header: 'Activity Duration (min)', key: 'activityMin', numFmt: '0.0' },
  ];
  sheet.columns = columns.map((c) => ({ header: c.header, key: c.key }));

  for (const r of data.dailyRollup) {
    sheet.addRow({
      date: toExcelDate(r.date),
      steps: finiteOrNull(r.steps),
      azm: finiteOrNull(r.activeZoneMinutes),
      calories: finiteOrNull(r.caloriesKcal),
      rhr: roundOrNull(r.restingHeartRateBpm, 1),
      rhrLow: roundOrNull(r.rhrBaselineLowBpm, 1),
      rhrHigh: roundOrNull(r.rhrBaselineHighBpm, 1),
      hrv: roundOrNull(r.hrvMs, 1),
      hrvLow: roundOrNull(r.hrvBaselineLowMs, 1),
      hrvHigh: roundOrNull(r.hrvBaselineHighMs, 1),
      sleepHrs: r.sleepDurationSec !== null ? roundOrNull(r.sleepDurationSec / 3600, 2) : null,
      sleepEff: roundOrNull(r.sleepEfficiencyPct, 1),
      deepMin: r.deepSleepSec !== null ? roundOrNull(r.deepSleepSec / 60, 0) : null,
      lightMin: r.lightSleepSec !== null ? roundOrNull(r.lightSleepSec / 60, 0) : null,
      remMin: r.remSleepSec !== null ? roundOrNull(r.remSleepSec / 60, 0) : null,
      awakeMin: r.awakeSleepSec !== null ? roundOrNull(r.awakeSleepSec / 60, 0) : null,
      weight: r.weightKg !== null ? kgToDisplayWeight(r.weightKg, units) : null,
      bodyFat: roundOrNull(r.bodyFatPct, 1),
      workouts: r.workoutsCount,
      workoutVol: roundOrNull(kgToDisplayVolume(r.workoutVolumeKg, units), 0),
      activities: r.activitiesCount,
      activityMin: roundOrNull(r.activityDurationSec / 60, 1),
    });
  }

  columns.forEach((c, idx) => {
    sheet.getColumn(idx + 1).numFmt = c.numFmt;
  });
  applyTableChrome(sheet, columns.length);
  autoFitColumns(sheet);
}

function buildWorkoutsSheet(workbook: ExcelJS.Workbook, data: LoadedExportData): void {
  const units = data.request.unitSystem;
  const labels = unitLabels(units);
  const sheet = workbook.addWorksheet('Workouts');
  sheet.columns = [
    { header: 'Date', key: 'date' },
    { header: 'Started At (UTC)', key: 'startedAt' },
    { header: 'Duration (min)', key: 'durationMin' },
    { header: `Total Volume (${labels.weight})`, key: 'totalVol' },
    { header: 'Sets', key: 'setsCount' },
    { header: 'Muscle Groups', key: 'muscleGroups' },
    { header: 'Workout ID', key: 'id' },
  ];

  for (const w of data.workouts) {
    sheet.addRow({
      date: toExcelDate(w.date),
      startedAt: w.startedAt,
      durationMin: roundOrNull(w.durationSec / 60, 1),
      totalVol: roundOrNull(kgToDisplayVolume(w.totalVolumeKg, units), 0),
      setsCount: w.setsCount,
      muscleGroups: sanitizeSpreadsheetText(w.muscleGroups.join(', ')),
      id: sanitizeSpreadsheetText(w.id),
    });
  }

  sheet.getColumn(1).numFmt = 'yyyy-mm-dd';
  sheet.getColumn(3).numFmt = '0.0';
  sheet.getColumn(4).numFmt = '#,##0';
  sheet.getColumn(5).numFmt = '#,##0';
  applyTableChrome(sheet, 7);
  autoFitColumns(sheet);
}

function buildWorkoutSetsSheet(workbook: ExcelJS.Workbook, data: LoadedExportData): void {
  const units = data.request.unitSystem;
  const labels = unitLabels(units);
  const sheet = workbook.addWorksheet('Workout Sets');
  sheet.columns = [
    { header: 'Date', key: 'date' },
    { header: 'Workout ID', key: 'workoutId' },
    { header: 'Exercise', key: 'exercise' },
    { header: 'Muscle Group', key: 'muscleGroup' },
    { header: 'Set #', key: 'setOrder' },
    { header: 'Reps', key: 'reps' },
    { header: `Weight (${labels.weight})`, key: 'weight' },
    { header: `Set Volume (${labels.weight})`, key: 'volume' },
    { header: 'Duration (sec)', key: 'durationSec' },
    { header: `Distance (${labels.distance})`, key: 'distance' },
  ];

  for (const s of data.workoutSets) {
    sheet.addRow({
      date: toExcelDate(s.date),
      workoutId: sanitizeSpreadsheetText(s.workoutId),
      exercise: sanitizeSpreadsheetText(s.exerciseName),
      muscleGroup: sanitizeSpreadsheetText(s.muscleGroup),
      setOrder: s.setOrder,
      reps: finiteOrNull(s.reps),
      weight: s.weightKg !== null ? kgToDisplayWeight(s.weightKg, units) : null,
      volume: s.volumeKg !== null ? roundOrNull(kgToDisplayVolume(s.volumeKg, units), 0) : null,
      durationSec: finiteOrNull(s.durationSec),
      distance: s.distanceM !== null ? metersToDisplayDistance(s.distanceM, units) : null,
    });
  }

  sheet.getColumn(1).numFmt = 'yyyy-mm-dd';
  sheet.getColumn(5).numFmt = '#,##0';
  sheet.getColumn(6).numFmt = '#,##0';
  sheet.getColumn(7).numFmt = '0.0';
  sheet.getColumn(8).numFmt = '#,##0';
  sheet.getColumn(9).numFmt = '#,##0';
  sheet.getColumn(10).numFmt = '0.00';
  applyTableChrome(sheet, 10);
  autoFitColumns(sheet);
}

function buildActivitiesSheet(workbook: ExcelJS.Workbook, data: LoadedExportData): void {
  const units = data.request.unitSystem;
  const labels = unitLabels(units);
  const sheet = workbook.addWorksheet('Activities');
  sheet.columns = [
    { header: 'Date', key: 'date' },
    { header: 'Started At (UTC)', key: 'startedAt' },
    { header: 'Activity', key: 'name' },
    { header: 'Duration (min)', key: 'durationMin' },
    { header: `Distance (${labels.distance})`, key: 'distance' },
    { header: 'Calories (kcal)', key: 'calories' },
    { header: 'Source', key: 'source' },
    { header: 'Activity ID', key: 'id' },
    ...PELOTON_ACTIVITY_COLUMNS,
  ];

  for (const a of data.activities) {
    sheet.addRow({
      date: toExcelDate(a.date),
      startedAt: a.startedAt,
      name: sanitizeSpreadsheetText(a.name),
      durationMin: roundOrNull(a.durationSec / 60, 1),
      distance: a.distanceM !== null ? metersToDisplayDistance(a.distanceM, units) : null,
      calories: finiteOrNull(a.caloriesKcal),
      source: sanitizeSpreadsheetText(a.source),
      id: sanitizeSpreadsheetText(a.id),
      ...formatPelotonActivityCells(a),
    });
  }

  sheet.getColumn(1).numFmt = 'yyyy-mm-dd';
  sheet.getColumn(4).numFmt = '0.0';
  sheet.getColumn(5).numFmt = '0.00';
  sheet.getColumn(6).numFmt = '#,##0';
  sheet.getColumn(12).numFmt = '0.0';
  sheet.getColumn(14).numFmt = '#,##0';
  sheet.getColumn(15).numFmt = '#,##0';
  sheet.getColumn(16).numFmt = '0';
  sheet.getColumn(17).numFmt = '0.0';
  sheet.getColumn(18).numFmt = '#,##0';
  sheet.getColumn(19).numFmt = '#,##0';
  applyTableChrome(sheet, 8 + PELOTON_ACTIVITY_COLUMNS.length);
  autoFitColumns(sheet);
}

function buildPrsSheet(workbook: ExcelJS.Workbook, data: LoadedExportData): void {
  const units = data.request.unitSystem;
  const sheet = workbook.addWorksheet('PRs');
  sheet.columns = [
    { header: 'Date', key: 'date' },
    { header: 'Exercise', key: 'exercise' },
    { header: 'Metric Type', key: 'metricType' },
    { header: 'Value', key: 'value' },
    { header: 'Unit', key: 'unit' },
    { header: 'Workout ID', key: 'workoutId' },
  ];

  for (const pr of data.personalRecords) {
    const converted = convertPersonalRecordNumericValue(pr.value, pr.unit, units);
    sheet.addRow({
      date: toExcelDate(pr.date),
      exercise: sanitizeSpreadsheetText(pr.exerciseName),
      metricType: sanitizeSpreadsheetText(pr.metricType),
      value: finiteOrNull(converted.value),
      unit: sanitizeSpreadsheetText(converted.unit),
      workoutId: sanitizeSpreadsheetText(pr.workoutId),
    });
  }

  sheet.getColumn(1).numFmt = 'yyyy-mm-dd';
  sheet.getColumn(4).numFmt = '0.00';
  applyTableChrome(sheet, 6);
  autoFitColumns(sheet);
}

export async function buildExportWorkbook(data: LoadedExportData): Promise<BuiltExportWorkbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Win By Two (WB2)';
  workbook.created = data.exportedAtDate;
  workbook.modified = data.exportedAtDate;

  for (const tab of data.request.tabs) {
    switch (tab) {
      case 'summary':
        buildSummarySheet(workbook, data);
        break;
      case 'daily-rollup':
        buildDailyRollupSheet(workbook, data);
        break;
      case 'workouts':
        buildWorkoutsSheet(workbook, data);
        break;
      case 'workout-sets':
        buildWorkoutSetsSheet(workbook, data);
        break;
      case 'activities':
        buildActivitiesSheet(workbook, data);
        break;
      case 'prs':
        buildPrsSheet(workbook, data);
        break;
    }
  }

  const rawBuffer = await workbook.xlsx.writeBuffer();
  const buffer = Buffer.from(rawBuffer);

  return {
    buffer,
    filename: data.filename,
    title: data.title,
    tabs: data.request.tabs,
    rangeLabel: data.request.rangeLabel,
    exportedAt: data.exportedAt,
  };
}
