import { useQuery } from '@tanstack/react-query';
import {
  formatPersonalRecordValue,
  formatPrMetricLabel,
  formatSetPrescription,
  formatVolume,
} from '@wb2/core/format';
import { workoutDetailQueryOptions } from '@wb2/core/hooks';
import type { UnitSystem } from '@wb2/core/types';
import { Trophy } from 'lucide-react';
import { wb2Client } from '../../../app/providers.js';
import { PelotonSessionSection } from './PelotonSessionSection.js';

export interface WorkoutDrillDownProps {
  workoutId: string;
  units: UnitSystem;
}

export function WorkoutDrillDown({ workoutId, units }: WorkoutDrillDownProps) {
  const detailQuery = useQuery(workoutDetailQueryOptions(wb2Client, workoutId, true));
  const detail = detailQuery.data;

  if (detailQuery.isLoading && !detail) {
    return (
      <div className="space-y-3 pt-3" aria-busy="true" aria-label="Loading Workout details">
        <div className="h-12 rounded-xl bg-surface-2 animate-pulse" />
        <div className="h-28 rounded-xl bg-surface-2 animate-pulse" />
      </div>
    );
  }

  if (detailQuery.isError) {
    return (
      <div
        role="alert"
        className="mt-3 rounded-xl border border-line bg-danger-soft px-3 py-2.5 text-xs text-ink flex flex-wrap items-center justify-between gap-2"
      >
        <span>Unable to load set-by-set details for this Workout.</span>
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

  return (
    <div className="pt-3 space-y-4 border-t border-line mt-3">
      {/* Summary Strip */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-surface-2 px-3 py-2">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">
            Exercises
          </dt>
          <dd className="text-sm font-extrabold text-ink num mt-0.5">{detail.exerciseCount}</dd>
        </div>
        <div className="rounded-xl bg-surface-2 px-3 py-2">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Sets</dt>
          <dd className="text-sm font-extrabold text-ink num mt-0.5">{detail.setsCount}</dd>
        </div>
        <div className="rounded-xl bg-surface-2 px-3 py-2">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">
            Total Volume
          </dt>
          <dd className="text-sm font-extrabold text-ink num mt-0.5">
            {detail.workout.totalVolumeKg !== null
              ? formatVolume(detail.workout.totalVolumeKg, units)
              : '—'}
          </dd>
        </div>
        <div className="rounded-xl bg-surface-2 px-3 py-2">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">PRs</dt>
          <dd className="text-sm font-extrabold text-ink num mt-0.5">{detail.prs.length}</dd>
        </div>
      </dl>

      {/* Grouped Exercises */}
      {detail.exercises.length === 0 ? (
        <p className="text-xs text-muted">No set-by-set records saved for this Workout.</p>
      ) : (
        <div className="space-y-3">
          {detail.exercises.map((group) => (
            <section
              key={group.exerciseName}
              className="rounded-xl border border-line bg-bg overflow-hidden"
            >
              <div className="px-3 py-2.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h4 className="text-xs font-bold text-ink">{group.exerciseName}</h4>
                  {group.muscleGroup && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-surface-2 text-muted">
                      {group.muscleGroup}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-semibold text-muted num">
                  {group.setsCount} {group.setsCount === 1 ? 'set' : 'sets'}
                  {group.totalVolumeKg > 0 ? ` · ${formatVolume(group.totalVolumeKg, units)}` : ''}
                </span>
              </div>

              {group.prs.length > 0 && (
                <div className="px-3 py-2 border-b border-line bg-surface flex flex-wrap gap-1.5">
                  {group.prs.map((pr) => (
                    <span
                      key={pr.id}
                      className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2 num"
                    >
                      <Trophy className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {formatPrMetricLabel(pr.metricType)}:{' '}
                        {formatPersonalRecordValue(pr.value, pr.unit, units)}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-wider text-muted">
                      <th scope="col" className="px-3 py-1.5 w-14">
                        Set
                      </th>
                      <th scope="col" className="px-3 py-1.5">
                        Prescription
                      </th>
                      <th scope="col" className="px-3 py-1.5 text-right">
                        Volume
                      </th>
                      <th scope="col" className="px-3 py-1.5 text-right w-24">
                        PR
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {group.sets.map((set) => (
                      <tr key={set.id} className="hover:bg-surface">
                        <td className="px-3 py-1.5 text-muted num">{set.setOrder}</td>
                        <td className="px-3 py-1.5 font-medium text-ink num">
                          {formatSetPrescription(set, units)}
                        </td>
                        <td className="px-3 py-1.5 text-right text-muted num">
                          {set.volumeKg !== null && set.volumeKg > 0
                            ? formatVolume(set.volumeKg, units)
                            : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          {set.isPr ? (
                            <span
                              title={
                                set.prMetricTypes.length > 0
                                  ? set.prMetricTypes.map(formatPrMetricLabel).join(', ')
                                  : 'Personal Record'
                              }
                              className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2"
                            >
                              <Trophy className="w-2.5 h-2.5" aria-hidden="true" />
                              <span>PR</span>
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
      {detail.peloton && <PelotonSessionSection peloton={detail.peloton} units={units} />}
    </div>
  );
}
