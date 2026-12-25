import {
  displayWeightToKg,
  kgToDisplayWeight,
  sleepSecToHours,
} from '@wb2/core/format';
import type { AppSettings } from '@wb2/core/types';
import { Check, Save } from 'lucide-react';
import { useState, type FormEvent } from 'react';

export interface TargetFormDraft {
  workoutsPerWeek: string;
  dailySteps: string;
  weeklyAzm: string;
  sleepHours: string;
  weightDisplay: string;
  bodyFatPct: string;
  dailyCaloriesKcal: string;
}

function buildDraft(settings: AppSettings): TargetFormDraft {
  const { targets, unitSystem } = settings;
  return {
    workoutsPerWeek: targets.workoutsPerWeek !== null ? String(targets.workoutsPerWeek) : '',
    dailySteps: targets.dailySteps !== null ? String(targets.dailySteps) : '',
    weeklyAzm: targets.weeklyAzm !== null ? String(targets.weeklyAzm) : '',
    sleepHours: targets.sleepSec !== null ? String(sleepSecToHours(targets.sleepSec)) : '',
    weightDisplay:
      targets.weightKg !== null ? String(kgToDisplayWeight(targets.weightKg, unitSystem)) : '',
    bodyFatPct: targets.bodyFatPct !== null ? String(targets.bodyFatPct) : '',
    dailyCaloriesKcal:
      targets.dailyCaloriesKcal !== null ? String(targets.dailyCaloriesKcal) : '',
  };
}

export function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function TargetsForm({
  settings,
  isSaving,
  savedNotice,
  onClearSavedNotice,
  onSave,
}: {
  settings: AppSettings;
  isSaving: boolean;
  savedNotice: boolean;
  onClearSavedNotice: () => void;
  onSave: (draft: TargetFormDraft) => Promise<void>;
}) {
  const [draft, setDraft] = useState<TargetFormDraft>(() => buildDraft(settings));
  const [validationError, setValidationError] = useState<string | null>(null);

  const weightUnitLabel = settings.unitSystem === 'imperial' ? 'lb' : 'kg';

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);
    onClearSavedNotice();

    const workoutsPerWeek = parseOptionalNumber(draft.workoutsPerWeek);
    const dailySteps = parseOptionalNumber(draft.dailySteps);
    const weeklyAzm = parseOptionalNumber(draft.weeklyAzm);
    const sleepHours = parseOptionalNumber(draft.sleepHours);
    const weightDisplay = parseOptionalNumber(draft.weightDisplay);
    const bodyFatPct = parseOptionalNumber(draft.bodyFatPct);
    const dailyCaloriesKcal = parseOptionalNumber(draft.dailyCaloriesKcal);

    const allNumbers = [
      workoutsPerWeek,
      dailySteps,
      weeklyAzm,
      sleepHours,
      weightDisplay,
      bodyFatPct,
      dailyCaloriesKcal,
    ];
    if (allNumbers.some((v) => v !== null && Number.isNaN(v))) {
      setValidationError('All target fields must be valid numbers or left blank.');
      return;
    }

    if (workoutsPerWeek !== null && (!Number.isInteger(workoutsPerWeek) || workoutsPerWeek < 0 || workoutsPerWeek > 21)) {
      setValidationError('Workouts per week must be a whole number between 0 and 21.');
      return;
    }
    if (dailySteps !== null && (!Number.isInteger(dailySteps) || dailySteps < 0 || dailySteps > 100000)) {
      setValidationError('Daily steps must be a whole number between 0 and 100,000.');
      return;
    }
    if (weeklyAzm !== null && (!Number.isInteger(weeklyAzm) || weeklyAzm < 0 || weeklyAzm > 2000)) {
      setValidationError('Weekly Active Zone Minutes must be a whole number between 0 and 2,000.');
      return;
    }
    if (sleepHours !== null && (sleepHours < 0 || sleepHours > 24)) {
      setValidationError('Sleep target must be between 0 and 24 hours.');
      return;
    }
    if (weightDisplay !== null) {
      const weightKg = displayWeightToKg(weightDisplay, settings.unitSystem);
      if (weightKg < 20 || weightKg > 350) {
        setValidationError(
          settings.unitSystem === 'imperial'
            ? 'Target weight must be between 44.1 and 771.6 lb.'
            : 'Target weight must be between 20 and 350 kg.',
        );
        return;
      }
    }
    if (bodyFatPct !== null && (bodyFatPct < 2 || bodyFatPct > 70)) {
      setValidationError('Target body fat % must be between 2% and 70%.');
      return;
    }
    if (
      dailyCaloriesKcal !== null &&
      (!Number.isInteger(dailyCaloriesKcal) || dailyCaloriesKcal < 500 || dailyCaloriesKcal > 10000)
    ) {
      setValidationError('Daily calories target must be a whole number between 500 and 10,000 kcal.');
      return;
    }

    try {
      await onSave(draft);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Failed to save targets.');
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Workouts / Week
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={21}
            step={1}
            value={draft.workoutsPerWeek}
            onChange={(e) => {
              onClearSavedNotice();
              setDraft((prev) => ({ ...prev, workoutsPerWeek: e.target.value }));
            }}
            placeholder="e.g. 4"
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-sm text-ink num focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Daily Steps
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={100000}
            step={500}
            value={draft.dailySteps}
            onChange={(e) => {
              onClearSavedNotice();
              setDraft((prev) => ({ ...prev, dailySteps: e.target.value }));
            }}
            placeholder="e.g. 10000"
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-sm text-ink num focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Weekly AZM (min)
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={2000}
            step={5}
            value={draft.weeklyAzm}
            onChange={(e) => {
              onClearSavedNotice();
              setDraft((prev) => ({ ...prev, weeklyAzm: e.target.value }));
            }}
            placeholder="e.g. 150"
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-sm text-ink num focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Sleep Target (hours)
          </span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={24}
            step={0.5}
            value={draft.sleepHours}
            onChange={(e) => {
              onClearSavedNotice();
              setDraft((prev) => ({ ...prev, sleepHours: e.target.value }));
            }}
            placeholder="e.g. 8"
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-sm text-ink num focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Target Weight ({weightUnitLabel})
          </span>
          <input
            type="number"
            inputMode="decimal"
            step={0.1}
            value={draft.weightDisplay}
            onChange={(e) => {
              onClearSavedNotice();
              setDraft((prev) => ({ ...prev, weightDisplay: e.target.value }));
            }}
            placeholder={settings.unitSystem === 'imperial' ? 'e.g. 175.0' : 'e.g. 79.4'}
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-sm text-ink num focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Target Body Fat (%)
          </span>
          <input
            type="number"
            inputMode="decimal"
            min={2}
            max={70}
            step={0.1}
            value={draft.bodyFatPct}
            onChange={(e) => {
              onClearSavedNotice();
              setDraft((prev) => ({ ...prev, bodyFatPct: e.target.value }));
            }}
            placeholder="e.g. 15.0"
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-sm text-ink num focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Daily Calories (kcal)
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={500}
            max={10000}
            step={50}
            value={draft.dailyCaloriesKcal}
            onChange={(e) => {
              onClearSavedNotice();
              setDraft((prev) => ({ ...prev, dailyCaloriesKcal: e.target.value }));
            }}
            placeholder="e.g. 2400"
            className="rounded-xl border border-line-strong bg-bg px-3 py-2 text-sm text-ink num focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </label>
      </div>

      {validationError && (
        <p role="alert" className="text-sm font-medium text-danger">
          {validationError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="submit"
          disabled={isSaving}
          className="min-h-10 px-4 py-2 rounded-xl bg-accent text-accent-ink text-sm font-bold inline-flex items-center gap-2 transition hover:opacity-90 disabled:opacity-50"
        >
          <Save className="w-4 h-4" aria-hidden="true" />
          <span>{isSaving ? 'Saving…' : 'Save Targets'}</span>
        </button>

        {savedNotice && (
          <span
            role="status"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-ok"
          >
            <Check className="w-4 h-4" aria-hidden="true" />
            Targets saved to local SQLite
          </span>
        )}
      </div>
    </form>
  );
}
