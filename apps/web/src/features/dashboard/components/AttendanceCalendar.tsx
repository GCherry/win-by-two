import type { AttendanceCalendarMonth } from '@wb2/core/types';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface AttendanceCalendarProps {
  attendance: AttendanceCalendarMonth;
  onPrevMonth: () => void;
  onNextMonth: () => void;
}

const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

export function AttendanceCalendar({
  attendance,
  onPrevMonth,
  onNextMonth,
}: AttendanceCalendarProps) {
  const leadingBlanks = Array.from({ length: attendance.firstWeekday }, (_, idx) => idx);

  return (
    <section
      aria-labelledby="attendance-calendar-heading"
      className="rounded-[18px] border border-line bg-surface p-5 space-y-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 id="attendance-calendar-heading" className="text-sm font-extrabold text-ink">
            Training Attendance
          </h2>
          <p className="text-[11px] text-muted">
            Fitbod Workouts vs. Google Health Activities
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label="Previous month"
            onClick={onPrevMonth}
            className="min-w-8 min-h-8 w-8 h-8 rounded-lg border border-line bg-bg text-ink flex items-center justify-center transition hover:bg-surface-2"
          >
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <span
            data-testid="attendance-month-label"
            className="text-xs font-bold text-ink num px-1.5 min-w-16 text-center"
          >
            {attendance.label}
          </span>
          <button
            type="button"
            aria-label="Next month"
            onClick={onNextMonth}
            className="min-w-8 min-h-8 w-8 h-8 rounded-lg border border-line bg-bg text-ink flex items-center justify-center transition hover:bg-surface-2"
          >
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[11px] num">
        {WEEKDAY_LABELS.map((day, idx) => (
          <span key={`${day}-${idx}`} className="text-muted font-bold py-1" aria-hidden="true">
            {day}
          </span>
        ))}
        {leadingBlanks.map((blank) => (
          <span key={`blank-${blank}`} aria-hidden="true" />
        ))}
        {attendance.days.map((day) => {
          const hasWorkout = day.fitbodWorkouts > 0;
          const hasCardio = day.cardioActivities > 0;
          const stateClass =
            hasWorkout && hasCardio
              ? 'bg-accent text-accent-ink font-extrabold ring-2 ring-accent-2'
              : hasWorkout
                ? 'bg-accent text-accent-ink font-extrabold'
                : hasCardio
                  ? 'bg-accent-2 text-accent-2-ink font-extrabold'
                  : 'text-muted';
          const statusParts: string[] = [];
          if (hasWorkout) {
            statusParts.push(`${day.fitbodWorkouts} Fitbod Workout${day.fitbodWorkouts > 1 ? 's' : ''}`);
          }
          if (hasCardio) {
            statusParts.push(`${day.cardioActivities} cardio Activit${day.cardioActivities > 1 ? 'ies' : 'y'}`);
          }

          return (
            <span
              key={day.date}
              data-testid={`calendar-day-${day.date}`}
              className={`relative w-7 h-7 mx-auto rounded-full flex items-center justify-center ${stateClass}`}
            >
              <span aria-hidden={statusParts.length > 0 ? 'true' : undefined}>
                {day.dayOfMonth}
              </span>
              {statusParts.length > 0 && (
                <span className="visually-hidden">
                  {day.date}: {statusParts.join(' and ')}
                </span>
              )}
            </span>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-2.5 border-t border-line text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-accent" aria-hidden="true" />
          <span>Fitbod Workout</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-accent-2" aria-hidden="true" />
          <span>Cardio Activity</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-full bg-accent ring-2 ring-accent-2"
            aria-hidden="true"
          />
          <span>Both</span>
        </span>
      </div>
    </section>
  );
}
