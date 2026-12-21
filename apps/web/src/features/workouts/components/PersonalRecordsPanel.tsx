import { useQuery } from '@tanstack/react-query';
import {
  formatPersonalRecordValue,
  formatPrMetricLabel,
  formatShortDate,
  formatTimeRangeLabel,
} from '@wb2/core/format';
import { personalRecordsQueryOptions } from '@wb2/core/hooks';
import { Trophy } from 'lucide-react';
import { useState } from 'react';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';

export function PersonalRecordsPanel() {
  const { timeRange, units } = useShellPreferences();
  const [selectedExercise, setSelectedExercise] = useState('');

  const prQuery = useQuery(
    personalRecordsQueryOptions(wb2Client, {
      range: timeRange,
      exercise: selectedExercise || undefined,
    }),
  );

  const data = prQuery.data;
  const exercises = data?.exercises ?? [];

  return (
    <section
      aria-labelledby="pr-history-heading"
      className="rounded-[18px] border border-line bg-surface p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="pr-history-heading" className="text-sm font-extrabold text-ink">
            PR History
          </h2>
          {data && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-accent-2-soft text-accent-2 num">
              <Trophy className="w-3 h-3" aria-hidden="true" />
              <span>
                {data.totalCount} {data.totalCount === 1 ? 'PR' : 'PRs'}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="pr-exercise-filter"
            className="text-xs font-semibold text-muted"
          >
            Exercise
          </label>
          <select
            id="pr-exercise-filter"
            value={selectedExercise}
            onChange={(e) => setSelectedExercise(e.target.value)}
            className="min-h-8 rounded-xl border border-line-strong bg-bg px-2.5 py-1 text-xs font-medium text-ink focus:outline-none focus:ring-2 focus:ring-accent"
          >
            <option value="">All exercises</option>
            {selectedExercise && !exercises.includes(selectedExercise) && (
              <option value={selectedExercise}>{selectedExercise}</option>
            )}
            {exercises.map((exerciseName) => (
              <option key={exerciseName} value={exerciseName}>
                {exerciseName}
              </option>
            ))}
          </select>
        </div>
      </div>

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

      {data && data.records.length === 0 && (
        <div className="rounded-xl border border-line bg-surface-2 p-6 text-center space-y-2.5">
          {selectedExercise ? (
            <>
              <p className="text-xs font-semibold text-ink">
                No personal records for {selectedExercise} in {formatTimeRangeLabel(timeRange)}.
              </p>
              <button
                type="button"
                onClick={() => setSelectedExercise('')}
                className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink text-xs font-bold transition hover:opacity-90"
              >
                Show all exercises
              </button>
            </>
          ) : (
            <p className="text-xs font-semibold text-ink">
              No personal records logged in {formatTimeRangeLabel(timeRange)}.
            </p>
          )}
        </div>
      )}

      {data && data.records.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-bg">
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
              {data.records.map((record) => (
                <tr key={record.id} className="hover:bg-surface">
                  <td className="px-3.5 py-2.5 font-bold text-ink">{record.exerciseName}</td>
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
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
