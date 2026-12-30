import { THEME_PALETTES, TIME_RANGES } from '@wb2/core/domain';
import { displayWeightToKg, hoursToSleepSec } from '@wb2/core/format';
import type {
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { useShellPreferences } from '../../app/providers.js';
import { GoogleDriveConnectionCard } from '../export/GoogleDriveConnectionCard.js';
import { DatabaseBackupsPanel } from './DatabaseBackupsPanel.js';
import { DataSourcesPanel } from './DataSourcesPanel.js';
import { LlmProviderPanel } from './LlmProviderPanel.js';
import {
  parseOptionalNumber,
  TargetsForm,
  type TargetFormDraft,
} from './TargetsForm.js';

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

      <GoogleDriveConnectionCard />

      <LlmProviderPanel />

      <DatabaseBackupsPanel />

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
