# Unify the Eight-Query Registry, Parameter Validation, and Shared Freshness Context

**Origin:** Dec 28, 2026 — Issue [#102](https://github.com/GCherry/win-by-two/issues/102) (`enhancement`, `priority: later`), triaged and claimed off `main@6fdebae` after `#79` and `#97`–`#101` merged.

Make `apps/server/src/query/` own one declarative 8-query registry (`QUERY_REGISTRY`) driving `QUERY_CATALOG`, `QUERY_NAMES`, `ASK_WB2_LLM_TOOLS`, strict CLI validation, lenient LLM validation, and **Conversation** provenance validation. Collapse the redundant `query/index.ts` → `query/queries.ts` double barrel, drop unsafe `params as ...` casts inside `runNamedQuery`, and pass a reusable `QueryExecutionContext` so multi-query turns (such as Ollama snapshot fallback) read `app_settings`, `sync_state`, `oauth_tokens`, and `LIMIT 1` **Sync Source** existence probes once per turn instead of repeating them per query.

> **Upstream dependency note:** `#79` (PR `#105`) and `#97` (PR `#109`) are already merged on `main`. `LIMIT 1` probes (`hasAnyCacheRowsBySource`) are already live inside `buildQueryFreshness`; `#102` builds directly on that foundation by removing repeated settings/status/probe reads across multi-query turns and unifying the 8-query registry and parameter validation.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `refactor/unify-query-registry` off `main` (`6fdebae`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md).

**Related skills:** `tdd`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|
| _(none)_ | — | — | — | — |

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| G1 | How should `limit` caps align across CLI, `query/shared.ts`, and LLM tool calling? | Resolved Dec 28, 2026 11:59:37 PM UTC — **Critical**: standardize on `QUERY_LIMIT_MIN = 1` and `QUERY_LIMIT_MAX = 500` in `query/shared.ts`. Strict CLI rejects values outside `[1, 500]` (exit `1`), lenient LLM clamps numeric inputs to `[1, 500]`, and generated LLM tool schema advertises `1-500`. |
| G2 | Should `lenient` mode silently drop malformed/inverted `from`/`to` date bounds? | Resolved Dec 28, 2026 11:59:37 PM UTC — **Critical**: no. Per existing `#79` hardening contracts (F6/B1 in `query-dashboard-hardening.test.ts`), both `strict` and `lenient` modes fail closed with `QueryWindowValidationError` on malformed, rollover (`2026-02-30`), or inverted (`from > to`, or `from > now` when `to` is omitted) bounds. Only non-string or empty/whitespace `from`/`to` values are treated as omitted in `lenient` mode (while `strict` rejects empty `--from ""`). |
| G3 | Must CLI parameter validation run before opening SQLite? | Resolved Dec 28, 2026 11:59:37 PM UTC — **Critical**: yes. Call `validateNamedQueryParams` in `handleQueryCommand` before `createDb(dbPath)` so invalid flags never create or open a SQLite file on disk. |
| G4 | How should `QueryExecutionContext` handle explicit per-query `now` overrides and `status` exact counts? | Resolved Dec 28, 2026 11:59:37 PM UTC — **Critical**: reuse `context.settings`, `context.statuses`, `context.hasDataBySource`, and `context.reader` when `nowDate.getTime() === context.nowMs` (0 metadata SQL queries). If a caller passes a different explicit `now`, reuse `settings`, `reader`, and `hasDataBySource` while recomputing `statuses` and `queriedAt` for that timestamp. `queryCacheStatus` always executes `readTableCounts(db)` for exact row counts while reusing `context.settings` and matching `context.statuses`. |
| G5 | Should `query/queries.ts` be removed and `QUERY_REGISTRY` placed in `query/index.ts`? | Resolved Dec 28, 2026 11:59:37 PM UTC — **Low-risk**: yes. Delete `apps/server/src/query/queries.ts` to collapse the double barrel left by `a40dcb2`, and host the cast-free declarative `QUERY_REGISTRY` plus derived exports in `apps/server/src/query/index.ts`. |
| G6 | Should `conversations/store.ts` share canonical query names and time ranges? | Resolved Dec 28, 2026 11:59:37 PM UTC — **Low-risk**: yes. Import `isQueryName` from `../query/index.js` and `TIME_RANGES` from `@wb2/core/domain`, deleting the hand-copied `VALID_QUERY_NAMES` and `VALID_TIME_RANGES` arrays. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Category & state labels | Issue `#102` transitioned from `needs-triage` to `ready-for-agent`, `work-started` (keeping `enhancement`, `priority: later`), assigned `@me`. |
| Single source of truth | `apps/server/src/query/index.ts` owns declarative `QUERY_REGISTRY` (8 queries in canonical order) deriving `QUERY_CATALOG`, `QUERY_NAMES`, `isQueryName`, `getQueryDefinition`, `buildQueryToolDefinitions`, `validateNamedQueryParams`, and cast-free `runNamedQuery`. |
| Double barrel & unused helpers | Delete `apps/server/src/query/queries.ts`; remove unused `getWindowSqlBounds` from `query/shared.ts`; move `ExerciseProgressQueryParams` into `query/shared.ts` (re-exported from `query/exercise-progress.ts` and `query/index.ts`). |
| Strict vs. lenient validation | `QueryParamSpec` metadata drives both `CLI_FLAG_TO_QUERY_PARAM` and provider-compatible tool JSON schemas (`units` excluded from LLM tool schemas; `limit` range `1-500`; `exercise` max length `120`, required on `exercise-progress`; `status` empty schema). Strict mode fails closed on unknown flags, unsupported params per query, invalid types/enums/bounds, empty `from`/`to`, and malformed/inverted dates. Lenient mode clamps `limit` (`[1, 500]`) and `baselineDays` (`[7, 365]`), truncates `exercise` to 120 chars, ignores unsupported/invalid non-date args (falling back to defaults), treats empty/non-string `from`/`to` as omitted, and still fails closed with `QueryWindowValidationError` on malformed/rollover/inverted dates. |
| Shared `QueryExecutionContext` | `createQueryExecutionContext(db, options?)` reads `app_settings`, `sync_state` + `oauth_tokens` (`getSyncSourceStatuses`), and `LIMIT 1` **Sync Source** existence probes (`hasAnyCacheRowsBySource({ includeDuplicates: true })`) once. `buildStructuredSnapshot` builds (or reuses) one context across all 5 snapshot queries and projects combined `fitbod` + `google-health` freshness in memory. `prepareAskWb2Turn` builds one context reused by both tool calls and snapshot fallback. |
| ADR-0005 alignment | Read-only queries stay strictly cache-first with zero network calls and `readActiveSettingsReadOnly`. |
| Out of scope | Zero SQLite schema/migration edits, zero OAuth/CSRF/SSRF changes, zero `apps/web/` or `packages/core/` edits, zero `package.json`/`pnpm-lock.yaml` edits, zero `.github/workflows/` edits, zero `gh-pages`/`oauth-client.json` changes. |

## Grill

**Recorded:** Dec 28, 2026 11:59:37 PM UTC

### Design tree

```text
Issue #102 (Unified 8-query registry, validation & freshness context)
├── Parameter specs & validators (apps/server/src/query/shared.ts)
│   ├── Constants: QUERY_LIMIT_MIN=1, QUERY_LIMIT_MAX=500, QUERY_MAX_EXERCISE_LENGTH=120
│   ├── Enums: VALID_UNIT_SYSTEMS, VALID_ROLLUP_PERIODS
│   ├── Error: QueryParamValidationError (status 400)
│   ├── Specs: QUERY_PARAM_SPECS + derived CLI_FLAG_TO_QUERY_PARAM
│   └── Helpers: extractRawRecord, assertSupportedQueryParams, parseNowParam,
│       parseEnumParam, parseBoundedIntParam, parseBooleanParam, parseExerciseParam,
│       parseDateWindowBounds (fail-closed in both modes), validateWindowedBaseParams
├── Reusable execution context (apps/server/src/query/freshness.ts)
│   ├── createQueryExecutionContext(db, options?) (settings + statuses + LIMIT 1 probes)
│   ├── buildQueryFreshnessFromContext (pure in-memory projection, 0 SQL)
│   ├── buildQueryFreshness (skip duplicate settings/status/probe reads)
│   └── resolveQueryRuntime (now-override safe; 0 metadata SQL when context.nowMs matches)
├── Query handler migrations (optional 3rd param context?: QueryExecutionContext)
│   ├── training.ts (queryRecentTraining, queryMuscleBalance)
│   ├── exercise-progress.ts (queryExerciseProgress; re-export ExerciseProgressQueryParams)
│   ├── health.ts (queryRecovery, queryActivityBalance)
│   └── trends-rollup.ts (queryBodyTrends, queryRollup, queryCacheStatus w/ exact counts)
├── Declarative registry & collapsed barrel (apps/server/src/query/index.ts; delete queries.ts)
│   ├── QUERY_REGISTRY (8 entries, cast-free validate + handler)
│   ├── Derived: QUERY_CATALOG, QUERY_NAMES, isQueryName, getQueryDefinition
│   ├── buildQueryToolDefinitions, validateNamedQueryParams, runNamedQuery (zero `as` casts)
│   └── Re-exports: all 8 query fns, param types, specs, constants, freshness/context, formatter
├── Caller migrations (4 files)
│   ├── cli.ts (strict pre-DB validation, CLI_FLAG_TO_QUERY_PARAM, reject unknown flags)
│   ├── llm/tools.ts (buildQueryToolDefinitions, isQueryName, lenient runNamedQuery + context)
│   ├── llm/snapshot.ts (single shared QueryExecutionContext + combined freshness)
│   ├── llm/orchestrator.ts (createQueryExecutionContext once in prepareAskWb2Turn)
│   └── conversations/store.ts (isQueryName + TIME_RANGES; remove copied arrays)
└── Verification & guards
    ├── Failing-before regression tests (apps/server/src/__tests__/query-registry.test.ts)
    └── Full pnpm verify + eslint --max-warnings 0 + guard.py + Reviewer L2 + Acceptance T4
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Align `limit` cap across CLI, `query/shared.ts`, and LLM tool schema at `[1, 500]` (`QUERY_LIMIT_MIN`..`QUERY_LIMIT_MAX`) | Decisions / Wave 1 |
| G2 | Critical | Keep malformed, rollover, and inverted `from`/`to` date bounds fail-closed (`QueryWindowValidationError`) in both `strict` and `lenient` modes | Decisions / Wave 1 |
| G3 | Critical | Run `validateNamedQueryParams` in `cli.ts` before `createDb(dbPath)` | Decisions / Wave 1 |
| G4 | Critical | Recompute statuses/queriedAt on explicit `now` mismatch against `context.nowMs`, and preserve exact `readTableCounts` inside `queryCacheStatus` | Decisions / Wave 1 |
| G5 | Low-risk | Delete `apps/server/src/query/queries.ts` and host `QUERY_REGISTRY` in `apps/server/src/query/index.ts` | Decisions / Wave 1 |
| G6 | Low-risk | Replace hand-copied `VALID_QUERY_NAMES` / `VALID_TIME_RANGES` in `conversations/store.ts` with `isQueryName` and `TIME_RANGES` | Decisions / Wave 1 |

### Remaining (Other → Open Questions)

_(None — zero `Other` recommendations or blocking Open Questions remain.)_

## Wave 0: Triage & Plan <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 28, 2026 11:59:37 PM UTC

### Phase 0: Issue Triage, Claim & Grilled Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 28, 2026 11:59:37 PM UTC

- [x] Create branch `refactor/unify-query-registry` off `main` (`6fdebae`) and run `pnpm install --frozen-lockfile`
- [x] Update `#102` labels (`needs-triage` → `ready-for-agent`, `work-started`) and assign `@me`
- [x] Post kickoff / Agent Brief comment on `#102`
- [x] Author and same-turn grill `plans/unify-query-registry.md`, update `plans/README.md`

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` — **PASS** (exit `0`).
- `pnpm validate:repo` — **PASS** (exit `0`, 9/9 checks passed).

#### Phase Summary

Issue `#102` triaged (`ready-for-agent`, `work-started`; `needs-triage` removed), assigned to `@me`, kickoff comment posted (`#issuecomment-8168485221`), workspace dependencies installed (`492` packages, clean lockfile), and plan authored and grilled with `0` blocking Open Questions.

## Wave 1: Regression Tests, Registry Implementation & Caller Migration <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 11:59:37 PM UTC

### Phase 1: Failing-Before Regression Tests (Red)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 29, 2026 12:00:45 AM UTC

- [x] Add `apps/server/src/__tests__/query-registry.test.ts` covering structural invariants, registry/schema/provenance parity, strict CLI vs. lenient LLM validation (including fail-closed dates), shared `QueryExecutionContext` SQL query counts (snapshot fallback, `runNamedQuery`, `status`, `now` override, and full Ask WB2 Ollama fallback turn)
- [x] Run `pnpm --filter @wb2/server exec vitest run src/__tests__/query-registry.test.ts` and confirm failing-before results against unmodified `main`

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/query-registry.test.ts` against unmodified `main@6fdebae`: **exit `1`** (`5 failed (5)`). Test 1 failed because `query/queries.ts` still existed; Test 2 failed on mismatched tool descriptions between `QUERY_CATALOG` and `ASK_WB2_LLM_TOOLS`; Test 3 failed because `--limit 0` created the SQLite file before failing; Test 4 failed because LLM clamped `limit: 999` to `100` instead of `500`; Test 5 caught `workout_sets` filtered `GROUP BY` `count(*)` (distinguished from unbounded full-table metadata `count(*)` scans in Phase 2).

#### Phase Summary

Added five failing-before regression tests in `apps/server/src/__tests__/query-registry.test.ts` on unmodified `main@6fdebae`, confirming all target gaps (`5 failed (5)`).

### Phase 2: Implement Unified Query Registry, Freshness Context & Migrate Callers (Green)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 29, 2026 12:01:02 AM UTC

- [x] Create `apps/server/src/query/params.ts` (split from `query/shared.ts` after ESLint flagged `shared.ts` at 524 code lines > 500 `max-lines` limit) with canonical constants, `QUERY_PARAM_SPECS`, `CLI_FLAG_TO_QUERY_PARAM`, `QueryParamValidationError`, and cast-free strict/lenient validators
- [x] Update `apps/server/src/query/shared.ts` to hold domain parameter interfaces (using canonical `QueryName` and `ExerciseProgressQueryParams`), `QueryCatalogEntry`, and pure numeric helpers (removing unused `getWindowSqlBounds`)
- [x] Update `apps/server/src/query/freshness.ts` with `createQueryExecutionContext`, `buildQueryFreshnessFromContext`, `resolveQueryRuntime`, and duplicate-read elimination
- [x] Migrate `query/training.ts`, `query/exercise-progress.ts`, `query/health.ts`, and `query/trends-rollup.ts` to optional `context?: QueryExecutionContext` and `resolveQueryRuntime` (preserving exact `readTableCounts` inside `queryCacheStatus`)
- [x] Delete `apps/server/src/query/queries.ts` and implement declarative cast-free `QUERY_REGISTRY` in `apps/server/src/query/index.ts`
- [x] Migrate `cli.ts` (strict pre-DB validation, unknown-flag rejection, `--include-duplicates`), `llm/tools.ts` (`buildQueryToolDefinitions`, `isQueryName`, lenient `runNamedQuery` + context, and `muscle-balance` `resolvedRange` derived from `envelope.params.range`), `llm/snapshot.ts`, `llm/orchestrator.ts`, and `conversations/store.ts` (`isQueryName` + `TIME_RANGES`)
- [x] Update F16 static assertion in `apps/server/src/__tests__/query-dashboard-hardening.test.ts` to reflect unified registry ownership (`query/index.ts`, `query/params.ts`, `query/health.ts`, and delegation from `llm/tools.ts`) and refine `query-registry.test.ts` (static typed imports, `Object.keys(QUERY_REGISTRY)` check, `muscle-balance` `90D` `windowRange` regression check, full-table `count(*)` filter, and `isExistenceProbeSql` helper)

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/query-registry.test.ts`: **PASS** (exit `0`, `5 passed (5)`).

#### Phase Summary

Implemented the unified 8-query registry (`QUERY_REGISTRY`), strict CLI vs. lenient LLM parameter validation, and reusable `QueryExecutionContext`; collapsed `query/queries.ts`; split `query/params.ts` out of `query/shared.ts` to clear ESLint's 500-line `max-lines` limit; fixed `muscle-balance` `resolvedRange` in `llm/tools.ts` so explicit `range` values are preserved when `data.window` is absent; and updated F16 in `query-dashboard-hardening.test.ts`.

## Wave 2: Full Verification, Self-Review & Write-Back <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 29, 2026 12:03:47 AM UTC

### Phase 3: Full Verification Suite, Self-Review & Plan Write-Back

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 29, 2026 12:09:08 AM UTC

- [x] Run `pnpm verify` and `pnpm exec eslint . --max-warnings 0` (exit `0`, all production files `<= 500` code lines)
- [x] Run `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` and `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main` (exit `0`)
- [x] Self-review `git diff main...HEAD` against `CODING_STANDARDS.md`, ADR-0005, and `#102` scope; fix any issues found and re-verify
- [x] Record exact Verification Evidence, tick checkboxes, fill **Final Recap** and **Deployment Plan**, and commit cleanly on `refactor/unify-query-registry`

#### Verification Plan

- `pnpm verify && pnpm exec eslint . --max-warnings 0`: **PASS (exit `0`)**:
  - `eslint .` and `eslint . --max-warnings 0`: `0` errors, `0` warnings (resolved initial `query/shared.ts` `524` code-line warning by extracting `query/params.ts`).
  - `pnpm -r typecheck` (`packages/core`, `apps/server`, `apps/web`): PASS.
  - `pnpm build` (`@wb2/core`, `@wb2/server`, `@wb2/web`): PASS (`vite build` 2925 modules built in `6.86s`).
  - `packages/core`: `4 passed (4)` test files, `41 passed (41)` tests.
  - `apps/server`: `35 passed | 2 skipped (37)` test files, `239 passed | 2 skipped (241)` tests (`query-registry.test.ts`: `5 passed`; `fitbod.live.test.ts` and `google.live.test.ts` skipped as designed — hermetic default).
  - `apps/web`: `6 passed (6)` test files, `46 passed (46)` tests.
  - `pnpm validate:repo`: `9/9` checks PASS (`plan-indexes`, `archived-plans`, `repo-skills`, `design-tokens`, `debug-probes`, `markdown-links`, `workflow-expressions`, `hooks-and-glossary`, `dependabot-config`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two`: **PASS (exit `0`)** — zero `[DEBUG-...]` probes.
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main`: **PASS (exit `0`)**.
- Self-review scans: `0` `params as ` in `apps/server/src/query/`; `0` `VALID_QUERY_NAMES`/`VALID_TIME_RANGES` in `apps/server/src/conversations/`; all modified production files `<= 485` total lines (`params.ts`: 435, `shared.ts`: 148, `index.ts`: 427, `freshness.ts`: 293, `cli.ts`: 485, `tools.ts`: 141, `snapshot.ts`: 83, `orchestrator.ts`: 478, `store.ts`: 475).

#### Phase Summary

All verification suites, strict ESLint (`--max-warnings 0`), Coordinator guards, and self-review scans passed cleanly with exit `0`. Ready for independent read-only `Reviewer` (`L2`) and `Planner Acceptance Check` (`T4`).

## Final Recap

Resolved [Issue #102](https://github.com/GCherry/win-by-two/issues/102) on `refactor/unify-query-registry` off `main@6fdebae`:

- Replaced fragmented query catalogs and copied allowlists with one declarative cast-free `QUERY_REGISTRY` in `apps/server/src/query/index.ts`, deriving `QUERY_CATALOG`, `QUERY_NAMES`, `isQueryName`, `getQueryDefinition`, `buildQueryToolDefinitions`, `validateNamedQueryParams`, and `runNamedQuery`.
- Deleted redundant `apps/server/src/query/queries.ts` double barrel and removed unused `getWindowSqlBounds` from `query/shared.ts`.
- Extracted `apps/server/src/query/params.ts` owning canonical bounds (`QUERY_LIMIT_MIN = 1`, `QUERY_LIMIT_MAX = 500`, `QUERY_MAX_EXERCISE_LENGTH = 120`), `QUERY_PARAM_SPECS`, `CLI_FLAG_TO_QUERY_PARAM`, `QueryParamValidationError`, and strict/lenient validators (staying well under ESLint's 500-line `max-lines` rule).
- Updated `cli.ts` to validate strictly before opening SQLite, reject unknown/unsupported flags and oversized `--exercise`, and support `--include-duplicates=true|false`.
- Updated `llm/tools.ts` to generate `ASK_WB2_LLM_TOOLS` from `buildQueryToolDefinitions()`, delegate lenient validation and context reuse to `runNamedQuery`, preserve fail-closed `QueryWindowValidationError` date checks, and honor `envelope.params.range` for `muscle-balance`.
- Replaced hand-copied `VALID_QUERY_NAMES` / `VALID_TIME_RANGES` in `conversations/store.ts` with `isQueryName` and `TIME_RANGES`.
- Added reusable `QueryExecutionContext` (`createQueryExecutionContext`, `buildQueryFreshnessFromContext`, `resolveQueryRuntime`) in `query/freshness.ts`, migrated all 4 query handler modules (keeping exact `readTableCounts` inside `queryCacheStatus` and recomputing statuses on explicit `now` mismatches), and wired single-context reuse through `llm/snapshot.ts` and `llm/orchestrator.ts`.
- Added 5 regression tests in `apps/server/src/__tests__/query-registry.test.ts` and updated F16 in `apps/server/src/__tests__/query-dashboard-hardening.test.ts`.
- Zero schema/migration, OAuth/CSRF/SSRF, `apps/web/`, `packages/core/`, lockfile, workflow, or `gh-pages`/`oauth-client.json` changes.
- Post-build review: `Reviewer` (`L2` Round 1 at `ced64ec`) returned Standards `clean` and Spec `clean` (`0` blocking, `4` minor Standards notes, `3` minor Spec notes); `Planner Acceptance Check` (`T4` Run 1 at `ced64ec`) returned `PASS` (all items `met`, `0` gaps).

## Deployment Plan

- **Reversibility:** Two-way door (isolated server refactor PR revert; zero DB schema/migrations, lockfile edits, OAuth/CSRF/SSRF changes, `gh-pages`/`oauth-client.json` changes, or CI workflow changes).
- **Post-build gates:** Independent read-only `Reviewer` (`L2` — `clean`), `Planner Acceptance Check` (`T4` — `PASS`), plan archival (`plans/unify-query-registry.md` → `plans/archive/unify-query-registry.md`), PR creation (`Closes #102`), `#102` checkbox sync, PR CI watch (all checks `SUCCESS`), PR comment/thread inspection & resolution, and verified 4-condition `Merge Bar`.
- **Merge authorization:** Explicit per-PR user instruction to merge after all comments are resolved and CI passes (`--squash --delete-branch --match-head-commit`).
