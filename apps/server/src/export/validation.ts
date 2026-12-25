import {
  buildExportRangeLabel,
  canonicalizeExportTabs,
  detectExportPreset,
  getTabsForExportPreset,
  isExportTabId,
  TIME_RANGES,
} from '@wb2/core/domain';
import type {
  ExportDateMode,
  ExportPresetId,
  ExportTabId,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';

const STRICT_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const VALID_PRESETS: readonly ExportPresetId[] = ['full', 'shareable', 'custom'];
const VALID_DATE_MODES: readonly ExportDateMode[] = ['preset', 'custom'];
const VALID_UNITS: readonly UnitSystem[] = ['imperial', 'metric'];

export class ExportValidationError extends Error {
  readonly status = 400;
  readonly code = 'invalid_request' as const;

  constructor(message: string) {
    super(message);
    this.name = 'ExportValidationError';
  }
}

export interface ValidatedExportRequest {
  preset: ExportPresetId;
  tabs: ExportTabId[];
  dateMode: ExportDateMode;
  range: TimeRange;
  from?: string;
  to?: string;
  rangeLabel: string;
  unitSystem: UnitSystem;
}

/**
 * Validates a strict calendar date (`YYYY-MM-DD`) and rejects roll-over dates like `2026-02-30`.
 */
export function parseStrictCalendarDate(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const match = STRICT_DATE_RE.exec(trimmed);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

export function validateExportWorkbookRequest(
  raw: Record<string, unknown> | null | undefined,
  defaultUnits: UnitSystem,
  defaultRange: TimeRange,
): ValidatedExportRequest {
  const body = raw ?? {};

  let preset: ExportPresetId = 'full';
  if (body.preset !== undefined) {
    if (typeof body.preset !== 'string' || !VALID_PRESETS.includes(body.preset as ExportPresetId)) {
      throw new ExportValidationError('preset must be "full", "shareable", or "custom"');
    }
    preset = body.preset as ExportPresetId;
  }

  let tabs: ExportTabId[];
  if (body.tabs !== undefined) {
    if (!Array.isArray(body.tabs) || body.tabs.length === 0) {
      throw new ExportValidationError('tabs must be a non-empty array of valid tab IDs');
    }
    const validatedTabs: ExportTabId[] = [];
    for (const entry of body.tabs) {
      if (typeof entry !== 'string' || !isExportTabId(entry)) {
        throw new ExportValidationError(`Invalid export tab ID: ${String(entry)}`);
      }
      validatedTabs.push(entry);
    }
    tabs = canonicalizeExportTabs(validatedTabs);
    if (tabs.length === 0) {
      throw new ExportValidationError('Select at least one export tab');
    }
    preset = detectExportPreset(tabs);
  } else {
    if (preset === 'custom') {
      throw new ExportValidationError('tabs must be provided when preset is "custom"');
    }
    tabs = getTabsForExportPreset(preset);
  }

  let dateMode: ExportDateMode = 'preset';
  if (body.dateMode !== undefined) {
    if (
      typeof body.dateMode !== 'string' ||
      !VALID_DATE_MODES.includes(body.dateMode as ExportDateMode)
    ) {
      throw new ExportValidationError('dateMode must be "preset" or "custom"');
    }
    dateMode = body.dateMode as ExportDateMode;
  }

  let range: TimeRange = defaultRange;
  if (body.range !== undefined) {
    if (typeof body.range !== 'string' || !TIME_RANGES.includes(body.range as TimeRange)) {
      throw new ExportValidationError(`range must be one of: ${TIME_RANGES.join(', ')}`);
    }
    range = body.range as TimeRange;
  }

  let from: string | undefined;
  let to: string | undefined;
  if (dateMode === 'custom') {
    const parsedFrom = parseStrictCalendarDate(body.from);
    const parsedTo = parseStrictCalendarDate(body.to);
    if (!parsedFrom || !parsedTo) {
      throw new ExportValidationError(
        'Custom date exports require valid calendar YYYY-MM-DD "from" and "to" dates',
      );
    }
    if (parsedFrom > parsedTo) {
      throw new ExportValidationError('"from" date must be on or before "to" date');
    }
    from = parsedFrom;
    to = parsedTo;
  }

  let unitSystem: UnitSystem = defaultUnits;
  if (body.unitSystem !== undefined) {
    if (
      typeof body.unitSystem !== 'string' ||
      !VALID_UNITS.includes(body.unitSystem as UnitSystem)
    ) {
      throw new ExportValidationError('unitSystem must be "imperial" or "metric"');
    }
    unitSystem = body.unitSystem as UnitSystem;
  }

  return {
    preset,
    tabs,
    dateMode,
    range,
    from,
    to,
    rangeLabel: buildExportRangeLabel({ dateMode, range, from, to }),
    unitSystem,
  };
}

/**
 * Neutralizes spreadsheet formula injection on untrusted external text cells
 * by prefixing leading formula trigger characters with a single quote.
 */
export function sanitizeSpreadsheetText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const str = String(value);
  if (str.length === 0) {
    return '';
  }
  return FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
}

export function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function roundOrNull(value: number | null | undefined, decimals = 1): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Number.isFinite(rounded) ? (Object.is(rounded, -0) ? 0 : rounded) : null;
}
