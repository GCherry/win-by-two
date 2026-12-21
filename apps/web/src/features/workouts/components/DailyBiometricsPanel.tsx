import { useQuery } from '@tanstack/react-query';
import {
  formatBodyFat,
  formatCalories,
  formatCount,
  formatDuration,
  formatShortDate,
  formatTimeRangeLabel,
  formatWeight,
} from '@wb2/core/format';
import { biometricsQueryOptions } from '@wb2/core/hooks';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';

export function DailyBiometricsPanel() {
  const { timeRange, units } = useShellPreferences();
  const bioQuery = useQuery(biometricsQueryOptions(wb2Client, timeRange));
  const data = bioQuery.data;

  return (
    <section
      aria-labelledby="daily-biometrics-heading"
      className="rounded-[18px] border border-line bg-surface p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 id="daily-biometrics-heading" className="text-sm font-extrabold text-ink">
            Daily Biometrics
          </h2>
          <p className="text-[11px] text-muted">
            Raw daily measurements synced from Google Health across {formatTimeRangeLabel(timeRange)}.
          </p>
        </div>
        {data && (
          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-surface-2 text-muted num">
            {data.days.length} {data.days.length === 1 ? 'day' : 'days'}
          </span>
        )}
      </div>

      {bioQuery.isLoading && !data && (
        <div className="space-y-2" aria-busy="true" aria-label="Loading daily biometrics">
          <div className="h-10 rounded-xl bg-surface-2 animate-pulse" />
          <div className="h-10 rounded-xl bg-surface-2 animate-pulse" />
          <div className="h-10 rounded-xl bg-surface-2 animate-pulse" />
        </div>
      )}

      {bioQuery.isError && (
        <div
          role="alert"
          className="rounded-xl border border-line bg-danger-soft px-4 py-3 text-xs text-ink flex flex-wrap items-center justify-between gap-3"
        >
          <span>Unable to load daily biometrics right now.</span>
          <button
            type="button"
            onClick={() => void bioQuery.refetch()}
            className="min-h-8 px-3 py-1 rounded-lg border border-line-strong bg-surface text-ink font-bold transition hover:bg-surface-2"
          >
            Retry
          </button>
        </div>
      )}

      {data && data.days.length === 0 && (
        <div className="rounded-xl border border-line bg-surface-2 p-6 text-center">
          <p className="text-xs font-semibold text-ink">
            No daily biometric records cached for {formatTimeRangeLabel(timeRange)}.
          </p>
        </div>
      )}

      {data && data.days.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-bg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line text-[10px] font-semibold uppercase tracking-wider text-muted">
                <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                  Date
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  Sleep
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  HRV
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  RHR
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  Steps
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  AZM
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  Calories
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  Weight
                </th>
                <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                  Body Fat
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.days.map((day) => (
                <tr key={day.date} className="hover:bg-surface">
                  <td className="px-3 py-2.5 font-semibold text-ink whitespace-nowrap num">
                    {formatShortDate(day.date)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.sleepDurationSec !== null ? formatDuration(day.sleepDurationSec) : '—'}
                    {day.sleepEfficiencyPct !== null && (
                      <span className="ml-1 text-[11px] text-muted">
                        ({Math.round(day.sleepEfficiencyPct)}%)
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.hrvMs !== null ? `${Math.round(day.hrvMs)} ms` : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.restingHeartRateBpm !== null
                      ? `${Math.round(day.restingHeartRateBpm)} bpm`
                      : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.steps !== null ? formatCount(day.steps) : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.activeZoneMinutes !== null
                      ? `${formatCount(day.activeZoneMinutes)} min`
                      : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.caloriesKcal !== null ? formatCalories(day.caloriesKcal) : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.weightKg !== null ? formatWeight(day.weightKg, units) : '—'}
                  </td>
                  <td className="px-3 py-2.5 text-right text-ink whitespace-nowrap num">
                    {day.bodyFatPct !== null ? formatBodyFat(day.bodyFatPct) : '—'}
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
