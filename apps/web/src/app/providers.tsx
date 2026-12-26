import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { createWb2Client } from '@wb2/core/api';
import { getDefaultAppSettings } from '@wb2/core/domain';
import {
  settingsQueryOptions,
  updateSettingsMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type {
  AppSettings,
  AskWb2StreamEvent,
  NavDestination,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
  UpdateAppSettingsInput,
} from '@wb2/core/types';
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react';
import { parseNavDestinationParam } from '../features/sync/oauth-links.js';

export type WorkoutsTab = 'feed' | 'prs' | 'biometrics';

export interface AskToolStep {
  callId: string;
  tool: string;
  status: 'running' | 'ok' | 'error';
  summary?: string;
}

export interface AskStreamState {
  active: boolean;
  userPrompt: string;
  assistantText: string;
  toolSteps: AskToolStep[];
  fallbackReason: string | null;
  errorMessage: string | null;
}

export interface ShellContextValue {
  activeNav: NavDestination;
  setActiveNav: (dest: NavDestination) => void;
  workoutsTab: WorkoutsTab;
  setWorkoutsTab: (tab: WorkoutsTab) => void;
  isAskDrawerOpen: boolean;
  isExportModalOpen: boolean;
  activeConversationId: string | null;
  askStreamState: AskStreamState | null;
  openAskDrawer: (conversationId?: string | null) => void;
  closeAskDrawer: () => void;
  openExportModal: () => void;
  closeExportModal: () => void;
  startAskStream: (prompt: string, conversationId?: string | null) => Promise<void>;
  stopAskStream: () => void;
  submitQuickAsk: (prompt: string) => void;
  setActiveConversationId: (id: string | null) => void;
  palette: ThemePalette;
  setPalette: (palette: ThemePalette) => void;
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  units: UnitSystem;
  setUnits: (units: UnitSystem) => void;
  timeRange: TimeRange;
  setTimeRange: (range: TimeRange) => void;
  settings: AppSettings;
  isSettingsLoading: boolean;
  isSavingSettings: boolean;
  settingsError: Error | null;
  saveSettings: (input: UpdateAppSettingsInput) => Promise<AppSettings>;
}

const ShellContext = createContext<ShellContextValue | null>(null);

export const wb2Client = createWb2Client({ baseUrl: '' });

export function useShellPreferences(): ShellContextValue {
  const ctx = use(ShellContext);
  if (!ctx) {
    throw new Error('useShellPreferences must be used within AppProviders');
  }
  return ctx;
}

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

function normalizeSettings(candidate?: Partial<AppSettings> | null): AppSettings {
  const defaults = getDefaultAppSettings('');
  if (!candidate) {
    return defaults;
  }
  return {
    unitSystem: candidate.unitSystem ?? defaults.unitSystem,
    themePalette: candidate.themePalette ?? defaults.themePalette,
    themeMode: candidate.themeMode ?? defaults.themeMode,
    timeRange: candidate.timeRange ?? defaults.timeRange,
    targets: {
      ...defaults.targets,
      ...(candidate.targets ?? {}),
    },
    updatedAt: candidate.updatedAt ?? defaults.updatedAt,
  };
}

function mergeSettings(
  current: AppSettings,
  patch: UpdateAppSettingsInput,
): AppSettings {
  return {
    unitSystem: patch.unitSystem ?? current.unitSystem,
    themePalette: patch.themePalette ?? current.themePalette,
    themeMode: patch.themeMode ?? current.themeMode,
    timeRange: patch.timeRange ?? current.timeRange,
    targets: {
      ...current.targets,
      ...(patch.targets ?? {}),
    },
    updatedAt: current.updatedAt,
  };
}

function ShellStateProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [activeNav, setActiveNavState] = useState<NavDestination>(() => {
    if (typeof window === 'undefined') {
      return 'dashboard';
    }
    const parsed = parseNavDestinationParam(new URLSearchParams(window.location.search).get('nav'));
    return parsed === 'export-excel' ? 'dashboard' : (parsed ?? 'dashboard');
  });
  const [workoutsTab, setWorkoutsTab] = useState<WorkoutsTab>('feed');
  const [isAskDrawerOpen, setIsAskDrawerOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return false;
    }
    const params = new URLSearchParams(window.location.search);
    return params.get('export') === 'open' || params.get('nav') === 'export-excel';
  });
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [askStreamState, setAskStreamState] = useState<AskStreamState | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  const settingsQuery = useQuery(settingsQueryOptions(wb2Client));
  const settings = normalizeSettings(settingsQuery.data);

  const palette = settings.themePalette;
  const mode = settings.themeMode;
  const units = settings.unitSystem;
  const timeRange = settings.timeRange;

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
    };
  }, []);

  const setActiveNav = (dest: NavDestination) => {
    if (dest === 'export-excel') {
      setIsExportModalOpen(true);
      return;
    }
    setActiveNavState(dest);
    if (dest === 'ask-wb2') {
      setIsAskDrawerOpen(false);
    }
  };

  const openExportModal = () => {
    setIsExportModalOpen(true);
  };

  const closeExportModal = () => {
    setIsExportModalOpen(false);
  };

  const openAskDrawer = (conversationId?: string | null) => {
    if (conversationId !== undefined) {
      setActiveConversationId(conversationId);
    }
    setIsAskDrawerOpen(true);
  };

  const closeAskDrawer = () => {
    setIsAskDrawerOpen(false);
  };

  const stopAskStream = () => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setAskStreamState((prev) => (prev ? { ...prev, active: false } : null));
  };

  const startAskStream = async (prompt: string, conversationId?: string | null) => {
    const trimmed = prompt.trim();
    if (!trimmed || streamAbortRef.current) {
      return;
    }

    const targetConversationId =
      conversationId !== undefined ? conversationId : activeConversationId;
    const controller = new AbortController();
    streamAbortRef.current = controller;
    setAskStreamState({
      active: true,
      userPrompt: trimmed,
      assistantText: '',
      toolSteps: [],
      fallbackReason: null,
      errorMessage: null,
    });

    let streamedConvId: string | null = targetConversationId;
    let doneReceived = false;

    const handleEvent = (ev: AskWb2StreamEvent) => {
      if (ev.type === 'start') {
        streamedConvId = ev.conversationId;
        setActiveConversationId(ev.conversationId);
        return;
      }
      if (ev.type === 'tool_start') {
        setAskStreamState((prev) =>
          prev
            ? {
                ...prev,
                toolSteps: [
                  ...prev.toolSteps,
                  { callId: ev.callId, tool: ev.tool, status: 'running' },
                ],
              }
            : null,
        );
        return;
      }
      if (ev.type === 'tool_result') {
        setAskStreamState((prev) =>
          prev
            ? {
                ...prev,
                toolSteps: prev.toolSteps.map((step) =>
                  step.callId === ev.callId
                    ? { ...step, status: ev.ok ? 'ok' : 'error', summary: ev.summary }
                    : step,
                ),
              }
            : null,
        );
        return;
      }
      if (ev.type === 'fallback') {
        setAskStreamState((prev) => (prev ? { ...prev, fallbackReason: ev.reason } : null));
        return;
      }
      if (ev.type === 'delta') {
        setAskStreamState((prev) =>
          prev ? { ...prev, assistantText: prev.assistantText + ev.text } : null,
        );
        return;
      }
      if (ev.type === 'done') {
        doneReceived = true;
        streamedConvId = ev.conversationId;
        setActiveConversationId(ev.conversationId);
        setAskStreamState((prev) => (prev ? { ...prev, active: false } : prev));
        return;
      }
      if (ev.type === 'error') {
        setAskStreamState((prev) =>
          prev ? { ...prev, active: false, errorMessage: ev.message } : null,
        );
      }
    };

    try {
      await wb2Client.streamAsk(
        {
          conversationId: targetConversationId,
          prompt: trimmed,
          range: timeRange,
        },
        { onEvent: handleEvent, signal: controller.signal },
      );
      if (streamedConvId) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: wb2Keys.conversations() }),
          queryClient.invalidateQueries({
            queryKey: wb2Keys.conversation(streamedConvId),
          }),
        ]);
      }
      if (doneReceived && streamAbortRef.current === controller) {
        setAskStreamState(null);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setAskStreamState((prev) =>
          prev
            ? {
                ...prev,
                active: false,
                errorMessage:
                  err instanceof Error ? err.message : 'Failed to stream response from Ask WB2.',
              }
            : null,
        );
      }
    } finally {
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
        setAskStreamState((prev) => (prev?.active ? { ...prev, active: false } : prev));
      }
    }
  };

  const submitQuickAsk = (prompt: string) => {
    setIsAskDrawerOpen(true);
    void startAskStream(prompt, activeConversationId);
  };

  const mutation = useMutation({
    ...updateSettingsMutationOptions(wb2Client),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: wb2Keys.settings() });
      const prev = queryClient.getQueryData<AppSettings>(wb2Keys.settings());
      const optimistic = mergeSettings(normalizeSettings(prev), input);
      queryClient.setQueryData(wb2Keys.settings(), optimistic);
      return { prev };
    },
    onSuccess: (updated, input) => {
      queryClient.setQueryData(wb2Keys.settings(), normalizeSettings(updated));
      if (input.targets !== undefined) {
        void queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() });
      }
    },
    onError: (_error, _input, context) => {
      if (context?.prev !== undefined) {
        queryClient.setQueryData(wb2Keys.settings(), context.prev);
      } else {
        queryClient.removeQueries({ queryKey: wb2Keys.settings(), exact: true });
      }
    },
  });

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-palette', palette);
    root.setAttribute('data-theme', mode);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', mode);
    }
  }, [palette, mode]);

  const applyPatch = (patch: UpdateAppSettingsInput) => {
    mutation.mutate(patch);
  };

  const saveSettings = async (input: UpdateAppSettingsInput): Promise<AppSettings> => {
    const updated = await mutation.mutateAsync(input);
    return normalizeSettings(updated);
  };

  return (
    <ShellContext
      value={{
        activeNav,
        setActiveNav,
        workoutsTab,
        setWorkoutsTab,
        isAskDrawerOpen,
        isExportModalOpen,
        activeConversationId,
        askStreamState,
        openAskDrawer,
        closeAskDrawer,
        openExportModal,
        closeExportModal,
        startAskStream,
        stopAskStream,
        submitQuickAsk,
        setActiveConversationId,
        palette,
        setPalette: (next) => applyPatch({ themePalette: next }),
        mode,
        setMode: (next) => applyPatch({ themeMode: next }),
        units,
        setUnits: (next) => applyPatch({ unitSystem: next }),
        timeRange,
        setTimeRange: (next) => applyPatch({ timeRange: next }),
        settings,
        isSettingsLoading: settingsQuery.isLoading,
        isSavingSettings: mutation.isPending,
        settingsError: (mutation.error ?? settingsQuery.error) as Error | null,
        saveSettings,
      }}
    >
      {children}
    </ShellContext>
  );
}

export function AppProviders({
  children,
  queryClient,
}: {
  children: ReactNode;
  queryClient?: QueryClient;
}) {
  const [client] = useState(() => queryClient ?? new QueryClient());

  return (
    <QueryClientProvider client={client}>
      <ShellStateProvider>{children}</ShellStateProvider>
    </QueryClientProvider>
  );
}
