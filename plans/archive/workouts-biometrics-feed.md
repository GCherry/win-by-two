# Workouts & Biometrics Feed with Set-by-Set Drill-Down

**Origin:** Dec 21, 2026 — [Issue #18](https://github.com/GCherry/win-by-two/issues/18) (Parent: [#1](https://github.com/GCherry/win-by-two/issues/1); decisions locked in [#3](https://github.com/GCherry/win-by-two/issues/3), [#6](https://github.com/GCherry/win-by-two/issues/6), [#11](https://github.com/GCherry/win-by-two/issues/11), [#16](https://github.com/GCherry/win-by-two/issues/16))

Deliver the cache-backed unified **Recent Workouts & Activities Feed** (embedded on the Dashboard and expanded in the dedicated `Workouts & Biometrics` view) across `@wb2/core`, `@wb2/server`, and `@wb2/web`, featuring source badges, time-range & source filtering, lossless overlap deduplication override controls (`prefer-fitbod`, `prefer-google-health`, `prefer-primary`, `keep-both`, and revert), click-to-expand set-by-set Fitbod **Workout** drill-down, Google Health **Activity** session metrics, and **PR History**, honoring both locked palettes × Dark/Light modes and US Imperial/Metric units.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md`, `DESIGN.md`, and `.agents/skills/wb2-react/SKILL.md` before building or testing.

**Branch:** `feature/workouts-biometrics-feed` off `main` (`981ecbf`) (worktree: `.worktrees/feature/workouts-biometrics-feed` if parallel work is active).

**Domain docs:** No `GLOSSARY.md` or `docs/adr/` yet; canonical WB2 domain terms from `#1`/`#6`/`#10`/`wb2-react`: **Workout** (Fitbod session), **Activity** (non-Fitbod Google Health exercise), **Health Metric** (biometrics/daily rollups), **Conversation** (Ask-WB2 Q&A thread — never "session").

**Related skills:** `wb2-react`, `tdd`, `code-review`, `modern-web-guidance`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| 1 | `Workouts & Biometrics` page structure (Feed, PR History & Daily Biometrics log) | Resolved Dec 21, 2026 01:47:29 PM PST — User approved recommendation: tabbed workspace (`Feed` \| `PR History` \| `Daily Biometrics` reading `daily_health_metrics`/`sleep_sessions`/`body_measurements` with zero synthetic scores). |
| 2 | Embedded Dashboard feed cap & inline controls | Resolved Dec 21, 2026 01:47:29 PM PST — User approved recommendation: embed the 5 most-recent feed items (`limit: 5`) with inline source filter (`All` / `Fitbod` / `Google Health`), full click-to-expand drill-down + dedup controls, and a `"View all (N) →"` button to `Workouts & Biometrics`. |
| 3 | `keep-both` override reversibility & hidden-duplicates visibility | Resolved Dec 21, 2026 01:47:29 PM PST — User approved recommendation: separated `"Keep both"` pairs display a `"Kept both"` badge with inline controls to switch back (`Prefer Fitbod` / `Prefer Google Health` / `Prefer this` / `Prefer linked` / `Reset to default`) plus a `"Show hidden duplicates (N)"` toggle in `Workouts & Biometrics`. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Zero DB schema migrations | Reuse existing SQLite tables (`workouts`, `workout_sets`, `personal_records`, `activities`, `dedup_overrides`, `daily_health_metrics`, `sleep_sessions`, `body_measurements`). |
| Cache-first read-only endpoints (zero live network calls) | Enhance `GET /api/workouts-activities` to accept optional `?range=7D\|30D\|90D\|YTD\|All` (same inclusive UTC window calculation as `GET /api/dashboard` relative to `getNow()`) and `?source=all\|fitbod\|google-health` (default `all`), failing closed with `400` on invalid `range`, `source`, `from`, `to`, or `limit`. Keep the existing `counts` object shape (`totalRaw`, `totalDeduplicated`, `hiddenDuplicates`, `workouts`, `activities`) unchanged for full backward compatibility with `dedup.test.ts`. Add `GET /api/workouts/detail?id=...` and `GET /api/workouts/:id` (`404` if missing) returning workout metadata, exercises grouped in `setOrder`, per-set SI metrics (`reps`, `weightKg`, `durationSec`, `distanceM`, `volumeKg`, `isPr`, `prMetricTypes`), and matched PRs. Add `GET /api/activities/detail?id=...` and `GET /api/activities/:id` (`404` if missing) returning normalized Activity + optional session metrics safely parsed from `activities.rawJson` (`exerciseType`, `avgHeartRateBpm`, `maxHeartRateBpm`, `activeZoneMinutes`, `steps`, `elevationGainM`). Add `GET /api/personal-records` (`?range=7D\|30D\|90D\|YTD\|All&exercise=<optional>&limit=<optional>`, fail-closed `400`) returning newest-first PR history and distinct exercise list. Add `GET /api/biometrics?range=7D\|30D\|90D\|YTD\|All` returning daily Health Metrics + Sleep + Body Measurement rows with zero synthetic scores (`Q1`). |
| `Workouts & Biometrics` tabbed layout (`Q1`) | Tabbed workspace with `Feed` \| `PR History` \| `Daily Biometrics` reading cached SQLite tables with zero synthetic readiness/sleep scores. |
| Dashboard embedded feed (`Q2`) | Embed the 5 most-recent feed items (`limit: 5`) in `DashboardView` with inline source filter (`All` / `Fitbod` / `Google Health`), full click-to-expand drill-down + dedup controls, and a `"View all (N) →"` button navigating to `Workouts & Biometrics`. |
| `keep-both` reversibility & hidden duplicates toggle (`Q3`) | Separated `"Keep both"` pairs display a `"Kept both"` badge with inline switch-back controls and `Reset to default`, plus a `"Show hidden duplicates (N)"` toolbar toggle in `Workouts & Biometrics`. |
| Dedup integrity & filter ordering | Compute `computeDedupState` over the full SQLite dataset BEFORE applying `range` or `source` filters so source filtering never fractures cross-source dedup groups. Surface `keptBothLinks` on `UnifiedFeedItem` so `"keep-both"` overrides remain visible and reversible. Never delete raw source rows. |
| Cross-source vs. in-source override action safety | Cross-source pairs (`matchReason === 'cross-source-overlap'`) send `prefer-fitbod`, `prefer-google-health`, or `keep-both`; in-source Fitbod cardio pairs (`matchReason === 'in-source-cardio'`) send `prefer-primary` (with the chosen record as `primaryRecordId`) or `keep-both` (avoiding `400` rejection from `upsertDedupOverride`), plus `DELETE /api/dedup/overrides/:id` to reset to default. |
| PR-to-Workout matching rule | Match `personal_records` where `workout_id = workout.id` OR (when `workout_id IS NULL`, as stored by live Fitbod `parseFitbodPersonalRecords`) where `exercise_name` matches case-insensitively and `achieved_at` shares the workout's UTC date (`YYYY-MM-DD`) or falls within `[startedAt - 1h, endedAt + 1h]`. Flag matching set(s) with `isPr` and always attach exercise-level `prs` badges. |
| Canonical SI boundary & Expo portability (`@wb2/core`) | All API payloads remain in SI units (`kg`, `m`, `s`, UTC ISO timestamps). Convert weights, volume, distance, and pace exclusively at display time in `@wb2/core/format` (`formatWeight`, `formatVolume`, `formatDistance`, `formatDuration`, `formatPersonalRecordValue`, plus new `formatPace`, `formatSetPrescription`, `formatPrMetricLabel`, `formatShortDate`, `formatShortDateTime`). Keep `@wb2/core` on `lib: ["ES2022"]` + `nodenext` with zero DOM/Node/Recharts/React-DOM imports. |
| Query cache invalidation | Add `wb2Keys.feeds()`, `wb2Keys.feed(...)`, `wb2Keys.workoutDetails()`, `wb2Keys.workoutDetail(id)`, `wb2Keys.activityDetails()`, `wb2Keys.activityDetail(id)`, `wb2Keys.personalRecordsAll()`, `wb2Keys.personalRecords(...)`, `wb2Keys.biometricsAll()`, and `wb2Keys.biometrics(range)`. Invalidate feed, dashboard, and detail queries after `PUT/DELETE /api/dedup/overrides`; invalidate feed, detail, PR, and biometrics queries after Top Bar sync, OAuth callback cleanup, and Settings sync/disconnect. |
| Design tokens & accessibility (`DESIGN.md` / `wb2-react`) | Semantic Tailwind v4 tokens and `--wb2-*` variables only (zero hardcoded hex), supporting both palettes (`mint-gold-black`, `gold-black-white`) × Dark/Light modes, native `<button aria-expanded>` expanders, accessible `<h1>Workouts & Biometrics</h1>`, and graceful partial-source / empty-state handling. |

## Grill

**Recorded:** Dec 21, 2026 01:37:42 PM PST

### Design tree

- Cache-first SQLite endpoints (`GET /api/workouts-activities` enhancements, `GET /api/workouts/:id`, `GET /api/activities/:id`, `GET /api/personal-records`, conditional `GET /api/biometrics`)
- Deduplication semantics
  - Filter-after-dedup over full SQLite dataset so cross-source groups never fracture
  - In-source `prefer-primary` vs. cross-source `prefer-fitbod` / `prefer-google-health`
  - `keep-both` reversibility via `keptBothLinks` and hidden-duplicates visibility (`Q3`)
- PR matching for live Fitbod `workout_id: null` records
- `@wb2/core` Expo-portable types, formatters (including pace & set prescription), API client, and TanStack Query v5 hooks + invalidation matrix
- Web UI
  - Shared `ActivityFeedList` embedded in `DashboardView` (`Q2`)
  - Full `WorkoutsBiometricsView` structure across Feed, PR History, and Daily Biometrics (`Q1`)
  - Set-by-set Workout drill-down, Google Health Activity session metrics, semantic tokens, and test/E2E alignment

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Compute dedup over full dataset before `range`/`source` filtering; never delete raw rows | Decisions, Phase 2A |
| G2 | Critical | Dispatch `prefer-primary` for in-source Fitbod cardio pairs and `prefer-fitbod`/`prefer-google-health` only for cross-source pairs | Decisions, Phase 2B |
| G3 | Critical | Fail-closed `400`/`404` validation, canonical SI payloads, and zero live network calls on all feed/drill-down/PR endpoints | Decisions, Phase 1, Phase 2A |
| G4 | Critical | Preserve exact `counts` shape and default behavior on `GET /api/workouts-activities` so existing `dedup.test.ts` stays green | Decisions, Phase 2A |
| G5 | Critical | Match PRs by `workout_id` OR case-insensitive `exerciseName` + workout date/window when `workout_id IS NULL` | Decisions, Phase 2A |
| G6 | Low-risk | Keep `@wb2/core` 100% platform-agnostic (`ES2022`/`nodenext`) and build `@wb2/core` before running server/web tests | Decisions, Phase 1, Phase 3 |
| G7 | Low-risk | Invalidate `wb2Keys.feeds()`, `wb2Keys.dashboards()`, and detail keys on dedup override mutations, and invalidate all new keys on sync/OAuth/disconnect | Decisions, Phase 2B |
| G8 | Low-risk | Semantic Tailwind v4 tokens only (zero hardcoded hex), native `<button aria-expanded>`, accessible `<h1>Workouts & Biometrics</h1>`, and keep `AppShell.test.tsx` + `e2e/app-shell.spec.ts` green | Decisions, Phase 2B, Phase 3 |

### Remaining (Other → Open Questions)

- **Q1** (Blocking — mirrored in `## Open Questions`): `Workouts & Biometrics` page structure (tabbed `Feed | PR History | Daily Biometrics` vs. two-column vs. single stacked page).
- **Q2** (Blocking — mirrored in `## Open Questions`): Embedded Dashboard feed cap & inline controls (5 items with inline source filter + `"View all (N) →"` vs. 10 items vs. 3-row preview).
- **Q3** (Blocking — mirrored in `## Open Questions`): `keep-both` override reversibility badge + controls and `"Show hidden duplicates (N)"` toolbar toggle in `Workouts & Biometrics`.

## Parallel Execution

| Wave | Phases | Parallel? | Agent count | Gate |
|------|--------|-----------|-------------|------|
| **0** | 0 | No | 1 | User approves plan & resolves `Q1`–`Q3` |
| **1** | 1 | No | 1 | `@wb2/core` types, formatters, API client, TanStack Query hooks build & pass tests |
| **2** | 2A, 2B | **Yes** | 2 | After Wave 1: `apps/server` cache-first feed/drill-down/PR/(biometrics) endpoints & TDD tests (`2A`) and `apps/web` shared Feed, Drill-down, Dedup controls, `WorkoutsBiometricsView`, Dashboard embed & RTL tests (`2B`) |
| **3** | 3 | No | 1 | Full workspace verification (`build`, `typecheck`, `lint`, `test`, Playwright E2E), independent `Reviewer` (`code-review`), `Planner` `Acceptance Check`, and `Release` PR + plan archival |

## Wave 0: Plan Approval & Issue Kickoff <!-- serial -->

**Triggered by:** Coordinator (Planner) — Dec 21, 2026 01:37:42 PM PST

### Phase 0: Approve Plan & Resolve Open Questions

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 21, 2026 01:37:42 PM PST

- [x] Create branch `feature/workouts-biometrics-feed` off clean `main` (`981ecbf`)
- [x] Author `plans/workouts-biometrics-feed.md` and run same-turn `## Grill` pass (`G1`–`G8`, `Q1`–`Q3`)
- [x] Claim GitHub issue `#18` (`@me`, `work-started`, kickoff comment)
- [x] User approves `plans/workouts-biometrics-feed.md` and resolves blocking Open Questions `Q1`–`Q3`

#### Verification Plan

- `git branch --show-current` outputs `feature/workouts-biometrics-feed`.
- `git status -sb` shows only `?? plans/workouts-biometrics-feed.md` (zero application code, test, config, or migration edits).
- `plans/workouts-biometrics-feed.md` contains `## Grill` with timestamp, design tree, `G1`–`G8`, and `Q1`–`Q3` mirrored in `## Open Questions`.
- `gh issue view 18 --repo GCherry/win-by-two --json assignees,labels,comments` shows `@me` assigned, `work-started` applied, and the kickoff comment posted.

#### Phase Summary

Plan approved by user on Dec 21, 2026 01:47:29 PM PST with all recommended defaults (`Q1` tabbed `Feed | PR History | Daily Biometrics`, `Q2` 5-item Dashboard embed with inline source filter + drill-down/dedup + `"View all (N) →"`, `Q3` `"Kept both"` badge + revert controls + `"Show hidden duplicates (N)"` toggle). Workspace dependencies installed cleanly (`pnpm install --frozen-lockfile`, exit `0`). Branch `feature/workouts-biometrics-feed` ready for Wave 1 (`Engineering`).

## Wave 1: `@wb2/core` Shared Contracts, Formatters & Hooks <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 01:47:29 PM PST

### Phase 1: `@wb2/core` Contracts, Formatters, API Client & Query Hooks

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 01:47:29 PM PST

- [x] Extend `packages/core/src/types/index.ts` with canonical SI DTOs: `FeedSourceFilter` (`'all' | 'fitbod' | 'google-health'`), `KeptBothLink` and optional `keptBothLinks`/`prCount` on `UnifiedFeedItem`, `PersonalRecordItem`, `PersonalRecordsResponse`, `WorkoutSetDetail`, `WorkoutExerciseGroup`, `WorkoutDetailResponse`, `ActivitySessionMetrics`, `ActivityDetailResponse`, `BiometricDayRow`, `BiometricsResponse`, `UpsertDedupOverrideResponse`, `DeleteDedupOverrideResponse`.
- [x] Extend `packages/core/src/format/index.ts` with display-time formatters: `formatPace`, `formatSetPrescription`, `formatPrMetricLabel`, `formatShortDate`, `formatShortDateTime`, and `formatElevation` (keeping all unit conversion in `@wb2/core/format` only).
- [x] Confirm `packages/core/src/domain/index.ts` needs no additional helpers (zero DOM/Node imports, honoring `ES2022` / `nodenext`).
- [x] Extend `packages/core/src/api/index.ts` with `getUnifiedFeed(params, options)`, `getWorkoutDetail(id, options)` (using `/api/workouts/detail?id=...`), `getActivityDetail(id, options)` (using `/api/activities/detail?id=...` for slash-containing IDs), `getPersonalRecords(params, options)`, `getBiometrics(params, options)`, `upsertDedupOverride(input, options)`, and `deleteDedupOverride(id, options)`.
- [x] Extend `packages/core/src/hooks/index.ts` with `wb2Keys` factories (`feeds()`, `feed(params)`, `workoutDetails()`, `workoutDetail(id)`, `activityDetails()`, `activityDetail(id)`, `personalRecordsAll()`, `personalRecords(params)`, `biometricsAll()`, `biometrics(range)`), `queryOptions` factories, and `upsertDedupOverrideMutationOptions` / `deleteDedupOverrideMutationOptions`.
- [x] Add unit tests in `packages/core/src/__tests__/core.test.ts` covering new formatters (Imperial & Metric), API URL encoding (including slash-containing IDs), query keys, mutation options, and edge cases (zero distance/duration, `null` metrics).

#### Verification Plan

- `pnpm --filter @wb2/core build && pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/core test` exits `0`.
- Zero DOM/Node/Recharts/React-DOM imports exist in `packages/core/src/`.

#### Phase Summary

Completed `@wb2/core` canonical SI contracts, display-time formatters, query-param-safe API client methods, TanStack Query v5 hooks/keys, and mutation options. Verification: `pnpm --filter @wb2/core build && pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/core test` and Expo-portability import grep (`rg`) exited `0` (1 test file, 15 tests passed). Ready for parallel Wave 2 (`2A` server + `2B` web).

## Wave 2: Server Endpoints & Web UI <!-- parallel: up to 2 tracks -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 01:48:54 PM PST

### Phase 2A: `apps/server` Cache-First Feed, Drill-Down & PR History Endpoints

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Subagent (Wave 2A — Engineering) — Dec 21, 2026 01:48:54 PM PST

- **File ownership:** `apps/server/src/dedup/engine.ts`, `apps/server/src/workouts/query.ts` (new), `apps/server/src/app.ts`, `apps/server/src/__tests__/dedup.test.ts`, `apps/server/src/__tests__/workouts.test.ts`.
- [x] Enhance `queryUnifiedFeed` in `apps/server/src/dedup/engine.ts` to compute `computeDedupState` over the full SQLite dataset BEFORE applying `range` / `source` / `from` / `to` filters, attach `keptBothLinks` for pairs suppressed via `keep-both`, attach `prCount`, and preserve the exact `counts` shape (`totalRaw`, `totalDeduplicated`, `hiddenDuplicates`, `workouts`, `activities`).
- [x] Validate `?range=7D|30D|90D|YTD|All`, `?source=all|fitbod|google-health`, `?from`, `?to`, and `?limit` in `GET /api/workouts-activities` (fail-closed `400` on invalid values).
- [x] Create deep module `apps/server/src/workouts/query.ts` implementing cache-first queries with zero live network calls:
  - `getWorkoutDetail(db, id)` (`404` when missing): metadata, exercises grouped in `setOrder`, per-set SI metrics (`reps`, `weightKg`, `durationSec`, `distanceM`, `volumeKg`, `isPr`, `prMetricTypes`), and PR matching (`workout_id = workout.id` OR case-insensitive `exerciseName` + UTC date match / `[startedAt - 1h, endedAt + 1h]` when `workout_id IS NULL`).
  - `getActivityDetail(db, id)` (`404` when missing): normalized Activity + optional session metrics safely parsed from `activities.rawJson` (`exerciseType`, `avgHeartRateBpm`, `maxHeartRateBpm`, `activeZoneMinutes`, `steps`, `elevationGainM`).
  - `queryPersonalRecords(db, params)` (fail-closed `400`): newest-first PR history filtered by `range`, optional `exercise`, and `limit`, plus distinct exercise list.
  - `queryBiometrics(db, params)` (fail-closed `400`): daily Health Metrics + Sleep + Body Measurement rows with zero synthetic scores.
- [x] Wire `GET /api/workouts/detail`, `GET /api/workouts/:id`, `GET /api/activities/detail`, `GET /api/activities/:id`, `GET /api/personal-records`, and `GET /api/biometrics` in `apps/server/src/app.ts`.
- [x] Add TDD tests in `apps/server/src/__tests__/dedup.test.ts` and `apps/server/src/__tests__/workouts.test.ts` covering filter-after-dedup integrity, `keptBothLinks`, `range`/`source` validation (`400`), missing IDs (`404`), `workout_id: null` PR matching, Activity `rawJson` metric extraction, canonical SI output, and zero synthetic scores.

#### Verification Plan

- `pnpm --filter @wb2/server typecheck && pnpm --filter @wb2/server test` exits `0`.
- Existing `dedup.test.ts` `counts` assertions continue to pass unchanged.

#### Phase Summary

Implemented `apps/server/src/workouts/query.ts`, enhanced `apps/server/src/dedup/engine.ts` (acyclic helper placement for `resolveUtcDateWindow`, `matchPersonalRecordsForWorkout`, and `buildFeedItemForRecord`; filter-after-dedup; `keptBothLinks`; `prCount`; fail-closed `validateUnifiedFeedQueryParams`), and wired all new routes in `apps/server/src/app.ts` with `/detail` registered ahead of `/:id`. Round 1 polish (`523d563`) tightened `max_volume_set` matching to an `isKg` allowlist and added regression checks for different-`workoutId` exclusion and non-`kg` `max_volume_set`. Verification: `12 passed | 1 skipped` files, `49 passed | 1 skipped` tests pre-merge; `14 passed | 1 skipped` files, `57 passed | 1 skipped` tests after merging `origin/main` (`bfaf1fd`).

### Phase 2B: `apps/web` Feed, Drill-Down, Dedup Controls, Dashboard Embed & `Workouts & Biometrics` View

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Subagent (Wave 2B — Engineering) — Dec 21, 2026 01:48:54 PM PST

- **File ownership:** `apps/web/src/features/workouts/**`, `apps/web/src/app/providers.tsx`, `apps/web/src/app/AppShell.tsx`, `apps/web/src/features/dashboard/DashboardView.tsx`, `apps/web/src/features/dashboard/components/FocusHighlightCards.tsx`, `apps/web/src/features/settings/DataSourcesPanel.tsx`, `apps/web/src/__tests__/WorkoutsFeed.test.tsx`, `apps/web/src/__tests__/AppShell.test.tsx`, `apps/web/src/__tests__/DashboardView.test.tsx`, `apps/web/e2e/app-shell.spec.ts`.
- [x] Build modular components under `apps/web/src/features/workouts/`:
  - `ActivityFeedList.tsx` (shared between Dashboard embed per `Q2` and full `Workouts & Biometrics` view): source badges (`Workout · Fitbod` / `Activity · Fitbod` / `Activity · Google Health`), active unit formatting, source filter pills (`All` / `Fitbod` / `Google Health`), `"Show hidden duplicates (N)"` / `"Hide duplicates (N)"` toggle per `Q3`, overlap deduplication badge + `"Kept both"` badge, inline `dedup_overrides` controls (`prefer-fitbod`/`prefer-google-health`/`keep-both` for cross-source; `prefer-primary`/`keep-both` for in-source Fitbod cardio; `Reset to default` via `DELETE /api/dedup/overrides/:id`), and native `<button aria-expanded>` click-to-expand triggers.
  - `WorkoutDrillDown.tsx`: lazy cache-only `GET /api/workouts/detail?id=...` fetch on expand, grouped exercises, set-by-set table (`Set`, `Prescription`, `Volume`, `PR` badge), and exercise PR summary chips.
  - `ActivityDrillDown.tsx`: lazy cache-only `GET /api/activities/detail?id=...` fetch on expand (slash-safe), session metrics (type, duration, distance, pace, calories, avg/max HR, AZM, steps, elevation via `@wb2/core/format` `formatElevation`).
  - `PersonalRecordsPanel.tsx`: newest-first PR history with exercise filter (preserving selected exercise option across range switches) and active unit formatting.
  - `DailyBiometricsPanel.tsx`: raw daily Health Metrics, Sleep duration/efficiency, and Body Measurements with zero synthetic scores.
  - `WorkoutsBiometricsView.tsx`: accessible `<h1>Workouts & Biometrics</h1>` header, time-range context, tabbed workspace (`Feed | PR History | Daily Biometrics`) per `Q1`, partial-source & empty-state handling.
- [x] Embed `ActivityFeedList` (`variant="compact"`, `limit: 5`) in `apps/web/src/features/dashboard/DashboardView.tsx` per `Q2`, linking `"View all (N) →"` to `Workouts & Biometrics` and PR card `onViewPrs` straight to the `PR History` tab.
- [x] Wire `WorkoutsBiometricsView` into `apps/web/src/app/AppShell.tsx` for `activeNav === 'workouts-biometrics'`.
- [x] Update query cache invalidations in `AppShell.tsx`, `DataSourcesPanel.tsx`, and dedup override mutations (`wb2Keys.feeds()`, `wb2Keys.dashboards()`, `wb2Keys.workoutDetails()`, `wb2Keys.activityDetails()`, `wb2Keys.personalRecordsAll()`, and `wb2Keys.biometricsAll()`).
- [x] Use semantic Tailwind v4 tokens and `--wb2-*` CSS variables exclusively (zero hardcoded hex) across both palettes × Dark/Light modes.
- [x] Add/update RTL tests (`WorkoutsFeed.test.tsx`, `AppShell.test.tsx`, `DashboardView.test.tsx`) and Playwright E2E checks (`e2e/app-shell.spec.ts`) covering filtering, empty states, click-to-expand set-by-set drill-down with PR badges, Imperial/Metric conversion, cross-source & in-source dedup overrides + `keep-both` revert, and navigation.

#### Verification Plan

- `pnpm --filter @wb2/web typecheck && pnpm --filter @wb2/web test` exits `0`.
- Zero hardcoded hex colors in new `apps/web/src/features/workouts/**` files.

#### Phase Summary

Implemented modular UI under `apps/web/src/features/workouts/`, added `workoutsTab` state in `providers.tsx`, embedded compact feed (`limit: 5`) in `DashboardView.tsx`, routed `WorkoutsBiometricsView` in `AppShell.tsx`, added `onViewPrs` in `FocusHighlightCards.tsx`, and updated cache invalidations in `AppShell.tsx` and `DataSourcesPanel.tsx`. Round 1 fixes (`523d563`) moved `formatElevation` to `@wb2/core/format`, preserved `selectedExercise` in `PersonalRecordsPanel`'s `<select>`, clarified compact `Showing N of M` and `Hide duplicates (N)` labels, added row-specific overlap `aria-label`s, and added regression tests. Verification: `4` test files, `30/30` tests (`WorkoutsFeed` 10, `AppShell` 9, `DashboardView` 5, `SettingsView` 6). Hex color, unit-conversion, forbidden-hook/fetch, and synthetic-score audits passed (`0` matches).

## Wave 3: Full Verification, Review, Acceptance Check & Release <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 01:53:25 PM PST

### Phase 3: Full Verification, Code Review, Acceptance Check & Release

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 21, 2026 02:05:36 PM PST

- [x] Run full workspace suite (`pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`) and confirm exit code `0`.
- [x] Complete independent read-only `Reviewer` two-axis `code-review` (Standards + Spec) with `0` blocking findings.
- [x] Complete read-only `Planner` `Acceptance Check` confirming every plan checkbox and issue `#18` acceptance criterion is `met`.
- [x] Complete `Release` (`pre-merge`): sync `main`, archive `plans/workouts-biometrics-feed.md` → `plans/archive/workouts-biometrics-feed.md`, tick verified issue `#18` checkboxes, push branch, open PR with `Closes #18`, and watch CI green.

#### Verification Plan

- `pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e` exits `0`.
- `Reviewer` reports `clean` on both Standards and Spec at the final `HEAD` SHA.
- `Planner` `Acceptance Check` grades all items `met`.
- PR checks pass on the pinned `HEAD` SHA with `Closes #18` linked.

#### Phase Summary

Completed Stage 4 verification on `523d563` (`pnpm build && pnpm typecheck && pnpm lint && pnpm test` exit `0`: `@wb2/core` `15/15`, `@wb2/server` `49 passed | 1 skipped`, `@wb2/web` `30/30`; `WB2_DB_PATH=/tmp/wb2-e2e.sqlite pnpm test:e2e` exit `0`: `5/5` passed in `13.7s`; `0` hardcoded hex colors, `0` debug probes). Independent `Reviewer` Round 1 flagged 2 blocking issues (`formatElevation` in `ActivityDrillDown.tsx` and `PersonalRecordsPanel` `<select>` range-switch sync); both fixed plus 6 small polish/regression items in `523d563`. Independent `Reviewer` Round 2 returned `Standards: CLEAN`, `Spec: CLEAN` (`0` blocking findings). Independent `Planner` `Acceptance Check` (Run 1) returned `ACCEPTANCE: MET`. Merged `origin/main` (`bfaf1fd`, including `#19`) cleanly and re-verified `pnpm build && pnpm typecheck && pnpm lint && pnpm test` exit `0` (`@wb2/server` `14 passed | 1 skipped` files / `57 passed | 1 skipped` tests, `@wb2/web` `30/30`, `@wb2/core` `15/15`). Archiving plan and opening PR targeting `main` with `Closes #18`.

## Final Recap

- **Delivered (`GCherry/win-by-two#18`):** Cache-first unified **Recent Workouts & Activities Feed** embedded in the Dashboard (`limit: 5`, inline source filter, `"View all (N) →"`) and expanded in the tabbed **`Workouts & Biometrics`** workspace (`Feed` | `PR History` | `Daily Biometrics`) across `@wb2/core`, `@wb2/server`, and `@wb2/web`.
- **Key guarantees:** Zero DB schema migrations, zero live network calls on read/drill-down endpoints, canonical SI wire units (display conversions exclusively in `@wb2/core/format`, including `formatElevation`), lossless filter-after-dedup with `keptBothLinks` reversibility and `prefer-primary` safety for in-source Fitbod cardio duplicates, live `workout_id: null` PR matching, semantic Tailwind v4 tokens (`0` hardcoded hex), and zero synthetic readiness/sleep scores.
- **Review & acceptance:** `Reviewer` Round 2 `CLEAN` on both Standards and Spec (`0` blocking findings) and `Planner` `Acceptance Check` `MET` at `523d563`, followed by clean merge of `origin/main` (`bfaf1fd`) and passing workspace suite.

## Deployment Plan

- **Risk / reversibility:** **Two-way door** — zero SQLite schema migrations, zero new runtime dependencies, and zero secret/env changes. Reverting the squash merge PR restores prior state cleanly.
- **Post-merge steps:** None required. Local users running `pnpm dev` / `pnpm build && pnpm start` pick up the new endpoints and UI automatically against existing `./data/wb2.sqlite`.

