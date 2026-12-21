import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  isSourceStale,
  THEME_PALETTES,
  TIME_RANGES,
} from '@wb2/core/domain';
import { formatTimeRangeLabel, formatWeight } from '@wb2/core/format';
import {
  healthQueryOptions,
  triggerParallelSyncMutationOptions,
  triggerSyncMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type { DataSourceId, NavDestination, SyncSourceStatus } from '@wb2/core/types';
import {
  Activity,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  MessageSquare,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { AskWb2View } from '../features/ask-wb2/AskWb2View.js';
import { AskWb2Drawer } from '../features/ask-wb2/components/AskWb2Drawer.js';
import { DashboardView } from '../features/dashboard/DashboardView.js';
import { SettingsView } from '../features/settings/SettingsView.js';
import { ReconnectBanner } from '../features/sync/ReconnectBanner.js';
import { SourceStatusPills } from '../features/sync/SourceStatusPills.js';
import { WorkoutsBiometricsView } from '../features/workouts/WorkoutsBiometricsView.js';
import { useShellPreferences, wb2Client } from './providers.js';

interface NavItem {
  id: NavDestination;
  label: string;
  description: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Wave × Pulse Cockpit overview across strength, cardio, and recovery.',
    icon: LayoutDashboard,
  },
  {
    id: 'workouts-biometrics',
    label: 'Workouts & Biometrics',
    description: 'Normalized Fitbod Workouts, Google Health Activities, and daily Health Metrics.',
    icon: Activity,
  },
  {
    id: 'ask-wb2',
    label: 'Ask WB2',
    description: 'Local-first Q&A Conversations backed by your normalized training data.',
    icon: MessageSquare,
  },
  {
    id: 'export-excel',
    label: 'Export Excel',
    description: 'Styled .xlsx workbook builder and one-click Google Sheets export.',
    icon: FileSpreadsheet,
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'OAuth connections, sync cadence, unit system, and appearance preferences.',
    icon: Settings,
  },
];

const DEFAULT_SOURCES: readonly SyncSourceStatus[] = [
  {
    source: 'fitbod',
    label: 'Fitbod MCP',
    state: 'disconnected',
    lastSyncedAt: null,
    detail: 'Not connected yet',
  },
  {
    source: 'google-health',
    label: 'Google Health',
    state: 'disconnected',
    lastSyncedAt: null,
    detail: 'Not connected yet',
  },
];

export function AppShell() {
  const {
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
  } = useShellPreferences();

  const queryClient = useQueryClient();
  const healthQuery = useQuery(healthQueryOptions(wb2Client));
  const sources = healthQuery.data?.sources ?? DEFAULT_SOURCES;
  const activeItem = NAV_ITEMS.find((item) => item.id === activeNav) ?? NAV_ITEMS[0]!;

  const invalidateSyncedData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: wb2Keys.health() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.feeds() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.workoutDetails() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.activityDetails() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.personalRecordsAll() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.biometricsAll() }),
    ]);
  };

  const syncMutation = useMutation({
    ...triggerSyncMutationOptions(wb2Client),
    onSettled: async () => {
      await invalidateSyncedData();
    },
  });

  const parallelSyncMutation = useMutation({
    ...triggerParallelSyncMutationOptions(wb2Client),
    onSettled: async () => {
      await invalidateSyncedData();
    },
  });

  const autoSyncTriggeredRef = useRef(false);
  const hasStaleConnectedSource = sources.some(
    (s) => s.state === 'connected' && isSourceStale(s.lastSyncedAt),
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthSource = params.get('oauth');
    if (oauthSource === 'google-health' || oauthSource === 'fitbod') {
      params.delete('oauth');
      params.delete('status');
      params.delete('reason');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      void queryClient.invalidateQueries({ queryKey: wb2Keys.health() });
      void queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() });
      void queryClient.invalidateQueries({ queryKey: wb2Keys.feeds() });
      void queryClient.invalidateQueries({ queryKey: wb2Keys.workoutDetails() });
      void queryClient.invalidateQueries({ queryKey: wb2Keys.activityDetails() });
      void queryClient.invalidateQueries({ queryKey: wb2Keys.personalRecordsAll() });
      void queryClient.invalidateQueries({ queryKey: wb2Keys.biometricsAll() });
    }
  }, [queryClient]);

  useEffect(() => {
    if (!autoSyncTriggeredRef.current && healthQuery.isSuccess) {
      autoSyncTriggeredRef.current = true;
      if (hasStaleConnectedSource) {
        parallelSyncMutation.mutate({ onlyStale: true });
      }
    }
  }, [healthQuery.isSuccess, hasStaleConnectedSource, parallelSyncMutation]);

  const isAnySyncBusy =
    parallelSyncMutation.isPending ||
    syncMutation.isPending ||
    sources.some((s) => s.state === 'syncing');

  const isSyncingSource = (source: DataSourceId) =>
    parallelSyncMutation.isPending ||
    (syncMutation.isPending &&
      (syncMutation.variables === source ||
        (typeof syncMutation.variables === 'object' &&
          syncMutation.variables?.source === source))) ||
    sources.some((s) => s.source === source && s.state === 'syncing');

  return (
    <div className="min-h-screen flex bg-bg text-ink">
      <a
        href="#main-content"
        className="visually-hidden fixed top-3 left-3 z-50 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-accent-ink"
      >
        Skip to main content
      </a>

      {/* Persistent Left Icon Rail */}
      <nav
        aria-label="Primary"
        className="w-18 shrink-0 bg-rail text-invert-ink border-r border-line flex flex-col items-center py-4 gap-3"
      >
        <div
          className="w-11 h-11 rounded-xl bg-accent text-accent-ink flex items-center justify-center display-type text-sm tracking-tight mb-2"
          aria-hidden="true"
        >
          WB2
        </div>

        <ul className="flex flex-col items-center gap-2 w-full px-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeNav;
            return (
              <li key={item.id} className="w-full flex justify-center">
                <button
                  type="button"
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => setActiveNav(item.id)}
                  className={`min-h-11 min-w-11 w-12 h-12 rounded-xl flex items-center justify-center transition ${
                    isActive
                      ? 'bg-accent text-accent-ink shadow-sm'
                      : 'text-muted hover:text-invert-ink hover:bg-surface-2'
                  }`}
                >
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Main Workspace Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="border-b border-line bg-surface px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="display-type text-xl tracking-tight text-ink">
              WIN BY TWO
            </span>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-accent-soft text-accent num">
              {healthQuery.isSuccess ? 'API Online' : 'Local Shell'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Time-Range Pills (7D default) */}
            <div
              role="group"
              aria-label="Time range"
              className="inline-flex items-center p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              {TIME_RANGES.map((range) => {
                const isSelected = timeRange === range;
                return (
                  <button
                    key={range}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setTimeRange(range)}
                    className={`min-h-8 px-2.5 py-1 rounded-lg text-xs num transition ${
                      isSelected
                        ? 'bg-accent text-accent-ink font-bold'
                        : 'text-muted hover:text-ink font-medium'
                    }`}
                  >
                    {range}
                  </button>
                );
              })}
            </div>

            {/* 2-Theme Palette Switcher */}
            <div
              role="group"
              aria-label="Color palette"
              className="inline-flex items-center p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              {THEME_PALETTES.map((p) => {
                const isSelected = palette === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setPalette(p.id)}
                    className={`min-h-8 px-2.5 py-1 rounded-lg text-xs transition ${
                      isSelected
                        ? 'bg-accent text-accent-ink font-bold'
                        : 'text-muted hover:text-ink font-medium'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* Dark / Light Toggle */}
            <div
              role="group"
              aria-label="Color mode"
              className="inline-flex items-center p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              <button
                type="button"
                aria-label="Dark mode"
                aria-pressed={mode === 'dark'}
                onClick={() => setMode('dark')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs inline-flex items-center gap-1 transition ${
                  mode === 'dark'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Dark</span>
              </button>
              <button
                type="button"
                aria-label="Light mode"
                aria-pressed={mode === 'light'}
                onClick={() => setMode('light')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs inline-flex items-center gap-1 transition ${
                  mode === 'light'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Light</span>
              </button>
            </div>

            {/* US Imperial / Metric Unit Toggle */}
            <div
              role="group"
              aria-label="Measurement units"
              className="inline-flex items-center p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              <button
                type="button"
                aria-pressed={units === 'imperial'}
                onClick={() => setUnits('imperial')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs transition ${
                  units === 'imperial'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                US Imperial
              </button>
              <button
                type="button"
                aria-pressed={units === 'metric'}
                onClick={() => setUnits('metric')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs transition ${
                  units === 'metric'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                Metric
              </button>
            </div>

            {/* Per-Source Sync Status Slots */}
            <SourceStatusPills sources={sources} />

            {/* Parallel Sync Now Button */}
            <button
              type="button"
              disabled={isAnySyncBusy}
              onClick={() => parallelSyncMutation.mutate(undefined)}
              className="min-h-9 px-3 py-1.5 rounded-xl border border-line-strong bg-surface text-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:bg-surface-2 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isAnySyncBusy ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isAnySyncBusy ? 'Syncing…' : 'Sync Now'}</span>
            </button>

            {/* Export Button */}
            <button
              type="button"
              onClick={() => setActiveNav('export-excel')}
              className="min-h-9 px-3 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export</span>
            </button>
          </div>
        </header>

        {/* Non-blocking Reconnect & Sync Error Banner */}
        <ReconnectBanner
          sources={sources}
          isSyncingSource={isSyncingSource}
          onRetrySync={(source) => syncMutation.mutate(source)}
        />

        {/* Main Content Area */}
        <main id="main-content" tabIndex={-1} className="flex-1 p-6 space-y-6">
          {activeNav === 'dashboard' ? (
            <DashboardView />
          ) : activeNav === 'workouts-biometrics' ? (
            <WorkoutsBiometricsView />
          ) : activeNav === 'ask-wb2' ? (
            <AskWb2View />
          ) : activeNav === 'settings' ? (
            <SettingsView />
          ) : (
            <section className="rounded-[18px] border border-line bg-surface p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="display-type text-3xl text-ink">{activeItem.label}</h1>
                <span className="text-xs font-semibold px-3 py-1 rounded-full bg-surface-2 text-ink num">
                  {formatTimeRangeLabel(timeRange)} · {units === 'imperial' ? 'US Imperial' : 'Metric'}
                </span>
              </div>
              <p className="text-sm text-muted max-w-2xl">{activeItem.description}</p>
              <div className="pt-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-xl border border-line bg-surface-2 p-4">
                  <div className="text-xs uppercase tracking-wider text-muted">Active Window</div>
                  <div className="stat-num text-2xl text-ink mt-1">{timeRange}</div>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-4">
                  <div className="text-xs uppercase tracking-wider text-muted">Sample Weight Unit</div>
                  <div className="stat-num text-2xl text-ink mt-1">
                    {formatWeight(100, units)}
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-4">
                  <div className="text-xs uppercase tracking-wider text-muted">Theme</div>
                  <div className="stat-num text-lg text-ink mt-1">
                    {palette === 'mint-gold-black' ? 'Mint · Gold' : 'Gold · Black'} ({mode})
                  </div>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>

      <AskWb2Drawer />
    </div>
  );
}
