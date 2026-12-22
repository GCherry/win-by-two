import { parseSseChunk, type ParsedSseEvent } from '@wb2/core/domain';
import type { LlmProviderId } from '@wb2/core/types';
import { LlmProviderError, redactSecrets } from './types.js';

export const DEFAULT_LLM_REQUEST_TIMEOUT_MS = 90_000;
export const DEFAULT_LLM_TEST_TIMEOUT_MS = 10_000;

export function createTimedAbortSignal(
  timeoutMs: number,
  upstream?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'AbortError'));
  }, timeoutMs);

  const onUpstreamAbort = () => {
    controller.abort(upstream?.reason ?? new DOMException('Request aborted', 'AbortError'));
  };

  if (upstream) {
    if (upstream.aborted) {
      onUpstreamAbort();
    } else {
      upstream.addEventListener('abort', onUpstreamAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (upstream) {
        upstream.removeEventListener('abort', onUpstreamAbort);
      }
    },
  };
}

export function safeParseToolArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Return empty args object when model emitted malformed JSON tool arguments.
    }
  }
  return {};
}

export function isOllamaToolsUnsupportedBody(rawBody: string): boolean {
  const lower = rawBody.toLowerCase();
  return (
    lower.includes('does not support tools') ||
    lower.includes('does not support tool') ||
    lower.includes('tools are not supported') ||
    lower.includes('tool calling is not supported')
  );
}

export function classifyProviderHttpError(
  provider: LlmProviderId,
  status: number,
  rawBody: string,
  secrets: readonly (string | undefined | null)[] = [],
): LlmProviderError {
  const safeDiag = redactSecrets(rawBody.slice(0, 400), secrets);

  if (provider === 'ollama' && status === 400 && isOllamaToolsUnsupportedBody(rawBody)) {
    return new LlmProviderError({
      code: 'tools_unsupported',
      provider,
      status,
      message: `Ollama model does not support tools (${status}): ${safeDiag}`,
      userMessage: 'Selected Ollama model does not support tool calling.',
    });
  }

  if (status === 401 || status === 403) {
    return new LlmProviderError({
      code: 'auth_error',
      provider,
      status,
      message: `${provider} rejected credentials (${status}): ${safeDiag}`,
      userMessage: `${provider} rejected the API key or denied access (HTTP ${status}). Check your key in Settings or .env.`,
    });
  }

  if (status === 429) {
    return new LlmProviderError({
      code: 'rate_limited',
      provider,
      status,
      message: `${provider} rate limited (${status}): ${safeDiag}`,
      userMessage: `${provider} rate limited the request (HTTP 429). Please try again shortly.`,
    });
  }

  return new LlmProviderError({
    code: 'upstream_error',
    provider,
    status,
    message: `${provider} returned HTTP ${status}: ${safeDiag}`,
    userMessage: `${provider} request failed (HTTP ${status}). Verify your model name and provider configuration.`,
  });
}

export function wrapFetchError(
  provider: LlmProviderId,
  err: unknown,
  secrets: readonly (string | undefined | null)[] = [],
  signal?: AbortSignal,
): LlmProviderError {
  if (err instanceof LlmProviderError) {
    return err;
  }
  const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
  const isAbort =
    Boolean(signal?.aborted) ||
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError');
  if (isAbort) {
    return new LlmProviderError({
      code: 'aborted',
      provider,
      message: `${provider} request aborted: ${msg}`,
      userMessage: 'Request cancelled or timed out.',
      cause: err,
    });
  }
  return new LlmProviderError({
    code: 'network_error',
    provider,
    message: `${provider} network error: ${msg}`,
    userMessage:
      provider === 'ollama'
        ? 'Could not reach local Ollama server. Verify Ollama is running and the Base URL is correct.'
        : `Could not connect to ${provider}. Check your network and Base URL.`,
    cause: err,
  });
}

export async function* readSseStream(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<ParsedSseEvent> {
  if (!response.body) {
    const raw = await response.text();
    const parsed = parseSseChunk(`${raw}\n\n`, '');
    for (const ev of parsed.events) {
      yield ev;
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value && value.byteLength > 0) {
        const text = decoder.decode(value, { stream: true });
        const parsed = parseSseChunk(text, buffer);
        buffer = parsed.buffer;
        for (const ev of parsed.events) {
          yield ev;
        }
      }
    }
    const tail = decoder.decode(new Uint8Array(0), { stream: false });
    const flushed = parseSseChunk(`${tail}\n\n`, buffer);
    for (const ev of flushed.events) {
      yield ev;
    }
  } finally {
    if (signal?.aborted) {
      await reader.cancel().catch(() => undefined);
    }
  }
}

export async function* readNdjsonStream(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  const emitLine = (line: string): Record<string, unknown> | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore malformed trailing NDJSON chunks.
    }
    return null;
  };

  if (!response.body) {
    const raw = await response.text();
    for (const line of raw.split(/\r?\n/)) {
      const obj = emitLine(line);
      if (obj) yield obj;
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const obj = emitLine(line);
          if (obj) yield obj;
        }
      }
    }
    buffer += decoder.decode(new Uint8Array(0), { stream: false });
    const tail = emitLine(buffer);
    if (tail) yield tail;
  } finally {
    if (signal?.aborted) {
      await reader.cancel().catch(() => undefined);
    }
  }
}
