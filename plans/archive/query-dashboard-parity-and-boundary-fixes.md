# Query-Dashboard Formula Parity & UI/CLI Boundary Fixes

**Origin:** Dec 24, 2026 — [Issue #60](https://github.com/GCherry/win-by-two/issues/60) (with [audit comment](https://github.com/GCherry/win-by-two/issues/60#issuecomment-7929619808))

Unify dual query-engine formulas (`dashboard/query.ts` and `query/queries.ts`) into canonical server domain modules (`window.ts`, `biometric-baseline.ts`, `muscle-load.ts`), consolidate Fitbod `rawJson` parsing into `fitbod/parsers.ts` and `rowToAppSettings` in `db/settings.ts`, push padded SQL `WHERE` date bounds onto hot-path queries, and fix shipped UI/CLI/query boundary bugs.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md` and `CODING_STANDARDS.md` before building or testing.

**Branch:** `fix/query-dashboard-parity` off `main` (`e787949`).

**Domain docs:** none yet (`GLOSSARY.md` and `docs/adr/` do not exist in this repo).

**Related skills:** `triage`, `tdd`, `code-review`, `modern-web-guidance`, `wb2-react`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| G1 | Resolved Dec 24, 2026 11:24:06 AM PST — Widen `BaselineRangeSource` in `@wb2/core/types` to `'google' \| \`derived-${number}d\` \| 'insufficient'` (backward-compatible with `'derived-30d'`), align `queryRecovery` default `baselineDays` to `BASELINE_LOOKBACK_DAYS` (`30`) and update CLI/LLM help copy, and compute inclusive `baselineDays` UTC calendar windows. |
| G2 | Resolved Dec 24, 2026 11:24:06 AM PST — Fix set-volume `reps > 0` drift in both `queryRecentTraining` and `queryExerciseProgress` via shared `computeSetVolumeKg`, matching `parseFitbodWorkoutDetails` and `getWorkoutDetail`. |
| G3 | Resolved Dec 24, 2026 11:24:06 AM PST — Pad SQL `WHERE` pre-filters on ISO timestamp columns (`startedAt`, `endedAt`, `measuredAt`, `achievedAt`) by ±1 UTC day (`gte(col, prevDay)` and `lt(col, nextNextDay)`) and enforce exact bounds in JS, avoiding `'Z'` (`0x5A`) > `'.'` (`0x2E`) lexical exclusion and non-UTC offset misses. |
| G4 | Resolved Dec 24, 2026 11:24:06 AM PST — Preserve explicit `windowKey` (`--window-key 4w\|52w`) in `queryMuscleBalance` (when explicitly provided, prefer snapshots for that key using canonical `% of top muscle`; when omitted, run workouts-first matching Dashboard 100%) and filter snapshots to latest `capturedAt` in both engines. Extract `extractExerciseMuscleGroupsFromWorkoutRawJson` into `fitbod/parsers.ts` so `workouts/query.ts` delegates parsing too. |
| G5 | Resolved Dec 24, 2026 11:24:06 AM PST — Follow WAI-ARIA 1.2 & Modern Web Guidance `progress-ring` on `OverviewHeroCard.tsx`: keep `role="progressbar"` for labeling, omit `aria-valuenow` and `aria-valuetext` when `percent === null`, clamp `aria-valuenow` to `[0, 100]` when determinate, set `aria-valuetext={valueText}` (matching `>100%` and fraction labels), and add `aria-hidden="true"` on the center text wrapper. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| `BaselineRangeSource` & lookback | Widen `BaselineRangeSource` to `'google' \| \`derived-${number}d\` \| 'insufficient'`. Default `queryRecovery` `baselineDays` to `BASELINE_LOOKBACK_DAYS` (`30`), updating `cli.ts` and `llm/tools.ts` help text. |
| Biometric baseline formula | Extract `apps/server/src/domain/biometric-baseline.ts` (`extractGooglePersonalRange`, `computeBiometricBaseline`): prefer explicit Google `personalRange`/`baselineRange`/`range`, fallback to p10–p90 over inclusive trailing window with `source: \`derived-${lookbackDays}d\``, always compare status against `latestValue`. |
| Muscle load & set volume | Extract `apps/server/src/domain/muscle-load.ts` (`computeSetVolumeKg`, `finalizeMuscleLoadItems`, `computeMuscleLoad`): workouts→snapshots (unless explicit `windowKey` passed), latest `capturedAt` snapshot rows only, `% of top muscle`, UTF-16 tie-breaking, zero-metric groups never marked `neglected: true`, rank before slicing (Dashboard slices top 8 after selecting `neglected`), and `reps > 0` for set volume across all query/workout callers. |
| Window & target normalization | Extract `apps/server/src/domain/window.ts` (`resolveUtcDateWindow`, `resolveTrailingUtcDateWindow`, `resolveQueryWindow`, `inIsoWindow`, `inDateWindow`, `getSqlPaddedIsoWindowBounds`, `normalizePositiveTarget`): inclusive `7D` = 7 UTC calendar days (`today - 6` .. `today`), ±1d SQL pre-filter padding, and non-positive targets normalized to `null`. |
| Parser & settings ownership | Move Fitbod `rawJson` muscle-load and exercise-group extraction into `apps/server/src/fitbod/parsers.ts`; export `rowToAppSettings` from `apps/server/src/db/settings.ts` and reuse it in `apps/server/src/query/freshness.ts`. |
| CLI sync exit codes | Default `wb2 sync` (no `--source`) succeeds when one source is `disconnected` and the other is synced/skipped-fresh; fails (`exitCode: 1`) on explicit `--source` disconnected, all targets disconnected, any `error`, or any `needs-reconnect`. |
| UI boundary & a11y fixes | `DailyTargetsGrid.tsx` hides `Goal` when targets are `<= 0` and formats HRV/RHR as `68ms / 54bpm` (and `— / —`); `OverviewHeroCard.tsx` omits `aria-valuenow`/`aria-valuetext` when `percent === null`, clamps `aria-valuenow` to `[0, 100]` when determinate, exposes `aria-valuetext={valueText}`, and marks center text `aria-hidden="true"`. |
| Scope exclusions | Leave ESLint architectural boundaries (`#61`), transitive `keep-both` dedup (`#70`), and parser `NaN`/negative-weight edge cases (`#73`) out of scope. |

## Grill

**Recorded:** Dec 24, 2026 11:24:06 AM PST

### Design tree

- Biometric baseline parity
  - `BaselineRangeSource` type union (`derived-30d` vs `` `derived-${number}d` ``)
  - Default `baselineDays` (`90` vs `BASELINE_LOOKBACK_DAYS = 30`)
  - Inclusive calendar window bounds and `latestValue` status evaluation
- Muscle load & set volume parity
  - Default precedence (workouts→snapshots) vs explicit `--window-key` override
  - Latest `capturedAt` snapshot deduplication & `0..1` vs `0..100` scaling
  - All-zero groups (`neglected: false` when `topMetric === 0`)
  - `reps > 0` set volume in both `queryRecentTraining` and `queryExerciseProgress`
- SQL `WHERE` pre-filtering
  - ISO timestamp lexical comparison quirk (`'Z'` > `'.'`) and timezone offsets -> ±1d SQL pad + exact JS check
  - Dashboard attendance calendar arbitrary `?month=YYYY-MM` coverage in SQL bounds
- Parser & settings deduplication
  - `fitbod/parsers.ts` owning both muscle-load and exercise-group `rawJson` extraction
  - `db/settings.ts` exporting canonical `rowToAppSettings`
- UI & CLI boundary semantics
  - WAI-ARIA 1.2 `progressbar` indeterminate vs determinate `aria-valuenow`/`aria-valuetext`
  - Default vs explicit `--source` `wb2 sync` exit code matrix

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Widen `BaselineRangeSource` to `'google' \| \`derived-${number}d\` \| 'insufficient'` and align default `baselineDays` to `BASELINE_LOOKBACK_DAYS` (`30`) with updated CLI/LLM help copy. | Decisions / Wave 2 / Wave 3 |
| G2 | Critical | Fix `reps > 0` set-volume drift in both `queryRecentTraining` and `queryExerciseProgress` via shared `computeSetVolumeKg`. | Decisions / Wave 1 / Wave 2 / Wave 3 |
| G3 | Critical | Pad SQL `WHERE` bounds on ISO timestamp columns by ±1 UTC day and enforce exact bounds in JS. | Decisions / Wave 2 / Wave 3 |
| G4 | Low-risk | Preserve explicit `windowKey` in `queryMuscleBalance` (snapshots-first for that key using canonical `% of top muscle`), filter snapshots to latest `capturedAt`, and move `extractExerciseMuscleGroupsFromWorkoutRawJson` into `fitbod/parsers.ts`. | Decisions / Wave 2 / Wave 3 |
| G5 | Low-risk | Apply WAI-ARIA 1.2 & Modern Web Guidance `progress-ring` semantics to `OverviewHeroCard.tsx` (`aria-valuenow` omitted when null, clamped `[0, 100]` when determinate, `aria-valuetext={valueText}`, `aria-hidden="true"` on center text). | Decisions / Wave 1 / Wave 3 |

### Remaining (Other → Open Questions)

None.

## Wave 1: Failing-Before Red Regression Suites <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 11:24:06 AM PST

### Phase 1: Add Red Parity & Boundary Tests Before Production Edits

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 11:24:06 AM PST

- [x] Create `apps/server/src/__tests__/query-dashboard-parity.test.ts` covering muscle-load parity (workouts→snapshots + `% of top muscle` + multi-`capturedAt`), biometric baseline parity (Google `personalRange`, `latestValue` vs `avg`, default `derived-30d`, `derived-90d` inclusive bound), `7D` inclusive UTC window parity across dashboard and typed queries, `reps > 0` set volume parity (`queryRecentTraining`, `queryExerciseProgress`, `getWorkoutDetail`), and architectural checks (`dashboard/query.ts` delegates Fitbod `rawJson` parsing; `query/freshness.ts` reuses `rowToAppSettings`).
- [x] Add failing-before boundary tests to `apps/server/src/__tests__/dashboard.test.ts`, `apps/server/src/__tests__/query.test.ts`, `apps/server/src/__tests__/cli.test.ts`, and `apps/web/src/__tests__/DashboardView.test.tsx`.
- [x] Run targeted Red suites against unmodified `main` production code and record exact failing-before output.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/query-dashboard-parity.test.ts src/__tests__/dashboard.test.ts src/__tests__/query.test.ts src/__tests__/cli.test.ts` → **exit `1`** (**4 failed files, 9 failed / 16 passed (25)**, 0 import/syntax errors):
  - `cli.test.ts`: `expected 1 to be +0` (default `wb2 sync` with disconnected source).
  - `dashboard.test.ts`: `expected false to be true` (all-zero muscle groups marked `neglected: true`).
  - `query-dashboard-parity.test.ts` (6/6 failed): (1) `expected 'snapshot-4w' to be 'workouts'`; (2) snapshot-fallback latest `capturedAt` / `% of top muscle` mismatch (`Back` stale capture leaked into dashboard); (3) `expected { min: null, max: null, ... } to deeply equal { min: 52, max: 66, ... }`; (4) `expected '2026-12-12' to be '2026-12-13'`; (5) `expected 600 to be 400` (`reps: 0`/`null` counted as `1`); (6) `dashboard/query.ts` defines `LB_TO_KG` / duplicates Fitbod `rawJson` parsing.
  - `query.test.ts`: `expected +0 to be null` (`sleep.targetSec: 0`).
- `pnpm --filter @wb2/web exec vitest run src/__tests__/DashboardView.test.tsx` → **exit `1`** (**1 failed / 5 passed (6)**, 0 import/syntax errors): `daily-hrv-rhr-value` expected `'68ms / 54bpm'` (received `'68ms/ 54bpm'`).

#### Phase Summary

Authored all failing-before parity, architectural-contract, and boundary tests against unmodified `main@e787949`. All 10 new test cases (9 server, 1 web) reproduced the target defects cleanly with zero syntax or import errors.

## Wave 2: Canonical Domain Modules & Shared Plumbing <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 11:24:06 AM PST

### Phase 2: Create Shared Domain Modules & Deduplicate Parsers/Settings

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 11:24:06 AM PST

- [x] Widen `BaselineRangeSource` in `packages/core/src/types/index.ts` and rebuild `@wb2/core`.
- [x] Create `apps/server/src/domain/window.ts`.
- [x] Create `apps/server/src/domain/biometric-baseline.ts`.
- [x] Update `apps/server/src/fitbod/parsers.ts` with `extractMuscleLoadFromWorkoutRawJson` and `extractExerciseMuscleGroupsFromWorkoutRawJson`.
- [x] Create `apps/server/src/domain/muscle-load.ts` (`computeSetVolumeKg`, `finalizeMuscleLoadItems`, `computeMuscleLoad`).
- [x] Export `rowToAppSettings` from `apps/server/src/db/settings.ts` and reuse it in `apps/server/src/query/freshness.ts`.

#### Verification Plan

- `pnpm --filter @wb2/core build` → **exit `0`**.
- `pnpm typecheck` after Wave 3 wiring → **exit `0`** (verified in Wave 3).

#### Phase Summary

Created canonical server domain modules (`window.ts`, `biometric-baseline.ts`, `muscle-load.ts`), widened `BaselineRangeSource` in `@wb2/core/types` (and rebuilt `@wb2/core`), moved Fitbod workout `rawJson` extractors into `fitbod/parsers.ts`, and exported `rowToAppSettings` from `db/settings.ts` for reuse in `query/freshness.ts`.

## Wave 3: Engine Wiring, Boundary Fixes & Full Verification <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 11:24:06 AM PST

### Phase 3: Wire Engines, Fix UI/CLI/Query Boundary Bugs, Update Existing Tests & Verify

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 11:24:06 AM PST

- [x] Refactor `apps/server/src/dashboard/query.ts` to use `domain/{window,biometric-baseline,muscle-load}.ts`, normalize `sleep.targetSec`, and apply padded SQL `WHERE` bounds (including attendance calendar target month).
- [x] Refactor `apps/server/src/query/queries.ts` to use `domain/{window,biometric-baseline,muscle-load}.ts`, fix `reps > 0` in `queryRecentTraining` and `queryExerciseProgress`, normalize non-positive targets, default `baselineDays` to `BASELINE_LOOKBACK_DAYS`, pass `latestRawJson` into baseline computation, and apply SQL `WHERE` bounds.
- [x] Update `apps/server/src/dedup/engine.ts` to reuse/re-export `resolveUtcDateWindow` from `domain/window.ts`, and update `apps/server/src/workouts/query.ts` to delegate Fitbod `rawJson` parsing to `fitbod/parsers.ts` and set volume to `computeSetVolumeKg`.
- [x] Update `apps/server/src/cli.ts` (`wb2 sync` disconnected exit-code rules + `--baseline-days` default `30` help text) and `apps/server/src/llm/tools.ts` (`baselineDays` default `30` description).
- [x] Update `apps/web/src/features/dashboard/components/DailyTargetsGrid.tsx` (guard `> 0` targets, `68ms / 54bpm` spacing, generic `derived-${N}d` range label) and `OverviewHeroCard.tsx` (WAI-ARIA 1.2 progressbar semantics + `aria-hidden="true"` center text).
- [x] Update `apps/server/src/__tests__/query.test.ts` (`queryMuscleBalance` workouts-first + explicit `windowKey: '4w'`) and `apps/web/src/__tests__/DashboardView.test.tsx` (`'68ms / 54bpm'`).
- [x] Run full `pnpm lint && pnpm typecheck && pnpm build && pnpm test`, confirm 0 `[DEBUG-` probes, and record exact Verification Evidence.

#### Verification Plan

- `pnpm lint && pnpm typecheck && pnpm build && pnpm test` → **exit `0`** (all packages clean, 0 ESLint errors/warnings, 0 TypeScript errors):
  - `@wb2/core`: `1` test file passed, **`20/20` tests passed**.
  - `@wb2/server`: `21` test files passed, `1` skipped (`fitbod.live.test.ts` opt-in live test), **`99 passed | 1 skipped`**.
  - `@wb2/web`: `5` test files passed, **`36/36` tests passed**.
  - Total: **`155 passed | 1 skipped`**.
- `rg -n "\[DEBUG-" apps packages` → **0 matches (exit `0` via `|| true`)**.
- Note: Updated 1 arithmetic comment/expectation in `query-dashboard-parity.test.ts` (`rec90` `sampleCount` = `8` rather than `7`, since `2026-11-18` is 31d ago and rightly excluded from 30d = `6` samples while included in 90d = `8` samples) and restored the `TimeRange` type import in `dedup/engine.ts`.
- **Round 1 Review Fix (`[F1]`):** Normalized all remaining targets (`workoutsPerWeek`, `dailySteps`, `weeklyAzm`, `weightKg`, `bodyFatPct`, `dailyCaloriesKcal`) via `normalizePositiveTarget` at the `queryDashboard` seam (without changing `scaleWeeklyTarget`), extended `dashboard.test.ts` (Red: `expected +0 to be null` → Green), and re-ran full `pnpm lint && pnpm typecheck && pnpm build && pnpm test` → **exit `0`** (`@wb2/core` `20/20`, `@wb2/server` `99 passed | 1 skipped`, `@wb2/web` `36/36`; total **`155 passed | 1 skipped`**).

#### Phase Summary

Unified dual query-engine formulas across `dashboard/query.ts`, `query/queries.ts`, `dedup/engine.ts`, and `workouts/query.ts` onto `domain/{window,biometric-baseline,muscle-load}.ts` and `fitbod/parsers.ts`, deduplicated `rowToAppSettings`, added padded SQL `WHERE` date bounds (covering attendance target month and `body`/`strength` prior history), fixed `reps > 0` set volume in both `queryRecentTraining` and `queryExerciseProgress`, fixed `wb2 sync` disconnected exit-code handling, fixed `DailyTargetsGrid.tsx` and `OverviewHeroCard.tsx` boundary/a11y bugs, resolved Round 1 `[F1]` (all `queryDashboard` targets normalized), and passed full monorepo verification (`155 passed | 1 skipped`).

## Wave 4: Independent Review, Acceptance Check, Plan Archival & PR Prep <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 11:24:06 AM PST

### Phase 4: Review, Acceptance Check, Archive Plan & Open Ready PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 24, 2026 11:39:03 AM PST

- [x] Run independent fresh read-only 2-axis code review (`L2`: Standards + Spec) against `main...HEAD`.
- [x] Run independent read-only Acceptance Check (`T4`) against Issue #60 ACs and plan Verification Plan.
- [x] Fill **Final Recap** and **Deployment Plan**, archive plan to `plans/archive/query-dashboard-parity-and-boundary-fixes.md`, sync Issue #60 checkboxes, push branch, open ready PR with `Closes #60`, and watch CI.
- [x] Stop at Human Merge Gate (`Risk: High` — no auto-merge).

#### Verification Plan

- Reviewer Round 1 (`main@e787949...5625ae1`): Standards `FAIL` / Spec `FAIL` / Overall `FAIL` — 1 blocking finding (`[F1]`: `queryDashboard` normalized only `sleep.targetSec`, leaving remaining targets unnormalized). Fixed in `d279425`.
- Reviewer Round 2 (`main@e787949...d279425`): Round 1 `[F1]` **`RESOLVED`**, Standards **`PASS`**, Spec **`PASS`**, Overall **`PASS`** (`0` blocking findings).
- Acceptance Check Run 1 (`d279425`): **`ALL MET`** (11/11 items `met`).
- `git diff d279425...HEAD --stat` touches `plans/` only; full verification suite (`pnpm lint && pnpm typecheck && pnpm build && pnpm test`) passed at `d279425` with exit `0` (`155 passed | 1 skipped`).

#### Phase Summary

Independent Round 2 review (`PASS`/`PASS`) and Acceptance Check (`ALL MET`) passed at `d27942541612308974e9a2ed21889b01d4a3b163`. Plan archived to `plans/archive/query-dashboard-parity-and-boundary-fixes.md` on `fix/query-dashboard-parity` for PR prep; stops at human merge gate (`Risk: High`).

## Final Recap

Unified dual query-engine formulas across `apps/server/src/dashboard/query.ts`, `apps/server/src/query/queries.ts`, `apps/server/src/dedup/engine.ts`, and `apps/server/src/workouts/query.ts` by extracting canonical server domain modules (`window.ts`, `biometric-baseline.ts`, `muscle-load.ts`). Widened `BaselineRangeSource` in `@wb2/core/types` to `'google' | \`derived-${number}d\` | 'insufficient'`, aligned default `baselineDays` to `BASELINE_LOOKBACK_DAYS` (`30`) across code/CLI/LLM help, moved Fitbod workout `rawJson` extractors into `apps/server/src/fitbod/parsers.ts`, exported and reused canonical `rowToAppSettings` from `apps/server/src/db/settings.ts`, added ±1-day padded SQL `WHERE` date bounds (covering attendance target month and prior body/strength history), fixed `reps > 0` set volume in both `queryRecentTraining` and `queryExerciseProgress`, fixed `wb2 sync` disconnected exit-code handling, normalized all non-positive targets to `null` across server engines (including Round 1 `[F1]` fix at `d279425`), and fixed `DailyTargetsGrid.tsx` and `OverviewHeroCard.tsx` boundary/WAI-ARIA 1.2 progressbar bugs. All 10 initial Red tests plus the `[F1]` Red test reproduced their defects before fixing and pass after; full monorepo verification exited `0` (`155 passed | 1 skipped`).

## Deployment Plan

- **Door Classification:** Two-way door (`Risk: High` due to widening `@wb2/core/types` `BaselineRangeSource` and unifying cross-engine query/dashboard/CLI semantics). Requires human merge approval — no auto-merge.
- **Database Migrations:** None (local SQLite schema unchanged; read-only formula and SQL `WHERE` bound updates only).
- **Rollout / Verification:** Merge PR via squash with `--delete-branch` after CI passes and human review approves. No external deploy step required (local server + CLI monorepo). Roll back safely via PR revert if needed.
