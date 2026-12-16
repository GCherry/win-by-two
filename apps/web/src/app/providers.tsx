import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createWb2Client } from '@wb2/core/api';
import { getInitialShellPreferences } from '@wb2/core/domain';
import type {
  NavDestination,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';

export interface ShellContextValue {
  activeNav: NavDestination;
  setActiveNav: (dest: NavDestination) => void;
  palette: ThemePalette;
  setPalette: (palette: ThemePalette) => void;
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  units: UnitSystem;
  setUnits: (units: UnitSystem) => void;
  timeRange: TimeRange;
  setTimeRange: (range: TimeRange) => void;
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

export function AppProviders({
  children,
  queryClient,
}: {
  children: ReactNode;
  queryClient?: QueryClient;
}) {
  const [client] = useState(() => queryClient ?? new QueryClient());
  const [initial] = useState(() => getInitialShellPreferences());
  const [activeNav, setActiveNav] = useState<NavDestination>('dashboard');
  const [palette, setPalette] = useState<ThemePalette>(initial.palette);
  const [mode, setMode] = useState<ThemeMode>(initial.mode);
  const [units, setUnits] = useState<UnitSystem>(initial.units);
  const [timeRange, setTimeRange] = useState<TimeRange>(initial.timeRange);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-palette', palette);
    root.setAttribute('data-theme', mode);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', mode);
    }
  }, [palette, mode]);

  return (
    <QueryClientProvider client={client}>
      <ShellContext
        value={{
          activeNav,
          setActiveNav,
          palette,
          setPalette,
          mode,
          setMode,
          units,
          setUnits,
          timeRange,
          setTimeRange,
        }}
      >
        {children}
      </ShellContext>
    </QueryClientProvider>
  );
}
