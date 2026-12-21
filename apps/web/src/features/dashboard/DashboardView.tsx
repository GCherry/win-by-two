import { useQuery } from '@tanstack/react-query';
import {
  formatSyncFreshness,
  getCurrentMonthIso,
  shiftMonthIso,
} from '@wb2/core/domain';
import { formatTimeRangeLabel } from '@wb2/core/format';
import { dashboardQueryOptions } from '@wb2/core/hooks';
import { Settings } from 'lucide-react';
import { useState } from 'react';
import { useShellPreferences, wb2Client } from '../../app/providers.js';
import { AskWb2RightRailWidget } from '../ask-wb2/components/AskWb2RightRailWidget.js';
import { ActivityFeedList } from '../workouts/components/ActivityFeedList.js';
import { AttendanceCalendar } from './components/AttendanceCalendar.js';
import { DailyTargetsGrid } from './components/DailyTargetsGrid.js';
import { DualWaveChart } from './components/DualWaveChart.js';
import { FocusHighlightCards } from './components/FocusHighlightCards.js';
import { MuscleLoadCard } from './components/MuscleLoadCard.js';
import { OverviewHeroCard } from './components/OverviewHeroCard.js';

export function DashboardView() {
  const { timeRange, units, setActiveNav, setWorkoutsTab } = useShellPreferences();
  const [calendarMonth, setCalendarMonth] = useState<string>(() => getCurrentMonthIso());

  const dashboardQuery = useQuery(
    dashboardQueryOptions(wb2Client, { range: timeRange, month: calendarMonth }),
  );

  const data = dashboardQuery.data;

  const missingSources = data
    ? [
        !data.availability.hasFitbodData && !data.availability.hasAnyFitbodCache
          ? 'Fitbod MCP'
          : null,
        !data.availability.hasGoogleHealthData && !data.availability.hasAnyGoogleHealthCache
          ? 'Google Health'
          : null,
      ].filter((label): label is string => label !== null)
    : [];

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h1 className="display-type text-3xl text-ink">Dashboard</h1>
          <p className="text-xs text-muted">
            Cache-backed overview across Fitbod Workouts and Google Health Metrics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data && (
            <span className="text-xs font-medium px-2.5 py-1 rounded-full border border-line bg-surface text-muted num">
              Fitbod: {formatSyncFreshness(data.sources.fitbod.lastSyncedAt)} · Google Health:{' '}
              {formatSyncFreshness(data.sources.googleHealth.lastSyncedAt)}
            </span>
          )}
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-surface-2 text-ink num">
            {formatTimeRangeLabel(timeRange)} · {units === 'imperial' ? 'US Imperial' : 'Metric'}
          </span>
        </div>
      </div>

      {/* Fetch error state */}
      {dashboardQuery.isError && (
        <div
          role="alert"
          className="rounded-[18px] border border-line bg-danger-soft px-4 py-3 text-xs text-ink flex flex-wrap items-center justify-between gap-3"
        >
          <span>
            Unable to load cached dashboard metrics right now. Check that the local server is
            running and retry.
          </span>
          <button
            type="button"
            onClick={() => void dashboardQuery.refetch()}
            className="min-h-8 px-3 py-1 rounded-lg bg-surface border border-line-strong text-ink font-bold transition hover:bg-surface-2"
          >
            Retry
          </button>
        </div>
      )}

      {/* Initial loading skeleton */}
      {dashboardQuery.isLoading && !data && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5" aria-busy="true">
          <div className="xl:col-span-8 space-y-5">
            <div className="h-64 rounded-[18px] border border-line bg-surface animate-pulse" />
            <div className="h-60 rounded-[18px] border border-line bg-surface animate-pulse" />
          </div>
          <div className="xl:col-span-4 space-y-5">
            <div className="h-64 rounded-[18px] border border-line bg-surface animate-pulse" />
            <div className="h-48 rounded-[18px] border border-line bg-surface animate-pulse" />
          </div>
        </div>
      )}

      {/* Populated / partial-source Cockpit */}
      {data && (
        <>
          {missingSources.length > 0 && (
            <div
              data-testid="dashboard-partial-source-notice"
              className="rounded-[18px] border border-line bg-surface px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <span className="text-muted">
                <strong className="text-ink">
                  {missingSources.length === 2
                    ? 'No cached fitness data yet:'
                    : `${missingSources[0]} not populated yet:`}
                </strong>{' '}
                {missingSources.length === 2
                  ? 'Connect Fitbod MCP and Google Health in Settings to populate your Cockpit.'
                  : `Showing available metrics from your other connected source. Connect ${missingSources[0]} in Settings to fill the remaining widgets.`}
              </span>
              <button
                type="button"
                onClick={() => setActiveNav('settings')}
                className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
              >
                <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Connect in Settings</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Center Cockpit (8 columns) */}
            <div className="xl:col-span-8 space-y-5 min-w-0">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <OverviewHeroCard
                  range={data.range}
                  windowDays={data.windowDays}
                  overview={data.overview}
                  units={units}
                />
                <DailyTargetsGrid dailyTargets={data.dailyTargets} units={units} />
              </div>

              <DualWaveChart
                waveSeries={data.waveSeries}
                waveGranularity={data.waveGranularity}
                units={units}
              />

              <FocusHighlightCards
                availability={data.availability}
                recentPrs={data.recentPrs}
                muscleLoad={data.muscleLoad}
                recovery={data.dailyTargets.recovery}
                units={units}
                onNavigate={setActiveNav}
                onViewPrs={() => {
                  setWorkoutsTab('prs');
                  setActiveNav('workouts-biometrics');
                }}
              />

              <ActivityFeedList
                variant="compact"
                onViewAll={() => {
                  setWorkoutsTab('feed');
                  setActiveNav('workouts-biometrics');
                }}
                onOpenSettings={() => setActiveNav('settings')}
              />
            </div>

            {/* Right Rail (4 columns) */}
            <aside aria-label="Training calendar and muscle balance" className="xl:col-span-4 space-y-5 min-w-0">
              <AskWb2RightRailWidget />
              <AttendanceCalendar
                attendance={data.attendance}
                onPrevMonth={() => setCalendarMonth((m) => shiftMonthIso(m, -1))}
                onNextMonth={() => setCalendarMonth((m) => shiftMonthIso(m, 1))}
              />
              <MuscleLoadCard
                muscleLoad={data.muscleLoad}
                range={data.range}
                onNavigate={setActiveNav}
              />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
