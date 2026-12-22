import {
  THEME_PALETTES,
  TIME_RANGES,
} from '@wb2/core/domain';
import {
  displayWeightToKg,
  hoursToSleepSec,
  kgToDisplayWeight,
  sleepSecToHours,
} from '@wb2/core/format';
import type {
  AppSettings,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import { Check, Moon, Save, Sun } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useShellPreferences } from '../../app/providers.js';
import { DataSourcesPanel } from './DataSourcesPanel.js';
import { LlmProviderPanel } from './LlmProviderPanel.js';

interface TargetFormDraft {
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

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function TargetsForm({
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

export function SettingsView() {
  const {
    settings,
    palette,
    setPalette,
    mode,
    setMode,
    units,
    setUnits,
    timeRange,
    setTimeRange,
    isSavingSettings,
    saveSettings,
  } = useShellPreferences();
  const [savedNotice, setSavedNotice] = useState(false);

  async function handleSaveTargets(draft: TargetFormDraft) {
    const workoutsPerWeek = parseOptionalNumber(draft.workoutsPerWeek);
    const dailySteps = parseOptionalNumber(draft.dailySteps);
    const weeklyAzm = parseOptionalNumber(draft.weeklyAzm);
    const sleepHours = parseOptionalNumber(draft.sleepHours);
    const weightDisplay = parseOptionalNumber(draft.weightDisplay);
    const bodyFatPct = parseOptionalNumber(draft.bodyFatPct);
    const dailyCaloriesKcal = parseOptionalNumber(draft.dailyCaloriesKcal);

    await saveSettings({
      targets: {
        workoutsPerWeek,
        dailySteps,
        weeklyAzm,
        sleepSec: sleepHours !== null ? hoursToSleepSec(sleepHours) : null,
        weightKg:
          weightDisplay !== null
            ? Math.round(displayWeightToKg(weightDisplay, units) * 1000) / 1000
            : null,
        bodyFatPct,
        dailyCaloriesKcal,
      },
    });
    setSavedNotice(true);
  }

  const formKey = `${settings.updatedAt}:${settings.unitSystem}`;

  return (
    <div className="space-y-6">
      <section className="rounded-[18px] border border-line bg-surface p-6 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="display-type text-3xl text-ink">Settings</h1>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-surface-2 text-ink num">
            SQLite Local Persistence
          </span>
        </div>
        <p className="text-sm text-muted max-w-2xl">
          Configure local fitness targets, measurement units, default window, and theme preferences.
          All values are stored in canonical SI units in your local SQLite database.
        </p>
      </section>

      <DataSourcesPanel />

      <LlmProviderPanel />

      <section
        aria-labelledby="preferences-heading"
        className="rounded-[18px] border border-line bg-surface p-6 space-y-5"
      >
        <div>
          <h2 id="preferences-heading" className="display-type text-xl text-ink">
            Display &amp; Appearance
          </h2>
          <p className="text-xs text-muted mt-1">
            Changes sync immediately with the top bar and persist across reloads.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted">
              Unit System
            </div>
            <div
              role="group"
              aria-label="Settings unit system"
              className="inline-flex items-center p-1 rounded-xl border border-line-strong bg-bg"
            >
              {(
                [
                  { id: 'imperial', label: 'US Imperial (lb / mi)' },
                  { id: 'metric', label: 'Metric (kg / km)' },
                ] as readonly { id: UnitSystem; label: string }[]
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={units === option.id}
                  onClick={() => setUnits(option.id)}
                  className={`min-h-9 px-3 py-1.5 rounded-lg text-xs transition ${
                    units === option.id
                      ? 'bg-accent text-accent-ink font-bold'
                      : 'text-muted hover:text-ink font-medium'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted">
              Default Time Window
            </div>
            <div
              role="group"
              aria-label="Settings default time window"
              className="inline-flex items-center p-1 rounded-xl border border-line-strong bg-bg"
            >
              {TIME_RANGES.map((range: TimeRange) => (
                <button
                  key={range}
                  type="button"
                  aria-pressed={timeRange === range}
                  onClick={() => setTimeRange(range)}
                  className={`min-h-9 px-3 py-1.5 rounded-lg text-xs num transition ${
                    timeRange === range
                      ? 'bg-accent text-accent-ink font-bold'
                      : 'text-muted hover:text-ink font-medium'
                  }`}
                >
                  {range}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted">
              Theme Palette
            </div>
            <div
              role="group"
              aria-label="Settings theme palette"
              className="inline-flex items-center p-1 rounded-xl border border-line-strong bg-bg"
            >
              {THEME_PALETTES.map((p: { id: ThemePalette; label: string }) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={palette === p.id}
                  onClick={() => setPalette(p.id)}
                  className={`min-h-9 px-3 py-1.5 rounded-lg text-xs transition ${
                    palette === p.id
                      ? 'bg-accent text-accent-ink font-bold'
                      : 'text-muted hover:text-ink font-medium'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted">
              Appearance Mode
            </div>
            <div
              role="group"
              aria-label="Settings appearance mode"
              className="inline-flex items-center p-1 rounded-xl border border-line-strong bg-bg"
            >
              {(
                [
                  { id: 'dark', label: 'Dark', Icon: Moon },
                  { id: 'light', label: 'Light', Icon: Sun },
                ] as readonly { id: ThemeMode; label: string; Icon: typeof Moon }[]
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => setMode(id)}
                  className={`min-h-9 px-3 py-1.5 rounded-lg text-xs inline-flex items-center gap-1.5 transition ${
                    mode === id
                      ? 'bg-accent text-accent-ink font-bold'
                      : 'text-muted hover:text-ink font-medium'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="targets-heading"
        className="rounded-[18px] border border-line bg-surface p-6 space-y-4"
      >
        <div>
          <h2 id="targets-heading" className="display-type text-xl text-ink">
            Local Fitness Targets
          </h2>
          <p className="text-xs text-muted mt-1">
            Leave any optional target blank to clear it. Weight is converted automatically between{' '}
            {units === 'imperial' ? 'lb' : 'kg'} and stored in kg.
          </p>
        </div>

        <TargetsForm
          key={formKey}
          settings={settings}
          isSaving={isSavingSettings}
          savedNotice={savedNotice}
          onClearSavedNotice={() => setSavedNotice(false)}
          onSave={handleSaveTargets}
        />
      </section>
    </div>
  );
}
