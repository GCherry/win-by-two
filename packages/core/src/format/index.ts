import type { TimeRange, UnitSystem } from '../types/index.js';

const KG_TO_LB = 2.2046226218;
const METERS_TO_MILES = 0.000621371192;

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

