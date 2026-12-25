import type { Hono } from 'hono';
import type { LlmProviderId } from '@wb2/core/types';
import {
  appendConversationMessage,
  clearAllConversations,
  ConversationValidationError,
  createConversation,
  deleteConversation,
  getConversation,
  getConversationContextWindow,
  listConversations,
  validateAppendMessageInput,
  validateCreateConversationInput,
} from '../conversations/store.js';
import {
  assertSafeLlmBaseUrl,
  AskStreamValidationError,
  clearSavedLlmApiKey,
  createLlmProvider,
  discoverOllamaModels,
  getPublicLlmSettings,
  isLanLlmUrlsAllowed,
  isValidByoProviderId,
  LlmSettingsValidationError,
  prepareAskWb2Turn,
  resolveActiveLlmRuntimeConfig,
  runPreparedAskWb2Turn,
  UnsafeLlmUrlError,
  updateLlmSettings,
  validateAskWb2StreamRequest,
  validateUpdateLlmSettingsInput,
} from '../llm/index.js';
import { readOptionalJsonObject } from '../shared/http-errors.js';
import type { AppRouteContext } from './context.js';

export function registerAskAndLlmRoutes(app: Hono, ctx: AppRouteContext): void {
  const { dbHandle, getNow, ...rest } = ctx;
  const options = rest;

  app.get('/api/conversations', (c) => {
    return c.json({ conversations: listConversations(dbHandle.db) });
  });

  app.post('/api/conversations', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }

    try {
      const validated = validateCreateConversationInput(bodyResult.data);
      const created = createConversation(dbHandle.db, validated, getNow());
      return c.json(created, 201);
    } catch (err) {
      if (err instanceof ConversationValidationError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.delete('/api/conversations', (c) => {
    return c.json(clearAllConversations(dbHandle.db));
  });

  app.get('/api/conversations/:id', (c) => {
    const id = c.req.param('id');
    const detail = getConversation(dbHandle.db, id);
    if (!detail) {
      return c.json({ error: `Conversation not found: ${id}` }, 404);
    }
    return c.json(detail);
  });

  app.get('/api/conversations/:id/context', (c) => {
    const id = c.req.param('id');
    const limitParam = c.req.query('limit');
    let limit = 10;
    if (limitParam !== undefined) {
      if (!/^\d+$/.test(limitParam)) {
        return c.json({ error: 'limit must be an integer between 1 and 50' }, 400);
      }
      const parsed = Number.parseInt(limitParam, 10);
      if (parsed < 1 || parsed > 50) {
        return c.json({ error: 'limit must be an integer between 1 and 50' }, 400);
      }
      limit = parsed;
    }

    const contextWindow = getConversationContextWindow(dbHandle.db, id, limit);
    if (!contextWindow) {
      return c.json({ error: `Conversation not found: ${id}` }, 404);
    }
    return c.json(contextWindow);
  });

  app.post('/api/conversations/:id/messages', async (c) => {
    const id = c.req.param('id');
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'Message payload must be a JSON object' }, 400);
    }

    try {
      const validated = validateAppendMessageInput(bodyResult.data);
      const created = appendConversationMessage(dbHandle.db, id, validated, getNow());
      return c.json(created, 201);
    } catch (err) {
      if (err instanceof ConversationValidationError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.delete('/api/conversations/:id', (c) => {
    const id = c.req.param('id');
    const deleted = deleteConversation(dbHandle.db, id);
    if (!deleted) {
      return c.json({ error: `Conversation not found: ${id}` }, 404);
    }
    return c.json({ deleted: true, id });
  });

  const llmConfigOpts = { env: options?.env, now: getNow };
  const validLlmProviders: readonly LlmProviderId[] = [
    'none',
    'ollama',
    'gemini',
    'anthropic',
    'openai',
    'openai-compatible',
  ];

  app.get('/api/llm/settings', (c) => {
    return c.json(getPublicLlmSettings(dbHandle.db, llmConfigOpts));
  });

  app.put('/api/llm/settings', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'LLM settings payload must be a JSON object' }, 400);
    }
    try {
      const allowLanHttp = isLanLlmUrlsAllowed(llmConfigOpts);
      const validated = validateUpdateLlmSettingsInput(bodyResult.data, { allowLanHttp });
      const updated = updateLlmSettings(dbHandle.db, validated, llmConfigOpts);
      return c.json(updated);
    } catch (err) {
      if (err instanceof LlmSettingsValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  app.delete('/api/llm/settings/api-key/:provider', (c) => {
    const provider = c.req.param('provider');
    if (!isValidByoProviderId(provider)) {
      return c.json(
        { error: 'provider must be one of: gemini, anthropic, openai, openai-compatible' },
        400,
      );
    }
    return c.json(clearSavedLlmApiKey(dbHandle.db, provider, llmConfigOpts));
  });

  app.get('/api/llm/ollama/models', async (c) => {
    const allowLanHttp = isLanLlmUrlsAllowed(llmConfigOpts);
    const current = getPublicLlmSettings(dbHandle.db, llmConfigOpts);
    const rawBaseUrl = c.req.query('baseUrl')?.trim() || current.ollama.baseUrl;
    try {
      assertSafeLlmBaseUrl(rawBaseUrl, { label: 'Ollama', allowLanHttp });
    } catch (err) {
      return c.json(
        { error: err instanceof UnsafeLlmUrlError ? err.message : 'Invalid Ollama base URL' },
        400,
      );
    }
    const result = await discoverOllamaModels(rawBaseUrl, {
      allowLanHttp,
      fetchFn: options?.fetchFn,
      signal: c.req.raw.signal,
    });
    return c.json(result);
  });

  app.post('/api/llm/test', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    let providerOverride: LlmProviderId | undefined;
    if (bodyResult.data?.provider !== undefined) {
      if (!validLlmProviders.includes(bodyResult.data.provider as LlmProviderId)) {
        return c.json(
          { error: `provider must be one of: ${validLlmProviders.join(', ')}` },
          400,
        );
      }
      providerOverride = bodyResult.data.provider as LlmProviderId;
    }

    const resolved = resolveActiveLlmRuntimeConfig(dbHandle.db, {
      ...llmConfigOpts,
      providerOverride,
    });
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    const factory = options?.llmProviderFactory ?? createLlmProvider;
    const provider = factory(resolved.config, {
      fetchFn: options?.fetchFn,
      now: getNow,
    });
    const testResult = await provider.testConnection(c.req.raw.signal);
    return c.json(testResult);
  });

  app.post('/api/ask/stream', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'Ask payload must be a JSON object' }, 400);
    }

    let prepared;
    try {
      const validated = validateAskWb2StreamRequest(bodyResult.data);
      prepared = prepareAskWb2Turn(dbHandle.db, validated, {
        ...llmConfigOpts,
        fetchFn: options?.fetchFn,
        llmProviderFactory: options?.llmProviderFactory,
      });
    } catch (err) {
      if (err instanceof AskStreamValidationError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }

    const encoder = new TextEncoder();
    const abortController = new AbortController();
    const onReqAbort = () => abortController.abort(c.req.raw.signal.reason);
    if (c.req.raw.signal.aborted) {
      onReqAbort();
    } else {
      c.req.raw.signal.addEventListener('abort', onReqAbort, { once: true });
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (event: { type: string } & Record<string, unknown>) => {
          if (abortController.signal.aborted) {
            return;
          }
          const frame = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
          try {
            controller.enqueue(encoder.encode(frame));
          } catch {
            // Client disconnected while streaming.
          }
        };

        try {
          await runPreparedAskWb2Turn(
            dbHandle.db,
            prepared,
            (ev) => emit(ev as unknown as { type: string } & Record<string, unknown>),
            { signal: abortController.signal, now: getNow },
          );
        } finally {
          c.req.raw.signal.removeEventListener('abort', onReqAbort);
          try {
            controller.close();
          } catch {
            // Stream already closed by client cancellation.
          }
        }
      },
      cancel() {
        abortController.abort(new DOMException('Client closed SSE stream', 'AbortError'));
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });
}
