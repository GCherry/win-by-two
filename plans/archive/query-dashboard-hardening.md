# Query & Dashboard Hardening

**Origin:** Dec 26, 2026 — [Issue #79](https://github.com/GCherry/win-by-two/issues/79) (`GCherry/win-by-two`), follow-up hardening from PR #77 (`7032c7b`).

Harden UTC boundary alignment, fail-closed window validation, SQL scaling/chunking, Google `rawJson` parser consolidation, uncapped `activity-balance` aggregation, determinism/finite guards, UTF-16 sorting, and minor deduplication across Dashboard, Query, Export, Dedup, CLI, LLM tools, and Dashboard UI components.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `fix/query-dashboard-hardening` off `main` (`dce0fda`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), [`docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`](../../docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md).

**Related skills:** `coordinator`, `real-work`, `tdd`, `code-review`, `wb2-react`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|
| _(none)_ | — | — | — | — |

### Resolved

| # | Question | Owner | Resolution |
|---|----------|-------|------------|
| Q1 | For F4, should Dashboard's same-day `<= windowEndDate` cutoff stay whole UTC calendar day or align to typed queries' instant `<= nowDate` cutoff? | User | Resolved Dec 26, 2026 10:36:30 AM PST — Keep Dashboard and Export on whole inclusive UTC calendar days (`<= windowEndDate`, aligned with `daily_health_metrics.date`) and typed queries on instant cutoffs (`<= nowDate` when `to` is omitted, expanding date-only `--to YYYY-MM-DD` to `23:59:59.999Z`); add a 1-line note in `docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| F4 same-day UTC cutoff (Q1) | Dashboard and Export keep whole inclusive UTC calendar days (`<= windowEndDate`); typed queries keep instant cutoffs (`<= nowDate` when `to` omitted, date-only `--to YYYY-MM-DD` expanded to `23:59:59.999Z`). Documented in ADR-0004. |
| Scope | Fix all 10 findings from issue #79 (`F4`, `F6`, `F7`, `F8`, `F9`, `F10`, `F11/F15`, `F12`, `F14`, `F16`). Out of scope: GitHub Dependency Graph repo setting, `#96`, `#46`, `#97`–`#104`. |
| ESLint `max-lines` budget | Keep all modified production files strictly `<= 500` non-blank, non-comment code lines (`pnpm exec eslint . --max-warnings 0`). |
| Human merge gate | `Risk: Medium` isolated branch; `Auto-Merge: off` per `docs/agents/project-profile.md`. Stop at human merge gate after PR CI is green. |
| F6 LLM tool error contract | `executeReadOnlyQueryTool` catches `QueryWindowValidationError` and returns `{ ok: false, ... }` instead of throwing inside Ask WB2 streaming. |
| F12 HTTP feed cap | Keep `/api/workouts-activities` capped at `<= 1000`; add internal `uncapped?: boolean` option on `queryUnifiedFeed` used only by `queryActivityBalance`. |

## Grill

**Recorded:** Dec 26, 2026 10:39:00 AM PST

### Design tree

- **F4 UTC boundary & cutoff**
  - Whole UTC calendar day (`Dashboard`/`Export`) vs instant (`typed queries`) → locked by User (Q1) + 1-line ADR-0004 update.
  - Shared `toUtcDateFromTimestamp` in `domain/window.ts` drops malformed timestamps instead of assigning to `today`.
- **F6 Fail-closed window validation**
  - Reject rollover dates (e.g., `2026-02-30`), malformed strings, and inverted `from > to` inside `parseTimestampMs` / `parseQueryWindowBoundMs` / `resolveQueryWindow`.
  - CLI rejects bad `--from`/`--to` before opening SQLite; LLM tool catches `QueryWindowValidationError` and returns structured `{ ok: false }`.
- **F7 SQLite `GLOB` guard**
  - Filter all 5 `min(...)` queries in `findEarliestCachedDate` with `GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'`.
- **F8 Parser consolidation**
  - Move `extractGooglePersonalRange` and `extractActivitySessionMetrics` into `apps/server/src/google/parsers.ts`; keep re-exports in `domain/biometric-baseline.ts` and `workouts/detail.ts` so existing callers stay compatible.
- **F9/F10 SQL scaling**
  - Shared `queryInChunks` (500) and `queryInDualChunks` (250/250) in `apps/server/src/db/chunks.ts`.
  - Disjoint SQL `OR` window helper for `?month=` vs active range; filter `muscleBalanceSnapshots` by `VALID_MUSCLE_WINDOW_KEYS`.
- **F11/F12/F14/F15/F16**
  - Shared `compareUtf16` in `apps/server/src/shared/sort.ts`, shared `isPreferredSleepSession` in `apps/server/src/domain/sleep.ts`, `compareTimestampsAsc` in `apps/server/src/domain/window.ts`.
  - Replace all production `.localeCompare(` calls in `apps/server/src/`.
  - Guard all UI targets and metrics in `OverviewHeroCard.tsx` and `DailyTargetsGrid.tsx` with `Number.isFinite`.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Catch `QueryWindowValidationError` in `executeReadOnlyQueryTool` and return `{ ok: false }` so malformed LLM arguments fail closed without crashing `/api/ask/stream`. | Decisions / Wave 1 |
| G2 | Critical | Keep `uncapped?: boolean` internal to `UnifiedFeedQueryOptions` (never parsed from HTTP query params) so `/api/workouts-activities` remains bounded at `<= 1000`. | Decisions / Wave 2 |
| G3 | Critical | Reject calendar rollover dates (`2026-02-30`, `2026-13-01`) inside `parseTimestampMs` and `parseQueryWindowBoundMs`. | Wave 1 |
| G4 | Low-risk | Re-export moved helpers (`compareUtf16`, `extractGooglePersonalRange`, `extractActivitySessionMetrics`) from original modules to minimize churn across callers. | Wave 1 / Wave 2 |
| G5 | Low-risk | Keep all production files `<= 500` non-blank/non-comment code lines per ESLint `max-lines` rule. | All waves |

### Remaining (Other → Open Questions)

_(none — Q1 already resolved by user)_

## Wave 0: Bootstrap & Governance Documentation <!-- serial -->

**Triggered by:** User / Coordinator — Dec 26, 2026 10:39:00 AM PST

### Phase 0: Environment, Plan & ADR-0004 Note

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 26, 2026 10:39:00 AM PST

- [x] Fetch `origin`, verify `main` at `dce0fda`, create branch `fix/query-dashboard-hardening`, and run `pnpm install --frozen-lockfile`.
- [x] Write `plans/query-dashboard-hardening.md` and register it in `plans/README.md`.
- [x] Append 1-line Q1 clarifying note to `docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`.
- [x] Run `pnpm validate:repo` and verify exit code `0`.

#### Verification Plan

- `pnpm validate:repo` exits `0` — **PASS** (9/9 checks passed, 18 `_Avoid_` terms scanned, 0 broken links).

#### Phase Summary

Bootstrapped the `fix/query-dashboard-hardening` branch off `main` (`dce0fda`), installed workspace dependencies via `pnpm install --frozen-lockfile` (489 packages, clean lockfile), recorded the Q1 ADR-0004 same-day UTC cutoff decision, and verified `pnpm validate:repo` exits `0`.

## Wave 1: Shared Primitives, UTC Boundaries, Validation & `GLOB` Guard <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 26, 2026 10:39:00 AM PST

### Phase 1: `F4`, `F6`, `F7`, `F9`/`F16` Primitives, Dashboard & Export Hardening

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 26, 2026 10:39:00 AM PST

- [x] Create `apps/server/src/shared/sort.ts` with canonical `compareUtf16` and deduplicate in `dashboard/builders.ts`, `domain/muscle-load.ts`, `query/shared.ts`, and `dedup/core.ts` (`F16`).
- [x] Create `apps/server/src/db/chunks.ts` with `queryInChunks` (500) and `queryInDualChunks` (250/250) (`F9`).
- [x] Update `apps/server/src/domain/window.ts` with `BASELINE_LOOKBACK_MIN_DAYS`/`MAX_DAYS`, `QueryWindowValidationError`, calendar rollover validation in `parseTimestampMs`, `toUtcDateFromTimestamp`, `compareTimestampsAsc`, `parseQueryWindowBoundMs`, and fail-closed `resolveQueryWindow` (`F4`, `F6`, `F11/F15`, `F16`).
- [x] Create `apps/server/src/domain/sleep.ts` with canonical `isPreferredSleepSession` (`F11/F15`).
- [x] Update `apps/server/src/dashboard/builders.ts` with SQLite `GLOB` date-prefix guards in `findEarliestCachedDate`, `buildDisjointDateWindowSql`, and `Number.isFinite` guards in `meanOf`/`buildWaveSeries` (`F7`, `F10`, `F11/F15`).
- [x] Update `apps/server/src/dashboard/query.ts` (`toUtcDateFromTimestamp`, drop malformed timestamps while keeping `<= windowEndDate`, disjoint `?month=` SQL window, bounded `muscleBalanceSnapshots`, chunked `workoutSets`, ms timestamp comparisons, finite guards) (`F4`, `F9`, `F10`, `F11/F15`).
- [x] Update `apps/server/src/cli.ts` (upfront `--from`/`--to` validation, shared baseline constants) and `apps/server/src/llm/tools.ts` (catch `QueryWindowValidationError`, reuse `VALID_MUSCLE_WINDOW_KEYS` and `clampLookbackDays`) (`F6`, `F16`).
- [x] Update `apps/server/src/export/data-loader.ts` to reuse shared `toUtcDateFromTimestamp`, `compareTimestampsAsc`, `queryInChunks`, `isPreferredSleepSession`, `VALID_MUSCLE_WINDOW_KEYS`, and `compareUtf16` (`F4`, `F9`, `F10`, `F11/F15`, `F16`).

#### Verification Plan

- Target modules compile cleanly under `pnpm typecheck` and stay `<= 500` code lines under ESLint `max-lines` — **PASS** (`pnpm exec eslint . --max-warnings 0` exited `0`, `pnpm typecheck` exited `0`).

#### Phase Summary

Added `shared/sort.ts`, `db/chunks.ts`, and `domain/sleep.ts`; hardened `domain/window.ts` with calendar-rollover rejection, `toUtcDateFromTimestamp`, `compareTimestampsAsc`, `parseQueryWindowBoundMs`, and fail-closed `resolveQueryWindow`; hardened `dashboard/builders.ts`, `dashboard/query.ts`, `cli.ts`, `llm/tools.ts`, and `export/data-loader.ts`.

## Wave 2: Parser Consolidation, SQL Scaling, Uncapped Activity Balance & Determinism <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 26, 2026 10:39:00 AM PST

### Phase 2: `F8`, `F9`, `F10`, `F11/F15`, `F12`, `F14`, `F16` Server Consolidation

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 26, 2026 10:39:00 AM PST

- [x] Move `extractGooglePersonalRange` and `extractActivitySessionMetrics` into `apps/server/src/google/parsers.ts`, reusing `asRecord`/`asNumber`/`asString`/`roundFinite`, and re-export from `domain/biometric-baseline.ts` and `workouts/detail.ts` (`F8`).
- [x] Harden `apps/server/src/domain/muscle-load.ts` with finite guards, loop-based max, `compareTimestampsAsc`, and `VALID_MUSCLE_WINDOW_KEYS` check (`F11/F15`, `F16`).
- [x] Harden `apps/server/src/query/{shared,training,exercise-progress,health,trends-rollup}.ts` (`topExercises` UTF-16 tie-break, `queryInChunks`/`queryInDualChunks`, bounded `muscleBalanceSnapshots`, uncapped `queryActivityBalance` aggregates, finite guards, loop-based min/max, ms timestamp comparisons, `isPreferredSleepSession`) (`F4`, `F9`, `F10`, `F11/F15`, `F12`).
- [x] Update `apps/server/src/dedup/feed.ts` (`uncapped?: boolean`, replace `localeCompare`, `toUtcDateFromTimestamp`), `apps/server/src/dedup/records.ts` (replace `localeCompare`, UTC date match), and `apps/server/src/workouts/query.ts` (replace all 4 `localeCompare` calls, `toUtcDateFromTimestamp`, `isPreferredSleepSession`) (`F4`, `F11/F15`, `F12`, `F14`).

#### Verification Plan

- Zero production `.localeCompare(` calls remain in `apps/server/src/` (excluding `__tests__`) — **PASS** (`! rg -n "\.localeCompare\(" apps/server/src/ --glob "!__tests__/**"` exited `0`).
- `apps/server/src/google/parsers.ts` stays `<= 500` code lines under ESLint `max-lines` — **PASS** (`pnpm exec eslint . --max-warnings 0` exited `0`).

#### Phase Summary

Consolidated Google `rawJson` parsing into `google/parsers.ts`, removed all production `.localeCompare(` calls, added internal `uncapped?: boolean` aggregation for `queryActivityBalance` while keeping `/api/workouts-activities` capped at `<= 1000`, applied `queryInChunks`/`queryInDualChunks` across all query modules, and unified finite guards, timestamp-ms comparisons, and sleep tie-breaking.

## Wave 3: UI Finite Guards, Regression Tests & Full Verification <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 26, 2026 10:39:00 AM PST

### Phase 3: `F16` UI Guards & Regression Tests for All 10 Findings

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 26, 2026 10:39:00 AM PST

- [x] Guard `ratio`, targets, and rendered metrics with `Number.isFinite` in `apps/web/src/features/dashboard/components/OverviewHeroCard.tsx` and `apps/web/src/features/dashboard/components/DailyTargetsGrid.tsx` (`F16`).
- [x] Add regression tests covering `F4`, `F6`, `F7`, `F8`, `F9`, `F10`, `F11/F15`, `F12`, `F14`, `F16` across `apps/server/src/__tests__/query-dashboard-hardening.test.ts`, `apps/server/src/__tests__/google-parsers.test.ts`, and `apps/web/src/__tests__/DashboardView.test.tsx` (all clocks pinned).
- [x] Run `pnpm verify`, `pnpm exec eslint . --max-warnings 0`, and `! rg -n "\.localeCompare\(" apps/server/src/ --glob "!__tests__/**"`.

#### Verification Plan

- `pnpm verify && pnpm exec eslint . --max-warnings 0 && ! rg -n "\.localeCompare\(" apps/server/src/ --glob "!__tests__/**"`: **exit code `0`** (`FULL_VERIFY_OK`).
  - `packages/core`: `3 passed (3)` test files, `32 passed (32)` tests.
  - `apps/server`: `32 passed | 2 skipped (34)` test files, `205 passed | 2 skipped (207)` tests (live smoke tests `google.live.test.ts` and `fitbod.live.test.ts` skipped as designed — hermetic default).
  - `apps/web`: `6 passed (6)` test files, `44 passed (44)` tests.
  - `pnpm validate:repo`: 9/9 checks PASS (`plan-indexes`, `archived-plans`, `repo-skills`, `design-tokens`, `debug-probes`, `markdown-links`, `workflow-expressions`, `hooks-and-glossary`, `dependabot-config`).
  - `pnpm exec eslint . --max-warnings 0`: exit `0` (0 errors, 0 warnings).

#### Phase Summary

Added `Number.isFinite` guards across `OverviewHeroCard.tsx` and `DailyTargetsGrid.tsx`, created `query-dashboard-hardening.test.ts` plus unit tests in `google-parsers.test.ts` and `DashboardView.test.tsx` (rendering Dashboard cards directly to pass raw `NaN`/`Infinity`/`-Infinity` props without JSON serialization), fixed a missing `updatedAt` column on the initial `personalRecords` fixture, and verified `pnpm verify` + strict ESLint + zero production `.localeCompare(`. Following Reviewer Round 1 (`f1d37f4`), closed `B1` (rollover-suffix rejection in `parseTimestampMs`/`parseDatePrefix` via `CALENDAR_DATE_PREFIX_RE` and `DATE_PREFIX_RE`), closed `B2` (returning `0` on equal epoch ms in `compareTimestampsAsc` so downstream `id` tie-breakers agree across cross-offset timestamps), hardened `dedup/feed.ts` (drop non-finite `startedAtMs` when `from`/`to` bounds are set), dropped `parseDatePrefix` fallback and adopted `parseTimestampMs` in `dedup/records.ts`, tightened `DashboardView.test.tsx` (`circles.length === 3` and `not.toBe('-Infinity')`), added 3 regression tests (`205 passed | 2 skipped`), and re-verified `FULL_VERIFY_OK`.

## Final Recap

Resolved all 10 findings tracked in [Issue #79](https://github.com/GCherry/win-by-two/issues/79) on `fix/query-dashboard-hardening` off `main@dce0fda`:

- **F4:** Added `toUtcDateFromTimestamp` in `domain/window.ts`, replaced `parseDatePrefix(...) ?? today` across Dashboard/Export/Query/Dedup/Workouts, dropped `parseDatePrefix` fallback in `dedup/records.ts`, and documented the Q1 same-day UTC cutoff contract in `docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`.
- **F6:** Added calendar-rollover validation (including trailing timezone suffixes such as `2026-02-30Z`) in `parseTimestampMs`/`parseDatePrefix`, strict `parseQueryWindowBoundMs`, fail-closed `resolveQueryWindow` (`QueryWindowValidationError`), upfront CLI validation, and structured `{ ok: false }` handling in `executeReadOnlyQueryTool`.
- **F7:** Guarded all 5 `min(...)` SQLite queries in `findEarliestCachedDate` with `GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'`.
- **F8:** Consolidated `extractGooglePersonalRange` and `extractActivitySessionMetrics` into `apps/server/src/google/parsers.ts` with re-exports in `domain/biometric-baseline.ts` and `workouts/detail.ts`.
- **F9:** Added `queryInChunks` (500) and `queryInDualChunks` (250/250) in `apps/server/src/db/chunks.ts` and adopted them across Dashboard, Query, and Export.
- **F10:** Added `buildDisjointDateWindowSql` (`or(...)` for distant `?month=`) and filtered `muscleBalanceSnapshots` queries with `VALID_MUSCLE_WINDOW_KEYS`.
- **F11/F15:** Added `compareTimestampsAsc` (returning `0` on equal instants so cross-offset `id` tie-breakers match across engines) and `domain/sleep.ts` (`isPreferredSleepSession`), `topExercises` UTF-16 tie-break, loop-based `minFinite`/`maxFinite`, `Number.isFinite` guards across Dashboard, Muscle Load, and Query engines, and non-finite `startedAtMs` filtering for bounded `queryUnifiedFeed` calls.
- **F12:** Added internal `uncapped?: boolean` option to `queryUnifiedFeed` (leaving `/api/workouts-activities` capped at `<= 1000`) and used it in `queryActivityBalance` so totals are uncapped.
- **F14:** Replaced all remaining production `.localeCompare(` calls in `apps/server/src/` with UTF-16 ordering (`compareUtf16` / `compareTimestampsAsc`).
- **F16:** Added `Number.isFinite` guards to `OverviewHeroCard.tsx` and `DailyTargetsGrid.tsx`, deduplicated `compareUtf16` into `apps/server/src/shared/sort.ts`, and reused `VALID_MUSCLE_WINDOW_KEYS` / `BASELINE_LOOKBACK_MIN_DAYS` / `BASELINE_LOOKBACK_MAX_DAYS` / `clampLookbackDays`.

Out of scope (unchanged): GitHub Dependency Graph repo setting, `#96`, `#46`, `#97`–`#104`.

## Deployment Plan

- **Reversibility:** Two-way door (isolated branch PR revert; zero DB schema/migrations, lockfile edits, OAuth/CSRF/SSRF changes, `gh-pages`/`oauth-client.json` changes, or CI workflow changes).
- **Post-build gates:** Independent read-only `Reviewer` (`L2`), `Planner Acceptance Check` (`T4`), plan archival (`plans/query-dashboard-hardening.md` → `plans/archive/query-dashboard-hardening.md`), PR creation (`Closes #79`), issue #79 checkbox sync, and PR CI watch.
- **Merge gate:** `Auto-Merge: off` (`docs/agents/project-profile.md`) — stops at human merge approval.
