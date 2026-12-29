import { TIME_RANGES } from '@wb2/core/domain';
import {
  formatQueryResultMarkdown,
  isQueryName,
  QUERY_NAMES,
  QueryParamValidationError,
  runNamedQuery,
  buildQueryToolDefinitions,
  type QueryExecutionContext,
} from '../query/index.js';
import type {
  QueryEnvelope,
  QueryFreshnessMetadata,
  QueryName,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { QueryWindowValidationError } from '../domain/window.js';
import type { LlmToolDefinition } from './types.js';

const MAX_SERIALIZED_TOOL_RESULT_CHARS = 12_000;

export const ASK_WB2_LLM_TOOLS: readonly LlmToolDefinition[] = buildQueryToolDefinitions();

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
  return isQueryName(name);
}

export function executeReadOnlyQueryTool(
  db: Wb2Database,
  toolName: string,
  rawArgs: Record<string, unknown>,
  defaults: {
    range: TimeRange;
    units: UnitSystem;
    now: Date;
    context?: QueryExecutionContext;
  },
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

  let envelope: QueryEnvelope<unknown>;
  try {
    envelope = runNamedQuery(db, toolName, rawArgs, {
      validationMode: 'lenient',
      labelStyle: 'param',
      defaults: {
        range: defaults.range,
        units: defaults.units,
        now: defaults.now,
      },
      context: defaults.context,
    });
  } catch (err) {
    if (err instanceof QueryWindowValidationError || err instanceof QueryParamValidationError) {
      return {
        ok: false,
        query: toolName,
        summary: `${toolName} · invalid window`,
        serializedContent: JSON.stringify({ error: err.message }),
        freshness: null,
        windowRange: null,
        from: null,
        to: null,
      };
    }
    throw err;
  }

  const data = envelope.data as {
    window?: { range?: TimeRange; from?: string | null; to?: string };
  };
  const paramRange =
    typeof envelope.params.range === 'string'
      ? (TIME_RANGES.find((r) => r === envelope.params.range) ?? null)
      : null;
  const resolvedRange =
    data.window?.range ?? paramRange ?? (toolName === 'status' ? null : defaults.range);
  const resolvedFrom =
    data.window?.from ?? (typeof envelope.params.from === 'string' ? envelope.params.from : null);
  const resolvedTo =
    data.window?.to ?? (typeof envelope.params.to === 'string' ? envelope.params.to : null);
  const resolvedExercise =
    typeof envelope.params.exercise === 'string' ? envelope.params.exercise : null;

  const summaryParts: string[] = [toolName];
  if (resolvedRange) summaryParts.push(resolvedRange);
  if (resolvedExercise && toolName === 'exercise-progress') {
    summaryParts.push(`"${resolvedExercise}"`);
  }
  if (envelope.freshness.partialSource) summaryParts.push('partial source');

  return {
    ok: true,
    query: toolName,
    summary: summaryParts.join(' · '),
    serializedContent: compactEnvelopePayload(envelope),
    freshness: envelope.freshness,
    windowRange: resolvedRange,
    from: resolvedFrom,
    to: resolvedTo,
  };
}
