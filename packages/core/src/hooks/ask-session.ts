import type { QueryClient } from '@tanstack/react-query';
import type { Wb2AbortSignal, Wb2Client } from '../api/index.js';
import {
  createInitialAskStreamState,
  reduceAskStreamEvent,
  reduceAskStreamFailure,
  reduceAskStreamStop,
  type AskStreamState,
} from '../domain/index.js';
import type { AskWb2StreamEvent, TimeRange } from '../types/index.js';
import { invalidateConversations } from './keys.js';

export interface Wb2AbortController {
  readonly signal: Wb2AbortSignal;
  abort(): void;
}

export type Wb2AbortControllerFactory = () => Wb2AbortController;

function createDefaultAbortController(): Wb2AbortController {
  const ctor = (
    globalThis as unknown as {
      AbortController?: new () => Wb2AbortController;
    }
  ).AbortController;
  if (typeof ctor === 'function') {
    return new ctor();
  }
  let aborted = false;
  return {
    signal: {
      get aborted() {
        return aborted;
      },
    },
    abort() {
      aborted = true;
    },
  };
}

export type AskStreamStateUpdater =
  | AskStreamState
  | null
  | ((prev: AskStreamState | null) => AskStreamState | null);

export interface AskWb2StreamControllerOptions {
  client: Wb2Client;
  queryClient: QueryClient;
  onStateChange: (updater: AskStreamStateUpdater) => void;
  /**
   * Invoked on the `start` event only when the stream began without an existing
   * Conversation (`conversationId === null`), giving the UI layer the new ID.
   */
  onConversationCreated?: (conversationId: string) => void;
  createAbortController?: Wb2AbortControllerFactory;
}

export interface StartAskWb2StreamInput {
  prompt: string;
  conversationId: string | null;
  range?: TimeRange;
}

export interface AskWb2StreamController {
  start(input: StartAskWb2StreamInput): Promise<void>;
  stop(): void;
  isStreaming(): boolean;
}

/**
 * Expo-portable, DOM-free single-flight Ask WB2 streaming session controller.
 * Manages abort lifecycle, pure `AskWb2StreamEvent` reduction, and post-stream
 * Conversation cache invalidation across web and future React Native clients.
 */
export function createAskWb2StreamController(
  options: AskWb2StreamControllerOptions,
): AskWb2StreamController {
  const createAbortController = options.createAbortController ?? createDefaultAbortController;
  let activeController: Wb2AbortController | null = null;
  let currentRunId = 0;

  const stop = () => {
    activeController?.abort();
    activeController = null;
    options.onStateChange((prev) => reduceAskStreamStop(prev));
  };

  const start = async (input: StartAskWb2StreamInput): Promise<void> => {
    const trimmed = input.prompt.trim();
    if (!trimmed || activeController) {
      return;
    }

    const runId = ++currentRunId;
    const controller = createAbortController();
    activeController = controller;
    options.onStateChange(createInitialAskStreamState(trimmed, input.conversationId));

    let streamedConvId: string | null = input.conversationId;
    let doneReceived = false;
    let streamFailed = false;
    const startedWithoutConversation = input.conversationId === null;

    const handleEvent = (ev: AskWb2StreamEvent) => {
      if (activeController !== controller || controller.signal.aborted) {
        return;
      }
      options.onStateChange((prev) => reduceAskStreamEvent(prev, ev));
      if (ev.type === 'start') {
        streamedConvId = ev.conversationId;
        if (startedWithoutConversation) {
          options.onConversationCreated?.(ev.conversationId);
        }
        return;
      }
      if (ev.type === 'done') {
        doneReceived = true;
        streamedConvId = ev.conversationId;
      }
    };

    try {
      await options.client.streamAsk(
        {
          conversationId: input.conversationId,
          prompt: trimmed,
          range: input.range,
        },
        { onEvent: handleEvent, signal: controller.signal },
      );
    } catch (err) {
      streamFailed = true;
      if (!controller.signal.aborted && activeController === controller) {
        const message =
          err instanceof Error ? err.message : 'Failed to stream response from Ask WB2.';
        options.onStateChange((prev) => reduceAskStreamFailure(prev, message));
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
        options.onStateChange((prev) => reduceAskStreamStop(prev));
      }
    }

    if (streamedConvId) {
      await invalidateConversations(options.queryClient, streamedConvId);
    }
    if (!streamFailed && doneReceived && runId === currentRunId) {
      options.onStateChange(null);
    }
  };

  return {
    start,
    stop,
    isStreaming: () => activeController !== null,
  };
}
