import type {
  LlmConnectionTestResponse,
  OllamaModelInfo,
  OllamaModelsResponse,
} from '@wb2/core/types';
import {
  classifyProviderHttpError,
  createTimedAbortSignal,
  DEFAULT_LLM_REQUEST_TIMEOUT_MS,
  DEFAULT_LLM_TEST_TIMEOUT_MS,
  readNdjsonStream,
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

function mapMessagesForOllama(messages: readonly LlmChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((msg) => {
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: msg.content,
        tool_calls: msg.toolCalls.map((tc) => ({
          function: {
            name: tc.name,
            arguments: tc.args,
          },
        })),
      };
    }
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        tool_name: msg.name,
        content: msg.content,
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });
}

function mapToolsForOllama(tools: readonly LlmToolDefinition[]): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export async function discoverOllamaModels(
  rawBaseUrl: string,
  options?: {
    allowLanHttp?: boolean;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<OllamaModelsResponse> {
  const safeBaseUrl = assertSafeLlmBaseUrl(rawBaseUrl, {
    label: 'Ollama',
    allowLanHttp: options?.allowLanHttp,
  });
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const { signal, cleanup } = createTimedAbortSignal(
    options?.timeoutMs ?? DEFAULT_LLM_TEST_TIMEOUT_MS,
    options?.signal,
  );
  try {
    const res = await fetchFn(`${safeBaseUrl}/api/tags`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal,
    });
    if (!res.ok) {
      return {
        baseUrl: safeBaseUrl,
        reachable: false,
        models: [],
        error: `Ollama returned HTTP ${res.status} from /api/tags.`,
      };
    }
    const payload = (await res.json()) as {
      models?: Array<{
        name?: unknown;
        model?: unknown;
        size?: unknown;
        modified_at?: unknown;
        details?: { parameter_size?: unknown; family?: unknown };
      }>;
    };
    const rawList = Array.isArray(payload?.models) ? payload.models : [];
    const models: OllamaModelInfo[] = [];
    for (const item of rawList) {
      const name =
        typeof item?.name === 'string' && item.name.trim()
          ? item.name.trim()
          : typeof item?.model === 'string' && item.model.trim()
            ? item.model.trim()
            : null;
      if (!name) continue;
      models.push({
        name,
        ...(typeof item.size === 'number' && Number.isFinite(item.size)
          ? { sizeBytes: item.size }
          : {}),
        ...(typeof item.modified_at === 'string' ? { modifiedAt: item.modified_at } : {}),
        ...(typeof item.details?.parameter_size === 'string'
          ? { parameterSize: item.details.parameter_size }
          : {}),
        ...(typeof item.details?.family === 'string' ? { family: item.details.family } : {}),
      });
    }
    models.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return {
      baseUrl: safeBaseUrl,
      reachable: true,
      models,
      error: null,
    };
  } catch {
    return {
      baseUrl: safeBaseUrl,
      reachable: false,
      models: [],
      error: `Could not reach Ollama at ${safeBaseUrl}. Ensure Ollama is running.`,
    };
  } finally {
    cleanup();
  }
}

export function createOllamaProvider(
  config: ResolvedLlmRuntimeConfig,
  deps?: LlmProviderDeps,
): LlmProvider {
  const baseUrl = assertSafeLlmBaseUrl(config.baseUrl ?? 'http://localhost:11434', {
    label: 'Ollama',
    allowLanHttp: config.allowLanHttp,
  });
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  const getNow = deps?.now ?? (() => new Date());

  return {
    id: 'ollama',
    model: config.model,
    async *streamChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
      const { signal, cleanup } = createTimedAbortSignal(timeoutMs, request.signal);
      try {
        const body: Record<string, unknown> = {
          model: config.model,
          stream: true,
          messages: mapMessagesForOllama(request.messages),
        };
        if (request.tools && request.tools.length > 0) {
          body.tools = mapToolsForOllama(request.tools);
        }
        if (request.temperature !== undefined) {
          body.options = { temperature: request.temperature };
        }

        const response = await fetchFn(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/x-ndjson, application/json',
          },
          body: JSON.stringify(body),
          redirect: 'error',
          signal,
        });

        if (!response.ok) {
          const rawBody = await response.text().catch(() => '');
          throw classifyProviderHttpError('ollama', response.status, rawBody);
        }

        let callSeq = 0;
        for await (const frame of readNdjsonStream(response, signal)) {
          if (typeof frame.error === 'string' && frame.error.trim().length > 0) {
            throw classifyProviderHttpError('ollama', 400, frame.error);
          }

          const message = frame.message as
            | {
                content?: unknown;
                tool_calls?: Array<{
                  id?: unknown;
                  function?: { name?: unknown; arguments?: unknown };
                }>;
              }
            | undefined;

          if (message && typeof message.content === 'string' && message.content.length > 0) {
            yield { type: 'text', text: message.content };
          }

          if (message && Array.isArray(message.tool_calls)) {
            for (const tc of message.tool_calls) {
              const name = typeof tc?.function?.name === 'string' ? tc.function.name.trim() : '';
              if (!name) continue;
              const id =
                typeof tc.id === 'string' && tc.id.trim().length > 0
                  ? tc.id.trim()
                  : `ollama-call-${++callSeq}`;
              yield {
                type: 'tool_call',
                call: {
                  id,
                  name,
                  args: safeParseToolArgs(tc.function?.arguments),
                },
              };
            }
          }

          if (frame.done === true) {
            yield {
              type: 'done',
              finishReason:
                typeof frame.done_reason === 'string' ? frame.done_reason : undefined,
            };
          }
        }
      } catch (err) {
        throw wrapFetchError('ollama', err, [], signal);
      } finally {
        cleanup();
      }
    },

    async testConnection(upstreamSignal?: AbortSignal): Promise<LlmConnectionTestResponse> {
      const startedMs = getNow().getTime();
      const discovery = await discoverOllamaModels(baseUrl, {
        allowLanHttp: config.allowLanHttp,
        fetchFn,
        timeoutMs: DEFAULT_LLM_TEST_TIMEOUT_MS,
        signal: upstreamSignal,
      });
      const latencyMs = Math.max(0, getNow().getTime() - startedMs);
      if (!discovery.reachable) {
        return {
          ok: false,
          provider: 'ollama',
          model: config.model,
          latencyMs,
          message: discovery.error ?? 'Ollama is unreachable.',
        };
      }
      const hasModel = discovery.models.some(
        (m) =>
          m.name === config.model ||
          (!config.model.includes(':') && m.name === `${config.model}:latest`),
      );
      if (!hasModel) {
        return {
          ok: false,
          provider: 'ollama',
          model: config.model,
          latencyMs,
          message: `Ollama is reachable, but model "${config.model}" is not installed locally.`,
          toolsHint: 'fallback-ready',
        };
      }
      return {
        ok: true,
        provider: 'ollama',
        model: config.model,
        latencyMs,
        message: `Connected to Ollama (${discovery.models.length} model(s) installed). Snapshot fallback is automatic if "${config.model}" lacks tool calling.`,
        toolsHint: 'fallback-ready',
      };
    },
  };
}
