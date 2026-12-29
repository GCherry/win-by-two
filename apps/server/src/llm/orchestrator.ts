import {
  compactConversationProvenance,
  CONVERSATION_CONTEXT_WINDOW_SIZE,
  TIME_RANGES,
} from '@wb2/core/domain';
import type {
  AskWb2StreamEvent,
  AskWb2StreamRequest,
  ConversationAnswerMode,
  ConversationMessageProvenance,
  ConversationSourceProvenance,
  DataSourceId,
  QueryFreshnessMetadata,
  QueryName,
  TimeRange,
} from '@wb2/core/types';
import {
  appendConversationMessage,
  ConversationValidationError,
  createConversation,
  getConversation,
  getConversationContextWindow,
} from '../conversations/store.js';
import type { Wb2Database } from '../db/client.js';
import {
  buildQueryFreshnessFromContext,
  createQueryExecutionContext,
  type QueryExecutionContext,
} from '../query/index.js';
import { resolveActiveLlmRuntimeConfig, type LlmConfigOptions } from './config.js';
import { buildAskWb2SystemPrompt } from './prompt.js';
import { createLlmProvider } from './providers/index.js';
import { buildStructuredSnapshot } from './snapshot.js';
import { ASK_WB2_LLM_TOOLS, executeReadOnlyQueryTool, isReadOnlyQueryTool } from './tools.js';
import {
  LlmProviderError,
  redactSecrets,
  type LlmChatMessage,
  type LlmProvider,
  type LlmProviderDeps,
  type LlmToolCall,
  type ResolvedLlmRuntimeConfig,
} from './types.js';

const MAX_TOOL_ROUNDS = 4;
const MAX_TOOL_CALLS_TOTAL = 8;
const MAX_PROMPT_LENGTH = 8_000;

export class AskStreamValidationError extends Error {
  readonly status: 400 | 404 | 503;

  constructor(message: string, status: 400 | 404 | 503) {
    super(message);
    this.name = 'AskStreamValidationError';
    this.status = status;
  }
}

export function validateAskWb2StreamRequest(raw: unknown): AskWb2StreamRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AskStreamValidationError('Ask payload must be a JSON object', 400);
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.prompt !== 'string') {
    throw new AskStreamValidationError('prompt must be a string', 400);
  }
  const prompt = obj.prompt.trim();
  if (prompt.length === 0) {
    throw new AskStreamValidationError('prompt must not be empty', 400);
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new AskStreamValidationError(
      `prompt must be at most ${MAX_PROMPT_LENGTH} characters`,
      400,
    );
  }

  let conversationId: string | null | undefined;
  if (obj.conversationId !== undefined && obj.conversationId !== null) {
    if (typeof obj.conversationId !== 'string' || obj.conversationId.trim().length === 0) {
      throw new AskStreamValidationError('conversationId must be a non-empty string or null', 400);
    }
    conversationId = obj.conversationId.trim();
  } else {
    conversationId = obj.conversationId as null | undefined;
  }

  let range: TimeRange | undefined;
  if (obj.range !== undefined && obj.range !== null) {
    if (!TIME_RANGES.includes(obj.range as TimeRange)) {
      throw new AskStreamValidationError(
        `range must be one of: ${TIME_RANGES.join(', ')}`,
        400,
      );
    }
    range = obj.range as TimeRange;
  }

  return {
    ...(conversationId !== undefined ? { conversationId } : {}),
    prompt,
    ...(range !== undefined ? { range } : {}),
  };
}

function freshnessToProvenanceSources(
  freshness: QueryFreshnessMetadata,
): Partial<Record<DataSourceId, ConversationSourceProvenance>> {
  return {
    fitbod: {
      state: freshness.sources.fitbod.state,
      lastSyncedAt: freshness.sources.fitbod.lastSyncedAt,
      freshnessLabel: freshness.sources.fitbod.freshnessLabel,
    },
    'google-health': {
      state: freshness.sources['google-health'].state,
      lastSyncedAt: freshness.sources['google-health'].lastSyncedAt,
      freshnessLabel: freshness.sources['google-health'].freshnessLabel,
    },
  };
}

export interface RunAskWb2TurnDeps extends LlmConfigOptions, LlmProviderDeps {
  signal?: AbortSignal;
  llmProviderFactory?: (config: ResolvedLlmRuntimeConfig, deps: LlmProviderDeps) => LlmProvider;
}

export interface PreparedAskWb2Turn {
  config: ResolvedLlmRuntimeConfig;
  provider: LlmProvider;
  conversationId: string;
  userMessageId: string;
  activeRange: TimeRange;
  settings: QueryExecutionContext['settings'];
  initialFreshness: QueryFreshnessMetadata;
  queryContext: QueryExecutionContext;
  historyMessages: LlmChatMessage[];
  now: Date;
}

/**
 * Validates credentials, loads/creates the Conversation, and persists the user turn BEFORE opening SSE stream.
 */
export function prepareAskWb2Turn(
  db: Wb2Database,
  input: AskWb2StreamRequest,
  deps: RunAskWb2TurnDeps,
): PreparedAskWb2Turn {
  const resolved = resolveActiveLlmRuntimeConfig(db, deps);
  if (!resolved.ok) {
    throw new AskStreamValidationError(resolved.error, resolved.status);
  }

  if (input.conversationId) {
    const existing = getConversation(db, input.conversationId);
    if (!existing) {
      throw new AskStreamValidationError(`Conversation not found: ${input.conversationId}`, 404);
    }
  }

  const now = deps.now ? deps.now() : new Date();
  const queryContext = createQueryExecutionContext(db, { now });
  const settings = queryContext.settings;
  const activeRange = input.range ?? settings.timeRange;
  const initialFreshness = buildQueryFreshnessFromContext(queryContext, [
    'fitbod',
    'google-health',
  ]);

  let conversationId: string;
  let userMessageId: string;
  try {
    if (input.conversationId) {
      conversationId = input.conversationId;
      const appended = appendConversationMessage(
        db,
        conversationId,
        {
          role: 'user',
          content: input.prompt,
        },
        now,
      );
      userMessageId = appended.id;
    } else {
      const created = createConversation(
        db,
        {
          initialMessage: {
            role: 'user',
            content: input.prompt,
          },
        },
        now,
      );
      conversationId = created.id;
      userMessageId = created.messages[0]!.id;
    }
  } catch (err) {
    if (err instanceof ConversationValidationError) {
      throw new AskStreamValidationError(err.message, err.status);
    }
    throw err;
  }

  // Enforce the locked 10-message rolling context window
  const contextWindow = getConversationContextWindow(
    db,
    conversationId,
    CONVERSATION_CONTEXT_WINDOW_SIZE,
  );
  const historyMessages: LlmChatMessage[] = (contextWindow?.messages ?? []).map((msg) => ({
    role: msg.role,
    content: msg.content,
  }));

  const factory = deps.llmProviderFactory ?? createLlmProvider;
  const provider = factory(resolved.config, {
    fetchFn: deps.fetchFn,
    timeoutMs: deps.timeoutMs,
    now: deps.now,
  });

  return {
    config: resolved.config,
    provider,
    conversationId,
    userMessageId,
    activeRange,
    settings,
    initialFreshness,
    queryContext,
    historyMessages,
    now,
  };
}

export async function runPreparedAskWb2Turn(
  db: Wb2Database,
  prepared: PreparedAskWb2Turn,
  emit: (event: AskWb2StreamEvent) => Promise<void> | void,
  deps: { signal?: AbortSignal; now?: () => Date },
): Promise<void> {
  const { config, provider, conversationId, userMessageId, activeRange, settings } = prepared;
  const queriedSet = new Set<QueryName>();
  let latestFreshness = prepared.initialFreshness;
  let anyPartialSource = prepared.initialFreshness.partialSource;
  let windowRange: TimeRange = activeRange;
  let windowFrom: string | null = null;
  let windowTo: string | null = null;
  let mode: ConversationAnswerMode = 'tool-calling';
  let fallbackReason: string | null = null;
  let assistantText = '';
  let totalToolCalls = 0;

  await emit({
    type: 'start',
    conversationId,
    userMessageId,
    provider: config.provider,
    model: config.model,
    partialSource: prepared.initialFreshness.partialSource,
    warnings: prepared.initialFreshness.warnings,
  });

  const secrets = [config.apiKey];

  const runToolLoop = async (): Promise<void> => {
    const messages: LlmChatMessage[] = [
      {
        role: 'system',
        content: buildAskWb2SystemPrompt(settings, latestFreshness, { activeRange }),
      },
      ...prepared.historyMessages,
    ];

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      let roundText = '';
      const roundCalls: LlmToolCall[] = [];
      const allowMoreTools = totalToolCalls < MAX_TOOL_CALLS_TOTAL && round < MAX_TOOL_ROUNDS - 1;

      for await (const chunk of provider.streamChat({
        messages,
        tools: allowMoreTools ? [...ASK_WB2_LLM_TOOLS] : undefined,
        signal: deps.signal,
      })) {
        if (chunk.type === 'text') {
          roundText += chunk.text;
          assistantText += chunk.text;
          await emit({ type: 'delta', text: chunk.text });
        } else if (chunk.type === 'tool_call') {
          roundCalls.push(chunk.call);
        }
      }

      if (roundCalls.length === 0 || !allowMoreTools) {
        return;
      }

      const remainingBudget = Math.max(0, MAX_TOOL_CALLS_TOTAL - totalToolCalls);
      const callsToRun = roundCalls.slice(0, remainingBudget);
      messages.push({
        role: 'assistant',
        content: roundText,
        toolCalls: callsToRun,
      });

      for (const call of callsToRun) {
        totalToolCalls += 1;
        if (isReadOnlyQueryTool(call.name)) {
          await emit({
            type: 'tool_start',
            callId: call.id,
            tool: call.name,
            args: call.args,
          });
        }

        const result = executeReadOnlyQueryTool(db, call.name, call.args, {
          range: activeRange,
          units: settings.unitSystem,
          now: prepared.now,
          context: prepared.queryContext,
        });

        if (result.query) {
          queriedSet.add(result.query);
        }
        if (result.freshness) {
          latestFreshness = result.freshness;
          if (result.freshness.partialSource) {
            anyPartialSource = true;
          }
        }
        if (result.windowRange) {
          windowRange = result.windowRange;
        }
        if (result.from && !windowFrom) {
          windowFrom = result.from;
        }
        if (result.to && !windowTo) {
          windowTo = result.to;
        }

        if (result.query) {
          await emit({
            type: 'tool_result',
            callId: call.id,
            tool: result.query,
            ok: result.ok,
            summary: result.summary,
          });
        }

        messages.push({
          role: 'tool',
          toolCallId: call.id,
          name: call.name,
          content: result.serializedContent,
        });
      }
    }
  };

  const runSnapshotFallback = async (reason: string): Promise<void> => {
    mode = 'snapshot-fallback';
    fallbackReason = reason;
    await emit({
      type: 'fallback',
      mode: 'snapshot-fallback',
      reason,
    });

    const snapshot = buildStructuredSnapshot(db, {
      range: activeRange,
      units: settings.unitSystem,
      now: prepared.now,
      context: prepared.queryContext,
    });
    for (const q of snapshot.queries) {
      queriedSet.add(q);
    }
    latestFreshness = snapshot.freshness;
    if (snapshot.freshness.partialSource) {
      anyPartialSource = true;
    }
    windowRange = snapshot.windowRange;
    windowFrom = snapshot.from;
    windowTo = snapshot.to;

    const fallbackMessages: LlmChatMessage[] = [
      {
        role: 'system',
        content: buildAskWb2SystemPrompt(settings, snapshot.freshness, {
          activeRange,
          snapshotMarkdown: snapshot.markdown,
        }),
      },
      ...prepared.historyMessages,
    ];

    for await (const chunk of provider.streamChat({
      messages: fallbackMessages,
      signal: deps.signal,
    })) {
      if (chunk.type === 'text') {
        assistantText += chunk.text;
        await emit({ type: 'delta', text: chunk.text });
      }
    }
  };

  try {
    try {
      await runToolLoop();
    } catch (err) {
      // Automatic snapshot fallback for Ollama models that do not support tool calling
      if (
        config.provider === 'ollama' &&
        err instanceof LlmProviderError &&
        err.code === 'tools_unsupported' &&
        assistantText.trim().length === 0
      ) {
        await runSnapshotFallback(
          `Model "${config.model}" does not support tool calling; used a structured ${activeRange} read-only snapshot.`,
        );
      } else {
        throw err;
      }
    }

    const rawFinalContent =
      assistantText.trim() ||
      'No response text was generated by the model. Please verify your model selection and try again.';
    const finalContent = rawFinalContent.slice(0, 20_000);

    const provenance: ConversationMessageProvenance | null = compactConversationProvenance({
      queries: [...queriedSet],
      windowRange,
      from: windowFrom,
      to: windowTo,
      sources: freshnessToProvenanceSources(latestFreshness),
      partialSource: anyPartialSource,
      provider: config.provider,
      model: config.model,
      mode,
      fallbackReason,
    });

    const saved = appendConversationMessage(
      db,
      conversationId,
      {
        role: 'assistant',
        content: finalContent,
        metadata: provenance,
      },
      deps.now ? deps.now() : new Date(),
    );

    await emit({
      type: 'done',
      conversationId,
      message: saved,
    });
  } catch (err) {
    const code = err instanceof LlmProviderError ? err.code : 'upstream_error';
    const message =
      err instanceof LlmProviderError
        ? err.userMessage
        : redactSecrets(err instanceof Error ? err.message : 'LLM request failed', secrets);
    await emit({
      type: 'error',
      code,
      message,
    });
  }
}
