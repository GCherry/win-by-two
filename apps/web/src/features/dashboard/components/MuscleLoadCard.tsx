import type { DashboardMuscleLoad, MuscleLoadSource, NavDestination, TimeRange } from '@wb2/core/types';

export interface MuscleLoadCardProps {
  muscleLoad: DashboardMuscleLoad;
  range: TimeRange;
  onNavigate: (dest: NavDestination) => void;
}

function sourceBadgeLabel(source: MuscleLoadSource, range: TimeRange): string {
  switch (source) {
    case 'workouts':
      return `${range} Workouts`;
    case 'snapshot-4w':
      return 'Fitbod 4w';
    case 'snapshot-52w':
      return 'Fitbod 52w';
    case 'none':
      return 'No data';
  }
}

export function MuscleLoadCard({ muscleLoad, range, onNavigate }: MuscleLoadCardProps) {
  return (
    <section
      aria-labelledby="muscle-load-heading"
      className="rounded-[18px] border border-line bg-surface p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="muscle-load-heading" className="text-sm font-extrabold text-ink">
          Muscle Load Analysis
        </h2>
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-surface-2 text-muted num">
          {sourceBadgeLabel(muscleLoad.source, range)}
        </span>
      </div>

      {muscleLoad.items.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface-2 p-4 space-y-2 text-center">
          <p className="text-xs font-semibold text-ink">No Fitbod muscle data cached yet</p>
          <p className="text-[11px] text-muted">
            Connect Fitbod MCP and sync Workouts to analyze muscle group balance.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink text-xs font-bold transition hover:opacity-90"
          >
            Open Settings
          </button>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {muscleLoad.items.map((item) => (
            <li key={item.muscleGroup} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-ink truncate">
                  {item.muscleGroup}
                  {item.neglected && (
                    <span className="ml-1.5 text-[10px] font-bold text-danger">Under-hit</span>
                  )}
                </span>
                <span className="num text-muted shrink-0">
                  {item.setsCount > 0 ? `${item.setsCount} sets · ` : ''}
                  <strong className={item.neglected ? 'text-danger' : 'text-ink'}>
                    {item.percentage}%
                  </strong>
                </span>
              </div>
              <div
                className="h-2 rounded-full overflow-hidden bg-surface-2"
                role="progressbar"
                aria-label={`${item.muscleGroup} load`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={item.percentage}
              >
                <div
                  className={`h-full rounded-full ${item.neglected ? 'bg-danger' : 'bg-accent'}`}
                  style={{ width: `${Math.max(0, Math.min(100, item.percentage))}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
