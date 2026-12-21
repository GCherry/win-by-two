import { formatTimeRangeLabel } from '@wb2/core/format';
import type { KeyboardEvent } from 'react';
import { useShellPreferences, type WorkoutsTab } from '../../app/providers.js';
import { ActivityFeedList } from './components/ActivityFeedList.js';
import { DailyBiometricsPanel } from './components/DailyBiometricsPanel.js';
import { PersonalRecordsPanel } from './components/PersonalRecordsPanel.js';

const WORKOUTS_TABS: readonly { id: WorkoutsTab; label: string }[] = [
  { id: 'feed', label: 'Feed' },
  { id: 'prs', label: 'PR History' },
  { id: 'biometrics', label: 'Daily Biometrics' },
];

export function WorkoutsBiometricsView() {
  const { timeRange, units, workoutsTab, setWorkoutsTab, setActiveNav } = useShellPreferences();

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % WORKOUTS_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + WORKOUTS_TABS.length) % WORKOUTS_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = WORKOUTS_TABS.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = WORKOUTS_TABS[nextIndex]!;
    setWorkoutsTab(nextTab.id);
    const tabs = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[nextIndex]?.focus();
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <section className="rounded-[18px] border border-line bg-surface p-6 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="display-type text-3xl text-ink">Workouts &amp; Biometrics</h1>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-surface-2 text-ink num">
            {formatTimeRangeLabel(timeRange)} · {units === 'imperial' ? 'US Imperial' : 'Metric'}
          </span>
        </div>
        <p className="text-sm text-muted max-w-2xl">
          Unified Fitbod Workouts, Google Health Activities, personal record history, and raw daily
          Health Metrics.
        </p>

        <div
          role="tablist"
          aria-label="Workouts and Biometrics views"
          className="pt-2 inline-flex flex-wrap items-center p-1 rounded-xl border border-line-strong bg-bg gap-1"
        >
          {WORKOUTS_TABS.map((tab, index) => {
            const isSelected = workoutsTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`workouts-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`workouts-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setWorkoutsTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`min-h-9 px-3.5 py-1.5 rounded-lg text-xs transition ${
                  isSelected
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Active Tab Panel */}
      <div
        id={`workouts-panel-${workoutsTab}`}
        role="tabpanel"
        aria-labelledby={`workouts-tab-${workoutsTab}`}
      >
        {workoutsTab === 'feed' && (
          <ActivityFeedList variant="full" onOpenSettings={() => setActiveNav('settings')} />
        )}
        {workoutsTab === 'prs' && <PersonalRecordsPanel />}
        {workoutsTab === 'biometrics' && <DailyBiometricsPanel />}
      </div>
    </div>
  );
}
