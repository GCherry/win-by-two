import { BASELINE_LOOKBACK_DAYS, TIME_RANGES } from '@wb2/core/domain';
import type { DataSourceId, QueryEnvelope, QueryName } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { VALID_MUSCLE_WINDOW_KEYS } from '../domain/muscle-load.js';
import {
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
} from '../domain/window.js';
import { formatQueryResultMarkdown } from './formatters.js';
import {
  buildQueryFreshness,
  buildQueryFreshnessFromContext,
  createQueryExecutionContext,
  readActiveSettingsReadOnly,
  readTableCounts,
  type BuildQueryFreshnessOptions,
  type CreateQueryExecutionContextOptions,
  type QueryExecutionContext,
} from './freshness.js';
import { queryExerciseProgress } from './exercise-progress.js';
import { queryActivityBalance, queryRecovery } from './health.js';
import {
  assertSupportedQueryParams,
  CLI_FLAG_TO_QUERY_PARAM,
  extractRawRecord,
  parseBooleanParam,
  parseBoundedIntParam,
  parseEnumParam,
  parseExerciseParam,
  parseNowParam,
  QUERY_LIMIT_MAX,
  QUERY_LIMIT_MIN,
  QUERY_MAX_EXERCISE_LENGTH,
  QUERY_PARAM_SPECS,
  QueryParamValidationError,
  VALID_ROLLUP_PERIODS,
  VALID_UNIT_SYSTEMS,
  validateWindowedBaseParams,
  type QueryParamDefaults,
  type QueryParamLabelStyle,
  type QueryParamName,
  type QueryValidationMode,
  type ValidateQueryParamsOptions,
} from './params.js';
import type {
  ActivityBalanceQueryParams,
  BaseQueryParams,
  BodyTrendsQueryParams,
  CacheStatusQueryParams,
  ExerciseProgressQueryParams,
  MuscleBalanceQueryParams,
  QueryCatalogEntry,
  QueryDataByName,
  QueryParamsByName,
  RecentTrainingQueryParams,
  RecoveryQueryParams,
  RollupQueryParams,
} from './shared.js';
import { queryMuscleBalance, queryRecentTraining } from './training.js';
import { queryBodyTrends, queryCacheStatus, queryRollup } from './trends-rollup.js';

export interface QueryToolSchema {
  name: QueryName;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface QueryDefinition<K extends QueryName> {
  readonly name: K;
  readonly description: string;
  readonly requiredSources: readonly DataSourceId[];
  readonly params: readonly QueryParamName[];
  readonly requiredToolParams?: readonly QueryParamName[];
  readonly validate: (raw: unknown, options: ValidateQueryParamsOptions) => QueryParamsByName[K];
  readonly handler: (
    db: Wb2Database,
    params: QueryParamsByName[K],
    context?: QueryExecutionContext,
  ) => QueryEnvelope<QueryDataByName[K]>;
}

export type QueryRegistryMap = {
  [K in QueryName]: QueryDefinition<K>;
};

export interface RunNamedQueryOptions {
  validationMode?: QueryValidationMode;
  labelStyle?: QueryParamLabelStyle;
  defaults?: QueryParamDefaults;
  context?: QueryExecutionContext;
}

const RECENT_TRAINING_PARAMS: readonly QueryParamName[] = [
  'range',
  'from',
  'to',
  'units',
  'limit',
  'includeDuplicates',
];
const MUSCLE_BALANCE_PARAMS: readonly QueryParamName[] = ['range', 'windowKey', 'units'];
const EXERCISE_PROGRESS_PARAMS: readonly QueryParamName[] = [
  'exercise',
  'range',
  'from',
  'to',
  'units',
  'limit',
  'includeDuplicates',
];
const RECOVERY_PARAMS: readonly QueryParamName[] = [
  'range',
  'from',
  'to',
  'units',
  'limit',
  'baselineDays',
];
const ACTIVITY_BALANCE_PARAMS: readonly QueryParamName[] = [
  'range',
  'from',
  'to',
  'units',
  'limit',
  'includeDuplicates',
];
const BODY_TRENDS_PARAMS: readonly QueryParamName[] = ['range', 'from', 'to', 'units', 'limit'];
const ROLLUP_PARAMS: readonly QueryParamName[] = [
  'range',
  'from',
  'to',
  'units',
  'limit',
  'period',
  'includeDuplicates',
];
const STATUS_PARAMS: readonly QueryParamName[] = ['units'];

export const QUERY_REGISTRY: QueryRegistryMap = {
  'recent-training': {
    name: 'recent-training',
    description: 'Recent Fitbod workouts, volume, top exercises, and personal records',
    requiredSources: ['fitbod'],
    params: RECENT_TRAINING_PARAMS,
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, RECENT_TRAINING_PARAMS, 'recent-training', options);
      const base = validateWindowedBaseParams(record, options);
      const includeDuplicates = parseBooleanParam(record, 'includeDuplicates', options);
      return {
        ...base,
        ...(includeDuplicates !== undefined ? { includeDuplicates } : {}),
      };
    },
    handler: queryRecentTraining,
  },
  'muscle-balance': {
    name: 'muscle-balance',
    description: 'Muscle group volume/set distribution, neglected muscles, and strength score',
    requiredSources: ['fitbod'],
    params: MUSCLE_BALANCE_PARAMS,
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, MUSCLE_BALANCE_PARAMS, 'muscle-balance', options);
      const now = parseNowParam(record, options);
      const range = parseEnumParam(record, 'range', TIME_RANGES, options, options.defaults?.range);
      const windowKey = parseEnumParam(record, 'windowKey', VALID_MUSCLE_WINDOW_KEYS, options);
      const units = parseEnumParam(
        record,
        'units',
        VALID_UNIT_SYSTEMS,
        options,
        options.defaults?.units,
      );
      return {
        ...(range !== undefined ? { range } : {}),
        ...(windowKey !== undefined ? { windowKey } : {}),
        ...(units !== undefined ? { units } : {}),
        ...(now !== undefined ? { now } : {}),
      };
    },
    handler: queryMuscleBalance,
  },
  'exercise-progress': {
    name: 'exercise-progress',
    description: 'Per-exercise weight, volume, estimated 1RM progression, and matching PRs',
    requiredSources: ['fitbod'],
    params: EXERCISE_PROGRESS_PARAMS,
    requiredToolParams: ['exercise'],
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, EXERCISE_PROGRESS_PARAMS, 'exercise-progress', options);
      const base = validateWindowedBaseParams(record, options);
      const exercise = parseExerciseParam(record, options);
      const includeDuplicates = parseBooleanParam(record, 'includeDuplicates', options);
      return {
        ...base,
        ...(exercise !== undefined ? { exercise } : {}),
        ...(includeDuplicates !== undefined ? { includeDuplicates } : {}),
      };
    },
    handler: queryExerciseProgress,
  },
  recovery: {
    name: 'recovery',
    description: 'Sleep, HRV, and resting heart rate compared against personal baseline ranges',
    requiredSources: ['google-health'],
    params: RECOVERY_PARAMS,
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, RECOVERY_PARAMS, 'recovery', options);
      const base = validateWindowedBaseParams(record, options);
      const baselineDays = parseBoundedIntParam(
        record,
        'baselineDays',
        BASELINE_LOOKBACK_MIN_DAYS,
        BASELINE_LOOKBACK_MAX_DAYS,
        options,
      );
      return {
        ...base,
        ...(baselineDays !== undefined ? { baselineDays } : {}),
      };
    },
    handler: queryRecovery,
  },
  'activity-balance': {
    name: 'activity-balance',
    description: 'Deduplicated Fitbod workouts vs. Google Health activities, steps, and AZM',
    requiredSources: ['fitbod', 'google-health'],
    params: ACTIVITY_BALANCE_PARAMS,
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, ACTIVITY_BALANCE_PARAMS, 'activity-balance', options);
      const base = validateWindowedBaseParams(record, options);
      const includeDuplicates = parseBooleanParam(record, 'includeDuplicates', options);
      return {
        ...base,
        ...(includeDuplicates !== undefined ? { includeDuplicates } : {}),
      };
    },
    handler: queryActivityBalance,
  },
  'body-trends': {
    name: 'body-trends',
    description: 'Weight, body-fat percentage, and daily calorie trends vs. targets',
    requiredSources: ['google-health'],
    params: BODY_TRENDS_PARAMS,
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, BODY_TRENDS_PARAMS, 'body-trends', options);
      return validateWindowedBaseParams(record, options);
    },
    handler: queryBodyTrends,
  },
  rollup: {
    name: 'rollup',
    description: 'Weekly or monthly cross-source training, activity, recovery, and body rollups',
    requiredSources: ['fitbod', 'google-health'],
    params: ROLLUP_PARAMS,
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, ROLLUP_PARAMS, 'rollup', options);
      const base = validateWindowedBaseParams(record, options);
      const period = parseEnumParam(record, 'period', VALID_ROLLUP_PERIODS, options);
      const includeDuplicates = parseBooleanParam(record, 'includeDuplicates', options);
      return {
        ...base,
        ...(period !== undefined ? { period } : {}),
        ...(includeDuplicates !== undefined ? { includeDuplicates } : {}),
      };
    },
    handler: queryRollup,
  },
  status: {
    name: 'status',
    description: 'Local SQLite cache table counts, sync freshness, and active settings',
    requiredSources: ['fitbod', 'google-health'],
    params: STATUS_PARAMS,
    validate(raw, options) {
      const record = extractRawRecord(raw, options.mode);
      assertSupportedQueryParams(record, STATUS_PARAMS, 'status', options);
      const now = parseNowParam(record, options);
      const units = parseEnumParam(
        record,
        'units',
        VALID_UNIT_SYSTEMS,
        options,
        options.defaults?.units,
      );
      return {
        ...(units !== undefined ? { units } : {}),
        ...(now !== undefined ? { now } : {}),
      };
    },
    handler: queryCacheStatus,
  },
};

export const QUERY_NAMES: readonly QueryName[] = [
  'recent-training',
  'muscle-balance',
  'exercise-progress',
  'recovery',
  'activity-balance',
  'body-trends',
  'rollup',
  'status',
];

const QUERY_NAME_SET = new Set<string>(QUERY_NAMES);

export const QUERY_CATALOG: readonly QueryCatalogEntry[] = QUERY_NAMES.map((name) => {
  const def = QUERY_REGISTRY[name];
  return {
    name: def.name,
    description: def.description,
    requiredSources: def.requiredSources,
  };
});

export function isQueryName(value: string): value is QueryName {
  return QUERY_NAME_SET.has(value);
}

export function getQueryDefinition<K extends QueryName>(name: K): QueryDefinition<K> {
  return QUERY_REGISTRY[name];
}

export function buildQueryToolDefinitions(): readonly QueryToolSchema[] {
  return QUERY_NAMES.map((name) => {
    const def = QUERY_REGISTRY[name];
    const properties: Record<string, unknown> = {};
    for (const paramName of def.params) {
      const spec = QUERY_PARAM_SPECS[paramName];
      if (!spec.exposeInToolSchema) continue;
      properties[paramName] = spec.jsonSchema.enum
        ? { ...spec.jsonSchema, enum: [...spec.jsonSchema.enum] }
        : { ...spec.jsonSchema };
    }
    const required = def.requiredToolParams ? [...def.requiredToolParams] : undefined;
    return {
      name: def.name,
      description: def.description,
      parameters: {
        type: 'object',
        properties,
        ...(required && required.length > 0 ? { required } : {}),
      },
    };
  });
}

export function validateNamedQueryParams<K extends QueryName>(
  name: K,
  rawParams: unknown,
  options: ValidateQueryParamsOptions,
): QueryParamsByName[K] {
  return QUERY_REGISTRY[name].validate(rawParams, options);
}

export function runNamedQuery<K extends QueryName>(
  db: Wb2Database,
  name: K,
  rawParams?: QueryParamsByName[K] | Readonly<Record<string, unknown>>,
  options?: RunNamedQueryOptions,
): QueryEnvelope<QueryDataByName[K]> {
  const def: QueryDefinition<K> = QUERY_REGISTRY[name];
  const validated = def.validate(rawParams, {
    mode: options?.validationMode ?? 'lenient',
    labelStyle: options?.labelStyle,
    defaults: options?.defaults,
  });
  return def.handler(db, validated, options?.context);
}

export {
  BASELINE_LOOKBACK_DAYS,
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
  buildQueryFreshness,
  buildQueryFreshnessFromContext,
  CLI_FLAG_TO_QUERY_PARAM,
  createQueryExecutionContext,
  formatQueryResultMarkdown,
  QUERY_LIMIT_MAX,
  QUERY_LIMIT_MIN,
  QUERY_MAX_EXERCISE_LENGTH,
  QUERY_PARAM_SPECS,
  queryActivityBalance,
  queryBodyTrends,
  queryCacheStatus,
  queryExerciseProgress,
  queryMuscleBalance,
  QueryParamValidationError,
  queryRecentTraining,
  queryRecovery,
  queryRollup,
  readActiveSettingsReadOnly,
  readTableCounts,
  VALID_ROLLUP_PERIODS,
  VALID_UNIT_SYSTEMS,
  type ActivityBalanceQueryParams,
  type BaseQueryParams,
  type BodyTrendsQueryParams,
  type BuildQueryFreshnessOptions,
  type CacheStatusQueryParams,
  type CreateQueryExecutionContextOptions,
  type ExerciseProgressQueryParams,
  type MuscleBalanceQueryParams,
  type QueryCatalogEntry,
  type QueryDataByName,
  type QueryExecutionContext,
  type QueryParamDefaults,
  type QueryParamLabelStyle,
  type QueryParamName,
  type QueryParamsByName,
  type QueryValidationMode,
  type RecentTrainingQueryParams,
  type RecoveryQueryParams,
  type RollupQueryParams,
  type ValidateQueryParamsOptions,
};
