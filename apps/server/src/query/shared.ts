import type {
  ActivityBalanceQueryData,
  BodyTrendsQueryData,
  CacheStatusQueryData,
  DataSourceId,
  ExerciseProgressQueryData,
  MuscleBalanceQueryData,
  QueryName,
  RecentTrainingQueryData,
  RecoveryQueryData,
  RollupPeriod,
  RollupQueryData,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import type { MuscleWindowKey } from '../domain/muscle-load.js';
import { compareUtf16 } from '../shared/sort.js';
import { parseStringArray } from '../shared/stats.js';
import { QUERY_LIMIT_MAX, QUERY_LIMIT_MIN } from './params.js';

export { compareUtf16, parseStringArray };

export interface QueryCatalogEntry {
  name: QueryName;
  description: string;
  requiredSources: readonly DataSourceId[];
}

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

export interface ExerciseProgressQueryParams extends BaseQueryParams {
  exercise?: string;
  includeDuplicates?: boolean;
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

export interface QueryParamsByName {
  'recent-training': RecentTrainingQueryParams;
  'muscle-balance': MuscleBalanceQueryParams;
  'exercise-progress': ExerciseProgressQueryParams;
  recovery: RecoveryQueryParams;
  'activity-balance': ActivityBalanceQueryParams;
  'body-trends': BodyTrendsQueryParams;
  rollup: RollupQueryParams;
  status: CacheStatusQueryParams;
}

export interface QueryDataByName {
  'recent-training': RecentTrainingQueryData;
  'muscle-balance': MuscleBalanceQueryData;
  'exercise-progress': ExerciseProgressQueryData;
  recovery: RecoveryQueryData;
  'activity-balance': ActivityBalanceQueryData;
  'body-trends': BodyTrendsQueryData;
  rollup: RollupQueryData;
  status: CacheStatusQueryData;
}

export function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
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

export function clampLimit(
  limit: number | undefined,
  fallback: number,
  max = QUERY_LIMIT_MAX,
): number {
  if (limit === undefined || !Number.isFinite(limit)) return fallback;
  return Math.min(Math.max(QUERY_LIMIT_MIN, Math.floor(limit)), max);
}
