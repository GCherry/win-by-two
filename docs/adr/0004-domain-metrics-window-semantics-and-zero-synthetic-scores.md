---
status: accepted
---

# Centralize canonical metric and window formulas and prohibit synthetic readiness or sleep scores

The Q1 through Q3 window, baseline, target, and muscle-load rules originally recorded in [`plans/archive/main-cockpit-dashboard.md`](../../plans/archive/main-cockpit-dashboard.md) drifted between the Dashboard and the CLI query layer after PR `#56`. PR `#77` (`3744f30`) unified those formulas under `apps/server/src/domain/` and `@wb2/core/domain` so Dashboard, Workouts, Query, and CLI share one implementation per metric.

- **Inclusive UTC calendar windows ([`apps/server/src/domain/window.ts`](../../apps/server/src/domain/window.ts)).** `7D` spans `today - 6` through `today` (seven inclusive calendar days), and `30D`, `90D`, `YTD`, and `All` follow the same inclusive UTC contract. SQLite `WHERE` pre-filters on ISO timestamp strings pad bounds by plus and minus one UTC day (`getSqlPaddedIsoWindowBounds`) before exact JavaScript timestamp filtering, preventing lexical ordering (`'Z'` > `'.'`) and non-UTC timezone offsets from dropping boundary rows. Non-positive or non-finite targets normalize identically to `null` (`normalizePositiveTarget`).
- **Q1, Personal Baseline Range and zero synthetic scores ([`apps/server/src/domain/biometric-baseline.ts`](../../apps/server/src/domain/biometric-baseline.ts)).** Google Health API `v4` does not expose proprietary Daily Readiness or Sleep Scores. Win By Two never fabricates synthetic scores; it displays raw sleep duration, efficiency, and stages alongside resting heart rate and heart rate variability compared against a **Personal Baseline Range**. Baseline computation checks `daily_health_metrics.raw_json` first for Google's explicit `personalRange`, `baselineRange`, or `range` bounds. When absent, it computes the 10th to 90th percentile (`computePercentileRange`) over trailing cached readings (default 30 days via `BASELINE_LOOKBACK_DAYS = 30`, minimum 5 samples via `BASELINE_MIN_SAMPLES = 5`, source `derived-${lookbackDays}d`, otherwise `insufficient` / `building`). Status is always evaluated against `latestValue` rather than a window average.
- **Q2, multi-week target scaling (`packages/core/src/domain/index.ts`).** On the Dashboard (`apps/server/src/dashboard/query.ts`), `7D` compares completed counts directly against weekly targets (`workoutsPerWeek`, `weeklyAzm`), multi-week windows scale positive weekly targets proportionally via `scaleWeeklyTarget` (`Math.max(1, Math.round(weeklyTarget * (windowDays / 7)))`) while showing weekly pace, and daily step targets always compare daily average steps against `dailySteps`.
- **Q3, muscle load and set volume ([`apps/server/src/domain/muscle-load.ts`](../../apps/server/src/domain/muscle-load.ts)).** Default precedence computes muscle load from deduplicated **Workouts** (`is_duplicate = false`) using per-exercise breakdowns in `workouts.raw_json` (falling back to `muscle_groups_json`), then falls back to the latest `captured_at` rows of `muscle_balance_snapshots` (`4w` for `7D` and `30D`, `52w` for `90D`, `YTD`, and `All`, falling back to the alternate key if the preferred key has no rows). Passing an explicit `windowKey` flips precedence to snapshots-first for that key before falling back to workouts. All muscle groups are ranked before display slicing, normalized as percentage of the top muscle with UTF-16 tie-breaking, and flagged neglected when below 60% (`MUSCLE_NEGLECTED_THRESHOLD_PCT`) with at least two groups and non-zero top load. Set volume (`computeSetVolumeKg`) requires finite non-negative weight and strictly positive reps (`reps > 0`).

## Considered options

- **Separate Dashboard and CLI formulas.** Rejected because PR `#56` diverged on lookback windows, set volume checks, and baseline evaluation, producing conflicting answers for the same cached database.
- **Synthetic readiness or sleep scores.** Rejected because presenting invented composite scores misleads the user about what Google Health API `v4` actually measures.

## Consequences

- Any new metric or range filter must reuse `apps/server/src/domain/` and `@wb2/core/domain` rather than duplicating date math or ranking logic inside route handlers or UI components.

See [query-dashboard-parity-and-boundary-fixes.md](../../plans/archive/query-dashboard-parity-and-boundary-fixes.md) for the unification commit history.
