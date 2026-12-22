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

const PINNED_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function normalizeGeminiModelPath(model: string): string {
  const cleaned = model.trim().replace(/^models\//, '');
  return encodeURIComponent(cleaned);
}

function mapMessagesForGemini(messages: readonly LlmChatMessage[]): {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }>;
} {
  const systemParts: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];

  const pushUserPart = (part: Record<string, unknown>) => {
    const prev = contents[contents.length - 1];
    if (prev && prev.role === 'user') {
      prev.parts.push(part);
    } else {
      contents.push({ role: 'user', parts: [part] });
    }
  };

  for (const msg of messages) {
    if (msg.role === 'system') {
      systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'user') {
      pushUserPart({ text: msg.content });
      continue;
    }
    if (msg.role === 'tool') {
      let parsedResponse: Record<string, unknown>;
      try {
        const raw = JSON.parse(msg.content);
        parsedResponse =
          raw && typeof raw === 'object' && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : { result: raw };
      } catch {
        parsedResponse = { result: msg.content };
      }
      pushUserPart({
        functionResponse: {
          name: msg.name,
          response: parsedResponse,
        },
      });
      continue;
    }
    if (msg.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content.trim().length > 0) {
        parts.push({ text: msg.content });
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          parts.push({
            functionCall: {
              name: tc.name,
              args: tc.args,
            },
          });
        }
      }
      if (parts.length > 0) {
        contents.push({ role: 'model', parts });
      }
    }
  }

  return {
    systemInstruction:
      systemParts.length > 0 ? { parts: [{ text: systemParts.join('\n\n') }] } : undefined,
    contents,
  };
}

function mapToolsForGemini(tools: readonly LlmToolDefinition[]): Array<Record<string, unknown>> {
  return [
    {
      functionDeclarations: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      })),
    },
  ];
}

export function createGeminiProvider(
  config: ResolvedLlmRuntimeConfig,
  deps?: LlmProviderDeps,
): LlmProvider {
  const apiKey = config.apiKey ?? '';
  const secrets = [apiKey];
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_LLM_REQUEST_TIMEOUT_MS;
  const getNow = deps?.now ?? (() => new Date());

  return {
    id: 'gemini',
    model: config.model,
    async *streamChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
      const { signal, cleanup } = createTimedAbortSignal(timeoutMs, request.signal);
      try {
        const mapped = mapMessagesForGemini(request.messages);
        const body: Record<string, unknown> = {
          contents: mapped.contents,
        };
        if (mapped.systemInstruction) {
          body.systemInstruction = mapped.systemInstruction;
        }
        if (request.tools && request.tools.length > 0) {
          body.tools = mapToolsForGemini(request.tools);
        }
        if (request.temperature !== undefined) {
          body.generationConfig = { temperature: request.temperature };
        }

        const modelPath = normalizeGeminiModelPath(config.model);
        // Send API key strictly in x-goog-api-key header (never as ?key= query param)
        const response = await fetchFn(
          `${PINNED_GEMINI_BASE_URL}/models/${modelPath}:streamGenerateContent?alt=sse`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify(body),
            redirect: 'error',
            signal,
          },
        );

        if (!response.ok) {
          const rawBody = await response.text().catch(() => '');
          throw classifyProviderHttpError('gemini', response.status, rawBody, secrets);
        }

        let callSeq = 0;
        let finishReason: string | undefined;

        for await (const ev of readSseStream(response, signal)) {
          let payload: {
            candidates?: Array<{
              content?: {
                parts?: Array<{
                  text?: string;
                  functionCall?: { name?: string; args?: unknown };
                }>;
              };
              finishReason?: string;
            }>;
          };
          try {
            payload = JSON.parse(ev.data);
          } catch {
            continue;
          }

          const candidate = payload.candidates?.[0];
          if (!candidate) continue;

          const parts = candidate.content?.parts ?? [];
          for (const part of parts) {
            if (typeof part.text === 'string' && part.text.length > 0) {
              yield { type: 'text', text: part.text };
            }
            if (part.functionCall && typeof part.functionCall.name === 'string') {
              const name = part.functionCall.name.trim();
              if (!name) continue;
              yield {
                type: 'tool_call',
                call: {
                  id: `gemini-call-${++callSeq}`,
                  name,
                  args: safeParseToolArgs(part.functionCall.args),
                },
              };
            }
          }

          if (typeof candidate.finishReason === 'string') {
            finishReason = candidate.finishReason;
          }
        }

        yield { type: 'done', finishReason };
      } catch (err) {
        throw wrapFetchError('gemini', err, secrets, signal);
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
        const modelPath = normalizeGeminiModelPath(config.model);
        const res = await fetchFn(`${PINNED_GEMINI_BASE_URL}/models/${modelPath}`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-goog-api-key': apiKey,
          },
          redirect: 'error',
          signal,
        });
        const latencyMs = Math.max(0, getNow().getTime() - startedMs);
        if (!res.ok) {
          const rawBody = await res.text().catch(() => '');
          const classified = classifyProviderHttpError('gemini', res.status, rawBody, secrets);
          return {
            ok: false,
            provider: 'gemini',
            model: config.model,
            latencyMs,
            message: classified.userMessage,
          };
        }
        return {
          ok: true,
          provider: 'gemini',
          model: config.model,
          latencyMs,
          message: `Connected to Gemini (model: ${config.model}).`,
          toolsHint: 'supported',
        };
      } catch (err) {
        const latencyMs = Math.max(0, getNow().getTime() - startedMs);
        const wrapped = wrapFetchError('gemini', err, secrets, signal);
        return {
          ok: false,
          provider: 'gemini',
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
