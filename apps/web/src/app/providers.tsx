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
  NavDestination,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
  UpdateAppSettingsInput,
} from '@wb2/core/types';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';

export type WorkoutsTab = 'feed' | 'prs' | 'biometrics';

export interface ShellContextValue {
  activeNav: NavDestination;
  setActiveNav: (dest: NavDestination) => void;
  workoutsTab: WorkoutsTab;
  setWorkoutsTab: (tab: WorkoutsTab) => void;
  isAskDrawerOpen: boolean;
  activeConversationId: string | null;
  openAskDrawer: (conversationId?: string | null) => void;
  closeAskDrawer: () => void;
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
  const [activeNav, setActiveNavState] = useState<NavDestination>('dashboard');
  const [workoutsTab, setWorkoutsTab] = useState<WorkoutsTab>('feed');
  const [isAskDrawerOpen, setIsAskDrawerOpen] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  const setActiveNav = (dest: NavDestination) => {
    setActiveNavState(dest);
    if (dest === 'ask-wb2') {
      setIsAskDrawerOpen(false);
    }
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

  const settingsQuery = useQuery(settingsQueryOptions(wb2Client));
  const settings = normalizeSettings(settingsQuery.data);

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

  const palette = settings.themePalette;
  const mode = settings.themeMode;
  const units = settings.unitSystem;
  const timeRange = settings.timeRange;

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
        activeConversationId,
        openAskDrawer,
        closeAskDrawer,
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
