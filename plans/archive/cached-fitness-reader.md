# Consolidate Windowed SQLite Fitness Reading into a Deep Cached Fitness Reader

**Origin:** Dec 28, 2026 — Issue [#97](https://github.com/GCherry/win-by-two/issues/97) (`bug`, `priority: soon`), triaged and claimed after PR #107 (`a43409b`) merged #101.

Introduce one **deep** Cached Fitness Reader module (`apps/server/src/db/fitness-reader/`) plus shared pure helpers (`apps/server/src/shared/stats.ts`) and migrate `dashboard/`, `export/`, `workouts/`, and `query/` onto it—fixing live sleep-averaging and **Personal Baseline Range** parity drift, eliminating unbounded full-table scans in `workouts/query.ts`, removing 45 redundant `count(*)` scans during Ollama snapshot fallback, and breaking lateral `export/ -> dashboard/` coupling.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `fix/cached-fitness-reader` off `main` (`a43409b`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0003-lossless-dedup-and-override-precedence.md`](../../docs/adr/0003-lossless-dedup-and-override-precedence.md), [`docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`](../../docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md).

**Related skills:** `tdd`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|
| _(none)_ | — | — | — | — |

### Resolved

| # | Question | Resolution |
|---|---|---|
| G1 | How should sleep averaging and `nightsCount` handle multiple sleep sessions ending on the same UTC wake date? | Resolved Dec 28, 2026 01:48:35 AM UTC — **Critical**: reduce in-window sleep sessions to the primary longest finite-duration session per UTC wake date via `isPreferredSleepSession` across Dashboard, Recovery, Export, Biometrics, and Rollup before computing `nightsCount`, means, and min/max. Keep `rawRows.length` in Export's `googleHealthRowsInRange` cached-record counter. |
| G2 | Which rows supply `latestHrvRow` and `latestRhrRow` for **Personal Baseline Range** evaluation? | Resolved Dec 28, 2026 01:48:35 AM UTC — **Critical**: always select latest finite readings from **in-window** `daily_health_metrics` rows (matching ADR-0004, Dashboard, and Recovery), while `trailingSamples` come from the trailing `baselineDays` window ending on the range end date. Export adopts this policy via `readDailyMetrics`. |
| G3 | Should `buildQueryFreshness` count duplicate rows when checking source existence via `LIMIT 1`? | Resolved Dec 28, 2026 01:48:35 AM UTC — **Critical**: pass `{ includeDuplicates: true }` to `hasAnyCacheRowsBySource` in `buildQueryFreshness` (matching prior `count(*)` semantics) while keeping Dashboard's default `{ includeDuplicates: false }`. Keep `readTableCounts` for `queryCacheStatus`. |
| G4 | How should the reader preserve ADR-0004 whole-day vs. instant window cutoffs? | Resolved Dec 28, 2026 01:48:35 AM UTC — **Critical**: accept discriminated `FitnessReadWindow` supporting `{ kind: 'utc-dates'; startDate: string | null; endDate: string; unboundedSqlStart?: boolean }` for Dashboard/Export/Workouts and `{ kind: 'iso-window'; window: QueryWindow }` for typed queries. |
| G5 | How should the new module stay comfortably under ESLint's 500-line `max-lines` limit? | Resolved Dec 28, 2026 01:48:35 AM UTC — **Low-risk**: split cleanly into `apps/server/src/db/fitness-reader/{probes,readers,index}.ts` plus pure `apps/server/src/shared/stats.ts`. *(Superseded in Phase 2: `readers.ts` split further into `{window-helpers,training-readers,health-readers}.ts`.)* |
| G6 | Should `dashboard/builders.ts` re-export moved probe/stat helpers? | Resolved Dec 28, 2026 01:48:35 AM UTC — **Low-risk**: re-export `buildDisjointDateWindowSql`, `hasAnyFitbodCacheRow`, `hasAnyGoogleHealthCacheRow`, `findEarliestCachedDate`, and `meanOf` from `dashboard/builders.ts` so existing callers and hardening tests stay compatible without duplicating logic, while removing all `../dashboard/` imports from `export/`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Category & state labels | Issue `#97` normalized to single category `bug`, `ready-for-agent`, `work-started`, `priority: soon` (`enhancement` and `needs-triage` removed). |
| Module layout | Pure `meanOf` and `parseStringArray` in `apps/server/src/shared/stats.ts`; SQLite probes and selective slice readers in `apps/server/src/db/fitness-reader/{probes,window-helpers,training-readers,health-readers,index}.ts` (originally planned as `{probes,readers,index}.ts`; split in Phase 2 under `max-lines`). |
| Sleep reduction policy | All readers (`dashboard/query.ts`, `query/health.ts`, `query/trends-rollup.ts`, `export/data-loader.ts`, `workouts/query.ts`) reduce in-window sleep sessions to primary-per-UTC-date (`isPreferredSleepSession`) via `SleepWindowSlice` before aggregating. Export retains `rawRows.length` for `googleHealthRowsInRange`. |
| Baseline latest-reading policy | `readDailyMetrics` selects `latestHrvRow` and `latestRhrRow` strictly from in-window rows and `trailingSamples` from the trailing `baselineDays` span ending on `windowEndDate`, matching ADR-0004 across Dashboard, Recovery, and Export. |
| Freshness `LIMIT 1` probes | `buildQueryFreshness` gains optional `hasDataBySource` and falls back to `hasAnyCacheRowsBySource(db, { includeDuplicates: true })` when neither `tableCounts` nor `hasDataBySource` is supplied (`0` `count(*)` scans during `buildStructuredSnapshot`). |
| Bounded Workouts scans | `queryPersonalRecords` and `queryBiometrics` use selective `findEarliestCachedDate` (only when `range === 'All'`) and SQL-bounded reader calls (`0` unbounded `.all()` table scans). |
| Coupling & compatibility | Remove every `../dashboard/` import from `apps/server/src/export/`; re-export moved probe/stat helpers from `dashboard/builders.ts` and `parseStringArray` from `query/shared.ts`. |
| Out of scope | Zero SQLite schema/migration edits, zero OAuth/CSRF/SSRF changes (`#98`), zero parser signature decoupling (`#100`), zero `apps/web/` or `packages/core/` edits, zero `package.json`/`pnpm-lock.yaml` edits, zero `gh-pages`/`oauth-client.json` changes, zero work from `#46`, `#96`, `#102`–`#104`. |

## Grill

**Recorded:** Dec 28, 2026 01:48:35 AM UTC

### Design tree

```text
Issue #97 (Cached Fitness Reader + parity & scaling fixes)
├── Shared pure helpers (apps/server/src/shared/stats.ts)
│   ├── meanOf (finite-guarded arithmetic mean)
│   └── parseStringArray (safe JSON string[] parse with optional trim)
├── Cached Fitness Reader (apps/server/src/db/fitness-reader/)
│   ├── probes.ts: SQL_DATE_PREFIX_GLOB, buildDisjointDateWindowSql,
│   │   hasAnyFitbodCacheRow, hasAnyGoogleHealthCacheRow,
│   │   hasAnyCacheRowsBySource, findEarliestCachedDate (selective tables)
│   ├── window-helpers.ts, training-readers.ts, health-readers.ts (split from planned readers.ts):
│   │   FitnessReadWindow (utc-dates | iso-window),
│   │   readWorkouts, readWorkoutSetsByWorkoutIds, readWorkoutSetCountsByWorkoutIds,
│   │   readMatchingWorkoutSets, readDistinctExerciseNames, readActivities,
│   │   readPersonalRecords, readDailyMetrics (in-window latest + trailing baseline),
│   │   readSleepSessions (primary-per-UTC-date), readBodyMeasurements,
│   │   readStrengthScoreSnapshots, readLatestStrengthScoreSnapshot,
│   │   readMuscleBalanceSnapshots
│   └── index.ts: re-exports + createCachedFitnessReader(db)
├── Feature caller migration (4 folders)
│   ├── dashboard/builders.ts (re-exports) & dashboard/query.ts (primary sleep + reader)
│   ├── export/data-loader.ts (zero dashboard imports + in-window baseline + reader)
│   ├── workouts/query.ts (bounded SQL WHERE + selective earliest-date probes)
│   └── query/{freshness,training,health,trends-rollup,exercise-progress,shared}.ts
└── Verification & guards
    ├── Failing-before regression tests (sleep parity, baseline parity, zero unbounded scans,
    │   zero count(*) in snapshot/freshness, static zero export->dashboard import guard)
    └── Direct seam tests on createCachedFitnessReader (:memory: SQLite)
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Reduce in-window sleep sessions to primary-per-UTC-date via `isPreferredSleepSession` across Dashboard, Recovery, Export, Biometrics, and Rollup (`rawRows.length` preserved for Export cached-record count) | Decisions / Wave 1 |
| G2 | Critical | Select `latestHrvRow`/`latestRhrRow` strictly from in-window daily **Health Metric** rows while keeping trailing `baselineDays` samples for percentile baselines | Decisions / Wave 1 |
| G3 | Critical | Use `hasAnyCacheRowsBySource(db, { includeDuplicates: true })` inside `buildQueryFreshness` (`0` `count(*)` scans in snapshot fallback) while keeping Dashboard default `{ includeDuplicates: false }` | Decisions / Wave 1 |
| G4 | Critical | Preserve ADR-0004 whole-day vs. instant window cutoffs via discriminated `FitnessReadWindow` (`utc-dates` vs. `iso-window`) | Decisions / Wave 1 |
| G5 | Low-risk | Split `fitness-reader/` into `probes.ts`, `readers.ts` (later split to `window-helpers.ts`, `training-readers.ts`, `health-readers.ts`), and `index.ts` plus `shared/stats.ts` to stay well under ESLint's 500-line `max-lines` limit | Decisions / Wave 1 |
| G6 | Low-risk | Re-export moved helpers from `dashboard/builders.ts` and `query/shared.ts` to keep existing tests compatible with zero duplicated logic | Decisions / Wave 1 |

### Remaining (Other → Open Questions)

_(None — zero `Other` recommendations or blocking Open Questions remain.)_

## Wave 0: Triage & Plan <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 28, 2026 01:48:35 AM UTC

### Phase 0: Issue Triage, Claim & Grilled Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 28, 2026 01:48:35 AM UTC

- [x] Create branch `fix/cached-fitness-reader` off `main` (`a43409b`) and run `pnpm install --frozen-lockfile`
- [x] Normalize `#97` labels to single category `bug`, add `ready-for-agent` and `work-started`, assign `@me`
- [x] Post durable AI-disclaimed Agent Brief and kickoff comments on `#97`
- [x] Author and same-turn grill `plans/cached-fitness-reader.md`, update `plans/README.md`

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` — **PASS** (exit `0`).
- `pnpm validate:repo` — **PASS** (exit `0`, 9/9 checks passed).

#### Phase Summary

Issue `#97` triaged (`bug`, `ready-for-agent`, `work-started`, `priority: soon`), assigned to `@me`, durable Agent Brief and kickoff comments posted, workspace dependencies installed (`489` packages, clean lockfile), and plan authored and grilled with `0` blocking Open Questions.

## Wave 1: Regression Tests, Implementation & Migration <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 01:48:35 AM UTC

### Phase 1: Failing-Before Regression Tests (Red)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 01:49:47 AM UTC

- [x] Add `apps/server/src/__tests__/fitness-reader.test.ts` covering: primary-per-day sleep parity across Dashboard, Recovery, Export, Biometrics, and Rollup; **Personal Baseline Range** in-window latest-reading parity (pre-window vs. in-window); zero unbounded full-table `SELECT` scans in `queryPersonalRecords` and `queryBiometrics`; zero `count(*)` queries in `buildStructuredSnapshot` and `buildQueryFreshness` (with exact `queryCacheStatus` counts intact); and static guard forbidding `export/ -> dashboard/` imports
- [x] Run `pnpm --filter @wb2/server test -- src/__tests__/fitness-reader.test.ts` and confirm the new regression tests fail against `main`

#### Verification Plan

- `pnpm --filter @wb2/server test -- src/__tests__/fitness-reader.test.ts` against unmodified `main`: **exit `1`** (`5 failed | 212 passed | 2 skipped (219)` across 35 test files; live smoke tests `fitbod.live.test.ts` and `google.live.test.ts` skipped as designed). Test 1 failed `expected 3 to be 2` (nap inflated sleep `nightsCount`), Test 2 failed `expected { min: 45, max: 70, ... } to deeply equal { min: 56.5, max: 60.5, ... }` (Export leaked pre-window Google `personalRange`), Test 3 failed with an unbounded `SELECT` on `personal_records`, Test 4 errored during fixture setup due to an omitted required `activities.created_at` field (`NOT NULL` in `db/schema.ts`, fixed in Phase 2; `main:apps/server/src/query/freshness.ts:86` was corroborated by inspection to call `readTableCounts(db)` unconditionally), and Test 5 failed on `export/data-loader.ts` importing from `../dashboard/`.

#### Phase Summary

Added five failing-before regression tests in `apps/server/src/__tests__/fitness-reader.test.ts` on unmodified `main@a43409b`: Tests 1, 2, 3, and 5 failed directly on their target `#97` parity/scan/coupling assertions, while Test 4 hit an omitted `activities.created_at` fixture field before reaching the `count(*)` assertion (corroborated against `main` `query/freshness.ts:86` and corrected in Phase 2).

### Phase 2: Implement Cached Fitness Reader & Migrate All 4 Callers (Green)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 01:50:35 AM UTC

- [x] Create `apps/server/src/shared/stats.ts` (`meanOf`, `parseStringArray`)
- [x] Create `apps/server/src/db/fitness-reader/` (`probes.ts`, `window-helpers.ts`, `training-readers.ts`, `health-readers.ts`, `index.ts` exporting `createCachedFitnessReader`) — split `readers.ts` (558 code lines) into cohesive files under 300 lines each to clear ESLint's 500-line `max-lines` limit
- [x] Migrate `dashboard/builders.ts` (re-exports) and `dashboard/query.ts`
- [x] Migrate `export/data-loader.ts` (remove all `../dashboard/` imports)
- [x] Migrate `workouts/query.ts` (bounded SQL `WHERE` + selective `findEarliestCachedDate`)
- [x] Migrate `query/freshness.ts` (`LIMIT 1` `hasAnyCacheRowsBySource` with `includeDuplicates: true`), `query/training.ts`, `query/health.ts`, `query/trends-rollup.ts`, `query/exercise-progress.ts`, and `query/shared.ts`
- [x] Add direct seam tests in `apps/server/src/__tests__/fitness-reader.test.ts` exercising `createCachedFitnessReader` across UTC-date vs. ISO-instant windows, `+-1d` padding, `unboundedSqlStart`, `extraDateSpan`, `includeDuplicates`, `excludeFitbod`, `>500` chunking, `GLOB` & selective `tables` probes, `LIMIT 1` probes, and sleep tie-breaking

#### Verification Plan

- `pnpm verify && pnpm exec eslint . --max-warnings 0` — **PASS** (exit `0`; `fitness-reader.test.ts`: `8 passed (8)`).

#### Phase Summary

Implemented `apps/server/src/shared/stats.ts` (44 lines) and `apps/server/src/db/fitness-reader/{probes,window-helpers,training-readers,health-readers,index}.ts` (all `<= 300` total lines); migrated all 4 feature folders (`dashboard/`, `export/`, `workouts/`, `query/`) with net `-711` lines across the 10 existing caller files (`365 insertions(+), 1076 deletions(-)`); added required `activities.created_at` to Test 4/6/7 fixtures; and added 3 direct seam tests including Test 8's SQLite `9e999` Infinity non-finite sleep duration check (8 total tests in `fitness-reader.test.ts`).

## Wave 2: Full Verification, Self-Review & Write-Back <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 01:53:32 AM UTC

### Phase 3: Full Verification Suite, Self-Review & Plan Write-Back

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 01:56:23 AM UTC

- [x] Run `pnpm verify` and `pnpm exec eslint . --max-warnings 0` (exit `0`, all production files `<= 500` code lines)
- [x] Run `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` and `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main` (exit `0`)
- [x] Self-review `git diff main...HEAD` against `CODING_STANDARDS.md`, ADR-0001/0003/0004, and `#97` scope; fix any issues found and re-verify
- [x] Record exact Verification Evidence, tick checkboxes, fill **Final Recap** and **Deployment Plan**, and commit cleanly on `fix/cached-fitness-reader`

#### Verification Plan

- `pnpm verify && pnpm exec eslint . --max-warnings 0`: **PASS (exit `0`)**:
  - `packages/core`: `4 passed (4)` test files, `40 passed (40)` tests.
  - `apps/server`: `33 passed | 2 skipped (35)` test files, `220 passed | 2 skipped (222)` tests (`fitbod.live.test.ts` and `google.live.test.ts` skipped as designed — hermetic default).
  - `apps/web`: `6 passed (6)` test files, `46 passed (46)` tests.
  - `pnpm validate:repo`: `9/9` checks PASS (`plan-indexes`, `archived-plans`, `repo-skills`, `design-tokens`, `debug-probes`, `markdown-links`, `workflow-expressions`, `hooks-and-glossary`, `dependabot-config`).
  - `pnpm exec eslint . --max-warnings 0`: exit `0` (`0` errors, `0` warnings; initial run flagged `readers.ts` at 558 code lines, resolved by splitting into `window-helpers.ts`, `training-readers.ts`, and `health-readers.ts`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two`: **PASS (exit `0`)** — zero `[DEBUG-...]` probes.
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main`: **PASS (exit `0`)**.
- Self-review scans: zero `drizzle-orm` or `db/schema` imports in migrated callers (`dashboard/`, `export/data-loader.ts`, `workouts/query.ts`, `query/{training,health,trends-rollup,exercise-progress}.ts`); zero production `.localeCompare(` calls in `apps/server/src/`; zero `../dashboard/` imports in `apps/server/src/export/`.

#### Phase Summary

All verification checks and Coordinator guards passed with exit `0` after splitting `readers.ts` below ESLint's 500-line `max-lines` limit. Self-review confirmed clean seam boundaries, zero direct Drizzle/schema leakage in migrated callers, zero production `.localeCompare(` calls, and zero lateral `export/ -> dashboard/` imports.

## Final Recap

Resolved [Issue #97](https://github.com/GCherry/win-by-two/issues/97) on `fix/cached-fitness-reader` off `main@a43409b`:

- Created `apps/server/src/shared/stats.ts` (`meanOf`, `parseStringArray`) and `apps/server/src/db/fitness-reader/` (`probes.ts`, `window-helpers.ts`, `training-readers.ts`, `health-readers.ts`, `index.ts`) exposing `createCachedFitnessReader(db)`.
- Fixed primary-per-UTC-date sleep averaging parity (`isPreferredSleepSession`) across Dashboard, Recovery, Export, Biometrics, and Rollup (`rawRows.length` preserved in Export's `googleHealthRowsInRange`).
- Fixed **Personal Baseline Range** latest-reading parity across Dashboard, Recovery, and Export (in-window latest readings; trailing `baselineDays` samples for percentile ranges).
- Eliminated unbounded full-table `SELECT` scans in `workouts/query.ts` (`queryPersonalRecords`, `queryBiometrics`) using selective `findEarliestCachedDate` probes and SQL-bounded reader calls.
- Replaced `readTableCounts` inside `buildQueryFreshness` with short-circuiting `LIMIT 1` `hasAnyCacheRowsBySource(db, { includeDuplicates: true })` probes (`0` `count(*)` queries during `buildStructuredSnapshot`), while keeping exact counts in `queryCacheStatus`.
- Removed all `../dashboard/` imports from `apps/server/src/export/` (re-exporting moved probe/stat helpers from `dashboard/builders.ts` and `parseStringArray` from `query/shared.ts` for compatibility).
- Reduced existing caller code by net `711` lines (`365 insertions(+), 1076 deletions(-)` across the 10 existing caller files) with zero schema/migration, OAuth/CSRF/SSRF, parser-signature (`#100`), UI, lockfile, workflow, or `gh-pages`/`oauth-client.json` changes.
- Added 8 regression and seam tests in `apps/server/src/__tests__/fitness-reader.test.ts`.
- Post-build review: `Reviewer` (`L2` Round 1) returned Standards `clean` and Spec `clean` (`0` blocking, `5` non-blocking notes); `Planner` `Acceptance Check` (`T4` Run 1) returned `PASS` (all items `met`, `0` gaps).

## Deployment Plan

- **Reversibility:** Two-way door (isolated branch PR revert; zero DB schema/migrations, lockfile edits, OAuth/CSRF/SSRF changes, `gh-pages`/`oauth-client.json` changes, or CI workflow changes).
- **Post-build gates:** Independent read-only `Reviewer` (`L2` — `clean`), `Planner Acceptance Check` (`T4` — `PASS`), plan archival (`plans/cached-fitness-reader.md` → `plans/archive/cached-fitness-reader.md`), PR creation (`Closes #97`), issue `#97` checkbox sync, and PR CI watch.
- **Merge gate:** `Auto-Merge: off` (`docs/agents/project-profile.md`) — stops at human merge approval.
