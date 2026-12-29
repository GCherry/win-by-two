import { BASELINE_LOOKBACK_DAYS, TIME_RANGES } from '@wb2/core/domain';
import type {
  QueryName,
  RollupPeriod,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import { VALID_MUSCLE_WINDOW_KEYS } from '../domain/muscle-load.js';
import {
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
  parseQueryWindowBoundMs,
  QueryWindowValidationError,
} from '../domain/window.js';
import type { BaseQueryParams } from './shared.js';

export const QUERY_LIMIT_MIN = 1;
export const QUERY_LIMIT_MAX = 500;
export const QUERY_MAX_EXERCISE_LENGTH = 120;

export const VALID_UNIT_SYSTEMS: readonly UnitSystem[] = ['imperial', 'metric'];
export const VALID_ROLLUP_PERIODS: readonly RollupPeriod[] = ['weekly', 'monthly'];

export type QueryValidationMode = 'strict' | 'lenient';
export type QueryParamLabelStyle = 'cli' | 'param';

export type QueryParamName =
  | 'range'
  | 'from'
  | 'to'
  | 'units'
  | 'limit'
  | 'includeDuplicates'
  | 'windowKey'
  | 'exercise'
  | 'baselineDays'
  | 'period';

export interface QueryParamJsonSchema {
  type: 'string' | 'number' | 'boolean';
  enum?: string[];
  description?: string;
}

export interface QueryParamSpec {
  name: QueryParamName;
  cliFlag: string;
  exposeInToolSchema: boolean;
  jsonSchema: QueryParamJsonSchema;
}

export const QUERY_PARAM_SPECS: Readonly<Record<QueryParamName, QueryParamSpec>> = {
  range: {
    name: 'range',
    cliFlag: '--range',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'string',
      enum: [...TIME_RANGES],
      description: 'Relative window range (7D, 30D, 90D, YTD, All).',
    },
  },
  from: {
    name: 'from',
    cliFlag: '--from',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'string',
      description: 'Optional ISO start date (YYYY-MM-DD).',
    },
  },
  to: {
    name: 'to',
    cliFlag: '--to',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'string',
      description: 'Optional ISO end date (YYYY-MM-DD).',
    },
  },
  units: {
    name: 'units',
    cliFlag: '--units',
    exposeInToolSchema: false,
    jsonSchema: {
      type: 'string',
      enum: [...VALID_UNIT_SYSTEMS],
      description: 'Display unit system (imperial or metric).',
    },
  },
  limit: {
    name: 'limit',
    cliFlag: '--limit',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'number',
      description: `Optional max items/rows to return (${QUERY_LIMIT_MIN}-${QUERY_LIMIT_MAX}).`,
    },
  },
  includeDuplicates: {
    name: 'includeDuplicates',
    cliFlag: '--include-duplicates',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'boolean',
      description: 'Include deduplicated entries.',
    },
  },
  windowKey: {
    name: 'windowKey',
    cliFlag: '--window-key',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'string',
      enum: [...VALID_MUSCLE_WINDOW_KEYS],
      description: 'Snapshot window key.',
    },
  },
  exercise: {
    name: 'exercise',
    cliFlag: '--exercise',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'string',
      description: 'Exercise name or substring (e.g., "Barbell Bench Press", "squat").',
    },
  },
  baselineDays: {
    name: 'baselineDays',
    cliFlag: '--baseline-days',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'number',
      description: `Baseline lookback window in days (default ${BASELINE_LOOKBACK_DAYS}, ${BASELINE_LOOKBACK_MIN_DAYS}-${BASELINE_LOOKBACK_MAX_DAYS}).`,
    },
  },
  period: {
    name: 'period',
    cliFlag: '--period',
    exposeInToolSchema: true,
    jsonSchema: {
      type: 'string',
      enum: [...VALID_ROLLUP_PERIODS],
      description: 'Rollup bucket period (weekly or monthly).',
    },
  },
};

export const CLI_FLAG_TO_QUERY_PARAM: Readonly<Record<string, QueryParamName>> = Object.fromEntries(
  Object.values(QUERY_PARAM_SPECS).map((spec) => [spec.cliFlag.slice(2), spec.name]),
);

export interface QueryParamDefaults {
  range?: TimeRange;
  units?: UnitSystem;
  now?: Date;
}

export interface ValidateQueryParamsOptions {
  mode: QueryValidationMode;
  labelStyle?: QueryParamLabelStyle;
  defaults?: QueryParamDefaults;
}

export class QueryParamValidationError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'QueryParamValidationError';
  }
}

const CANONICAL_INT_RE = /^-?\d+$/;

function formatParamLabel(name: QueryParamName, options: ValidateQueryParamsOptions): string {
  return options.labelStyle === 'cli' ? QUERY_PARAM_SPECS[name].cliFlag : `"${name}"`;
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isOneOf<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && allowed.some((item) => item === value);
}

export function extractRawRecord(
  raw: unknown,
  mode: QueryValidationMode,
): Readonly<Record<string, unknown>> {
  if (raw === undefined) {
    return {};
  }
  if (!isPlainRecord(raw)) {
    if (mode === 'strict') {
      throw new QueryParamValidationError('Query parameters must be a plain object.');
    }
    return {};
  }
  return raw;
}

export function assertSupportedQueryParams(
  raw: Readonly<Record<string, unknown>>,
  allowedParams: readonly QueryParamName[],
  queryName: QueryName,
  options: ValidateQueryParamsOptions,
): void {
  if (options.mode !== 'strict') {
    return;
  }
  const allowedSet = new Set<string>([...allowedParams, 'now']);
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || allowedSet.has(key)) {
      continue;
    }
    const offending =
      options.labelStyle === 'cli'
        ? Object.prototype.hasOwnProperty.call(QUERY_PARAM_SPECS, key)
          ? QUERY_PARAM_SPECS[key as QueryParamName].cliFlag
          : `--${key}`
        : `"${key}"`;
    const supported =
      allowedParams.length > 0
        ? allowedParams.map((param) => formatParamLabel(param, options)).join(', ')
        : 'none';
    throw new QueryParamValidationError(
      `Option ${offending} is not supported by query "${queryName}". Supported options: ${supported}.`,
    );
  }
}

export function parseNowParam(
  raw: Readonly<Record<string, unknown>>,
  options: ValidateQueryParamsOptions,
): Date | undefined {
  const value = raw.now;
  if (value === undefined) {
    return options.defaults?.now;
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value;
  }
  if (options.mode === 'strict') {
    throw new QueryParamValidationError('Invalid "now" timestamp. Expected a valid Date.');
  }
  return options.defaults?.now;
}

export function parseEnumParam<T extends string>(
  raw: Readonly<Record<string, unknown>>,
  key: QueryParamName,
  allowed: readonly T[],
  options: ValidateQueryParamsOptions,
  fallback?: T,
): T | undefined {
  const value = raw[key];
  if (value === undefined) {
    return fallback;
  }
  if (isOneOf(allowed, value)) {
    return value;
  }
  if (options.mode === 'strict') {
    const label = formatParamLabel(key, options);
    throw new QueryParamValidationError(
      `Invalid ${label} "${String(value)}". Expected one of: ${allowed.join(', ')}.`,
    );
  }
  return fallback;
}

export function parseBoundedIntParam(
  raw: Readonly<Record<string, unknown>>,
  key: QueryParamName,
  min: number,
  max: number,
  options: ValidateQueryParamsOptions,
): number | undefined {
  const value = raw[key];
  if (value === undefined) {
    return undefined;
  }
  if (options.mode === 'lenient') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return undefined;
    }
    return Math.min(max, Math.max(min, Math.floor(value)));
  }

  let parsed: number | null = null;
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    parsed = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (CANONICAL_INT_RE.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isSafeInteger(numeric)) {
        parsed = numeric;
      }
    }
  }
  if (parsed === null || parsed < min || parsed > max) {
    const label = formatParamLabel(key, options);
    throw new QueryParamValidationError(
      `Invalid ${label} "${String(value)}". Expected an integer between ${min} and ${max}.`,
    );
  }
  return parsed;
}

export function parseBooleanParam(
  raw: Readonly<Record<string, unknown>>,
  key: QueryParamName,
  options: ValidateQueryParamsOptions,
): boolean | undefined {
  const value = raw[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (options.mode === 'strict') {
    const label = formatParamLabel(key, options);
    throw new QueryParamValidationError(`Invalid ${label} "${String(value)}". Expected a boolean.`);
  }
  return undefined;
}

export function parseExerciseParam(
  raw: Readonly<Record<string, unknown>>,
  options: ValidateQueryParamsOptions,
): string | undefined {
  const value = raw.exercise;
  if (value === undefined) {
    return undefined;
  }
  if (options.mode === 'lenient') {
    if (typeof value !== 'string') {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed.slice(0, QUERY_MAX_EXERCISE_LENGTH) : undefined;
  }

  const label = formatParamLabel('exercise', options);
  if (typeof value !== 'string') {
    throw new QueryParamValidationError(`Invalid ${label} "${String(value)}". Expected a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > QUERY_MAX_EXERCISE_LENGTH) {
    throw new QueryParamValidationError(
      `Invalid ${label}. Expected at most ${QUERY_MAX_EXERCISE_LENGTH} characters.`,
    );
  }
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseSingleDateBound(
  value: unknown,
  bound: 'from' | 'to',
  options: ValidateQueryParamsOptions,
): { raw?: string; ms: number | null } {
  if (value === undefined) {
    return { ms: null };
  }
  const label = formatParamLabel(bound, options);
  if (typeof value !== 'string') {
    if (options.mode === 'strict') {
      throw new QueryWindowValidationError(
        `Invalid ${label} "${String(value)}". Expected YYYY-MM-DD or ISO timestamp.`,
      );
    }
    return { ms: null };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    if (options.mode === 'strict') {
      throw new QueryWindowValidationError(
        `Invalid ${label} "${value}". Expected YYYY-MM-DD or ISO timestamp.`,
      );
    }
    return { ms: null };
  }
  const ms = parseQueryWindowBoundMs(trimmed, bound);
  if (ms === null) {
    throw new QueryWindowValidationError(
      `Invalid ${label} "${trimmed}". Expected YYYY-MM-DD or ISO timestamp.`,
    );
  }
  return { raw: trimmed, ms };
}

export function parseDateWindowBounds(
  raw: Readonly<Record<string, unknown>>,
  now: Date | undefined,
  options: ValidateQueryParamsOptions,
): { from?: string; to?: string } {
  const fromParsed = parseSingleDateBound(raw.from, 'from', options);
  const toParsed = parseSingleDateBound(raw.to, 'to', options);
  const effectiveToMs = toParsed.ms ?? now?.getTime() ?? null;

  if (fromParsed.ms !== null && effectiveToMs !== null && fromParsed.ms > effectiveToMs) {
    const msg =
      options.labelStyle === 'cli'
        ? 'Invalid date window: --from must be earlier than or equal to --to.'
        : 'Invalid date window: "from" must be earlier than or equal to "to"';
    throw new QueryWindowValidationError(msg);
  }

  return {
    ...(fromParsed.raw !== undefined ? { from: fromParsed.raw } : {}),
    ...(toParsed.raw !== undefined ? { to: toParsed.raw } : {}),
  };
}

export function validateWindowedBaseParams(
  raw: Readonly<Record<string, unknown>>,
  options: ValidateQueryParamsOptions,
): BaseQueryParams {
  const now = parseNowParam(raw, options);
  const range = parseEnumParam(raw, 'range', TIME_RANGES, options, options.defaults?.range);
  const units = parseEnumParam(raw, 'units', VALID_UNIT_SYSTEMS, options, options.defaults?.units);
  const limit = parseBoundedIntParam(raw, 'limit', QUERY_LIMIT_MIN, QUERY_LIMIT_MAX, options);
  const bounds = parseDateWindowBounds(raw, now, options);
  return {
    ...(range !== undefined ? { range } : {}),
    ...bounds,
    ...(units !== undefined ? { units } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(now !== undefined ? { now } : {}),
  };
}
