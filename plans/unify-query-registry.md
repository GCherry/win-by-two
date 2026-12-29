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

**Domain docs:** [`GLOSSARY.md`](../GLOSSARY.md), [`CODING_STANDARDS.md`](../CODING_STANDARDS.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md).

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

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 11:59:37 PM UTC

- [ ] Add `apps/server/src/__tests__/query-registry.test.ts` covering structural invariants, registry/schema/provenance parity, strict CLI vs. lenient LLM validation (including fail-closed dates), shared `QueryExecutionContext` SQL query counts (snapshot fallback, `runNamedQuery`, `status`, `now` override, and full Ask WB2 Ollama fallback turn)
- [ ] Run `pnpm --filter @wb2/server exec vitest run src/__tests__/query-registry.test.ts` and confirm failing-before results against unmodified `main`

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/query-registry.test.ts` (expect exit `1` before Wave 1 Phase 2).

#### Phase Summary

Pending.

### Phase 2: Implement Unified Query Registry, Freshness Context & Migrate Callers (Green)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 11:59:37 PM UTC

- [ ] Update `apps/server/src/query/shared.ts` with canonical constants, `QUERY_PARAM_SPECS`, `CLI_FLAG_TO_QUERY_PARAM`, `QueryParamValidationError`, `ExerciseProgressQueryParams`, and cast-free validators (removing unused `getWindowSqlBounds`)
- [ ] Update `apps/server/src/query/freshness.ts` with `createQueryExecutionContext`, `buildQueryFreshnessFromContext`, `resolveQueryRuntime`, and duplicate-read elimination
- [ ] Migrate `query/training.ts`, `query/exercise-progress.ts`, `query/health.ts`, and `query/trends-rollup.ts` to optional `context?: QueryExecutionContext` and `resolveQueryRuntime`
- [ ] Delete `apps/server/src/query/queries.ts` and implement declarative cast-free `QUERY_REGISTRY` in `apps/server/src/query/index.ts`
- [ ] Migrate `cli.ts`, `llm/tools.ts`, `llm/snapshot.ts`, `llm/orchestrator.ts`, and `conversations/store.ts` onto the unified registry and shared context

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/query-registry.test.ts` (expect exit `0`).

#### Phase Summary

Pending.

## Wave 2: Full Verification, Self-Review & Write-Back <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 11:59:37 PM UTC

### Phase 3: Full Verification Suite, Self-Review & Plan Write-Back

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 11:59:37 PM UTC

- [ ] Run `pnpm verify` and `pnpm exec eslint . --max-warnings 0` (exit `0`, all production files `<= 500` code lines)
- [ ] Run `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` and `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main` (exit `0`)
- [ ] Self-review `git diff main...HEAD` against `CODING_STANDARDS.md`, ADR-0005, and `#102` scope; fix any issues found and re-verify
- [ ] Record exact Verification Evidence, tick checkboxes, fill **Final Recap** and **Deployment Plan**, and commit cleanly on `refactor/unify-query-registry`

#### Verification Plan

- Full `pnpm verify && pnpm exec eslint . --max-warnings 0` (exit `0`).
- `guard.py --check-probes` and `guard.py --role engineering` (exit `0`).

#### Phase Summary

Pending.

## Final Recap

_(To be filled upon completion of Wave 2.)_

## Deployment Plan

_(To be filled upon completion of Wave 2.)_
