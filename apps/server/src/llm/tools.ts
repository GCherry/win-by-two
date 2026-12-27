import { BASELINE_LOOKBACK_DAYS, TIME_RANGES } from '@wb2/core/domain';
import type {
  QueryEnvelope,
  QueryFreshnessMetadata,
  QueryName,
  RollupPeriod,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { VALID_MUSCLE_WINDOW_KEYS, type MuscleWindowKey } from '../domain/muscle-load.js';
import {
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
  clampLookbackDays,
  QueryWindowValidationError,
} from '../domain/window.js';
import { formatQueryResultMarkdown, QUERY_NAMES, runNamedQuery } from '../query/index.js';
import type { LlmToolDefinition } from './types.js';

const MAX_SERIALIZED_TOOL_RESULT_CHARS = 12_000;
const VALID_PERIODS: readonly RollupPeriod[] = ['weekly', 'monthly'];

const COMMON_WINDOW_PROPS = {
  range: {
    type: 'string',
    enum: [...TIME_RANGES],
    description: 'Relative window range (7D, 30D, 90D, YTD, All).',
  },
  from: {
    type: 'string',
    description: 'Optional ISO start date (YYYY-MM-DD).',
  },
  to: {
    type: 'string',
    description: 'Optional ISO end date (YYYY-MM-DD).',
  },
  limit: {
    type: 'number',
    description: 'Optional max items/rows to return (1-100).',
  },
};

export const ASK_WB2_LLM_TOOLS: readonly LlmToolDefinition[] = [
  {
    name: 'recent-training',
    description: 'Recent Fitbod workouts, total lifting volume, top exercises, and personal records.',
    parameters: {
      type: 'object',
      properties: {
        ...COMMON_WINDOW_PROPS,
        includeDuplicates: { type: 'boolean', description: 'Include deduplicated entries.' },
      },
    },
  },
  {
    name: 'muscle-balance',
    description: 'Muscle group volume/set share, neglected muscles (<60% of top group), and strength score.',
    parameters: {
      type: 'object',
      properties: {
        range: COMMON_WINDOW_PROPS.range,
        windowKey: {
          type: 'string',
          enum: [...VALID_MUSCLE_WINDOW_KEYS],
          description: 'Snapshot window key.',
        },
      },
    },
  },
  {
    name: 'exercise-progress',
    description: 'Per-exercise weight, volume, estimated 1RM (Epley) progression over time, and matching PRs.',
    parameters: {
      type: 'object',
      properties: {
        exercise: {
          type: 'string',
          description: 'Exercise name or substring (e.g., "Barbell Bench Press", "squat").',
        },
        ...COMMON_WINDOW_PROPS,
        includeDuplicates: { type: 'boolean' },
      },
      required: ['exercise'],
    },
  },
  {
    name: 'recovery',
    description: 'Sleep duration/efficiency, HRV, and resting heart rate compared against personal baseline ranges.',
    parameters: {
      type: 'object',
      properties: {
        ...COMMON_WINDOW_PROPS,
        baselineDays: { type: 'number', description: 'Baseline lookback window in days (default 30).' },
      },
    },
  },
  {
    name: 'activity-balance',
    description: 'Deduplicated Fitbod workouts vs. Google Health cardio activities, steps, and active zone minutes.',
    parameters: {
      type: 'object',
      properties: {
        ...COMMON_WINDOW_PROPS,
        includeDuplicates: { type: 'boolean' },
      },
    },
  },
  {
    name: 'body-trends',
    description: 'Weight, body-fat percentage, and daily calorie trends vs. configured local targets.',
    parameters: {
      type: 'object',
      properties: {
        ...COMMON_WINDOW_PROPS,
      },
    },
  },
  {
    name: 'rollup',
    description: 'Weekly or monthly cross-source progress rollup across workouts, activities, steps, sleep, HRV, and weight.',
    parameters: {
      type: 'object',
      properties: {
        ...COMMON_WINDOW_PROPS,
        period: { type: 'string', enum: ['weekly', 'monthly'] },
        includeDuplicates: { type: 'boolean' },
      },
    },
  },
  {
    name: 'status',
    description: 'Local SQLite cache table counts, sync freshness, and active user targets.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

export interface ExecutedToolResult {
  ok: boolean;
  query: QueryName | null;
  summary: string;
  serializedContent: string;
  freshness: QueryFreshnessMetadata | null;
  windowRange: TimeRange | null;
  from: string | null;
  to: string | null;
}

function asOptionalDateBound(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asOptionalLimit(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return Math.min(Math.max(1, Math.floor(raw)), 100);
}

function compactEnvelopePayload(envelope: QueryEnvelope<unknown>): string {
  const json = JSON.stringify(envelope);
  if (json.length <= MAX_SERIALIZED_TOOL_RESULT_CHARS) {
    return json;
  }
  // Fall back to Markdown summary if raw JSON exceeds local-model context budget
  const markdown = formatQueryResultMarkdown(envelope);
  if (markdown.length <= MAX_SERIALIZED_TOOL_RESULT_CHARS) {
    return markdown;
  }
  return `${markdown.slice(0, MAX_SERIALIZED_TOOL_RESULT_CHARS)}\n...(truncated)`;
}

export function isReadOnlyQueryTool(name: string): name is QueryName {
  return QUERY_NAMES.includes(name as QueryName);
}

export function executeReadOnlyQueryTool(
  db: Wb2Database,
  toolName: string,
  rawArgs: Record<string, unknown>,
  defaults: { range: TimeRange; units: UnitSystem; now: Date },
): ExecutedToolResult {
  if (!isReadOnlyQueryTool(toolName)) {
    return {
      ok: false,
      query: null,
      summary: `Unknown read-only query tool "${toolName}".`,
      serializedContent: JSON.stringify({
        error: `Tool "${toolName}" is not available. Valid tools: ${QUERY_NAMES.join(', ')}`,
      }),
      freshness: null,
      windowRange: null,
      from: null,
      to: null,
    };
  }

  const query = toolName as QueryName;
  const rawRange = rawArgs.range;
  const range: TimeRange =
    typeof rawRange === 'string' && TIME_RANGES.includes(rawRange as TimeRange)
      ? (rawRange as TimeRange)
      : defaults.range;
  const from = asOptionalDateBound(rawArgs.from);
  const to = asOptionalDateBound(rawArgs.to);
  const limit = asOptionalLimit(rawArgs.limit);
  const includeDuplicates =
    typeof rawArgs.includeDuplicates === 'boolean' ? rawArgs.includeDuplicates : false;
  const period: RollupPeriod | undefined =
    typeof rawArgs.period === 'string' && VALID_PERIODS.includes(rawArgs.period as RollupPeriod)
      ? (rawArgs.period as RollupPeriod)
      : undefined;
  const windowKey =
    typeof rawArgs.windowKey === 'string' &&
    VALID_MUSCLE_WINDOW_KEYS.includes(rawArgs.windowKey as MuscleWindowKey)
      ? (rawArgs.windowKey as MuscleWindowKey)
      : undefined;
  const baselineDays =
    typeof rawArgs.baselineDays === 'number' && Number.isFinite(rawArgs.baselineDays)
      ? clampLookbackDays(
          rawArgs.baselineDays,
          BASELINE_LOOKBACK_DAYS,
          BASELINE_LOOKBACK_MIN_DAYS,
          BASELINE_LOOKBACK_MAX_DAYS,
        )
      : undefined;
  const exercise =
    typeof rawArgs.exercise === 'string' && rawArgs.exercise.trim().length > 0
      ? rawArgs.exercise.trim().slice(0, 120)
      : undefined;

  let envelope: QueryEnvelope<unknown>;
  try {
    envelope = runNamedQuery(db, query, {
      range,
      from,
      to,
      units: defaults.units,
      limit,
      includeDuplicates,
      period,
      windowKey,
      baselineDays,
      exercise,
      now: defaults.now,
    });
  } catch (err) {
    if (err instanceof QueryWindowValidationError) {
      return {
        ok: false,
        query,
        summary: `${query} · invalid window`,
        serializedContent: JSON.stringify({ error: err.message }),
        freshness: null,
        windowRange: null,
        from: null,
        to: null,
      };
    }
    throw err;
  }

  const data = envelope.data as { window?: { range?: TimeRange; from?: string | null; to?: string } };
  const resolvedRange = data.window?.range ?? (query === 'status' ? null : range);
  const resolvedFrom = data.window?.from ?? from ?? null;
  const resolvedTo = data.window?.to ?? to ?? null;

  const summaryParts: string[] = [query];
  if (resolvedRange) summaryParts.push(resolvedRange);
  if (exercise && query === 'exercise-progress') summaryParts.push(`"${exercise}"`);
  if (envelope.freshness.partialSource) summaryParts.push('partial source');

  return {
    ok: true,
    query,
    summary: summaryParts.join(' · '),
    serializedContent: compactEnvelopePayload(envelope),
    freshness: envelope.freshness,
    windowRange: resolvedRange,
    from: resolvedFrom,
    to: resolvedTo,
  };
}
