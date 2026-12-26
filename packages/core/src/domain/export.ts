import type { ExportDateMode, ExportPresetId, ExportTabId, TimeRange } from '../types/index.js';

export interface ExportTabMeta {
  id: ExportTabId;
  sheetName: string;
  label: string;
  description: string;
}

export const EXPORT_TABS: readonly ExportTabMeta[] = [
  {
    id: 'summary',
    sheetName: 'Summary Report',
    label: 'Summary Report',
    description: 'Range KPIs, recovery baselines, muscle balance, notable PRs, and source freshness.',
  },
  {
    id: 'daily-rollup',
    sheetName: 'Daily Rollup',
    label: 'Daily Rollup',
    description: 'One chronological row per day joining Health Metrics, Workouts, and Activities.',
  },
  {
    id: 'workouts',
    sheetName: 'Workouts',
    label: 'Workouts',
    description: 'Deduplicated Fitbod Workouts with duration, volume, set count, and muscle groups.',
  },
  {
    id: 'workout-sets',
    sheetName: 'Workout Sets',
    label: 'Workout Sets',
    description: 'Set-by-set exercise log for non-duplicate Fitbod Workouts.',
  },
  {
    id: 'activities',
    sheetName: 'Activities',
    label: 'Activities',
    description: 'Deduplicated non-Fitbod Google Health Activities.',
  },
  {
    id: 'prs',
    sheetName: 'PRs',
    label: 'PRs',
    description: 'Personal records achieved within the exported date range.',
  },
];

export const EXPORT_TAB_IDS: readonly ExportTabId[] = EXPORT_TABS.map((t) => t.id);

export const FULL_WORKBOOK_TABS: readonly ExportTabId[] = [
  'summary',
  'daily-rollup',
  'workouts',
  'workout-sets',
  'activities',
  'prs',
];

export const SHAREABLE_REPORT_TABS: readonly ExportTabId[] = ['summary', 'daily-rollup', 'prs'];

const TAB_ORDER = new Map<ExportTabId, number>(EXPORT_TAB_IDS.map((id, idx) => [id, idx]));

export function isExportTabId(value: string): value is ExportTabId {
  return TAB_ORDER.has(value as ExportTabId);
}

export function canonicalizeExportTabs(tabs: readonly ExportTabId[]): ExportTabId[] {
  const unique = new Set<ExportTabId>();
  for (const tab of tabs) {
    if (TAB_ORDER.has(tab)) {
      unique.add(tab);
    }
  }
  return [...unique].sort((a, b) => (TAB_ORDER.get(a) ?? 0) - (TAB_ORDER.get(b) ?? 0));
}

export function getTabsForExportPreset(preset: 'full' | 'shareable'): ExportTabId[] {
  return preset === 'shareable' ? [...SHAREABLE_REPORT_TABS] : [...FULL_WORKBOOK_TABS];
}

export function detectExportPreset(tabs: readonly ExportTabId[]): ExportPresetId {
  const ordered = canonicalizeExportTabs(tabs);
  if (
    ordered.length === FULL_WORKBOOK_TABS.length &&
    ordered.every((id, idx) => id === FULL_WORKBOOK_TABS[idx])
  ) {
    return 'full';
  }
  if (
    ordered.length === SHAREABLE_REPORT_TABS.length &&
    ordered.every((id, idx) => id === SHAREABLE_REPORT_TABS[idx])
  ) {
    return 'shareable';
  }
  return 'custom';
}

export function buildExportRangeLabel(input: {
  dateMode: ExportDateMode;
  range: TimeRange;
  from?: string;
  to?: string;
}): string {
  if (input.dateMode === 'custom' && input.from && input.to) {
    return `${input.from} to ${input.to}`;
  }
  return input.range;
}

export function buildExportWorkbookTitle(
  preset: ExportPresetId,
  rangeLabel: string,
  exportedDate: string,
): string {
  const presetLabel =
    preset === 'full'
      ? 'Full Workbook'
      : preset === 'shareable'
        ? 'Shareable Report'
        : 'Custom Export';
  return `WB2 ${presetLabel} (${rangeLabel}) — ${exportedDate}`;
}

export function buildExportFilename(
  preset: ExportPresetId,
  rangeLabel: string,
  exportedDate: string,
): string {
  const presetSlug =
    preset === 'full'
      ? 'full-workbook'
      : preset === 'shareable'
        ? 'shareable-report'
        : 'custom-export';
  const sanitize = (raw: string) => {
    const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    let start = 0;
    let end = slug.length;
    while (start < end && slug[start] === '-') {
      start += 1;
    }
    while (end > start && slug[end - 1] === '-') {
      end -= 1;
    }
    return slug.slice(start, end);
  };
  const rangeSlug = sanitize(rangeLabel) || 'export';
  const dateSlug = sanitize(exportedDate) || 'date';
  return `wb2-${presetSlug}-${rangeSlug}-${dateSlug}.xlsx`;
}
