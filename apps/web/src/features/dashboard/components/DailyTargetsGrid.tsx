import {
  formatBodyFat,
  formatCalories,
  formatCount,
  formatDuration,
  formatSleepHours,
  formatWeight,
  formatWeightDelta,
} from '@wb2/core/format';
import type {
  BiometricBaselineRange,
  DashboardDailyTargets,
  UnitSystem,
} from '@wb2/core/types';
import { Flame, HeartPulse, Moon, Scale } from 'lucide-react';

export interface DailyTargetsGridProps {
  dailyTargets: DashboardDailyTargets;
  units: UnitSystem;
}

function baselineStatusBadge(range: BiometricBaselineRange): {
  text: string;
  className: string;
} {
  switch (range.status) {
    case 'in-range':
      return { text: 'In range', className: 'bg-ok-soft text-ok' };
    case 'above':
      return { text: 'Above range', className: 'bg-accent-2-soft text-accent-2' };
    case 'below':
      return { text: 'Below range', className: 'bg-danger-soft text-danger' };
    case 'building':
      return {
        text: `Building baseline (${range.sampleCount}/${range.minRequiredSamples} days)`,
        className: 'bg-surface-2 text-muted',
      };
    case 'no-data':
      return { text: 'No readings yet', className: 'bg-surface-2 text-muted' };
  }
}

function formatRangeBounds(range: BiometricBaselineRange, unitSuffix: string): string | null {
  if (range.min === null || range.max === null) {
    return null;
  }
  const derivedMatch = /^derived-(\d+d)$/.exec(range.source);
  const sourceNote = range.source === 'google' ? 'Google' : (derivedMatch?.[1] ?? '30d');
  return `${range.min}–${range.max} ${unitSuffix} (${sourceNote})`;
}

export function DailyTargetsGrid({ dailyTargets, units }: DailyTargetsGridProps) {
  const { sleep, recovery, body, calories } = dailyTargets;
  const sleepTargetSec = sleep.targetSec !== null && sleep.targetSec > 0 ? sleep.targetSec : null;
  const bodyTargetWeightKg =
    body.targetWeightKg !== null && body.targetWeightKg > 0 ? body.targetWeightKg : null;
  const targetDailyKcal =
    calories.targetDailyKcal !== null && calories.targetDailyKcal > 0
      ? calories.targetDailyKcal
      : null;

  const hrvBadge = baselineStatusBadge(recovery.hrvRange);
  const rhrBadge = baselineStatusBadge(recovery.rhrRange);
  const hrvBounds = formatRangeBounds(recovery.hrvRange, 'ms');
  const rhrBounds = formatRangeBounds(recovery.rhrRange, 'bpm');

  const sleepStagesSummary = (() => {
    const parts: string[] = [];
    if (sleep.avgDeepSec !== null) parts.push(`Deep ${formatDuration(sleep.avgDeepSec)}`);
    if (sleep.avgRemSec !== null) parts.push(`REM ${formatDuration(sleep.avgRemSec)}`);
    if (sleep.avgLightSec !== null) parts.push(`Light ${formatDuration(sleep.avgLightSec)}`);
    return parts.length > 0 ? parts.join(' · ') : null;
  })();

  return (
    <div
      aria-label="Daily targets"
      className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5"
    >
      {/* Sleep — raw duration, efficiency & stages (zero synthetic sleep score) */}
      <article className="rounded-[18px] border border-line bg-surface p-4 flex flex-col justify-between gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-ink">Sleep</h3>
          <span
            className="w-7 h-7 rounded-full flex items-center justify-center bg-accent-soft text-accent shrink-0"
            aria-hidden="true"
          >
            <Moon className="w-3.5 h-3.5" />
          </span>
        </div>
        <div className="space-y-1">
          <div className="stat-num text-2xl text-ink" data-testid="daily-sleep-value">
            {sleep.avgDurationSec !== null ? formatDuration(sleep.avgDurationSec) : '—'}
          </div>
          <div className="text-[11px] text-muted num">
            {sleep.avgEfficiencyPct !== null ? `${sleep.avgEfficiencyPct.toFixed(1)}% eff` : 'No efficiency'}
            {sleepTargetSec !== null ? ` · Goal ${formatSleepHours(sleepTargetSec)}` : ''}
          </div>
          {sleepStagesSummary ? (
            <div className="text-[11px] text-muted num">{sleepStagesSummary}</div>
          ) : (
            <div className="text-[11px] text-muted">
              {sleep.nightsCount === 0 ? 'Sync Google Health for sleep' : `${sleep.nightsCount} nights avg`}
            </div>
          )}
        </div>
      </article>

      {/* HRV / RHR — personal baseline ranges (zero synthetic readiness score) */}
      <article className="rounded-[18px] border border-line bg-surface p-4 flex flex-col justify-between gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-ink">HRV / RHR</h3>
          <span
            className="w-7 h-7 rounded-full flex items-center justify-center bg-ok-soft text-ok shrink-0"
            aria-hidden="true"
          >
            <HeartPulse className="w-3.5 h-3.5" />
          </span>
        </div>
        <div className="space-y-1.5">
          <div className="stat-num text-2xl text-ink" data-testid="daily-hrv-rhr-value">
            {recovery.latestHrvMs !== null ? (
              <>
                {recovery.latestHrvMs.toFixed(0)}
                <span className="text-[11px] font-semibold text-muted ml-0.5">ms</span>
              </>
            ) : (
              '—'
            )}
            <span className="text-xs font-semibold text-muted">
              {' / '}
              {recovery.latestRhrBpm !== null ? (
                <>
                  {recovery.latestRhrBpm.toFixed(0)}
                  <span className="text-[11px] ml-0.5">bpm</span>
                </>
              ) : (
                '—'
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {recovery.hrvRange.status === recovery.rhrRange.status &&
            (recovery.hrvRange.status !== 'building' ||
              recovery.hrvRange.sampleCount === recovery.rhrRange.sampleCount) ? (
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${hrvBadge.className}`}>
                {recovery.hrvRange.status === 'in-range'
                  ? 'HRV & RHR: In range'
                  : recovery.hrvRange.status === 'building' ||
                      recovery.hrvRange.status === 'no-data'
                    ? hrvBadge.text
                    : `HRV & RHR: ${hrvBadge.text}`}
              </span>
            ) : (
              <>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${hrvBadge.className}`}>
                  HRV: {hrvBadge.text}
                </span>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${rhrBadge.className}`}>
                  RHR: {rhrBadge.text}
                </span>
              </>
            )}
          </div>
          <div className="text-[11px] text-muted num">
            {hrvBounds ?? rhrBounds
              ? [hrvBounds ? `HRV ${hrvBounds}` : null, rhrBounds ? `RHR ${rhrBounds}` : null]
                  .filter(Boolean)
                  .join(' · ')
              : 'Personal baseline pending'}
          </div>
        </div>
      </article>

      {/* Weight / Body Fat */}
      <article className="rounded-[18px] border border-line bg-surface p-4 flex flex-col justify-between gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-ink">Weight</h3>
          <span
            className="w-7 h-7 rounded-full flex items-center justify-center bg-accent-2-soft text-accent-2 shrink-0"
            aria-hidden="true"
          >
            <Scale className="w-3.5 h-3.5" />
          </span>
        </div>
        <div className="space-y-1">
          <div className="stat-num text-2xl text-ink" data-testid="daily-weight-value">
            {body.latestWeightKg !== null ? formatWeight(body.latestWeightKg, units) : '—'}
          </div>
          <div className="text-[11px] text-muted num">
            {body.latestBodyFatPct !== null
              ? `${formatBodyFat(body.latestBodyFatPct)} body fat`
              : 'No body fat yet'}
            {body.weightDeltaKg !== null
              ? ` · ${formatWeightDelta(body.weightDeltaKg, units)}`
              : ''}
          </div>
          {bodyTargetWeightKg !== null && (
            <div className="text-[11px] text-muted num">
              Goal {formatWeight(bodyTargetWeightKg, units)}
            </div>
          )}
        </div>
      </article>

      {/* Calories */}
      <article className="rounded-[18px] border border-line bg-surface p-4 flex flex-col justify-between gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-ink">Calories</h3>
          <span
            className="w-7 h-7 rounded-full flex items-center justify-center bg-accent-soft text-accent shrink-0"
            aria-hidden="true"
          >
            <Flame className="w-3.5 h-3.5" />
          </span>
        </div>
        <div className="space-y-1">
          <div className="stat-num text-2xl text-ink" data-testid="daily-calories-value">
            {calories.avgDailyKcal !== null ? formatCount(calories.avgDailyKcal) : '—'}
          </div>
          <div className="text-[11px] text-muted num">
            {calories.avgDailyKcal !== null
              ? `avg kcal/day (${calories.daysCount}d)`
              : 'Sync Google Health for calories'}
          </div>
          {targetDailyKcal !== null && (
            <div className="text-[11px] text-muted num">
              Goal {formatCalories(targetDailyKcal)}
            </div>
          )}
        </div>
      </article>
    </div>
  );
}
