import {
  formatCalories,
  formatDistance,
  formatDuration,
  formatShortDateTime,
  formatVolume,
  formatWorkKj,
} from '@wb2/core/format';
import type {
  UnifiedFeedItem,
  UnitSystem,
  UpsertDedupOverrideInput,
} from '@wb2/core/types';
import { ChevronDown, ChevronUp, GitCompareArrows, Trophy } from 'lucide-react';
import { ActivityDrillDown } from './ActivityDrillDown.js';
import { DedupControlDrawer } from './DedupControlDrawer.js';
import { WorkoutDrillDown } from './WorkoutDrillDown.js';

export interface FeedRowProps {
  item: UnifiedFeedItem;
  units: UnitSystem;
  expanded: boolean;
  dedupOpen: boolean;
  isMutatingDedup: boolean;
  dedupError: string | null;
  onToggleExpand: () => void;
  onToggleDedup: () => void;
  onUpsertOverride: (input: UpsertDedupOverrideInput) => void;
  onResetOverride: (overrideId: string) => void;
}

function formatPrimaryMetric(item: UnifiedFeedItem, units: UnitSystem): string | null {
  if (item.source === 'fitbod' && item.totalVolumeKg !== null && item.totalVolumeKg > 0) {
    return formatVolume(item.totalVolumeKg, units);
  }
  if (item.distanceM !== null && item.distanceM > 0) {
    return formatDistance(item.distanceM, units);
  }
  if (item.caloriesKcal !== null && item.caloriesKcal > 0) {
    return formatCalories(item.caloriesKcal);
  }
  return null;
}

export function FeedRow({
  item,
  units,
  expanded,
  dedupOpen,
  isMutatingDedup,
  dedupError,
  onToggleExpand,
  onToggleDedup,
  onUpsertOverride,
  onResetOverride,
}: FeedRowProps) {
  const domainLabel = item.kind === 'workout' ? 'Workout' : 'Activity';
  const sourceLabel =
    item.source === 'fitbod'
      ? 'Fitbod'
      : item.source === 'peloton'
        ? 'Peloton'
        : 'Google Health';
  const sourceBadgeClass =
    item.source === 'fitbod'
      ? 'bg-accent text-accent-ink'
      : item.source === 'peloton'
        ? 'bg-accent-soft text-accent'
        : 'bg-accent-2-soft text-accent-2';

  const peloton = item.peloton ?? null;
  const primaryMetric = formatPrimaryMetric(item, units);
  const outputKjLabel =
    peloton?.totalOutputKj !== null &&
    peloton?.totalOutputKj !== undefined &&
    peloton.totalOutputKj > 0
      ? formatWorkKj(peloton.totalOutputKj)
      : null;
  const showSecondaryPelotonTitle =
    peloton !== null &&
    item.kind === 'workout' &&
    item.totalVolumeKg !== null &&
    item.totalVolumeKg > 0;
  const keptBothCount = item.keptBothLinks?.length ?? 0;
  const prCount = item.prCount ?? 0;
  const hasOverlapControls =
    item.duplicateCount > 0 || keptBothCount > 0 || item.linkedDuplicates.length > 0 || item.activeOverride !== null;

  return (
    <li className="rounded-xl border border-line bg-bg p-3.5 transition hover:border-line-strong">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggleExpand}
          className="flex-1 min-w-0 text-left flex items-start justify-between gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${sourceBadgeClass}`}
              >
                {domainLabel} · {sourceLabel}
              </span>
              {peloton && item.source !== 'peloton' && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-soft text-accent">
                  + Peloton
                </span>
              )}
              {peloton?.isTotalWorkPr && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2">
                  <Trophy className="w-2.5 h-2.5" aria-hidden="true" />
                  <span>Output PR</span>
                </span>
              )}
              {item.isDuplicate && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border border-line bg-surface-2 text-muted">
                  Duplicate
                </span>
              )}
              {prCount > 0 && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2 num">
                  <Trophy className="w-2.5 h-2.5" aria-hidden="true" />
                  <span>
                    {prCount} {prCount === 1 ? 'PR' : 'PRs'}
                  </span>
                </span>
              )}
            </div>

            <div className="text-sm font-bold text-ink truncate">{item.name}</div>
            {showSecondaryPelotonTitle && (
              <div className="text-xs font-medium text-accent truncate">{peloton.displayTitle}</div>
            )}
            <div className="text-xs text-muted num">
              {formatShortDateTime(item.startedAt)} · {formatDuration(item.durationSec)}
              {primaryMetric ? ` · ${primaryMetric}` : ''}
              {outputKjLabel ? ` · ${outputKjLabel}` : ''}
            </div>
          </div>

          <span className="shrink-0 mt-1 text-muted" aria-hidden="true">
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {hasOverlapControls && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {item.duplicateCount > 0 && (
              <button
                type="button"
                aria-expanded={dedupOpen}
                aria-label={`Overlap · ${item.duplicateCount} for ${item.name}`}
                onClick={onToggleDedup}
                className="min-h-7 px-2.5 py-0.5 rounded-full border border-line-strong bg-surface text-ink text-[11px] font-semibold inline-flex items-center gap-1 transition hover:bg-surface-2 num"
              >
                <GitCompareArrows className="w-3 h-3 text-accent-2" aria-hidden="true" />
                <span>Overlap · {item.duplicateCount}</span>
              </button>
            )}
            {keptBothCount > 0 && (
              <button
                type="button"
                aria-expanded={dedupOpen}
                aria-label={`Kept both for ${item.name}`}
                onClick={onToggleDedup}
                className="min-h-7 px-2.5 py-0.5 rounded-full border border-line bg-ok-soft text-ok text-[11px] font-semibold inline-flex items-center gap-1 transition hover:opacity-90"
              >
                <GitCompareArrows className="w-3 h-3" aria-hidden="true" />
                <span>Kept both</span>
              </button>
            )}
            {item.duplicateCount === 0 && keptBothCount === 0 && item.activeOverride !== null && (
              <button
                type="button"
                aria-expanded={dedupOpen}
                aria-label={`Override for ${item.name}`}
                onClick={onToggleDedup}
                className="min-h-7 px-2.5 py-0.5 rounded-full border border-line-strong bg-surface text-muted text-[11px] font-semibold inline-flex items-center gap-1 transition hover:text-ink"
              >
                <GitCompareArrows className="w-3 h-3" aria-hidden="true" />
                <span>Override</span>
              </button>
            )}
          </div>
        )}
      </div>

      {dedupOpen && (
        <DedupControlDrawer
          item={item}
          units={units}
          isMutating={isMutatingDedup}
          errorMessage={dedupError}
          onUpsertOverride={onUpsertOverride}
          onResetOverride={onResetOverride}
        />
      )}

      {expanded &&
        (item.kind === 'workout' ? (
          <WorkoutDrillDown workoutId={item.id} units={units} />
        ) : (
          <ActivityDrillDown activityId={item.id} units={units} />
        ))}
    </li>
  );
}
