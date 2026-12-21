import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatTimeRangeLabel } from '@wb2/core/format';
import {
  deleteDedupOverrideMutationOptions,
  unifiedFeedQueryOptions,
  upsertDedupOverrideMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type { FeedSourceFilter, UpsertDedupOverrideInput } from '@wb2/core/types';
import { ArrowRight, Settings } from 'lucide-react';
import { useState } from 'react';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';
import { FeedRow } from './FeedRow.js';

export interface ActivityFeedListProps {
  variant: 'compact' | 'full';
  onViewAll?: () => void;
  onOpenSettings?: () => void;
}

const SOURCE_FILTERS: readonly { id: FeedSourceFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'fitbod', label: 'Fitbod' },
  { id: 'google-health', label: 'Google Health' },
];

export function ActivityFeedList({
  variant,
  onViewAll,
  onOpenSettings,
}: ActivityFeedListProps) {
  const { timeRange, units } = useShellPreferences();
  const queryClient = useQueryClient();

  const [sourceFilter, setSourceFilter] = useState<FeedSourceFilter>('all');
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [dedupOpenIds, setDedupOpenIds] = useState<Record<string, boolean>>({});
  const [dedupErrors, setDedupErrors] = useState<Record<string, string | null>>({});

  const feedQuery = useQuery(
    unifiedFeedQueryOptions(wb2Client, {
      range: timeRange,
      source: sourceFilter,
      includeDuplicates: variant === 'full' ? showDuplicates : false,
      limit: variant === 'compact' ? 5 : 200,
    }),
  );

  const data = feedQuery.data;

  const invalidateAfterDedup = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: wb2Keys.feeds() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.workoutDetails() }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.activityDetails() }),
    ]);
  };

  const upsertMutation = useMutation({
    ...upsertDedupOverrideMutationOptions(wb2Client),
    onSuccess: async () => {
      await invalidateAfterDedup();
    },
  });

  const deleteMutation = useMutation({
    ...deleteDedupOverrideMutationOptions(wb2Client),
    onSuccess: async () => {
      await invalidateAfterDedup();
    },
  });

  const isMutatingDedup = upsertMutation.isPending || deleteMutation.isPending;

  const handleUpsertOverride = (itemId: string, input: UpsertDedupOverrideInput) => {
    setDedupErrors((prev) => ({ ...prev, [itemId]: null }));
    upsertMutation.mutate(input, {
      onError: (err) => {
        setDedupErrors((prev) => ({
          ...prev,
          [itemId]:
            err instanceof Error ? err.message : 'Unable to save deduplication preference.',
        }));
      },
    });
  };

  const handleResetOverride = (itemId: string, overrideId: string) => {
    setDedupErrors((prev) => ({ ...prev, [itemId]: null }));
    deleteMutation.mutate(overrideId, {
      onError: (err) => {
        setDedupErrors((prev) => ({
          ...prev,
          [itemId]:
            err instanceof Error ? err.message : 'Unable to reset deduplication preference.',
        }));
      },
    });
  };

  const headingId = variant === 'compact' ? 'recent-feed-compact-heading' : 'recent-feed-full-heading';
  const totalDeduplicated = data?.counts.totalDeduplicated ?? 0;
  const hiddenDuplicates = data?.counts.hiddenDuplicates ?? 0;

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[18px] border border-line bg-surface p-5 space-y-4"
    >
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 id={headingId} className="text-sm font-extrabold text-ink">
            Recent Workouts &amp; Activities
          </h2>
          {data && (
            <p className="text-[11px] text-muted num">
              {variant === 'compact' && totalDeduplicated > data.items.length
                ? `${formatTimeRangeLabel(timeRange)} · Showing ${data.items.length} of ${totalDeduplicated}`
                : `${formatTimeRangeLabel(timeRange)} · ${data.counts.workouts} ${
                    data.counts.workouts === 1 ? 'Workout' : 'Workouts'
                  } · ${data.counts.activities} ${
                    data.counts.activities === 1 ? 'Activity' : 'Activities'
                  }`}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter by source"
            className="inline-flex items-center p-0.5 rounded-xl border border-line-strong bg-bg"
          >
            {SOURCE_FILTERS.map((opt) => {
              const isSelected = sourceFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSourceFilter(opt.id)}
                  className={`min-h-7 px-2.5 py-0.5 rounded-lg text-xs transition ${
                    isSelected
                      ? 'bg-accent text-accent-ink font-bold'
                      : 'text-muted hover:text-ink font-medium'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {variant === 'full' && data && (hiddenDuplicates > 0 || showDuplicates) && (
            <button
              type="button"
              aria-pressed={showDuplicates}
              onClick={() => setShowDuplicates((prev) => !prev)}
              className={`min-h-8 px-2.5 py-1 rounded-xl text-xs font-semibold transition num ${
                showDuplicates
                  ? 'bg-accent-2-soft text-accent-2 border border-line-strong'
                  : 'border border-line-strong bg-bg text-ink hover:bg-surface-2'
              }`}
            >
              {showDuplicates
                ? `Hide duplicates (${hiddenDuplicates})`
                : `Show hidden duplicates (${hiddenDuplicates})`}
            </button>
          )}

          {variant === 'compact' && onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="min-h-8 px-2.5 py-1 rounded-xl border border-line-strong bg-bg text-ink text-xs font-bold inline-flex items-center gap-1 transition hover:bg-surface-2 num"
            >
              <span>{data ? `View all (${totalDeduplicated})` : 'View all'}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Loading skeleton */}
      {feedQuery.isLoading && !data && (
        <div className="space-y-2.5" aria-busy="true" aria-label="Loading recent feed">
          <div className="h-16 rounded-xl bg-surface-2 animate-pulse" />
          <div className="h-16 rounded-xl bg-surface-2 animate-pulse" />
          <div className="h-16 rounded-xl bg-surface-2 animate-pulse" />
        </div>
      )}

      {/* Error state */}
      {feedQuery.isError && (
        <div
          role="alert"
          className="rounded-xl border border-line bg-danger-soft px-4 py-3 text-xs text-ink flex flex-wrap items-center justify-between gap-3"
        >
          <span>Unable to load recent Workouts and Activities right now.</span>
          <button
            type="button"
            onClick={() => void feedQuery.refetch()}
            className="min-h-8 px-3 py-1 rounded-lg border border-line-strong bg-surface text-ink font-bold transition hover:bg-surface-2"
          >
            Retry
          </button>
        </div>
      )}

      {/* Empty states */}
      {data && data.items.length === 0 && (
        <div className="rounded-xl border border-line bg-surface-2 p-6 text-center space-y-2.5">
          {sourceFilter !== 'all' ? (
            <>
              <p className="text-xs font-semibold text-ink">
                No {sourceFilter === 'fitbod' ? 'Fitbod Workouts' : 'Google Health Activities'} in{' '}
                {formatTimeRangeLabel(timeRange)}.
              </p>
              <button
                type="button"
                onClick={() => setSourceFilter('all')}
                className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink text-xs font-bold transition hover:opacity-90"
              >
                Show all sources
              </button>
            </>
          ) : (
            <>
              <p className="text-xs font-semibold text-ink">
                No Workouts or Activities cached for {formatTimeRangeLabel(timeRange)}.
              </p>
              <p className="text-[11px] text-muted">
                Connect Fitbod MCP or Google Health and sync to populate this feed.
              </p>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
                >
                  <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Connect in Settings</span>
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Feed rows */}
      {data && data.items.length > 0 && (
        <ul className="space-y-2.5">
          {data.items.map((item) => (
            <FeedRow
              key={item.id}
              item={item}
              units={units}
              expanded={Boolean(expandedIds[item.id])}
              dedupOpen={Boolean(dedupOpenIds[item.id])}
              isMutatingDedup={isMutatingDedup}
              dedupError={dedupErrors[item.id] ?? null}
              onToggleExpand={() =>
                setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
              }
              onToggleDedup={() =>
                setDedupOpenIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
              }
              onUpsertOverride={(input) => handleUpsertOverride(item.id, input)}
              onResetOverride={(overrideId) => handleResetOverride(item.id, overrideId)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
