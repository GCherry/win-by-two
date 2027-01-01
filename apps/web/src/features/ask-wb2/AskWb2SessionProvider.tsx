import { useQueryClient } from '@tanstack/react-query';
import { resolveActiveConversationId, type AskStreamState } from '@wb2/core/domain';
import {
  createAskWb2StreamController,
  wb2Keys,
  type AskWb2StreamController,
} from '@wb2/core/hooks';
import type { ConversationListResponse } from '@wb2/core/types';
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react';
import { useShellPreferences, wb2Client } from '../../app/providers.js';

export interface AskWb2SessionState {
  activeConversationId: string | null;
  askStreamState: AskStreamState | null;
}

export interface AskWb2SessionActions {
  setActiveConversationId: (id: string | null) => void;
  startAskStream: (prompt: string, conversationId?: string | null) => Promise<void>;
  stopAskStream: () => void;
  submitQuickAsk: (prompt: string) => void;
}

export type AskWb2SessionContextValue = AskWb2SessionState & AskWb2SessionActions;

const AskWb2SessionStateContext = createContext<AskWb2SessionState | null>(null);
const AskWb2SessionActionsContext = createContext<AskWb2SessionActions | null>(null);

export function useAskWb2SessionState(): AskWb2SessionState {
  const ctx = use(AskWb2SessionStateContext);
  if (!ctx) {
    throw new Error('useAskWb2SessionState must be used within AskWb2SessionProvider');
  }
  return ctx;
}

export function useAskWb2SessionActions(): AskWb2SessionActions {
  const ctx = use(AskWb2SessionActionsContext);
  if (!ctx) {
    throw new Error('useAskWb2SessionActions must be used within AskWb2SessionProvider');
  }
  return ctx;
}

export function useAskWb2Session(): AskWb2SessionContextValue {
  const state = useAskWb2SessionState();
  const actions = useAskWb2SessionActions();
  return { ...state, ...actions };
}

export function AskWb2SessionProvider({ children }: { children: ReactNode }) {
  const { timeRange, openAskDrawer } = useShellPreferences();
  const queryClient = useQueryClient();
  const [activeConversationId, setActiveConversationIdState] = useState<string | null>(null);
  const [askStreamState, setAskStreamState] = useState<AskStreamState | null>(null);

  const latestRef = useRef({
    timeRange,
    openAskDrawer,
    activeConversationId,
    streamingConversationId: askStreamState?.targetConversationId ?? null,
    queryClient,
  });
  const userSwitchedDuringStreamRef = useRef(false);
  const controllerRef = useRef<AskWb2StreamController | null>(null);

  useEffect(() => {
    latestRef.current = {
      timeRange,
      openAskDrawer,
      activeConversationId,
      streamingConversationId: askStreamState?.targetConversationId ?? null,
      queryClient,
    };
  }, [timeRange, openAskDrawer, activeConversationId, askStreamState, queryClient]);

  useEffect(() => {
    return () => {
      controllerRef.current?.stop();
    };
  }, []);

  // Stable action references keep AskWb2View, AskWb2Drawer, and Dashboard's
  // AskWb2RightRailWidget from re-rendering on SSE delta updates.
  const [actions] = useState<AskWb2SessionActions>(() => {
    const getController = (): AskWb2StreamController => {
      if (!controllerRef.current) {
        controllerRef.current = createAskWb2StreamController({
          client: wb2Client,
          queryClient: latestRef.current.queryClient,
          onStateChange: setAskStreamState,
          onConversationCreated: (newConversationId) => {
            // Only auto-select a newly created Conversation if the user did not
            // manually switch to another Conversation while waiting for `start`.
            latestRef.current.streamingConversationId = newConversationId;
            if (!userSwitchedDuringStreamRef.current) {
              latestRef.current.activeConversationId = newConversationId;
              setActiveConversationIdState(newConversationId);
            }
          },
        });
      }
      return controllerRef.current;
    };

    const setActiveConversationId = (id: string | null) => {
      userSwitchedDuringStreamRef.current = true;
      latestRef.current.activeConversationId = id;
      setActiveConversationIdState(id);
    };

    const startAskStream = async (prompt: string, conversationId?: string | null) => {
      const controller = getController();
      if (!prompt.trim() || controller.isStreaming()) {
        return;
      }

      userSwitchedDuringStreamRef.current = false;
      const {
        queryClient: qc,
        activeConversationId: currentId,
        streamingConversationId,
        timeRange: currentRange,
      } = latestRef.current;
      let targetConversationId: string | null;
      if (conversationId !== undefined) {
        targetConversationId = conversationId;
      } else {
        const cached = qc.getQueryData<ConversationListResponse>(wb2Keys.conversations());
        targetConversationId = cached
          ? resolveActiveConversationId(
              currentId,
              cached.conversations.map((c) => c.id),
              streamingConversationId,
            )
          : currentId;
      }

      await controller.start({
        prompt,
        conversationId: targetConversationId,
        range: currentRange,
      });
    };

    const stopAskStream = () => {
      controllerRef.current?.stop();
    };

    const submitQuickAsk = (prompt: string) => {
      latestRef.current.openAskDrawer();
      void startAskStream(prompt);
    };

    return {
      setActiveConversationId,
      startAskStream,
      stopAskStream,
      submitQuickAsk,
    };
  });

  return (
    <AskWb2SessionActionsContext value={actions}>
      <AskWb2SessionStateContext value={{ activeConversationId, askStreamState }}>
        {children}
      </AskWb2SessionStateContext>
    </AskWb2SessionActionsContext>
  );
}
