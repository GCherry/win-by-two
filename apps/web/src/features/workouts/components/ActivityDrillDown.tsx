import { useQuery } from '@tanstack/react-query';
import {
  formatCalories,
  formatCount,
  formatDistance,
  formatDuration,
  formatPace,
  formatShortDateTime,
} from '@wb2/core/format';
import { activityDetailQueryOptions } from '@wb2/core/hooks';
import type { UnitSystem } from '@wb2/core/types';
import { wb2Client } from '../../../app/providers.js';

export interface ActivityDrillDownProps {
  activityId: string;
  units: UnitSystem;
}

interface MetricTile {
  label: string;
  value: string;
}

const METERS_TO_FEET = 3.280839895;

function formatElevation(elevationGainM: number, units: UnitSystem): string {
  if (units === 'imperial') {
    return `${formatCount(elevationGainM * METERS_TO_FEET)} ft`;
  }
  return `${formatCount(elevationGainM)} m`;
}

export function ActivityDrillDown({ activityId, units }: ActivityDrillDownProps) {
  const detailQuery = useQuery(activityDetailQueryOptions(wb2Client, activityId, true));
  const detail = detailQuery.data;

  if (detailQuery.isLoading && !detail) {
    return (
      <div className="space-y-2.5 pt-3" aria-busy="true" aria-label="Loading Activity details">
        <div className="h-10 rounded-xl bg-surface-2 animate-pulse" />
        <div className="h-16 rounded-xl bg-surface-2 animate-pulse" />
      </div>
    );
  }

  if (detailQuery.isError) {
    return (
      <div
        role="alert"
        className="mt-3 rounded-xl border border-line bg-danger-soft px-3 py-2.5 text-xs text-ink flex flex-wrap items-center justify-between gap-2"
      >
        <span>Unable to load session metrics for this Activity.</span>
        <button
          type="button"
          onClick={() => void detailQuery.refetch()}
          className="min-h-7 px-2.5 py-1 rounded-lg border border-line-strong bg-surface text-ink font-bold transition hover:bg-surface-2"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!detail) {
    return null;
  }

  const { activity, metrics } = detail;
  const pace =
    activity.distanceM !== null && activity.durationSec > 0
      ? formatPace(activity.durationSec, activity.distanceM, units)
      : null;

  const tiles: MetricTile[] = [];
  if (metrics.exerciseType) {
    tiles.push({ label: 'Type', value: metrics.exerciseType });
  }
  if (activity.durationSec > 0) {
    tiles.push({ label: 'Duration', value: formatDuration(activity.durationSec) });
  }
  if (activity.distanceM !== null && activity.distanceM > 0) {
    tiles.push({ label: 'Distance', value: formatDistance(activity.distanceM, units) });
  }
  if (pace) {
    tiles.push({ label: 'Avg Pace', value: pace });
  }
  if (activity.caloriesKcal !== null && activity.caloriesKcal > 0) {
    tiles.push({ label: 'Calories', value: formatCalories(activity.caloriesKcal) });
  }
  if (metrics.avgHeartRateBpm !== null) {
    tiles.push({ label: 'Avg HR', value: `${Math.round(metrics.avgHeartRateBpm)} bpm` });
  }
  if (metrics.maxHeartRateBpm !== null) {
    tiles.push({ label: 'Max HR', value: `${Math.round(metrics.maxHeartRateBpm)} bpm` });
  }
  if (metrics.activeZoneMinutes !== null) {
    tiles.push({ label: 'AZM', value: `${formatCount(metrics.activeZoneMinutes)} min` });
  }
  if (metrics.steps !== null) {
    tiles.push({ label: 'Steps', value: formatCount(metrics.steps) });
  }
  if (metrics.elevationGainM !== null) {
    tiles.push({
      label: 'Elevation',
      value: formatElevation(metrics.elevationGainM, units),
    });
  }

  const hasExtraMetrics =
    metrics.exerciseType !== null ||
    metrics.avgHeartRateBpm !== null ||
    metrics.maxHeartRateBpm !== null ||
    metrics.activeZoneMinutes !== null ||
    metrics.steps !== null ||
    metrics.elevationGainM !== null ||
    (activity.distanceM !== null && activity.distanceM > 0) ||
    (activity.caloriesKcal !== null && activity.caloriesKcal > 0);

  return (
    <div className="pt-3 space-y-3 border-t border-line mt-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted num">
        <span>
          <strong className="text-ink font-semibold">Start:</strong>{' '}
          {formatShortDateTime(activity.startedAt)}
        </span>
        <span>
          <strong className="text-ink font-semibold">End:</strong>{' '}
          {formatShortDateTime(activity.endedAt)}
        </span>
      </div>

      {tiles.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {tiles.map((tile) => (
            <div key={tile.label} className="rounded-xl bg-surface-2 px-3 py-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                {tile.label}
              </dt>
              <dd className="text-sm font-extrabold text-ink num mt-0.5">{tile.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {!hasExtraMetrics && (
        <p className="text-xs text-muted">
          No extra session metrics were recorded for this Activity.
        </p>
      )}
    </div>
  );
}
