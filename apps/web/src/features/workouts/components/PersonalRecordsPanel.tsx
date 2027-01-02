import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { matchesPersonalRecordQuery } from '@wb2/core/domain';
import {
  formatPersonalRecordValue,
  formatPrMetricLabel,
  formatShortDate,
  formatTimeRangeLabel,
} from '@wb2/core/format';
import { personalRecordsQueryOptions } from '@wb2/core/hooks';
import { LayoutGrid, RotateCcw, Table2, Trophy, X } from 'lucide-react';
import { useState } from 'react';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';
import { PersonalRecordsCombobox } from './PersonalRecordsCombobox.js';
import {
  formatPrEmptyStateMessage,
  groupPersonalRecordsByExercise,
} from './personal-records-search-ui.js';

type PrViewMode = 'table' | 'grouped';

export function PersonalRecordsPanel() {
  const { timeRange, units } = useShellPreferences();
  const [selectedMuscleGroup, setSelectedMuscleGroup] = useState<string | null>(null);
  const [selectedExercise, setSelectedExercise] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [viewMode, setViewMode] = useState<PrViewMode>('table');

  const trimmedQuery = selectedExercise ? '' : searchText.trim();

  const prQuery = useQuery({
    ...personalRecordsQueryOptions(wb2Client, {
      range: timeRange,
      exercise: selectedExercise ?? undefined,
      muscleGroup: selectedMuscleGroup ?? undefined,
      q: trimmedQuery || undefined,
    }),
    placeholderData: keepPreviousData,
  });

  const data = prQuery.data;
  const muscleGroups = data?.muscleGroups ?? [];
  const exerciseDirectory = data?.exerciseDirectory ?? [];
  const exercises = data?.exercises ?? [];

  // Only apply instant client-side narrowing when placeholder `data` is a strict superset of
  // the requested filter (same range, no conflicting prior exercise/q, and either unfiltered or
  // matching the same muscleGroup). Disjoint switches keep previous rows softly dimmed until
  // the authoritative response arrives, avoiding false "No personal records" flashes.
  const canClientFilterPlaceholder =
    data !== undefined &&
    prQuery.isPlaceholderData &&
    data.range === timeRange &&
    data.exercise === null &&
    data.q === null &&
    (data.muscleGroup === null ||
      (selectedMuscleGroup !== null &&
        data.muscleGroup.toLowerCase() === selectedMuscleGroup.toLowerCase()));

  const visibleRecords =
    data === undefined
      ? []
      : canClientFilterPlaceholder
        ? data.records.filter((record) => {
            if (
              selectedMuscleGroup &&
              record.muscleGroup?.toLowerCase() !== selectedMuscleGroup.toLowerCase()
            ) {
              return false;
            }
            if (
              selectedExercise &&
              record.exerciseName.toLowerCase() !== selectedExercise.toLowerCase()
            ) {
              return false;
            }
            if (trimmedQuery && !matchesPersonalRecordQuery(record, trimmedQuery)) {
              return false;
            }
            return true;
          })
        : data.records;

  const visibleCount = canClientFilterPlaceholder
    ? visibleRecords.length
    : (data?.totalCount ?? 0);

  const rangeTotalPrCount =
    exerciseDirectory.length > 0
      ? exerciseDirectory.reduce((sum, item) => sum + item.prCount, 0)
      : null;

  const hasActiveFilters = Boolean(selectedMuscleGroup || selectedExercise || trimmedQuery);

  const handleToggleMuscleGroup = (muscleGroup: string) => {
    const isSame = selectedMuscleGroup?.toLowerCase() === muscleGroup.toLowerCase();
    if (isSame) {
      setSelectedMuscleGroup(null);
      return;
    }
    setSelectedMuscleGroup(muscleGroup);
    if (selectedExercise) {
      const pinnedEntry = exerciseDirectory.find(
        (item) => item.exerciseName.toLowerCase() === selectedExercise.toLowerCase(),
      );
      if (
        !pinnedEntry?.muscleGroup ||
        pinnedEntry.muscleGroup.toLowerCase() !== muscleGroup.toLowerCase()
      ) {
        setSelectedExercise(null);
        setSearchText('');
      }
    }
  };

  const handleSelectMuscleGroupFromCombobox = (muscleGroup: string) => {
    setSelectedMuscleGroup(muscleGroup);
    setSelectedExercise(null);
    setSearchText('');
  };

  const handleSelectExerciseFromCombobox = (exerciseName: string, muscleGroup: string | null) => {
    setSelectedExercise(exerciseName);
    setSearchText(exerciseName);
    if (
      selectedMuscleGroup &&
      (!muscleGroup || muscleGroup.toLowerCase() !== selectedMuscleGroup.toLowerCase())
    ) {
      setSelectedMuscleGroup(null);
    }
  };

  const handleSearchInputChange = (nextValue: string) => {
    setSearchText(nextValue);
    if (selectedExercise !== null) {
      setSelectedExercise(null);
    }
  };

  const handleClearSearch = () => {
    setSearchText('');
    setSelectedExercise(null);
  };

  const handleResetFilters = () => {
    setSelectedMuscleGroup(null);
    setSelectedExercise(null);
    setSearchText('');
  };

  return (
    <section
      aria-labelledby="pr-history-heading"
      className="rounded-[18px] border border-line bg-surface p-5 space-y-4"
    >
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="pr-history-heading" className="text-sm font-extrabold text-ink">
            PR History
          </h2>
          {data && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-accent-2-soft text-accent-2 num">
              <Trophy className="w-3 h-3" aria-hidden="true" />
              <span>
                {visibleCount} {visibleCount === 1 ? 'PR' : 'PRs'}
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end">
          <PersonalRecordsCombobox
            value={searchText}
            selectedMuscleGroup={selectedMuscleGroup}
            selectedExercise={selectedExercise}
            muscleGroups={muscleGroups}
            exerciseDirectory={exerciseDirectory}
            fallbackExercises={exercises}
            onInputChange={handleSearchInputChange}
            onSelectMuscleGroup={handleSelectMuscleGroupFromCombobox}
            onSelectExercise={handleSelectExerciseFromCombobox}
            onClear={handleClearSearch}
          />

          <div
            role="group"
            aria-label="PR History view mode"
            className="inline-flex shrink-0 items-center p-0.5 rounded-xl border border-line-strong bg-bg"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'table'}
              onClick={() => setViewMode('table')}
              className={`inline-flex min-h-8 items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition ${
                viewMode === 'table'
                  ? 'bg-accent text-accent-ink font-bold'
                  : 'text-muted hover:text-ink font-medium'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Table</span>
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'grouped'}
              onClick={() => setViewMode('grouped')}
              className={`inline-flex min-h-8 items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition ${
                viewMode === 'grouped'
                  ? 'bg-accent text-accent-ink font-bold'
                  : 'text-muted hover:text-ink font-medium'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Grouped</span>
            </button>
          </div>
        </div>
      </div>

      {/* Option C: Responsive Body-Part Summary Strip */}
      {muscleGroups.length > 0 && (
        <div
          role="group"
          aria-label="Filter PRs by body part"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2"
        >
          {muscleGroups.map((group) => {
            const isSelected =
              selectedMuscleGroup?.toLowerCase() === group.muscleGroup.toLowerCase();
            return (
              <button
                key={group.muscleGroup}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleToggleMuscleGroup(group.muscleGroup)}
                className={`group flex flex-col justify-between gap-1.5 rounded-xl border px-3 py-2.5 text-left transition ${
                  isSelected
                    ? 'border-accent bg-accent-soft text-ink shadow-sm'
                    : 'border-line bg-bg text-ink hover:border-line-strong hover:bg-surface-2'
                }`}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="truncate text-xs font-bold text-ink">{group.muscleGroup}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold num ${
                      isSelected
                        ? 'bg-accent text-accent-ink'
                        : 'bg-accent-2-soft text-accent-2'
                    }`}
                  >
                    {group.prCount} {group.prCount === 1 ? 'PR' : 'PRs'}
                  </span>
                </div>
                <span className="text-[11px] font-medium text-muted num">
                  {group.exerciseCount} {group.exerciseCount === 1 ? 'exercise' : 'exercises'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Compact Active Filter Bar */}
      {hasActiveFilters && (
        <div
          data-testid="pr-active-filters"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-muted" aria-live="polite">
              {rangeTotalPrCount !== null && rangeTotalPrCount > 0
                ? `Showing ${visibleCount} of ${rangeTotalPrCount} ${rangeTotalPrCount === 1 ? 'PR' : 'PRs'}`
                : `Showing ${visibleCount} ${visibleCount === 1 ? 'PR' : 'PRs'}`}
            </span>

            {selectedMuscleGroup && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft pl-2.5 pr-1 py-0.5 text-[11px] font-bold text-accent">
                <span>Body part: {selectedMuscleGroup}</span>
                <button
                  type="button"
                  aria-label={`Remove ${selectedMuscleGroup} body part filter`}
                  onClick={() => setSelectedMuscleGroup(null)}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full hover:bg-surface text-accent"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            )}

            {selectedExercise && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface pl-2.5 pr-1 py-0.5 text-[11px] font-bold text-ink border border-line-strong">
                <span>Exercise: {selectedExercise}</span>
                <button
                  type="button"
                  aria-label={`Remove ${selectedExercise} exercise filter`}
                  onClick={handleClearSearch}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full hover:bg-surface-2 text-muted hover:text-ink"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            )}

            {trimmedQuery && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface pl-2.5 pr-1 py-0.5 text-[11px] font-bold text-ink border border-line-strong">
                <span>Search: &ldquo;{trimmedQuery}&rdquo;</span>
                <button
                  type="button"
                  aria-label="Remove search filter"
                  onClick={handleClearSearch}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full hover:bg-surface-2 text-muted hover:text-ink"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex min-h-7 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 py-1 text-[11px] font-bold text-ink transition hover:bg-bg"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset filters</span>
          </button>
        </div>
      )}

      {prQuery.isLoading && !data && (
        <div className="space-y-2" aria-busy="true" aria-label="Loading PR history">
          <div className="h-10 rounded-xl bg-surface-2 animate-pulse" />
          <div className="h-10 rounded-xl bg-surface-2 animate-pulse" />
          <div className="h-10 rounded-xl bg-surface-2 animate-pulse" />
        </div>
      )}

      {prQuery.isError && (
        <div
          role="alert"
          className="rounded-xl border border-line bg-danger-soft px-4 py-3 text-xs text-ink flex flex-wrap items-center justify-between gap-3"
        >
          <span>Unable to load personal records right now.</span>
          <button
            type="button"
            onClick={() => void prQuery.refetch()}
            className="min-h-8 px-3 py-1 rounded-lg border border-line-strong bg-surface text-ink font-bold transition hover:bg-surface-2"
          >
            Retry
          </button>
        </div>
      )}

      {data && !prQuery.isPlaceholderData && visibleRecords.length === 0 && (
        <div className="rounded-xl border border-line bg-surface-2 p-6 text-center space-y-2.5">
          <p className="text-xs font-semibold text-ink">
            {formatPrEmptyStateMessage({
              timeRangeLabel: formatTimeRangeLabel(timeRange),
              selectedExercise,
              selectedMuscleGroup,
              searchQuery: trimmedQuery,
            })}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink text-xs font-bold transition hover:opacity-90"
            >
              Reset filters
            </button>
          )}
        </div>
      )}

      {data && visibleRecords.length > 0 && viewMode === 'table' && (
        <div
          className={`overflow-x-auto rounded-xl border border-line bg-bg transition-opacity ${
            prQuery.isPlaceholderData ? 'opacity-60' : 'opacity-100'
          }`}
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-wider text-muted">
                <th scope="col" className="px-3.5 py-2.5">
                  Exercise
                </th>
                <th scope="col" className="px-3.5 py-2.5">
                  Record Type
                </th>
                <th scope="col" className="px-3.5 py-2.5 text-right">
                  Value
                </th>
                <th scope="col" className="px-3.5 py-2.5 text-right">
                  Date
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visibleRecords.map((record) => {
                const isActivePill = Boolean(
                  record.muscleGroup &&
                    selectedMuscleGroup?.toLowerCase() === record.muscleGroup.toLowerCase(),
                );
                return (
                  <tr key={record.id} className="hover:bg-surface">
                    <td className="px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-ink">{record.exerciseName}</span>
                        {record.muscleGroup && (
                          <button
                            type="button"
                            aria-pressed={isActivePill}
                            aria-label={`Filter PRs by ${record.muscleGroup}`}
                            onClick={() => handleToggleMuscleGroup(record.muscleGroup!)}
                            className={`inline-flex min-h-6 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                              isActivePill
                                ? 'bg-accent text-accent-ink'
                                : 'bg-surface-2 text-muted hover:text-ink hover:bg-accent-soft'
                            }`}
                          >
                            {record.muscleGroup}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 text-muted">
                      {formatPrMetricLabel(record.metricType)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-bold text-ink num">
                      {formatPersonalRecordValue(record.value, record.unit, units)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right text-muted num">
                      {formatShortDate(record.achievedAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {data && visibleRecords.length > 0 && viewMode === 'grouped' && (
        <div
          data-testid="pr-grouped-grid"
          className={`grid grid-cols-1 md:grid-cols-2 gap-3 transition-opacity ${
            prQuery.isPlaceholderData ? 'opacity-60' : 'opacity-100'
          }`}
        >
          {groupPersonalRecordsByExercise(visibleRecords).map((group) => {
            const isActivePill = Boolean(
              group.muscleGroup &&
                selectedMuscleGroup?.toLowerCase() === group.muscleGroup.toLowerCase(),
            );
            return (
              <article
                key={group.key}
                className="rounded-xl border border-line bg-bg p-3.5 flex flex-col gap-2.5"
              >
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-line">
                  <h3 className="text-xs font-extrabold text-ink leading-snug">
                    {group.exerciseName}
                  </h3>
                  {group.muscleGroup && (
                    <button
                      type="button"
                      aria-pressed={isActivePill}
                      aria-label={`Filter PRs by ${group.muscleGroup}`}
                      onClick={() => handleToggleMuscleGroup(group.muscleGroup!)}
                      className={`inline-flex shrink-0 min-h-6 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                        isActivePill
                          ? 'bg-accent text-accent-ink'
                          : 'bg-surface-2 text-muted hover:text-ink hover:bg-accent-soft'
                      }`}
                    >
                      {group.muscleGroup}
                    </button>
                  )}
                </div>

                <ul className="divide-y divide-line">
                  {group.records.map((record) => (
                    <li
                      key={record.id}
                      className="flex items-center justify-between gap-3 py-1.5 first:pt-0 last:pb-0 text-xs"
                    >
                      <span className="text-muted">
                        {formatPrMetricLabel(record.metricType)}
                      </span>
                      <div className="flex items-center gap-3 shrink-0 num">
                        <span className="font-bold text-ink">
                          {formatPersonalRecordValue(record.value, record.unit, units)}
                        </span>
                        <span className="text-muted min-w-[5.25rem] whitespace-nowrap text-right">
                          {formatShortDate(record.achievedAt)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
