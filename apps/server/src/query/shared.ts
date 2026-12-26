import type { DataSourceId, QueryName, RollupPeriod, TimeRange, UnitSystem } from '@wb2/core/types';
import type { MuscleWindowKey } from '../domain/muscle-load.js';
import { getSqlPaddedIsoWindowBounds } from '../domain/window.js';
import { compareUtf16 } from '../shared/sort.js';

export { compareUtf16 };

export interface QueryCatalogEntry {
  name: QueryName;
  description: string;
  requiredSources: readonly DataSourceId[];
}

export const QUERY_CATALOG: readonly QueryCatalogEntry[] = [
  {
    name: 'recent-training',
    description: 'Recent Fitbod workouts, volume, top exercises, and personal records',
    requiredSources: ['fitbod'],
  },
  {
    name: 'muscle-balance',
    description: 'Muscle group volume/set distribution, neglected muscles, and strength score',
    requiredSources: ['fitbod'],
  },
  {
    name: 'exercise-progress',
    description: 'Per-exercise weight, volume, estimated 1RM progression, and matching PRs',
    requiredSources: ['fitbod'],
  },
  {
    name: 'recovery',
    description: 'Sleep, HRV, and resting heart rate compared against personal baseline ranges',
    requiredSources: ['google-health'],
  },
  {
    name: 'activity-balance',
    description: 'Deduplicated Fitbod workouts vs. Google Health activities, steps, and AZM',
    requiredSources: ['fitbod', 'google-health'],
  },
  {
    name: 'body-trends',
    description: 'Weight, body-fat percentage, and daily calorie trends vs. targets',
    requiredSources: ['google-health'],
  },
  {
    name: 'rollup',
    description: 'Weekly or monthly cross-source training, activity, recovery, and body rollups',
    requiredSources: ['fitbod', 'google-health'],
  },
  {
    name: 'status',
    description: 'Local SQLite cache table counts, sync freshness, and active settings',
    requiredSources: ['fitbod', 'google-health'],
  },
] as const;

export const QUERY_NAMES: readonly QueryName[] = QUERY_CATALOG.map((q) => q.name);

export interface BaseQueryParams {
  range?: TimeRange;
  from?: string;
  to?: string;
  units?: UnitSystem;
  limit?: number;
  now?: Date;
}

export interface RecentTrainingQueryParams extends BaseQueryParams {
  includeDuplicates?: boolean;
}

export interface MuscleBalanceQueryParams {
  range?: TimeRange;
  windowKey?: MuscleWindowKey;
  units?: UnitSystem;
  now?: Date;
}

export interface RecoveryQueryParams extends BaseQueryParams {
  baselineDays?: number;
}

export interface ActivityBalanceQueryParams extends BaseQueryParams {
  includeDuplicates?: boolean;
}

export type BodyTrendsQueryParams = BaseQueryParams;

export interface RollupQueryParams extends BaseQueryParams {
  period?: RollupPeriod;
  includeDuplicates?: boolean;
}

export type CacheStatusQueryParams = Pick<BaseQueryParams, 'units' | 'now'>;

export function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function parseStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    // ignore malformed JSON
  }
  return [];
}

export function parseNumberRecord(json: string): Record<string, number> {
  try {
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          out[k] = v;
        }
      }
      return out;
    }
  } catch {
    // ignore malformed JSON
  }
  return {};
}

export function averageOrNull(values: readonly number[], decimals = 1): number | null {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  const sum = finite.reduce((acc, v) => acc + v, 0);
  return roundTo(sum / finite.length, decimals);
}

export function minFinite(values: readonly number[]): number | null {
  let min: number | null = null;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (min === null || v < min) min = v;
  }
  return min;
}

export function maxFinite(values: readonly number[]): number | null {
  let max: number | null = null;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (max === null || v > max) max = v;
  }
  return max;
}

export function clampLimit(limit: number | undefined, fallback: number, max = 500): number {
  if (limit === undefined || !Number.isFinite(limit)) return fallback;
  return Math.min(Math.max(1, Math.floor(limit)), max);
}

export function getWindowSqlBounds(window: { from: string | null; to: string }) {
  return getSqlPaddedIsoWindowBounds(window.from ? window.from.slice(0, 10) : null, window.to.slice(0, 10));
}
