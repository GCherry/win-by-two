import type { TimeRange, UnitSystem } from '../types/index.js';

const KG_TO_LB = 2.2046226218;
const METERS_TO_MILES = 0.000621371192;
const METERS_TO_FEET = 3.280839895;

export function kgToLb(kg: number): number {
  return kg * KG_TO_LB;
}

export function lbToKg(lb: number): number {
  return lb / KG_TO_LB;
}

export function metersToMiles(meters: number): number {
  return meters * METERS_TO_MILES;
}

export function milesToMeters(miles: number): number {
  return miles / METERS_TO_MILES;
}

export function kgToDisplayWeight(weightKg: number, units: UnitSystem): number {
  const raw = units === 'imperial' ? kgToLb(weightKg) : weightKg;
  return Math.round(raw * 10) / 10;
}

export function displayWeightToKg(displayWeight: number, units: UnitSystem): number {
  return units === 'imperial' ? lbToKg(displayWeight) : displayWeight;
}

export function sleepSecToHours(sleepSec: number): number {
  return Math.round((sleepSec / 3600) * 10) / 10;
}

export function hoursToSleepSec(hours: number): number {
  return Math.round(hours * 3600);
}

export function formatWeight(weightKg: number, units: UnitSystem): string {
  if (units === 'imperial') {
    const lb = kgToLb(weightKg);
    return `${lb.toFixed(1)} lb`;
  }
  return `${weightKg.toFixed(1)} kg`;
}

export function formatDistance(distanceM: number, units: UnitSystem): string {
  if (units === 'imperial') {
    const miles = metersToMiles(distanceM);
    return `${miles.toFixed(2)} mi`;
  }
  const km = distanceM / 1000;
  return `${km.toFixed(2)} km`;
}

export function formatBodyFat(bodyFatPct: number): string {
  return `${bodyFatPct.toFixed(1)}%`;
}

export function formatCalories(kcal: number): string {
  return `${Math.round(kcal).toLocaleString('en-US')} kcal`;
}

export function formatSleepHours(sleepSec: number): string {
  return `${sleepSecToHours(sleepSec).toFixed(1)}h`;
}

export function formatDuration(durationSec: number): string {
  const totalMinutes = Math.max(0, Math.round(durationSec / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${minutes}m`;
  }
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export function formatTimeRangeLabel(range: TimeRange): string {
  switch (range) {
    case '7D':
      return 'Last 7 Days';
    case '30D':
      return 'Last 30 Days';
    case '90D':
      return 'Last 90 Days';
    case 'YTD':
      return 'Year to Date';
    case 'All':
      return 'All Time';
  }
}

export function kgToDisplayVolume(volumeKg: number, units: UnitSystem): number {
  const raw = units === 'imperial' ? kgToLb(volumeKg) : volumeKg;
  return Math.round(raw);
}

export function formatVolume(volumeKg: number, units: UnitSystem): string {
  const value = kgToDisplayVolume(volumeKg, units);
  return `${value.toLocaleString('en-US')} ${units === 'imperial' ? 'lb' : 'kg'}`;
}

export function formatWeightDelta(deltaKg: number, units: UnitSystem): string {
  const raw = units === 'imperial' ? kgToLb(deltaKg) : deltaKg;
  const rounded = Math.round(raw * 10) / 10;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${normalized.toFixed(1)} ${units === 'imperial' ? 'lb' : 'kg'}`;
}

export function formatPersonalRecordValue(
  value: number,
  prUnit: string,
  units: UnitSystem,
): string {
  const normalized = prUnit.trim().toLowerCase();
  if (normalized === 'kg') {
    return formatWeight(value, units);
  }
  if (normalized === 'm') {
    return formatDistance(value, units);
  }
  if (normalized === 's') {
    return formatDuration(value);
  }
  if (normalized === 'reps') {
    return `${Math.round(value)} reps`;
  }
  return `${value} ${prUnit}`;
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

const MONTH_SHORT_NAMES: readonly string[] = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatMonthLabel(monthIso: string): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthIso);
  if (!match) {
    return monthIso;
  }
  const year = match[1]!;
  const monthIdx = Number(match[2]) - 1;
  return `${MONTH_SHORT_NAMES[monthIdx]!} ${year}`;
}

export function formatTimeRangeKicker(range: TimeRange): string {
  switch (range) {
    case '7D':
      return '7D · Current Training Week';
    case '30D':
      return '30D · Monthly Progress';
    case '90D':
      return '90D · Quarterly Block';
    case 'YTD':
      return 'YTD · Year to Date';
    case 'All':
      return 'All Time · Complete History';
  }
}

export function formatPace(
  durationSec: number,
  distanceM: number,
  units: UnitSystem,
): string | null {
  if (!Number.isFinite(durationSec) || !Number.isFinite(distanceM) || durationSec <= 0 || distanceM <= 0) {
    return null;
  }
  const distanceInUnits = units === 'imperial' ? metersToMiles(distanceM) : distanceM / 1000;
  if (!Number.isFinite(distanceInUnits) || distanceInUnits <= 0) {
    return null;
  }
  const rawSec = durationSec / distanceInUnits;
  if (!Number.isFinite(rawSec)) {
    return null;
  }
  const totalSec = Math.round(rawSec);
  if (!Number.isFinite(totalSec)) {
    return null;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')} /${units === 'imperial' ? 'mi' : 'km'}`;
}

export function formatSetPrescription(
  set: {
    reps: number | null;
    weightKg: number | null;
    durationSec: number | null;
    distanceM: number | null;
  },
  units: UnitSystem,
): string {
  if (set.reps !== null && Number.isFinite(set.reps) && set.reps > 0) {
    if (set.weightKg !== null && Number.isFinite(set.weightKg) && set.weightKg > 0) {
      return `${Math.round(set.reps)} × ${formatWeight(set.weightKg, units)}`;
    }
    return `${Math.round(set.reps)} reps · BW`;
  }
  const parts: string[] = [];
  if (set.durationSec !== null && Number.isFinite(set.durationSec) && set.durationSec > 0) {
    parts.push(formatDuration(set.durationSec));
  }
  if (set.distanceM !== null && Number.isFinite(set.distanceM) && set.distanceM > 0) {
    parts.push(formatDistance(set.distanceM, units));
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export function formatPrMetricLabel(metricType: string): string {
  const normalized = metricType.trim().toLowerCase();
  if (normalized === 'max_weight') return 'Max Weight';
  if (normalized === 'max_reps') return 'Max Reps';
  if (normalized === 'max_volume_set') return 'Max Set Volume';
  if (normalized === 'estimated_1rm') return 'Est. 1RM';
  return normalized
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function formatShortDate(isoOrDate: string): string {
  const prefixMatch = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/.exec(isoOrDate.trim());
  if (prefixMatch) {
    const year = prefixMatch[1]!;
    const monthIdx = Number(prefixMatch[2]) - 1;
    const day = Number(prefixMatch[3]);
    return `${MONTH_SHORT_NAMES[monthIdx]!} ${day}, ${year}`;
  }
  const ms = Date.parse(isoOrDate);
  if (!Number.isFinite(ms)) {
    return isoOrDate;
  }
  const dt = new Date(ms);
  return `${MONTH_SHORT_NAMES[dt.getUTCMonth()]!} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`;
}

export function formatShortDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return iso;
  }
  const dt = new Date(ms);
  const month = MONTH_SHORT_NAMES[dt.getUTCMonth()]!;
  const day = dt.getUTCDate();
  const year = dt.getUTCFullYear();
  const rawHour = dt.getUTCHours();
  const meridiem = rawHour >= 12 ? 'PM' : 'AM';
  const hour12 = rawHour % 12 || 12;
  const minutes = String(dt.getUTCMinutes()).padStart(2, '0');
  return `${month} ${day}, ${year} · ${hour12}:${minutes} ${meridiem}`;
}

export function formatElevation(elevationGainM: number, units: UnitSystem): string {
  if (units === 'imperial') {
    return `${formatCount(elevationGainM * METERS_TO_FEET)} ft`;
  }
  return `${formatCount(elevationGainM)} m`;
}

export function metersToDisplayDistance(distanceM: number, units: UnitSystem): number {
  const raw = units === 'imperial' ? metersToMiles(distanceM) : distanceM / 1000;
  return Math.round(raw * 100) / 100;
}

export function convertPersonalRecordNumericValue(
  value: number,
  prUnit: string,
  units: UnitSystem,
): { value: number; unit: string } {
  const normalized = prUnit.trim().toLowerCase();
  if (normalized === 'kg') {
    return {
      value: kgToDisplayWeight(value, units),
      unit: units === 'imperial' ? 'lb' : 'kg',
    };
  }
  if (normalized === 'm') {
    return {
      value: metersToDisplayDistance(value, units),
      unit: units === 'imperial' ? 'mi' : 'km',
    };
  }
  if (normalized === 's' || normalized === 'sec') {
    return { value: Math.round(value * 10) / 10, unit: 'sec' };
  }
  if (normalized === 'reps') {
    return { value: Math.round(value), unit: 'reps' };
  }
  return { value, unit: prUnit.trim() || '' };
}

export function formatBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatWorkKj(kj: number): string {
  if (!Number.isFinite(kj) || kj < 0) {
    return '0 kJ';
  }
  if (kj < 10) {
    return `${kj.toFixed(1)} kJ`;
  }
  return `${Math.round(kj).toLocaleString('en-US')} kJ`;
}

export function formatPowerWatts(watts: number): string {
  if (!Number.isFinite(watts) || watts < 0) {
    return '0 W';
  }
  return `${Math.round(watts)} W`;
}

export function mpsToDisplaySpeed(mps: number, units: UnitSystem): number {
  const raw = units === 'imperial' ? mps * 2.236936292 : mps * 3.6;
  return Math.round(raw * 10) / 10;
}

export function formatSpeedFromMps(mps: number, units: UnitSystem): string {
  const value = mpsToDisplaySpeed(mps, units);
  return `${value.toFixed(1)} ${units === 'imperial' ? 'mph' : 'km/h'}`;
}

export function formatPaceFromMps(mps: number, units: UnitSystem): string | null {
  if (!Number.isFinite(mps) || mps <= 0) {
    return null;
  }
  const distanceMeters = units === 'imperial' ? 1609.344 : 1000;
  const totalSec = Math.round(distanceMeters / mps);
  if (!Number.isFinite(totalSec) || totalSec <= 0) {
    return null;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')} /${units === 'imperial' ? 'mi' : 'km'}`;
}

export function formatRowSplitFromMps(mps: number): string | null {
  if (!Number.isFinite(mps) || mps <= 0) {
    return null;
  }
  const totalSec = Math.round(500 / mps);
  if (!Number.isFinite(totalSec) || totalSec <= 0) {
    return null;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')} /500m`;
}

const PELOTON_DISCIPLINE_LABELS: Readonly<Record<string, string>> = {
  cycling: 'Cycling',
  running: 'Running',
  walking: 'Walking',
  caesar: 'Rowing',
  caesar_bootcamp: 'Row Bootcamp',
  bike_bootcamp: 'Bike Bootcamp',
  tread_bootcamp: 'Tread Bootcamp',
  circuit: 'Circuit',
  strength: 'Strength',
  yoga: 'Yoga',
  meditation: 'Meditation',
  stretching: 'Stretching',
  cardio: 'Cardio',
};

export function formatPelotonDisciplineLabel(discipline: string): string {
  const key = discipline.trim().toLowerCase();
  if (!key) {
    return 'Workout';
  }
  const mapped = PELOTON_DISCIPLINE_LABELS[key];
  if (mapped) {
    return mapped;
  }
  return key
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
