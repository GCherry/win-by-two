import { describe, expect, it, vi } from 'vitest';
import { createLlmProvider, LlmProviderError, redactSecrets } from '../llm/index.js';
import type { LlmStreamChunk } from '../llm/types.js';

function streamFromChunks(chunks: string[], contentType = 'text/event-stream'): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': contentType } });
}

async function collectChunks(iter: AsyncIterable<LlmStreamChunk>): Promise<LlmStreamChunk[]> {
  const out: LlmStreamChunk[] = [];
  for await (const chunk of iter) {
    out.push(chunk);
  }
  return out;
}

describe('Zero-dependency native fetch LLM provider adapters', () => {
  it('Ollama streams NDJSON text + tool_calls and classifies 400 tools_unsupported', async () => {
    const fetchOk = vi.fn(async () =>
      streamFromChunks(
        [
          '{"message":{"role":"assistant","content":"Checking "},"done":false}\n',
          '{"message":{"role":"assistant","tool_calls":[{"function":{"name":"recovery","arguments":{"range":"7D"}}}]},"done":true}\n',
        ],
        'application/x-ndjson',
      ),
    );
    const ollama = createLlmProvider(
      { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen2.5:7b', allowLanHttp: false },
      { fetchFn: fetchOk },
    );
    const chunks = await collectChunks(
      ollama.streamChat({ messages: [{ role: 'user', content: 'How is my recovery?' }] }),
    );
    expect(chunks).toEqual([
      { type: 'text', text: 'Checking ' },
      { type: 'tool_call', call: { id: 'ollama-call-1', name: 'recovery', args: { range: '7D' } } },
      { type: 'done', finishReason: undefined },
    ]);

    const fetchUnsupported = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'registry.ollama.ai/library/llama3 does not support tools' }), {
          status: 400,
        }),
    );
    const nonToolOllama = createLlmProvider(
      { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'llama3', allowLanHttp: false },
      { fetchFn: fetchUnsupported },
    );
    await expect(
      collectChunks(nonToolOllama.streamChat({ messages: [{ role: 'user', content: 'hi' }] })),
    ).rejects.toMatchObject({ code: 'tools_unsupported' });
  });

  it('OpenAI and OpenAI-compatible reassemble delta.tool_calls across SSE chunks and redact keys', async () => {
    const secret = 'sk-openai-super-secret-1234';
    let capturedAuth = '';
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
      return streamFromChunks([
        'data: {"choices":[{"delta":{"content":"Look"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"exercise-"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"progress","arguments":"{\\"exercise\\":\\"be"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"nch\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    });

    const provider = createLlmProvider(
      { provider: 'openai-compatible', baseUrl: 'https://compat.example/v1', model: 'my-model', apiKey: secret, allowLanHttp: false },
      { fetchFn },
    );
    const chunks = await collectChunks(
      provider.streamChat({ messages: [{ role: 'user', content: 'bench progress?' }] }),
    );
    expect(capturedAuth).toBe(`Bearer ${secret}`);
    expect(chunks).toEqual([
      { type: 'text', text: 'Look' },
      { type: 'tool_call', call: { id: 'call_1', name: 'exercise-progress', args: { exercise: 'bench' } } },
      { type: 'done', finishReason: 'tool_calls' },
    ]);

    const fetch401 = vi.fn(async () => new Response(`Invalid key ${secret}`, { status: 401 }));
    const failProvider = createLlmProvider(
      { provider: 'openai', model: 'gpt-4o-mini', apiKey: secret, allowLanHttp: false },
      { fetchFn: fetch401 },
    );
    try {
      await collectChunks(failProvider.streamChat({ messages: [{ role: 'user', content: 'hi' }] }));
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(LlmProviderError);
      const llmErr = err as LlmProviderError;
      expect(llmErr.code).toBe('auth_error');
      expect(llmErr.message).not.toContain(secret);
      expect(llmErr.userMessage).not.toContain(secret);
    }
  });

  it('Anthropic merges multiple tool_result messages into one role=user turn and parses tool_use SSE', async () => {
    let sentBody: { system?: string; messages?: Array<{ role: string; content: unknown[] }> } = {};
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body ?? '{}'));
      return streamFromChunks([
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Checking data..."}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu_1","name":"recent-training","input":{}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"range\\":\\"7D\\"}"}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
      ]);
    });

    const provider = createLlmProvider(
      { provider: 'anthropic', model: 'claude-sonnet-4-20250514', apiKey: 'sk-ant-test-key-0000', allowLanHttp: false },
      { fetchFn },
    );
    const chunks = await collectChunks(
      provider.streamChat({
        messages: [
          { role: 'system', content: 'Be grounded.' },
          { role: 'user', content: 'Summarize my week' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              { id: 'c1', name: 'recent-training', args: {} },
              { id: 'c2', name: 'recovery', args: {} },
            ],
          },
          { role: 'tool', toolCallId: 'c1', name: 'recent-training', content: '{"ok":true}' },
          { role: 'tool', toolCallId: 'c2', name: 'recovery', content: '{"ok":true}' },
        ],
      }),
    );

    expect(sentBody.system).toBe('Be grounded.');
    // Both tool_result blocks MUST be merged into a single user message
    const lastMsg = sentBody.messages?.at(-1);
    expect(lastMsg?.role).toBe('user');
    expect(lastMsg?.content).toHaveLength(2);
    expect(chunks).toEqual([
      { type: 'text', text: 'Checking data...' },
      { type: 'tool_call', call: { id: 'tu_1', name: 'recent-training', args: { range: '7D' } } },
      { type: 'done', finishReason: 'tool_use' },
    ]);
  });

  it('Gemini sends x-goog-api-key header exclusively (never ?key=) and parses functionCall SSE', async () => {
    const secret = 'AIzaSyFakeGeminiSecretKey123456';
    let capturedUrl = '';
    let capturedHeader = '';
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeader = String((init?.headers as Record<string, string>)?.['x-goog-api-key'] ?? '');
      return streamFromChunks([
        'data: {"candidates":[{"content":{"parts":[{"text":"On it. "},{"functionCall":{"name":"muscle-balance","args":{"range":"30D"}}}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":"Done."}]},"finishReason":"STOP"}]}\n\n',
      ]);
    });

    const provider = createLlmProvider(
      { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: secret, allowLanHttp: false },
      { fetchFn },
    );
    const chunks = await collectChunks(
      provider.streamChat({ messages: [{ role: 'user', content: 'Which muscles are neglected?' }] }),
    );
    expect(capturedUrl).not.toContain('key=');
    expect(capturedUrl).toContain('alt=sse');
    expect(capturedHeader).toBe(secret);
    expect(chunks).toEqual([
      { type: 'text', text: 'On it. ' },
      { type: 'tool_call', call: { id: 'gemini-call-1', name: 'muscle-balance', args: { range: '30D' } } },
      { type: 'text', text: 'Done.' },
      { type: 'done', finishReason: 'STOP' },
    ]);
    expect(redactSecrets(`leak ${secret} Bearer my-token`, [secret])).not.toContain(secret);
  });

  it('passes redirect: "error" and classifies timeout + upstream abort as aborted', async () => {
    const seenRedirects: Array<RequestRedirect | undefined> = [];
    const fetchCheckRedirect = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seenRedirects.push(init?.redirect);
      return streamFromChunks(['{"message":{"content":"ok"},"done":true}\n'], 'application/x-ndjson');
    });
    const ollama = createLlmProvider(
      { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen2.5:7b', allowLanHttp: false },
      { fetchFn: fetchCheckRedirect },
    );
    await collectChunks(ollama.streamChat({ messages: [{ role: 'user', content: 'hi' }] }));
    expect(seenRedirects).toEqual(['error']);

    const fetchHang = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('aborted'));
          });
        }),
    );

    const timedOutProvider = createLlmProvider(
      { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen2.5:7b', allowLanHttp: false },
      { fetchFn: fetchHang, timeoutMs: 20 },
    );
    await expect(
      collectChunks(timedOutProvider.streamChat({ messages: [{ role: 'user', content: 'hi' }] })),
    ).rejects.toMatchObject({ code: 'aborted' });

    const upstream = new AbortController();
    const abortedProvider = createLlmProvider(
      { provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-test-abort-key', allowLanHttp: false },
      { fetchFn: fetchHang },
    );
    const pending = collectChunks(
      abortedProvider.streamChat({
        messages: [{ role: 'user', content: 'hi' }],
        signal: upstream.signal,
      }),
    );
    upstream.abort(new Error('Client disconnected'));
    await expect(pending).rejects.toMatchObject({ code: 'aborted' });
  });
});
