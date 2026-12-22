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

const PINNED_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 2048;

function mapMessagesForAnthropic(messages: readonly LlmChatMessage[]): {
  system?: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string | Array<Record<string, unknown>> }>;
} {
  const systemParts: string[] = [];
  const out: Array<{
    role: 'user' | 'assistant';
    content: string | Array<Record<string, unknown>>;
  }> = [];

  const pushUserBlock = (block: Record<string, unknown>) => {
    const prev = out[out.length - 1];
    // Merge consecutive user/tool_result blocks into one role='user' message per Anthropic API contract
    if (prev && prev.role === 'user') {
      if (typeof prev.content === 'string') {
        prev.content = [{ type: 'text', text: prev.content }, block];
      } else {
        prev.content.push(block);
      }
    } else {
      out.push({ role: 'user', content: [block] });
    }
  };

  for (const msg of messages) {
    if (msg.role === 'system') {
      systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      pushUserBlock({ type: 'text', text: msg.content });
      continue;
    }
    if (msg.role === 'tool') {
      pushUserBlock({
        type: 'tool_result',
        tool_use_id: msg.toolCallId,
        content: msg.content,
      });
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content.trim().length > 0) {
        blocks.push({ type: 'text', text: msg.content });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.args,
          });
        }
      }
      if (blocks.length > 0) {
        out.push({ role: 'assistant', content: blocks });
      }
    }
  }

  return {
    system: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
    messages: out,
  };
}

function mapToolsForAnthropic(tools: readonly LlmToolDefinition[]): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
}

export function createAnthropicProvider(
  config: ResolvedLlmRuntimeConfig,
  deps?: LlmProviderDeps,
): LlmProvider {
  const apiKey = config.apiKey ?? '';
  const secrets = [apiKey];
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  const getNow = deps?.now ?? (() => new Date());

  return {
    id: 'anthropic',
    model: config.model,
    async *streamChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
      const { signal, cleanup } = createTimedAbortSignal(timeoutMs, request.signal);
      try {
        const mapped = mapMessagesForAnthropic(request.messages);
        const body: Record<string, unknown> = {
          model: config.model,
          max_tokens: DEFAULT_MAX_TOKENS,
          stream: true,
          messages: mapped.messages,
        };
        if (mapped.system) {
          body.system = mapped.system;
        }
        if (request.tools && request.tools.length > 0) {
          body.tools = mapToolsForAnthropic(request.tools);
        }
        if (request.temperature !== undefined) {
          body.temperature = request.temperature;
        }

        const response = await fetchFn(`${PINNED_ANTHROPIC_BASE_URL}/v1/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'x-api-key': apiKey,
            'anthropic-version': ANTHROPIC_VERSION,
          },
          body: JSON.stringify(body),
          redirect: 'error',
          signal,
        });

        if (!response.ok) {
          const rawBody = await response.text().catch(() => '');
          throw classifyProviderHttpError('anthropic', response.status, rawBody, secrets);
        }

        const pendingToolUses = new Map<number, { id: string; name: string; inputJson: string }>();
        let finishReason: string | undefined;

        for await (const ev of readSseStream(response, signal)) {
          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(ev.data) as Record<string, unknown>;
          } catch {
            continue;
          }

          const type = typeof payload.type === 'string' ? payload.type : ev.event;
          if (type === 'error') {
            throw classifyProviderHttpError('anthropic', 502, ev.data, secrets);
          }

          if (type === 'content_block_start') {
            const idx = typeof payload.index === 'number' ? payload.index : 0;
            const block = payload.content_block as
              | { type?: string; id?: string; name?: string; input?: unknown }
              | undefined;
            if (block?.type === 'tool_use' && block.name) {
              pendingToolUses.set(idx, {
                id: block.id ?? `anthropic-call-${idx + 1}`,
                name: block.name,
                inputJson:
                  block.input && typeof block.input === 'object' && Object.keys(block.input).length > 0
                    ? JSON.stringify(block.input)
                    : '',
              });
            }
          } else if (type === 'content_block_delta') {
            const idx = typeof payload.index === 'number' ? payload.index : 0;
            const delta = payload.delta as
              | { type?: string; text?: string; partial_json?: string }
              | undefined;
            if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
              yield { type: 'text', text: delta.text };
            } else if (
              delta?.type === 'input_json_delta' &&
              typeof delta.partial_json === 'string'
            ) {
              const existing = pendingToolUses.get(idx);
              if (existing) {
                existing.inputJson += delta.partial_json;
              }
            }
          } else if (type === 'content_block_stop') {
            const idx = typeof payload.index === 'number' ? payload.index : 0;
            const completed = pendingToolUses.get(idx);
            if (completed) {
              pendingToolUses.delete(idx);
              yield {
                type: 'tool_call',
                call: {
                  id: completed.id,
                  name: completed.name,
                  args: safeParseToolArgs(completed.inputJson),
                },
              };
            }
          } else if (type === 'message_delta') {
            const delta = payload.delta as { stop_reason?: string } | undefined;
            if (delta?.stop_reason) {
              finishReason = delta.stop_reason;
            }
          }
        }

        // Flush any tool blocks if stream closed without content_block_stop
        for (const [, pending] of [...pendingToolUses.entries()].sort((a, b) => a[0] - b[0])) {
          yield {
            type: 'tool_call',
            call: {
              id: pending.id,
              name: pending.name,
              args: safeParseToolArgs(pending.inputJson),
            },
          };
        }

        yield { type: 'done', finishReason };
      } catch (err) {
        throw wrapFetchError('anthropic', err, secrets, signal);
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
        const res = await fetchFn(`${PINNED_ANTHROPIC_BASE_URL}/v1/models`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': ANTHROPIC_VERSION,
          },
          redirect: 'error',
          signal,
        });
        const latencyMs = Math.max(0, getNow().getTime() - startedMs);
        if (!res.ok) {
          const rawBody = await res.text().catch(() => '');
          const classified = classifyProviderHttpError('anthropic', res.status, rawBody, secrets);
          return {
            ok: false,
            provider: 'anthropic',
            model: config.model,
            latencyMs,
            message: classified.userMessage,
          };
        }
        return {
          ok: true,
          provider: 'anthropic',
          model: config.model,
          latencyMs,
          message: `Connected to Anthropic (model: ${config.model}).`,
          toolsHint: 'supported',
        };
      } catch (err) {
        const latencyMs = Math.max(0, getNow().getTime() - startedMs);
        const wrapped = wrapFetchError('anthropic', err, secrets, signal);
        return {
          ok: false,
          provider: 'anthropic',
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
