import { formatPersonalRecordValue } from '@wb2/core/format';
import type {
  BiometricBaselineRange,
  DashboardAvailability,
  DashboardMuscleLoad,
  DashboardPersonalRecord,
  DashboardRecoverySummary,
  NavDestination,
  UnitSystem,
} from '@wb2/core/types';
import { ArrowRight } from 'lucide-react';

export interface FocusHighlightCardsProps {
  availability: DashboardAvailability;
  recentPrs: readonly DashboardPersonalRecord[];
  muscleLoad: DashboardMuscleLoad;
  recovery: DashboardRecoverySummary;
  units: UnitSystem;
  onNavigate: (dest: NavDestination) => void;
  onViewPrs?: () => void;
}

function summarizeRange(label: string, value: number | null, unit: string, range: BiometricBaselineRange): string {
  if (value === null) {
    return `${label} —`;
  }
  if (range.min !== null && range.max !== null) {
    return `${label} ${value.toFixed(0)} ${unit} (${range.min}–${range.max})`;
  }
  if (range.status === 'building') {
    return `${label} ${value.toFixed(0)} ${unit} (building ${range.sampleCount}/${range.minRequiredSamples}d)`;
  }
  return `${label} ${value.toFixed(0)} ${unit}`;
}

export function FocusHighlightCards({
  availability,
  recentPrs,
  muscleLoad,
  recovery,
  units,
  onNavigate,
  onViewPrs,
}: FocusHighlightCardsProps) {
  const topPr = recentPrs[0] ?? null;
  const neglected = muscleLoad.neglected;
  const hasFitbodCache = availability.hasFitbodData || availability.hasAnyFitbodCache;
  const hasGoogleHealthCache =
    availability.hasGoogleHealthData || availability.hasAnyGoogleHealthCache;

  const prDestination: NavDestination = hasFitbodCache ? 'workouts-biometrics' : 'settings';
  const balanceDestination: NavDestination = hasFitbodCache ? 'ask-wb2' : 'settings';
  const recoveryDestination: NavDestination = hasGoogleHealthCache ? 'ask-wb2' : 'settings';

  const recoveryTitle = (() => {
    if (!hasGoogleHealthCache && recovery.latestHrvMs === null && recovery.latestRhrBpm === null) {
      return 'Recovery Pending';
    }
    const hrv = recovery.hrvRange.status;
    const rhr = recovery.rhrRange.status;
    if (hrv === 'below' || rhr === 'above') {
      return 'Outside Personal Range';
    }
    if (hrv === 'building' && rhr === 'building') {
      return 'Building Baseline';
    }
    if (hrv === 'in-range' || rhr === 'in-range') {
      return 'Recovery In Range';
    }
    if (hrv === 'above' || rhr === 'below') {
      return 'Above Baseline';
    }
    return 'Recovery Biometrics';
  })();

  const recoveryDetail = (() => {
    if (recovery.latestHrvMs === null && recovery.latestRhrBpm === null) {
      return 'Sync Google Health to compare raw HRV & RHR against your personal baseline range.';
    }
    const hrvText = summarizeRange('HRV', recovery.latestHrvMs, 'ms', recovery.hrvRange);
    const rhrText = summarizeRange('RHR', recovery.latestRhrBpm, 'bpm', recovery.rhrRange);
    return `${hrvText} · ${rhrText}.`;
  })();

  return (
    <div
      aria-label="Focus highlights"
      className="grid grid-cols-1 sm:grid-cols-3 gap-4"
    >
      {/* Accent Block: Recent PRs */}
      <article className="rounded-[18px] bg-accent text-accent-ink p-5 flex flex-col justify-between min-h-40 gap-3">
        <div>
          <h3 className="text-base font-black leading-tight">
            {topPr ? topPr.exerciseName : 'Recent PRs'}
          </h3>
          <p className="text-xs opacity-90 mt-1.5 num">
            {topPr
              ? `${formatPersonalRecordValue(topPr.value, topPr.unit, units)} (${topPr.metricType.replaceAll('_', ' ')})${
                  recentPrs.length > 1 ? ` · +${recentPrs.length - 1} more in range` : ''
                }`
              : hasFitbodCache
                ? 'No new personal records logged in this date range.'
                : 'Connect Fitbod MCP in Settings to surface recent PRs.'}
          </p>
        </div>
        <div className="flex items-center justify-between pt-2">
          <span className="text-xs font-bold">Fitbod PRs</span>
          <button
            type="button"
            aria-label={hasFitbodCache ? 'View PRs in Workouts & Biometrics' : 'Open Settings to connect Fitbod'}
            onClick={() => {
              if (hasFitbodCache && onViewPrs) {
                onViewPrs();
                return;
              }
              onNavigate(prDestination);
            }}
            className="min-w-8 min-h-8 w-8 h-8 rounded-full flex items-center justify-center bg-invert/20 text-accent-ink transition hover:bg-invert/30"
          >
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </article>

      {/* Surface Block: Neglected Muscle Balance */}
      <article className="rounded-[18px] border border-line bg-surface text-ink p-5 flex flex-col justify-between min-h-40 gap-3">
        <div>
          <h3 className="text-base font-black leading-tight">
            {neglected ? `${neglected.muscleGroup} Under-Hit` : muscleLoad.items.length > 0 ? 'Balanced Load' : 'Muscle Balance'}
          </h3>
          <p className="text-xs text-muted mt-1.5 num">
            {neglected
              ? `${neglected.percentage}% of top group (${neglected.setsCount} sets). Schedule a targeted Workout to close the gap.`
              : muscleLoad.items.length > 0
                ? 'All tracked muscle groups are at or above 60% of your top group.'
                : 'Connect Fitbod MCP in Settings to track weekly muscle balance.'}
          </p>
        </div>
        <div className="flex items-center justify-between pt-2">
          <span className={`text-xs font-bold ${neglected ? 'text-danger' : 'text-accent'}`}>
            Muscle Balance
          </span>
          <button
            type="button"
            aria-label={hasFitbodCache ? 'Ask WB2 about muscle balance' : 'Open Settings to connect Fitbod'}
            onClick={() => onNavigate(balanceDestination)}
            className="min-w-8 min-h-8 w-8 h-8 rounded-full flex items-center justify-center bg-accent text-accent-ink transition hover:opacity-90"
          >
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </article>

      {/* Inverted Block: Recovery Status vs Personal Ranges */}
      <article className="rounded-[18px] border border-line bg-invert text-invert-ink p-5 flex flex-col justify-between min-h-40 gap-3">
        <div>
          <h3 className="text-base font-black leading-tight">{recoveryTitle}</h3>
          <p className="text-xs text-invert-ink/80 mt-1.5 num">{recoveryDetail}</p>
        </div>
        <div className="flex items-center justify-between pt-2">
          <span className="text-xs font-bold text-accent">Google Health</span>
          <button
            type="button"
            aria-label={hasGoogleHealthCache ? 'Ask WB2 about recovery status' : 'Open Settings to connect Google Health'}
            onClick={() => onNavigate(recoveryDestination)}
            className="min-w-8 min-h-8 w-8 h-8 rounded-full flex items-center justify-center bg-accent text-accent-ink transition hover:opacity-90"
          >
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </article>
    </div>
  );
}
