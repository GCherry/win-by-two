import type { TimeRange, UnitSystem } from '../types/index.js';

const KG_TO_LB = 2.2046226218;
const METERS_TO_MILES = 0.000621371192;

export function kgToLb(kg: number): number {
  return kg * KG_TO_LB;
}

export function metersToMiles(meters: number): number {
  return meters * METERS_TO_MILES;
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
