import type { LlmConnectionTestResponse } from '@wb2/core/types';
import {
  classifyProviderHttpError,
  createTimedAbortSignal,
  DEFAULT_LLM_REQUEST_TIMEOUT_MS,
  DEFAULT_LLM_TEST_TIMEOUT_MS,
  readSseStream,
  safeParseToolArgs,
  wrapFetchError,
} from '../stream-utils.js';
import type {
  LlmChatMessage,
  LlmProvider,
  LlmProviderDeps,
  LlmStreamChunk,
  LlmStreamRequest,
  LlmToolDefinition,
  ResolvedLlmRuntimeConfig,
} from '../types.js';
import { assertSafeLlmBaseUrl } from '../url-safety.js';

const PINNED_OPENAI_BASE_URL = 'https://api.openai.com/v1';

function mapMessagesForOpenAi(messages: readonly LlmChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((msg) => {
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args),
          },
        })),
      };
    }
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content,
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });
}

function mapToolsForOpenAi(tools: readonly LlmToolDefinition[]): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export function createOpenAiProvider(
  config: ResolvedLlmRuntimeConfig,
  deps?: LlmProviderDeps,
): LlmProvider {
  const providerId = config.provider === 'openai-compatible' ? 'openai-compatible' : 'openai';
  const baseUrl =
    providerId === 'openai'
      ? PINNED_OPENAI_BASE_URL
      : assertSafeLlmBaseUrl(config.baseUrl ?? '', {
          label: 'OpenAI-compatible',
          allowLanHttp: config.allowLanHttp,
        });
  const apiKey = config.apiKey ?? '';
  const secrets = [apiKey];
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  const getNow = deps?.now ?? (() => new Date());

  return {
    id: providerId,
    model: config.model,
    async *streamChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
      const { signal, cleanup } = createTimedAbortSignal(timeoutMs, request.signal);
      try {
        const body: Record<string, unknown> = {
          model: config.model,
          stream: true,
          messages: mapMessagesForOpenAi(request.messages),
        };
        if (request.tools && request.tools.length > 0) {
          body.tools = mapToolsForOpenAi(request.tools);
          body.tool_choice = 'auto';
        }
        if (request.temperature !== undefined) {
          body.temperature = request.temperature;
        }

        const response = await fetchFn(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
          redirect: 'error',
          signal,
        });

        if (!response.ok) {
          const rawBody = await response.text().catch(() => '');
          throw classifyProviderHttpError(providerId, response.status, rawBody, secrets);
        }

        const pendingToolCalls = new Map<number, { id: string; name: string; argsJson: string }>();
        let finishReason: string | undefined;

        for await (const ev of readSseStream(response, signal)) {
          if (ev.data === '[DONE]') {
            break;
          }
          let parsed: {
            choices?: Array<{
              delta?: {
                content?: unknown;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
              finish_reason?: string | null;
            }>;
          };
          try {
            parsed = JSON.parse(ev.data);
          } catch {
            continue;
          }

          const choice = parsed.choices?.[0];
          if (!choice) continue;

          if (typeof choice.delta?.content === 'string' && choice.delta.content.length > 0) {
            yield { type: 'text', text: choice.delta.content };
          }

          if (Array.isArray(choice.delta?.tool_calls)) {
            for (const tc of choice.delta.tool_calls) {
              const index = typeof tc.index === 'number' ? tc.index : 0;
              const existing = pendingToolCalls.get(index) ?? {
                id: tc.id ?? `openai-call-${index + 1}`,
                name: '',
                argsJson: '',
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) existing.argsJson += tc.function.arguments;
              pendingToolCalls.set(index, existing);
            }
          }

          if (typeof choice.finish_reason === 'string') {
            finishReason = choice.finish_reason;
          }
        }

        const orderedIndices = [...pendingToolCalls.keys()].sort((a, b) => a - b);
        for (const idx of orderedIndices) {
          const tc = pendingToolCalls.get(idx)!;
          if (!tc.name.trim()) continue;
          yield {
            type: 'tool_call',
            call: {
              id: tc.id,
              name: tc.name.trim(),
              args: safeParseToolArgs(tc.argsJson),
            },
          };
        }

        yield { type: 'done', finishReason };
      } catch (err) {
        throw wrapFetchError(providerId, err, secrets, signal);
      } finally {
        cleanup();
      }
    },

    async testConnection(upstreamSignal?: AbortSignal): Promise<LlmConnectionTestResponse> {
      const startedMs = getNow().getTime();
      const { signal, cleanup } = createTimedAbortSignal(
        DEFAULT_LLM_TEST_TIMEOUT_MS,
        upstreamSignal,
      );
      try {
        const res = await fetchFn(`${baseUrl}/models`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          redirect: 'error',
          signal,
        });
        const latencyMs = Math.max(0, getNow().getTime() - startedMs);
        if (!res.ok) {
          const rawBody = await res.text().catch(() => '');
          const classified = classifyProviderHttpError(providerId, res.status, rawBody, secrets);
          return {
            ok: false,
            provider: providerId,
            model: config.model,
            latencyMs,
            message: classified.userMessage,
          };
        }
        return {
          ok: true,
          provider: providerId,
          model: config.model,
          latencyMs,
          message: `Connected to ${providerId === 'openai' ? 'OpenAI' : 'OpenAI-compatible endpoint'} (model: ${config.model}).`,
          toolsHint: 'supported',
        };
      } catch (err) {
        const latencyMs = Math.max(0, getNow().getTime() - startedMs);
        const wrapped = wrapFetchError(providerId, err, secrets, signal);
        return {
          ok: false,
          provider: providerId,
          model: config.model,
          latencyMs,
          message: wrapped.userMessage,
        };
      } finally {
        cleanup();
      }
    },
  };
}
