import type ExcelJS from 'exceljs';
import {
  convertPersonalRecordNumericValue,
  kgToDisplayVolume,
  kgToDisplayWeight,
  metersToDisplayDistance,
} from '@wb2/core/format';
import type { UnitSystem } from '@wb2/core/types';
import type { LoadedExportData } from './data-loader.js';
import { finiteOrNull, roundOrNull, sanitizeSpreadsheetText } from './validation.js';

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

export function buildSummarySheet(
  workbook: ExcelJS.Workbook,
  data: LoadedExportData,
  helpers: {
    unitLabels: (units: UnitSystem) => { weight: 'lb' | 'kg'; distance: 'mi' | 'km' };
    applyTableChrome: (
      sheet: ExcelJS.Worksheet,
      columnCount: number,
      options?: { autoFilter?: boolean },
    ) => void;
    autoFitColumns: (sheet: ExcelJS.Worksheet, minWidth?: number, maxWidth?: number) => void;
  },
): void {
  const units = data.request.unitSystem;
  const labels = helpers.unitLabels(units);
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
    data.latestWeightKg !== null ? finiteOrNull(kgToDisplayWeight(data.latestWeightKg, units)) : null,
    '',
  ]);
  sheet.addRow([
    `Weight Change in Range (${labels.weight})`,
    data.weightDeltaKg !== null ? roundOrNull(finiteOrNull(kgToDisplayWeight(data.weightDeltaKg, units)), 1) : null,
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
        sanitizeSpreadsheetText(`${converted.unit} · ${pr.metricType} · ${pr.date}`),
      ]);
    }
  }

  helpers.applyTableChrome(sheet, 3, { autoFilter: false });
  helpers.autoFitColumns(sheet, 18, 56);
}
