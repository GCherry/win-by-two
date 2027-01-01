import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { createWb2Client, Wb2ApiError } from '../api/index.js';
import {
  createInitialAskStreamState,
  isAskStreamForConversation,
  reduceAskStreamEvent,
  reduceAskStreamFailure,
  reduceAskStreamStop,
  resolveActiveConversationId,
  type AskStreamState,
} from '../domain/index.js';
import { createAskWb2StreamController, wb2Keys, type Wb2AbortController } from '../hooks/index.js';
import type { AskWb2StreamEvent, ConversationMessage } from '../types/index.js';

const MOCK_ASSISTANT_MESSAGE: ConversationMessage = {
  id: 'msg-assistant-1',
  conversationId: 'conv-42',
  role: 'assistant',
  content: 'Bench press is up 10 lb.',
  metadata: null,
  createdAt: '2026-12-20T12:30:00.000Z',
};

function createSseResponse(events: AskWb2StreamEvent[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ev of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Ask WB2 portable stream reducer (@wb2/core/domain)', () => {
  it('handles all 7 AskWb2StreamEvent types and tracks targetConversationId cleanly', () => {
    let state: AskStreamState | null = createInitialAskStreamState('How is my bench?', null);
    expect(state).toEqual({
      active: true,
      targetConversationId: null,
      userPrompt: 'How is my bench?',
      assistantText: '',
      toolSteps: [],
      fallbackReason: null,
      errorMessage: null,
    });
    expect(isAskStreamForConversation(state, null)).toBe(true);
    expect(isAskStreamForConversation(state, 'conv-42')).toBe(false);

    state = reduceAskStreamEvent(state, {
      type: 'start',
      conversationId: 'conv-42',
      userMessageId: 'msg-u-1',
      provider: 'ollama',
      model: 'llama3:8b',
      partialSource: false,
      warnings: [],
    });
    expect(state?.targetConversationId).toBe('conv-42');
    expect(isAskStreamForConversation(state, 'conv-42')).toBe(true);
    expect(isAskStreamForConversation(state, 'conv-99')).toBe(false);

    state = reduceAskStreamEvent(state, {
      type: 'tool_start',
      callId: 'c1',
      tool: 'exercise-progress',
      args: { exercise: 'bench' },
    });
    expect(state?.toolSteps).toEqual([
      { callId: 'c1', tool: 'exercise-progress', status: 'running' },
    ]);

    state = reduceAskStreamEvent(state, {
      type: 'tool_result',
      callId: 'c1',
      tool: 'exercise-progress',
      ok: true,
      summary: 'exercise-progress · 7D',
    });
    expect(state?.toolSteps).toEqual([
      {
        callId: 'c1',
        tool: 'exercise-progress',
        status: 'ok',
        summary: 'exercise-progress · 7D',
      },
    ]);

    state = reduceAskStreamEvent(state, {
      type: 'fallback',
      mode: 'snapshot-fallback',
      reason: 'Model does not support tool calling.',
    });
    expect(state?.fallbackReason).toBe('Model does not support tool calling.');

    state = reduceAskStreamEvent(state, { type: 'delta', text: 'Bench press ' });
    state = reduceAskStreamEvent(state, { type: 'delta', text: 'is up 10 lb.' });
    expect(state?.assistantText).toBe('Bench press is up 10 lb.');

    state = reduceAskStreamEvent(state, {
      type: 'done',
      conversationId: 'conv-42',
      message: MOCK_ASSISTANT_MESSAGE,
    });
    expect(state?.active).toBe(false);
    expect(state?.targetConversationId).toBe('conv-42');

    const errored = reduceAskStreamEvent(
      createInitialAskStreamState('Retry?', 'conv-42'),
      { type: 'error', code: 'provider_error', message: 'Upstream timeout' },
    );
    expect(errored?.active).toBe(false);
    expect(errored?.errorMessage).toBe('Upstream timeout');
  });

  it('handles null state, stop, failure, and failed tool_result transitions', () => {
    expect(reduceAskStreamEvent(null, { type: 'delta', text: 'ignored' })).toBeNull();
    expect(reduceAskStreamStop(null)).toBeNull();
    expect(reduceAskStreamFailure(null, 'boom')).toBeNull();
    expect(isAskStreamForConversation(null, 'conv-1')).toBe(false);

    let state = createInitialAskStreamState('Test', 'conv-1');
    state = reduceAskStreamEvent(state, {
      type: 'tool_start',
      callId: 'c2',
      tool: 'recovery',
      args: {},
    })!;
    state = reduceAskStreamEvent(state, {
      type: 'tool_result',
      callId: 'c2',
      tool: 'recovery',
      ok: false,
      summary: 'No data',
    })!;
    expect(state.toolSteps[0]).toEqual({
      callId: 'c2',
      tool: 'recovery',
      status: 'error',
      summary: 'No data',
    });

    const stopped = reduceAskStreamStop(state);
    expect(stopped?.active).toBe(false);
    expect(reduceAskStreamStop(stopped)).toBe(stopped);

    const failed = reduceAskStreamFailure(state, 'Network offline');
    expect(failed?.active).toBe(false);
    expect(failed?.errorMessage).toBe('Network offline');
  });

  it('resolves active Conversation ID across initial null, selected, stale, and newly streaming states', () => {
    expect(resolveActiveConversationId(null, [])).toBeNull();
    expect(resolveActiveConversationId(null, ['conv-1', 'conv-2'])).toBe('conv-1');
    expect(resolveActiveConversationId('conv-2', ['conv-1', 'conv-2'])).toBe('conv-2');
    expect(resolveActiveConversationId('conv-deleted', ['conv-1', 'conv-2'])).toBe('conv-1');
    // Newly created streaming Conversation not yet present in the list cache remains selected
    expect(resolveActiveConversationId('conv-new', [], 'conv-new')).toBe('conv-new');
    expect(resolveActiveConversationId('conv-new', ['conv-1'], 'conv-new')).toBe('conv-new');
    // Unrelated streaming Conversation does not rescue a deleted selection
    expect(resolveActiveConversationId('conv-deleted', ['conv-1'], 'conv-other')).toBe('conv-1');
  });
});

describe('Wb2Client.streamAsk error details (@wb2/core/api)', () => {
  it('preserves Wb2ApiError code and requiresReconnect on non-2xx responses', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: 'Google Health token expired',
          code: 'token_expired',
          requiresReconnect: true,
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const client = createWb2Client({ baseUrl: 'http://127.0.0.1:8765', fetch: fetchMock });

    let caught: unknown;
    try {
      await client.streamAsk({ prompt: 'How is my sleep?' }, { onEvent: () => undefined });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Wb2ApiError);
    const apiErr = caught as Wb2ApiError;
    expect(apiErr.status).toBe(401);
    expect(apiErr.path).toBe('/api/ask/stream');
    expect(apiErr.message).toContain('Google Health token expired');
    expect(apiErr.code).toBe('token_expired');
    expect(apiErr.requiresReconnect).toBe(true);
  });
});

describe('createAskWb2StreamController (@wb2/core/hooks)', () => {
  it('streams a new Conversation, invokes onConversationCreated once, invalidates caches, and clears state on done', async () => {
    const fetchMock = vi.fn(async () =>
      createSseResponse([
        {
          type: 'start',
          conversationId: 'conv-42',
          userMessageId: 'u-1',
          provider: 'ollama',
          model: 'llama3:8b',
          partialSource: false,
          warnings: [],
        },
        { type: 'delta', text: 'Bench press is up 10 lb.' },
        { type: 'done', conversationId: 'conv-42', message: MOCK_ASSISTANT_MESSAGE },
      ]),
    );
    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const createdIds: string[] = [];

    let currentState: AskStreamState | null = null;
    const states: Array<AskStreamState | null> = [];
    const controller = createAskWb2StreamController({
      client,
      queryClient,
      onStateChange: (updater) => {
        currentState = typeof updater === 'function' ? updater(currentState) : updater;
        states.push(currentState);
      },
      onConversationCreated: (id) => createdIds.push(id),
    });

    await controller.start({ prompt: '  How is my bench?  ', conversationId: null, range: '7D' });

    expect(createdIds).toEqual(['conv-42']);
    expect(currentState).toBeNull();
    expect(controller.isStreaming()).toBe(false);
    expect(states[0]?.targetConversationId).toBeNull();
    expect(states.some((s) => s?.targetConversationId === 'conv-42' && s.assistantText === 'Bench press is up 10 lb.')).toBe(true);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: wb2Keys.conversations(),
      exact: true,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: wb2Keys.conversation('conv-42'),
      exact: true,
    });
  });

  it('does not call onConversationCreated when streaming inside an existing Conversation', async () => {
    const fetchMock = vi.fn(async () =>
      createSseResponse([
        {
          type: 'start',
          conversationId: 'conv-existing',
          userMessageId: 'u-2',
          provider: 'ollama',
          model: 'llama3:8b',
          partialSource: false,
          warnings: [],
        },
        { type: 'done', conversationId: 'conv-existing', message: MOCK_ASSISTANT_MESSAGE },
      ]),
    );
    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });
    const queryClient = new QueryClient();
    const onConversationCreated = vi.fn();

    let state: AskStreamState | null = null;
    const controller = createAskWb2StreamController({
      client,
      queryClient,
      onStateChange: (u) => {
        state = typeof u === 'function' ? u(state) : u;
      },
      onConversationCreated,
    });

    await controller.start({ prompt: 'Follow-up', conversationId: 'conv-existing' });
    expect(onConversationCreated).not.toHaveBeenCalled();
    expect(state).toBeNull();
  });

  it('keeps error state visible on SSE error events and non-abort HTTP failures', async () => {
    const sseErrorFetch = vi.fn(async () =>
      createSseResponse([
        {
          type: 'start',
          conversationId: 'conv-err',
          userMessageId: 'u-3',
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          partialSource: false,
          warnings: [],
        },
        { type: 'error', code: 'rate_limited', message: 'Quota exceeded' },
      ]),
    );
    const queryClient = new QueryClient();
    let state: AskStreamState | null = null;
    const sseController = createAskWb2StreamController({
      client: createWb2Client({ baseUrl: '', fetch: sseErrorFetch }),
      queryClient,
      onStateChange: (u) => {
        state = typeof u === 'function' ? u(state) : u;
      },
    });

    await sseController.start({ prompt: 'Analyze sleep', conversationId: 'conv-err' });
    expect(state?.active).toBe(false);
    expect(state?.errorMessage).toBe('Quota exceeded');

    const httpFailFetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'Provider offline', code: 'offline' }), { status: 503 }),
    );
    let failState: AskStreamState | null = null;
    const failController = createAskWb2StreamController({
      client: createWb2Client({ baseUrl: '', fetch: httpFailFetch }),
      queryClient,
      onStateChange: (u) => {
        failState = typeof u === 'function' ? u(failState) : u;
      },
    });
    await failController.start({ prompt: 'Analyze sleep', conversationId: 'conv-err' });
    expect(failState?.active).toBe(false);
    expect(failState?.errorMessage).toContain('Provider offline');
  });

  it('aborts cleanly via injectable Wb2AbortController without emitting an error message and guards concurrent starts', async () => {
    let releaseRead: (() => void) | null = null;
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async () => {
      let step = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(ctrl) {
          if (step === 0) {
            step += 1;
            ctrl.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ type: 'delta', text: 'Partial answer' })}\n\n`,
              ),
            );
            return;
          }
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
          ctrl.error(new Error('Aborted'));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    let aborted = false;
    const customAbortFactory = (): Wb2AbortController => ({
      signal: {
        get aborted() {
          return aborted;
        },
      },
      abort() {
        aborted = true;
      },
    });

    const queryClient = new QueryClient();
    let state: AskStreamState | null = null;
    const controller = createAskWb2StreamController({
      client: createWb2Client({ baseUrl: '', fetch: fetchMock }),
      queryClient,
      createAbortController: customAbortFactory,
      onStateChange: (u) => {
        state = typeof u === 'function' ? u(state) : u;
      },
    });

    const runPromise = controller.start({ prompt: 'First prompt', conversationId: 'conv-1' });
    // Second concurrent start is ignored while active
    await controller.start({ prompt: 'Ignored second prompt', conversationId: 'conv-1' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Wait for first delta chunk to arrive
    await vi.waitFor(() => {
      expect(state?.assistantText).toBe('Partial answer');
    });

    controller.stop();
    expect(aborted).toBe(true);
    expect(state?.active).toBe(false);
    expect(state?.assistantText).toBe('Partial answer');
    expect(state?.errorMessage).toBeNull();

    releaseRead?.();
    await runPromise;
    expect(state?.errorMessage).toBeNull();
    expect(controller.isStreaming()).toBe(false);
  });

  it('invalidates the server-persisted Conversation when aborted after a start event', async () => {
    let releaseRead: (() => void) | null = null;
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async () => {
      let step = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(ctrl) {
          if (step === 0) {
            step += 1;
            ctrl.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ type: 'start', conversationId: 'conv-aborted-new', userMessageId: 'u-abort', provider: 'ollama', model: 'llama3:8b', partialSource: false, warnings: [] })}\n\n`,
              ),
            );
            return;
          }
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
          ctrl.error(new Error('Aborted'));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    let state: AskStreamState | null = null;
    const controller = createAskWb2StreamController({
      client: createWb2Client({ baseUrl: '', fetch: fetchMock }),
      queryClient,
      onStateChange: (u) => {
        state = typeof u === 'function' ? u(state) : u;
      },
    });

    const runPromise = controller.start({ prompt: 'Brand new prompt', conversationId: null });
    await vi.waitFor(() => {
      expect(state?.targetConversationId).toBe('conv-aborted-new');
    });

    controller.stop();
    releaseRead?.();
    await runPromise;

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: wb2Keys.conversations(),
      exact: true,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: wb2Keys.conversation('conv-aborted-new'),
      exact: true,
    });
  });
});
