# Main Cockpit Dashboard (Overview Rings, Daily Targets, Dual-Wave Chart, Focus Cards & Right Rail)

**Origin:** Dec 19, 2026 — [Issue #17](https://github.com/GCherry/win-by-two/issues/17) (Parent: [#1](https://github.com/GCherry/win-by-two/issues/1); decisions locked in [#3](https://github.com/GCherry/win-by-two/issues/3), [#6](https://github.com/GCherry/win-by-two/issues/6), [#10](https://github.com/GCherry/win-by-two/issues/10))

Build the cache-backed **Icon Rail + Wave × Pulse Cockpit** dashboard in `win-by-two` across `@wb2/core`, `@wb2/server`, and `@wb2/web` so the user can complete daily check-ins and weekly/monthly reviews across `7D` (default), `30D`, `90D`, `YTD`, and `All` in US Imperial or Metric units using real synced SQLite data with graceful partial-source rendering and both locked color palettes in Dark and Light modes.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md`, `DESIGN.md`, and `.agents/skills/wb2-react/SKILL.md` before building or testing.

**Branch:** `feature/main-cockpit-dashboard` off `main` (worktree: `.worktrees/feature/main-cockpit-dashboard` if parallel work is active).

**Domain docs:** No `GLOSSARY.md` or `docs/adr/` yet; canonical WB2 domain terms are established in `#1` / `#6` / `#10` / `wb2-react` (`Workout`, `Activity`, `Health Metric`, `Conversation`).

**Related skills:** `wb2-react`, `tdd`, `code-review`, `modern-web-guidance`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| 1 | Personal baseline range calculation for HRV & RHR | Resolved Dec 19, 2026 03:20:46 PM PST — User approved recommendation: check `daily_health_metrics.raw_json` first for explicit Google personal range bounds (`personalRange` / `baselineRange` / `lowerBound`/`upperBound` / `min`/`max`); when absent, derive locally from trailing **30-day** cached readings using the **10th–90th percentile** (`>= 5` days required; show `"Building baseline (N/5 days)"` below 5 days). Zero DB migrations, zero extra network calls, zero synthetic readiness/sleep scores. |
| 2 | Multi-week target ring scaling (`Workouts` & `AZM` on `30D` / `90D` / `YTD` / `All`) | Resolved Dec 19, 2026 03:20:46 PM PST — User approved recommendation: keep `7D` as `done / weeklyTarget`. For multi-week windows (`30D`, `90D`, `YTD`, `All`), scale weekly targets (`workoutsPerWeek`, `weeklyAzm`) proportionally to `windowDays / 7` (`Math.max(1, Math.round(weeklyTarget * (windowDays / 7)))`), compare period totals against the period-scaled target inside the ring, and show weekly pace (`X.X/wk`) in the ring sub-label. `Steps` always compares daily average against `dailySteps`. |
| 3 | Muscle Load Analysis source across time ranges | Resolved Dec 19, 2026 03:20:46 PM PST — User approved recommendation: compute **Muscle Load Analysis** per active range (`7D`–`All`) from deduplicated synced `workouts` (`is_duplicate = false`) using per-exercise muscle breakdown in `workouts.raw_json` (falling back to `workouts.muscle_groups_json`), falling back to `muscle_balance_snapshots` (`4w` for `7D`/`30D`, `52w` for `90D`/`YTD`/`All`) only when workout-derived data is absent; flag groups `< 60%` of the top group (when `>= 2` groups) as neglected. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Cache-first read endpoint (`GET /api/dashboard`) | Reads strictly from local SQLite (zero live network calls); accepts `?range=7D\|30D\|90D\|YTD\|All` (default `7D`) and optional `?month=YYYY-MM` (default current UTC month), failing closed with `400` on invalid values. Zero DB schema migrations (reuses all existing tables from `#13`–`#16`). |
| Deduplication integrity | Exclude `is_duplicate = true` rows from `workouts` and `activities` across Overview counts/volume, Dual-Wave Chart volume buckets, Muscle Load calculation, and Monthly Training Attendance Calendar so Issue `#16`'s deduplication policy prevents double counting. |
| Canonical SI boundary & Expo portability (`@wb2/core`) | All server API payloads and `@wb2/core/types` stay in canonical SI units (`kg`, `m`, `s`, UTC ISO timestamps, civil dates `YYYY-MM-DD`, `bpm`, `ms`, `kcal`, `%`). Display conversion happens exclusively in `@wb2/core/format`. `@wb2/core` stays 100% platform-agnostic (`lib: ["ES2022"]`, `module: "nodenext"`, zero DOM/Node/Recharts/React-DOM imports). |
| Zero synthetic scores (`#6` / `#17`) | Never compute or display synthetic Daily Readiness or Sleep Scores; show raw Sleep duration, efficiency, and stages (Deep/Light/REM/Awake) plus raw HRV & RHR compared against personal baseline ranges. |
| HRV & RHR personal baseline ranges (`Q1`) | Check `daily_health_metrics.raw_json` first for explicit Google personal range bounds; when absent, derive locally from trailing 30-day cached readings using the 10th–90th percentile (`>= 5` days required; show `"Building baseline (N/5 days)"` below 5 days). |
| Multi-week target ring scaling (`Q2`) | Keep `7D` as `done / weeklyTarget`. For `30D`, `90D`, `YTD`, `All`, scale `workoutsPerWeek` and `weeklyAzm` proportionally to `windowDays / 7` (`Math.max(1, Math.round(weeklyTarget * (windowDays / 7)))`), compare period totals against the period-scaled target inside the ring, and show weekly pace (`X.X/wk`) in the ring sub-label. `Steps` always compares daily average against `dailySteps`. |
| Muscle Load Analysis source (`Q3`) | Compute per active range (`7D`–`All`) from deduplicated synced `workouts` (`is_duplicate = false`) using per-exercise muscle breakdown in `workouts.raw_json` (falling back to `workouts.muscle_groups_json`), falling back to `muscle_balance_snapshots` (`4w` for `7D`/`30D`, `52w` for `90D`/`YTD`/`All`) only when workout-derived data is absent; flag groups `< 60%` of the top group (when `>= 2` groups) as neglected. |
| Cockpit layout & visual tokens (`#3` / `DESIGN.md` / `wb2-react`) | Replace the Dashboard placeholder in `AppShell.tsx` with the 12-column responsive **Wave × Pulse Cockpit** (8-col Center Cockpit: Inverted 3-Ring Overview Card, 2×2 Daily Target Grid, Recharts v3 Smooth Dual-Wave Chart, 3 Color-Blocked Focus Highlight Cards [`Accent`, `Surface`, `Inverted`]; 4-col Right Rail: Monthly Training Attendance Calendar with `‹`/`›` month controls + Muscle Load Analysis bars). Use semantic Tailwind v4 tokens and `--wb2-*` CSS variables exclusively (zero hardcoded hex colors) so both palettes (`mint-gold-black`, `gold-black-white`) × Dark/Light modes render cleanly. |
| Recharts v3 isolation | Isolate all Recharts v3 (`3.11.3`, `react-is` `19.3.1`) imports in `apps/web/src/features/dashboard/components/DualWaveChart.tsx`, keep default `accessibilityLayer` enabled, pass pre-shaped series from `@wb2/core/domain`, and dynamically bucket by range (`day` for `7D`/`30D`, `week` for `90D`/`YTD`, `month` for `All`). |
| Graceful partial-source & offline cache rendering | When only one source is connected/populated (or a source is disconnected while retaining cached SQLite rows), render available widgets normally and display clear per-source freshness/empty states with a direct link to Settings without crashing sibling widgets. |
| Scope boundary with `#18` & `#20` | Issue `#17` does not implement `#18`'s expandable Recent Workouts & Activities Feed or `#20`'s docked Ask WB2 panel/Conversation drawer; Focus Card `→` buttons navigate cleanly to `Workouts & Biometrics`, `Ask WB2`, or `Settings`. |
| Query cache invalidation | Add `wb2Keys.dashboards()` / `wb2Keys.dashboard(range, month)` and invalidate `wb2Keys.dashboards()` after Top Bar sync, Settings source sync/disconnect, OAuth callback cleanup, and target updates in `AppProviders`. |
| Accessible `<h1>` & existing test alignment | Keep an accessible `<h1>Dashboard</h1>` heading in the dashboard header and update `AppShell.test.tsx` + `e2e/app-shell.spec.ts` (replacing the removed `#12` sample-weight placeholder assertions with real dashboard unit/theme/range assertions). |

## Grill

**Recorded:** Dec 19, 2026 12:30:41 PM PST

### Design tree

- Cache-first SQLite dashboard endpoint (`GET /api/dashboard`, `range`/`month` validation, deduplicated queries, zero migrations)
- Biometric baselines & target math
  - HRV/RHR personal baseline ranges with zero synthetic scores (`Q1`)
  - Multi-week target scaling for `Workouts` & `AZM` (`Q2`)
  - Per-range workout-derived vs. snapshot muscle load (`Q3`)
- `@wb2/core` Expo-portable boundary (SI DTOs, formatters, ring/wave domain helpers, `Wb2Client.getDashboard`, `wb2Keys.dashboard` + `dashboardQueryOptions`)
- Web Cockpit UI (`OverviewHeroCard`, `DailyTargetsGrid`, `DualWaveChart` on Recharts v3, `FocusHighlightCards`, `AttendanceCalendar`, `MuscleLoadCard`) + 2 palettes × Dark/Light token discipline
- Partial-source degradation & sibling-issue boundaries (`#18` feed, `#20` Ask WB2) + existing E2E/unit test alignment

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Exclude `is_duplicate = true` rows from `workouts` and `activities` across overview metrics, Dual-Wave chart, muscle load, and attendance calendar | Decisions, Phase 2A |
| G2 | Critical | Enforce fail-closed `400` validation on `GET /api/dashboard` `range`/`month` query params and keep all wire payloads in canonical SI units (zero pre-formatted Imperial strings from server) | Decisions, Phase 1, Phase 2A |
| G3 | Critical | Enforce zero synthetic readiness or sleep scores across types, API payload, UI copy, and automated tests | Decisions, Phase 2A, Phase 2B |
| G4 | Low-risk | Keep `@wb2/core` strictly platform-agnostic (`ES2022`/`nodenext`, zero DOM/Node/Recharts imports) and build `@wb2/core` before running `@wb2/server` tests | Decisions, Phase 1, Phase 3 |
| G5 | Low-risk | Invalidate `wb2Keys.dashboards()` across `AppShell` syncs, OAuth callback cleanup, `DataSourcesPanel` sync/disconnect, and `AppProviders` target saves | Decisions, Phase 2B |
| G6 | Low-risk | Isolate Recharts v3 imports inside `apps/web/src/features/dashboard/components/DualWaveChart.tsx` with `accessibilityLayer` enabled and `var(--wb2-*)` tokens only | Decisions, Phase 2B |
| G7 | Low-risk | Preserve accessible `<h1>Dashboard</h1>` and migrate `AppShell.test.tsx` and `e2e/app-shell.spec.ts` off the removed `#12` placeholder card | Decisions, Phase 2B |
| G8 | Low-risk | Maintain clean scope boundary with `#18` (feed) and `#20` (Ask WB2 drawer) by wiring Focus Card actions to existing Icon Rail destinations | Decisions, Phase 2B |

### Remaining (Other → Open Questions)

- **Q1** (resolved Dec 19, 2026 03:20:46 PM PST — accepted recommended Google range → trailing 30d p10–p90 fallback).
- **Q2** (resolved Dec 19, 2026 03:20:46 PM PST — accepted recommended period-scaled weekly targets + pace sub-label).
- **Q3** (resolved Dec 19, 2026 03:20:46 PM PST — accepted recommended workout-derived per-range muscle load with snapshot fallback).

## Parallel Execution

| Wave | Phases | Parallel? | Agent count | Gate |
|------|--------|-----------|-------------|------|
| **0** | 0 | No | 1 | User approves plan & resolves Q1–Q3 |
| **1** | 1 | No | 1 | `@wb2/core` types, formatters, domain helpers, API client, TanStack Query hooks build & pass tests |
| **2** | 2A, 2B | **Yes** | 2 | After Wave 1: `apps/server` `GET /api/dashboard` engine (2A) and `apps/web` Cockpit Dashboard UI + tests (2B) |
| **3** | 3 | No | 1 | Full workspace verification (`build`, `typecheck`, `lint`, `test`, E2E), independent `Reviewer` (`code-review`), `Planner` `Acceptance Check`, and `Release` PR + plan archival |

## Wave 0: Plan Approval & Issue Kickoff <!-- serial -->

**Triggered by:** Coordinator (Planner) — Dec 19, 2026 12:30:41 PM PST

### Phase 0: Approve Plan & Resolve Open Questions

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 19, 2026 12:30:41 PM PST

- [x] Create branch `feature/main-cockpit-dashboard` off clean `main` (`2823185`)
- [x] Author `plans/main-cockpit-dashboard.md` and run same-turn `## Grill` pass (`G1`–`G8`, `Q1`–`Q3`)
- [x] Claim GitHub issue `#17` (`@me`, `work-started`, kickoff comment)
- [x] User approves `plans/main-cockpit-dashboard.md` and resolves blocking Open Questions `Q1`–`Q3`

#### Verification Plan

- `git branch --show-current` outputs `feature/main-cockpit-dashboard`.
- `git status -sb` shows only `?? plans/main-cockpit-dashboard.md` (zero application code, test, config, or migration edits).
- `plans/main-cockpit-dashboard.md` contains `## Grill` with timestamp, design tree, `G1`–`G8`, and `Q1`–`Q3` mirrored in `## Open Questions`.
- `gh issue view 17 --repo GCherry/win-by-two --json assignees,labels,comments` shows `@me` assigned, `work-started` applied, and the kickoff comment posted.

#### Phase Summary

Plan approved by user on Dec 19, 2026 03:20:46 PM PST with all recommended defaults (`Q1` Google raw range → trailing 30d p10–p90 fallback, `Q2` period-scaled multi-week targets with weekly pace sub-label, `Q3` workout-derived per-range muscle load with `muscle_balance_snapshots` fallback). Branch `feature/main-cockpit-dashboard` ready for Wave 1 (`Engineering`).

## Wave 1: `@wb2/core` Dashboard Contracts & Helpers <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 19, 2026 03:20:46 PM PST

### Phase 1: SI Types, Formatters, Domain Shapers, API Client & Query Hooks

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 19, 2026 03:20:46 PM PST

- [x] Add Expo-portable SI dashboard DTO types to `packages/core/src/types/index.ts` (`DashboardResponse`, `DashboardAvailability`, `DashboardOverview`, `DashboardDailyTargets`, `BiometricBaselineRange`, `DualWavePoint`, `DashboardPersonalRecord`, `DashboardMuscleLoad`, `MuscleLoadItem`, `AttendanceCalendarMonth`, zero synthetic score fields)
- [x] Add SI ↔ Imperial/Metric display formatters to `packages/core/src/format/index.ts` (`kgToDisplayVolume`, `formatVolume`, `formatWeightDelta`, `formatPersonalRecordValue`, `formatCount`, `formatMonthLabel`, `formatTimeRangeKicker`)
- [x] Add pure domain helpers to `packages/core/src/domain/index.ts` (`computeTargetRingProgress`, `scaleWeeklyTarget` per `Q2`, `computePercentileRange` & `evaluateBaselineStatus` per `Q1`, `shapeDualWaveSeries`, `getCurrentMonthIso`, `shiftMonthIso`)
- [x] Extend `Wb2Client` in `packages/core/src/api/index.ts` with `getDashboard({ range, month }, { signal })` calling `GET /api/dashboard` (using `encodeURIComponent`, ES2022-compatible without DOM `URLSearchParams`)
- [x] Add `wb2Keys.dashboards()` / `wb2Keys.dashboard(range, month)` and `dashboardQueryOptions(client, { range, month })` in `packages/core/src/hooks/index.ts`
- [x] Add unit tests in `packages/core/src/__tests__/core.test.ts` covering new formatters, domain math (boundary/empty/partial cases), client query params & `AbortSignal` forwarding, and query key structure

#### Verification Plan

- `pnpm --filter @wb2/core build && pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/core test` — **exit `0`** (`Test Files 1 passed (1)`, `Tests 13 passed (13)`). Zero DOM/Node/Recharts imports (`lib: ["ES2022"]`, `module: "nodenext"`).

#### Phase Summary

Implemented platform-agnostic SI dashboard DTOs, Imperial/Metric display formatters, target ring/baseline/wave/month domain helpers, ES2022-safe `Wb2Client.getDashboard`, and `wb2Keys.dashboards()`/`dashboardQueryOptions` in `@wb2/core`. All 13 unit tests, build, and typecheck passed.

## Wave 2: Server Endpoint & Cockpit Dashboard UI <!-- parallel: up to 2 tracks -->

**Triggered by:** Coordinator (Engineering) — Dec 19, 2026 03:22:00 PM PST

### Phase 2A: Cache-First `GET /api/dashboard` Engine (`apps/server`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 19, 2026 03:22:00 PM PST

- [x] Implement `apps/server/src/dashboard/query.ts` reading strictly from local SQLite (zero live network calls, zero DB schema migrations)
- [x] Aggregate deduplicated Fitbod **Workouts** (`is_duplicate = false`) and Google Health **Activities** (`is_duplicate = false`), **Health Metrics**, sleep sessions, body measurements, personal records, strength score snapshots, and muscle load (per resolved `Q3`) for the active range (`7D`, `30D`, `90D`, `YTD`, `All`) and requested calendar month (`YYYY-MM`)
- [x] Compute honest HRV & RHR personal baseline ranges (per resolved `Q1`) with **zero** synthetic readiness or sleep scores
- [x] Bucket Dual-Wave chart points dynamically (`day` for `7D`/`30D`, `week` for `90D`/`YTD`, `month` for `All`) combining Fitbod lifting volume (`totalVolumeKg`) and Google Health HRV (`hrvMs`)
- [x] Return per-source freshness/connection status and graceful empty/partial payloads when only one source is connected or populated
- [x] Mount `GET /api/dashboard` in `apps/server/src/app.ts` with fail-closed `400` validation for invalid `range` and `month` query parameters
- [x] Add unit & API integration tests in `apps/server/src/__tests__/dashboard.test.ts` covering all 5 ranges, `month` navigation, `is_duplicate = true` exclusion, baseline range edge cases (`< 5` days vs. `>= 5` days), partial-source scenarios (Fitbod-only, Google-only, empty DB), >8 muscle-group neglected detection, zero synthetic score fields, and `400` validation failures

#### Verification Plan

- `pnpm build && pnpm typecheck && pnpm lint && pnpm test` — **exit `0`** (`apps/server`: `Test Files 11 passed | 1 skipped (12)`, `Tests 42 passed | 1 skipped (43)`; `fitbod.live.test.ts` skipped as designed).

#### Phase Summary

Implemented cache-first SQLite `queryDashboard` engine in `apps/server/src/dashboard/query.ts` and mounted fail-closed `GET /api/dashboard` in `apps/server/src/app.ts` with zero DB migrations. Added 6 integration test cases in `apps/server/src/__tests__/dashboard.test.ts` (including Round 1 fix ranking `muscleLoad.neglected` across all groups before top-8 display slice, explicit Google-only assertions, and `0000-01` validation rejection); all 42 server tests pass (1 live test skipped).

### Phase 2B: Wave × Pulse Cockpit Dashboard UI & Cache Wiring (`apps/web`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 19, 2026 03:23:00 PM PST

- [x] Load `modern-web-guidance` checks (`accessibility`, `color`) before building interactive SVG/chart/calendar/accessible UI controls
- [x] Build `apps/web/src/features/dashboard/DashboardView.tsx` with accessible `<h1>Dashboard</h1>`, partial-source empty/freshness banners linking to Settings, and responsive 12-column Cockpit grid (`xl:grid-cols-12`: 8-col center + 4-col right rail)
- [x] Build modular components under `apps/web/src/features/dashboard/components/`:
  - `OverviewHeroCard.tsx` (inverted high-contrast block: Fitbod Volume, Strength Score + delta, and 3 accessible SVG progress donut rings for `Workouts`, `Steps`, `AZM` scaled per resolved `Q2`, using semantic `--wb2-ring-secondary` token and `> 0` target guards)
  - `DailyTargetsGrid.tsx` (2×2 grid: `Sleep` duration/efficiency/stages, `HRV / RHR` with `ms`/`bpm` units vs. personal baseline ranges and combined/split non-color-only badges, zero synthetic scores, `Weight / Body Fat`, and `Calories`)
  - `DualWaveChart.tsx` (isolated Recharts v3 `ComposedChart` + `Area` + `Line` with `accessibilityLayer`, `minWidth={0}`, widened `56px` HRV axis, decimal `k` tick formatter, CSS variables `var(--wb2-*)` only, unit-aware axes/tooltips, `<figure>`/`<figcaption>`, formatted visually-hidden data table alternative, and empty-state handling)
  - `FocusHighlightCards.tsx` (3 color-blocked cards: `Accent` recent PRs, `Surface` neglected muscle balance, `Inverted` recovery status vs. personal ranges, with `→` actions navigating to `Workouts & Biometrics`, `Ask WB2`, or `Settings`)
  - `AttendanceCalendar.tsx` (monthly calendar grid with `‹`/`›` month navigation distinguishing Fitbod **Workouts** vs. Google Health cardio **Activities** vs. both)
  - `MuscleLoadCard.tsx` (progress bars highlighting neglected muscle groups via semantic `--color-danger` + `"Under-hit"` text vs. `--color-accent`, wired per resolved `Q3`)
- [x] Replace the Dashboard placeholder in `apps/web/src/app/AppShell.tsx` with `<DashboardView />`
- [x] Invalidate `wb2Keys.dashboards()` in `AppShell.tsx` (Top Bar sync, source retry sync, OAuth callback cleanup), `DataSourcesPanel.tsx` (sync/disconnect), and `AppProviders` (`providers.tsx` on target/settings save)
- [x] Verify zero hardcoded hex colors in `apps/web/src/features/dashboard/**` and Recharts isolated strictly to `DualWaveChart.tsx`
- [x] Add `apps/web/src/__tests__/DashboardView.test.tsx` (with pinned system time) covering full data rendering, Imperial ↔ Metric unit conversion across cards/legend/table header, zero synthetic scores, partial-source degradation (Fitbod-only, empty DB), zero-target guards, split `building` sample-count badges, month calendar navigation, and `gold-black-white` Light mode
- [x] Update `apps/web/src/__tests__/AppShell.test.tsx` (including `7D` → `30D` range switch) and `apps/web/e2e/app-shell.spec.ts` to replace removed `#12` sample-weight placeholder assertions with real dashboard unit/theme/range assertions plus populated routed-fixture Cockpit E2E test

#### Verification Plan

- `rg -n '#[0-9a-fA-F]{3,8}' apps/web/src/features/dashboard` — **0 matches**.
- `rg -n "from 'recharts'" apps/ packages/` — strictly `apps/web/src/features/dashboard/components/DualWaveChart.tsx:12`.
- `pnpm build && pnpm typecheck && pnpm lint && pnpm test` — **exit `0`** (`apps/web`: `Test Files 3 passed (3)`, `Tests 20 passed (20)`).

#### Phase Summary

Built the full **Wave × Pulse Cockpit** dashboard in `apps/web/src/features/dashboard/`, wired `<DashboardView />` and `wb2Keys.dashboards()` invalidations into `AppShell`, `DataSourcesPanel`, and `AppProviders`, fixed visual polish (`--wb2-ring-secondary`, widened `56px` HRV axis, combined HRV/RHR badge) and Round 1 Reviewer findings (`> 0` target guards in `OverviewHeroCard`, pinned system clock in `DashboardView.test.tsx`, `ms`/`bpm` units and split `building` badges in `DailyTargetsGrid`, decimal `k` ticks and formatted table cells in `DualWaveChart`, clearer `has*Cache` booleans in `FocusHighlightCards`), and verified all 20 web tests + 0 hex literals + strict Recharts v3 isolation.

## Wave 3: Integration Verification, Review & Release <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 19, 2026 03:25:35 PM PST

### Phase 3: Full Workspace Verification, Review, Acceptance Check & PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 19, 2026 03:37:50 PM PST

- [x] Run full workspace suite in dependency order: `pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm audit --prod --audit-level=high`
- [x] Run Playwright E2E smoke suite (`e2e/app-shell.spec.ts`) locally using preinstalled Chromium binary (`chromium_headless_shell-1255`) and inspect screenshots across both palettes (`mint-gold-black` Dark, `gold-black-white` Light)
- [x] Dispatch independent read-only `Reviewer` (`code-review`, 2-axis Standards + Spec) on `main...HEAD` (Round 1 `FAIL` on `df874ea` → Round 2 `PASS`/`PASS` on `8f48c14`)
- [x] Run read-only `Planner` `Acceptance Check` grading all plan checkboxes and Issue `#17` acceptance criteria (Run 1 on `8f48c14`: all Issue `#17` ACs, Q1–Q3, dedup, and cache invalidation `met`; Phase 3 `Reviewer` checkbox synced here)
- [x] Sync verified `- [x]` checkboxes on Issue `#17`, archive `plans/main-cockpit-dashboard.md` → `plans/archive/main-cockpit-dashboard.md` via `Release`, and open PR with `Closes #17`

#### Verification Plan

- `pnpm build && pnpm typecheck && pnpm lint && pnpm test` (post-Round-1 fixes) — **exit `0`** (`@wb2/core` `13/13`, `@wb2/server` `42 passed | 1 skipped`, `@wb2/web` `20/20`).
- `pnpm audit --prod --audit-level=high` — **exit `0`**, `No known vulnerabilities found` (no dependency changes since prior run).
- Local Playwright E2E (`WB2_DB_PATH=/tmp/wb2-e2e-local.sqlite` + preinstalled `chromium_headless_shell-1255` via temp config, cleaned up afterward) — **exit `0`**, `4 passed (13.7s)`. Screenshots inspected visually for both palettes (`mint-gold-black` Dark, `gold-black-white` Light): crisp `Steps Goal` ring contrast, single-line `ms` axis labels, combined `HRV & RHR: In range` badge.
- Note: Playwright's bundled `chromium_headless_shell-1259` is absent on this VM; standard CI job `E2E Tests (Playwright)` will verify against bundled Chromium on the PR.
- `Reviewer` verdict: Round 1 `FAIL` on `df874ea` (3 blocking findings fixed in `8f48c14`: `OverviewHeroCard` `> 0` target guards, `DashboardView.test.tsx` pinned clock, `query.ts` neglected muscle ranking before top-8 slice). **Round 2 `PASS` / `PASS` (`0` blocking findings) on `main...8f48c141124fa2ace8beb7a858044a014822bbc8`.**
- `Planner` `Acceptance Check`: Run 1 on `8f48c14` — **all Issue `#17` ACs, Q1–Q3, dedup integrity, and cache invalidation `met`** (only bookkeeping item was ticking the Phase 3 `Reviewer` Round 2 checkbox, completed here prior to archival).

#### Phase Summary

All implementation, verification (`75 passed | 1 skipped` tests, local Playwright E2E `4/4`, `pnpm audit --prod` 0 vulnerabilities), Round 2 independent `Reviewer` (`PASS`/`PASS`, `0` blocking findings), and `Planner` `Acceptance Check` (`all met`) are complete. Archived to `plans/archive/main-cockpit-dashboard.md` for PR merge review.

## Final Recap

Implemented the cache-backed **Icon Rail + Wave × Pulse Cockpit** dashboard (`#17`) across `@wb2/core`, `@wb2/server`, and `@wb2/web` with zero DB migrations:
- **Expo-portable `@wb2/core`:** Canonical SI dashboard DTOs, Imperial/Metric display formatters, target ring/baseline/wave/month domain helpers, ES2022-compatible `Wb2Client.getDashboard`, and `wb2Keys.dashboards()`/`dashboardQueryOptions`.
- **Cache-first `@wb2/server`:** `apps/server/src/dashboard/query.ts` + fail-closed `GET /api/dashboard` excluding `is_duplicate = true` rows, computing honest HRV/RHR personal baseline ranges (`Q1`: Google raw range → trailing 30d p10–p90 fallback with `>= 5` sample gate, zero synthetic scores), period-scaled multi-week targets (`Q2`), workout-derived per-range muscle load with `4w`/`52w` snapshot fallback (`Q3`), dynamic `day`/`week`/`month` Dual-Wave buckets, and monthly attendance counts.
- **Accessible `@wb2/web` Cockpit:** `OverviewHeroCard` (inverted 3-ring hero using semantic `--wb2-ring-secondary`), `DailyTargetsGrid` (raw Sleep stages + HRV/RHR ranges + Weight/Body Fat + Calories), isolated Recharts v3 `DualWaveChart` (`accessibilityLayer`, CSS variables, semantic data table), 3 color-blocked `FocusHighlightCards`, `AttendanceCalendar` (`‹`/`›` month navigation distinguishing Workouts vs. cardio Activities vs. both), `MuscleLoadCard`, graceful partial-source/empty-cache states, and `wb2Keys.dashboards()` cache invalidations across sync, disconnect, OAuth callback, and target updates.

## Deployment Plan

Local-only desktop web application (`pnpm start` serves `@wb2/server` on `http://127.0.0.1:8765`; `pnpm dev` runs Hono + Vite on `http://127.0.0.1:5173` with `/api` and `/auth` proxied to `127.0.0.1:8765`). Zero database migrations or environment variable changes required. Two-way door (`Medium` risk): cleanly reversible via PR revert.

