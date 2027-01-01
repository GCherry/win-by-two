import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { createWb2Client } from '@wb2/core/api';
import { normalizeAppSettings } from '@wb2/core/domain';
import { settingsQueryOptions, updateSettingsMutationOptions } from '@wb2/core/hooks';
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
import { AskWb2SessionProvider } from '../features/ask-wb2/AskWb2SessionProvider.js';
import { parseReturnUrlIntent } from '../features/sync/oauth-links.js';

export type WorkoutsTab = 'feed' | 'prs' | 'biometrics';

export interface ShellPreferencesContextValue {
  activeNav: NavDestination;
  setActiveNav: (dest: NavDestination) => void;
  workoutsTab: WorkoutsTab;
  setWorkoutsTab: (tab: WorkoutsTab) => void;
  isAskDrawerOpen: boolean;
  isExportModalOpen: boolean;
  openAskDrawer: () => void;
  closeAskDrawer: () => void;
  openExportModal: () => void;
  closeExportModal: () => void;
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

const ShellPreferencesContext = createContext<ShellPreferencesContextValue | null>(null);

export const wb2Client = createWb2Client({ baseUrl: '' });

export function useShellPreferences(): ShellPreferencesContextValue {
  const ctx = use(ShellPreferencesContext);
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

function ShellPreferencesProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [initialUrlIntent] = useState(() => parseReturnUrlIntent());
  const [activeNav, setActiveNavState] = useState<NavDestination>(initialUrlIntent.initialNav);
  const [workoutsTab, setWorkoutsTab] = useState<WorkoutsTab>('feed');
  const [isAskDrawerOpen, setIsAskDrawerOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(
    initialUrlIntent.openExportModal,
  );

  const settingsQuery = useQuery(settingsQueryOptions(wb2Client));
  const settings = normalizeAppSettings(settingsQuery.data);

  const palette = settings.themePalette;
  const mode = settings.themeMode;
  const units = settings.unitSystem;
  const timeRange = settings.timeRange;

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

  const openAskDrawer = () => {
    setIsAskDrawerOpen(true);
  };

  const closeAskDrawer = () => {
    setIsAskDrawerOpen(false);
  };

  const mutation = useMutation(updateSettingsMutationOptions(wb2Client, queryClient));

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
    return normalizeAppSettings(updated);
  };

  return (
    <ShellPreferencesContext
      value={{
        activeNav,
        setActiveNav,
        workoutsTab,
        setWorkoutsTab,
        isAskDrawerOpen,
        isExportModalOpen,
        openAskDrawer,
        closeAskDrawer,
        openExportModal,
        closeExportModal,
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
    </ShellPreferencesContext>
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
      <ShellPreferencesProvider>
        <AskWb2SessionProvider>{children}</AskWb2SessionProvider>
      </ShellPreferencesProvider>
    </QueryClientProvider>
  );
}
