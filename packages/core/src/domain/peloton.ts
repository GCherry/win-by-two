import {
  formatPaceFromMps,
  formatPowerWatts,
  formatRowSplitFromMps,
  formatSpeedFromMps,
  mpsToDisplaySpeed,
} from '../format/index.js';
import type { PelotonPerformanceSeries, UnitSystem } from '../types/index.js';

export type PelotonChartTabId =
  | 'output'
  | 'cadence'
  | 'resistance'
  | 'heartRate'
  | 'pace'
  | 'speed'
  | 'incline'
  | 'rowSplit'
  | 'strokeRate';

export interface ShapedPelotonCurvePoint {
  offsetSec: number;
  elapsedLabel: string;
  value: number | null;
  formattedValue: string | null;
}

export interface ShapedPelotonCurveTab {
  id: PelotonChartTabId;
  label: string;
  unitLabel: string;
  invertYAxis: boolean;
  points: ShapedPelotonCurvePoint[];
}

export interface ShapedPelotonPerformanceData {
  everyNSeconds: number;
  tabs: ShapedPelotonCurveTab[];
}

export interface ShapedPelotonHrZone {
  zone: 1 | 2 | 3 | 4 | 5;
  label: string;
  durationSec: number;
  pct: number;
}

export interface ShapedPelotonHrZones {
  totalSec: number;
  zones: ShapedPelotonHrZone[];
}

function formatElapsedOffset(offsetSec: number): string {
  const safe = Math.max(0, Math.round(offsetSec));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function tabOrderForDiscipline(discipline: string): PelotonChartTabId[] {
  const key = discipline.trim().toLowerCase();
  if (key === 'cycling' || key === 'bike_bootcamp') {
    return ['output', 'cadence', 'resistance', 'heartRate', 'speed'];
  }
  if (key === 'running' || key === 'walking' || key === 'tread_bootcamp') {
    return ['pace', 'speed', 'incline', 'heartRate', 'output'];
  }
  if (key === 'caesar' || key === 'caesar_bootcamp' || key === 'rowing') {
    return ['output', 'rowSplit', 'strokeRate', 'heartRate', 'speed'];
  }
  return [
    'output',
    'heartRate',
    'cadence',
    'resistance',
    'pace',
    'speed',
    'incline',
    'rowSplit',
    'strokeRate',
  ];
}

function buildTab(
  tabId: PelotonChartTabId,
  series: PelotonPerformanceSeries,
  units: UnitSystem,
): ShapedPelotonCurveTab | null {
  const offsets = series.offsetsSec;
  if (!Array.isArray(offsets) || offsets.length === 0) {
    return null;
  }

  let rawValues: Array<number | null> | undefined;
  let label = '';
  let unitLabel = '';
  let invertYAxis = false;
  let convert: (val: number) => number | null = (val) => val;
  let formatVal: (val: number, converted: number) => string = (_val, converted) =>
    String(Math.round(converted));

  switch (tabId) {
    case 'output':
      rawValues = series.metrics.outputWatts;
      label = 'Output';
      unitLabel = 'W';
      convert = (v) => Math.round(v);
      formatVal = (_v, c) => formatPowerWatts(c);
      break;
    case 'cadence':
      rawValues = series.metrics.cadenceRpm;
      label = 'Cadence';
      unitLabel = 'rpm';
      convert = (v) => Math.round(v);
      formatVal = (_v, c) => `${Math.round(c)} rpm`;
      break;
    case 'resistance':
      rawValues = series.metrics.resistancePct;
      label = 'Resistance';
      unitLabel = '%';
      convert = (v) => Math.round(v * 10) / 10;
      formatVal = (_v, c) => `${c.toFixed(0)}%`;
      break;
    case 'heartRate':
      rawValues = series.metrics.heartRateBpm;
      label = 'Heart Rate';
      unitLabel = 'bpm';
      convert = (v) => Math.round(v);
      formatVal = (_v, c) => `${Math.round(c)} bpm`;
      break;
    case 'speed':
      rawValues = series.metrics.speedMps;
      label = 'Speed';
      unitLabel = units === 'imperial' ? 'mph' : 'km/h';
      convert = (v) => mpsToDisplaySpeed(v, units);
      formatVal = (v) => formatSpeedFromMps(v, units);
      break;
    case 'pace':
      rawValues = series.metrics.speedMps;
      label = 'Pace';
      unitLabel = units === 'imperial' ? 'min/mi' : 'min/km';
      invertYAxis = true;
      convert = (v) => {
        if (v <= 0) return null;
        const meters = units === 'imperial' ? 1609.344 : 1000;
        return Math.round((meters / v / 60) * 100) / 100;
      };
      formatVal = (v) => formatPaceFromMps(v, units) ?? '—';
      break;
    case 'incline':
      rawValues = series.metrics.inclinePct;
      label = 'Incline';
      unitLabel = '%';
      convert = (v) => Math.round(v * 10) / 10;
      formatVal = (_v, c) => `${c.toFixed(1)}%`;
      break;
    case 'rowSplit':
      rawValues = series.metrics.speedMps;
      label = '500m Split';
      unitLabel = 'min/500m';
      invertYAxis = true;
      convert = (v) => (v > 0 ? Math.round((500 / v / 60) * 100) / 100 : null);
      formatVal = (v) => formatRowSplitFromMps(v) ?? '—';
      break;
    case 'strokeRate':
      rawValues = series.metrics.strokeRateSpm;
      label = 'Stroke Rate';
      unitLabel = 'spm';
      convert = (v) => Math.round(v * 10) / 10;
      formatVal = (_v, c) => `${c.toFixed(0)} spm`;
      break;
  }

  if (!Array.isArray(rawValues) || rawValues.length === 0) {
    return null;
  }

  const len = Math.min(offsets.length, rawValues.length);
  const points: ShapedPelotonCurvePoint[] = [];
  let hasData = false;

  for (let i = 0; i < len; i += 1) {
    const offsetSec = offsets[i]!;
    const raw = rawValues[i];
    if (raw === null || raw === undefined || !Number.isFinite(raw)) {
      points.push({
        offsetSec,
        elapsedLabel: formatElapsedOffset(offsetSec),
        value: null,
        formattedValue: null,
      });
      continue;
    }
    const converted = convert(raw);
    if (converted === null || !Number.isFinite(converted)) {
      points.push({
        offsetSec,
        elapsedLabel: formatElapsedOffset(offsetSec),
        value: null,
        formattedValue: null,
      });
      continue;
    }
    hasData = true;
    points.push({
      offsetSec,
      elapsedLabel: formatElapsedOffset(offsetSec),
      value: converted,
      formattedValue: formatVal(raw, converted),
    });
  }

  if (!hasData) {
    return null;
  }

  return {
    id: tabId,
    label,
    unitLabel,
    invertYAxis,
    points,
  };
}

export function shapePelotonPerformanceSeries(
  series: PelotonPerformanceSeries | null | undefined,
  discipline: string,
  units: UnitSystem,
): ShapedPelotonPerformanceData | null {
  if (!series || !Array.isArray(series.offsetsSec) || series.offsetsSec.length === 0) {
    return null;
  }

  const ordered = tabOrderForDiscipline(discipline);
  const tabs: ShapedPelotonCurveTab[] = [];
  for (const tabId of ordered) {
    const tab = buildTab(tabId, series, units);
    if (tab) {
      tabs.push(tab);
    }
  }

  if (tabs.length === 0) {
    return null;
  }

  return {
    everyNSeconds:
      Number.isFinite(series.everyNSeconds) && series.everyNSeconds > 0
        ? series.everyNSeconds
        : 60,
    tabs,
  };
}

export function shapePelotonHrZones(
  hrZonesSec: readonly number[] | null | undefined,
): ShapedPelotonHrZones | null {
  if (!Array.isArray(hrZonesSec) || hrZonesSec.length !== 5) {
    return null;
  }
  const safe = hrZonesSec.map((val) => (Number.isFinite(val) && val > 0 ? val : 0));
  const totalSec = safe.reduce((sum, val) => sum + val, 0);
  if (totalSec <= 0) {
    return null;
  }

  const zones: ShapedPelotonHrZone[] = safe.map((durationSec, idx) => ({
    zone: (idx + 1) as 1 | 2 | 3 | 4 | 5,
    label: `Z${idx + 1}`,
    durationSec,
    pct: Math.round((durationSec / totalSec) * 1000) / 10,
  }));

  return { totalSec, zones };
}
