import { computeTargetRingProgress } from '@wb2/core/domain';
import {
  formatCount,
  formatTimeRangeKicker,
  formatVolume,
  formatWeightDelta,
} from '@wb2/core/format';
import type { DashboardOverview, TimeRange, UnitSystem } from '@wb2/core/types';

export interface OverviewHeroCardProps {
  range: TimeRange;
  windowDays: number;
  overview: DashboardOverview;
  units: UnitSystem;
}

interface ProgressRingProps {
  label: string;
  ratio: number;
  valueText: string;
  subText: string;
  strokeVar: string;
  percent: number | null;
}

function ProgressRing({
  label,
  ratio,
  valueText,
  subText,
  strokeVar,
  percent,
}: ProgressRingProps) {
  const radius = 31;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, ratio));
  const offset = circumference * (1 - clamped);

  const clampedPercent =
    percent !== null && Number.isFinite(percent)
      ? Math.max(0, Math.min(100, percent))
      : null;

  return (
    <div className="flex flex-col items-center gap-1.5 text-center">
      <div
        role="progressbar"
        aria-label={`${label}: ${valueText}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clampedPercent ?? undefined}
        aria-valuetext={clampedPercent !== null ? valueText : undefined}
        className="relative flex items-center justify-center shrink-0 w-19 h-19"
      >
        <svg viewBox="0 0 80 80" className="w-full h-full -rotate-90" aria-hidden="true">
          <circle
            cx="40"
            cy="40"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.18"
            strokeWidth="7"
          />
          <circle
            cx="40"
            cy="40"
            r={radius}
            fill="none"
            stroke={strokeVar}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference.toFixed(1)}
            strokeDashoffset={offset.toFixed(1)}
          />
        </svg>
        <div
          className="absolute inset-0 flex items-center justify-center px-1"
          aria-hidden="true"
        >
          <span className="stat-num text-xs text-invert-ink">{valueText}</span>
        </div>
      </div>
      <span className="text-xs font-semibold text-invert-ink">{label}</span>
      <span className="text-[11px] text-invert-ink/70 num">{subText}</span>
    </div>
  );
}

export function OverviewHeroCard({
  range,
  windowDays,
  overview,
  units,
}: OverviewHeroCardProps) {
  const isMultiWeek = windowDays > 7;
  const rawWorkoutsTarget = isMultiWeek
    ? overview.workoutsTargetPeriod
    : overview.workoutsTargetWeekly;
  const workoutsTarget =
    rawWorkoutsTarget !== null && rawWorkoutsTarget > 0 ? rawWorkoutsTarget : null;
  const hasWeeklyWorkoutsGoal =
    overview.workoutsTargetWeekly !== null && overview.workoutsTargetWeekly > 0;
  const workoutsProgress = computeTargetRingProgress(overview.workoutsCount, workoutsTarget);
  const workoutsValueText =
    workoutsTarget !== null ? `${overview.workoutsCount}/${workoutsTarget}` : `${overview.workoutsCount}`;
  const workoutsSubText =
    isMultiWeek && overview.workoutsWeeklyAvg !== null
      ? `${overview.workoutsWeeklyAvg.toFixed(1)}/wk pace`
      : hasWeeklyWorkoutsGoal
        ? `${overview.workoutsTargetWeekly}/wk goal`
        : 'No target set';

  const stepsTarget =
    overview.stepsTargetDaily !== null && overview.stepsTargetDaily > 0
      ? overview.stepsTargetDaily
      : null;
  const stepsProgress = computeTargetRingProgress(overview.avgDailySteps, stepsTarget);
  const stepsValueText =
    stepsProgress.percent !== null
      ? `${stepsProgress.percent}%`
      : overview.avgDailySteps !== null
        ? formatCount(overview.avgDailySteps)
        : '—';
  const stepsSubText =
    overview.avgDailySteps !== null
      ? `${formatCount(overview.avgDailySteps)} avg/d`
      : stepsTarget !== null
        ? `Goal ${formatCount(stepsTarget)}/d`
        : 'No Google data';

  const rawAzmTarget = isMultiWeek ? overview.azmTargetPeriod : overview.azmTargetWeekly;
  const azmTarget = rawAzmTarget !== null && rawAzmTarget > 0 ? rawAzmTarget : null;
  const azmProgress = computeTargetRingProgress(overview.totalAzm, azmTarget);
  const azmValueText =
    azmProgress.percent !== null
      ? `${azmProgress.percent}%`
      : overview.totalAzm !== null
        ? formatCount(overview.totalAzm)
        : '—';
  const azmSubText =
    overview.totalAzm !== null
      ? isMultiWeek && overview.azmWeeklyAvg !== null
        ? `${Math.round(overview.azmWeeklyAvg)}/wk · ${formatCount(overview.totalAzm)} total`
        : azmTarget !== null
          ? `${formatCount(overview.totalAzm)} / ${formatCount(azmTarget)} min`
          : `${formatCount(overview.totalAzm)} min`
      : azmTarget !== null
        ? `Goal ${formatCount(azmTarget)} min`
        : 'No Google data';

  const strengthDeltaLabel =
    overview.strengthScoreDelta !== null
      ? ` (${overview.strengthScoreDelta > 0 ? '+' : ''}${overview.strengthScoreDelta.toFixed(1)})`
      : '';

  return (
    <section
      aria-labelledby="overview-hero-heading"
      className="lg:col-span-7 rounded-[18px] border border-line bg-invert text-invert-ink p-6 flex flex-col justify-between gap-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-invert-ink/70">
            {formatTimeRangeKicker(range)}
          </div>
          <h2 id="overview-hero-heading" className="text-sm font-extrabold mt-0.5 text-invert-ink">
            Training &amp; Recovery Overview
          </h2>
        </div>

        <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-accent text-accent-ink num">
          {overview.strengthScore !== null
            ? `Score ${overview.strengthScore.toFixed(1)}${strengthDeltaLabel}`
            : 'Score —'}
        </span>
      </div>

      <div className="text-center space-y-1.5 py-1">
        <div className="text-xs text-invert-ink/75 num">
          Fitbod Total Volume
          {overview.weightDeltaKg !== null
            ? ` · Weight ${formatWeightDelta(overview.weightDeltaKg, units)}`
            : ''}
        </div>
        <div
          data-testid="overview-total-volume"
          className="stat-num text-4xl sm:text-5xl text-invert-ink"
        >
          {overview.totalVolumeKg !== null ? formatVolume(overview.totalVolumeKg, units) : 'No Workouts'}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 pt-1 justify-items-center">
        <ProgressRing
          label="Workouts"
          ratio={workoutsProgress.ratio}
          valueText={workoutsValueText}
          subText={workoutsSubText}
          strokeVar="var(--wb2-accent)"
          percent={workoutsProgress.percent}
        />
        <ProgressRing
          label="Steps Goal"
          ratio={stepsProgress.ratio}
          valueText={stepsValueText}
          subText={stepsSubText}
          strokeVar="var(--wb2-ring-secondary)"
          percent={stepsProgress.percent}
        />
        <ProgressRing
          label="AZM Goal"
          ratio={azmProgress.ratio}
          valueText={azmValueText}
          subText={azmSubText}
          strokeVar="var(--wb2-ok)"
          percent={azmProgress.percent}
        />
      </div>
    </section>
  );
}
