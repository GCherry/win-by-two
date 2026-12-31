# Peloton Enrichment Sidecar (`Option A2`)

**Origin:** Dec 30, 2026 — Issue [#121](https://github.com/GCherry/win-by-two/issues/121) (`enhancement`, `ready-for-agent`, `priority: soon`), synthesized from research spike [#114](https://github.com/GCherry/win-by-two/issues/114), grilled off `main`.

Add an isolated, opt-in Peloton **Enrichment Sidecar** (`Option A2`) inside Win By Two's localhost BFF so completed Peloton workouts enrich Health Connect-synced sessions in place (without creating a third duplicate card) and surface unmatched completed sessions as standalone Peloton-backed **Activities**, paired with the zero-volume cardio default primary tie-break fix, dual-mode Auth0 connection UI, discipline-aware drill-down curves, cache-first CLI/Ask WB2 enrichment, and Excel/Google Sheets export columns.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `feature/peloton-enrichment-sidecar` off `main`.

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), [`DESIGN.md`](../../DESIGN.md), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0003-lossless-dedup-and-override-precedence.md`](../../docs/adr/0003-lossless-dedup-and-override-precedence.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md), [`docs/adr/0007-peloton-enrichment-sidecar.md`](../../docs/adr/0007-peloton-enrichment-sidecar.md).

**Related skills:** `tdd`, `wb2-react`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|
| _(none)_ | — | — | — | — |

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| Q1 | After Wave 0 planning, stop before code edits or run straight through to PR creation (stopping at human merge gate)? | Resolved Dec 30, 2026 01:04:02 PM PST — User approved running straight through `Engineering` (`L1`), 2-axis `Reviewer` (`L2`), `Planner` `Acceptance Check` (`T4`), and `Release` (`T5` `pre-merge`), halting at the final human merge gate (`Auto-Merge: off` on `main`). |
| Q2 | Should global Top-Bar Sync (`POST /api/sync`) and bare `wb2 sync` include Peloton best-effort when connected? | Resolved Dec 30, 2026 01:04:02 PM PST — User chose **yes**: include Peloton best-effort whenever connected (respecting `onlyStale`), plus explicit `wb2 sync --peloton [--full]` and `--source peloton`. Peloton errors never fail Fitbod or Google Health syncs or cause bare `wb2 sync` to exit non-zero. |
| Q3 | Feed filter chip and Workout drill-down behavior for Peloton sessions? | Resolved Dec 30, 2026 01:04:02 PM PST — User chose adding a conditional `Peloton` chip in `ActivityFeedList.tsx` whenever cached Peloton sessions exist (matching enriched and standalone rows), and rendering the Peloton drill-down section inside `WorkoutDrillDown.tsx` when a Fitbod **Workout** is group primary (e.g., `prefer-fitbod` override). |
| Q4 | Domain doc scope alongside `docs/integrations/peloton-api.md` and `ADR-0003`? | Resolved Dec 30, 2026 01:04:02 PM PST — User chose updating `GLOSSARY.md` (**Activity** provenance + **Enrichment Sidecar**) and adding `docs/adr/0007-peloton-enrichment-sidecar.md` alongside `docs/integrations/peloton-api.md` and the `ADR-0003` tie-break update. |
| G1 | How must credentials, passwords, and upstream error bodies be handled? | Resolved Dec 30, 2026 01:04:02 PM PST — **Critical** (`CODING_STANDARDS.md` §2, `ADR-0005`): discard submitted password immediately after the single Auth0 request (clear React field synchronously on submit); never persist, log, or echo passwords, tokens, or raw upstream bodies; classify `mfa_required`, `invalid_credentials`, `invalid_grant`, `access_denied`, `unauthorized_client`/`invalid_client`, `429`/`1015`, and `5xx` into safe user copy. |
| G2 | How should Auth0 JSON requests reuse existing refresh locking and revocation? | Resolved Dec 30, 2026 01:04:02 PM PST — **Critical** (`CODING_STANDARDS.md` §1, `ADR-0005`): add optional `bodyEncoding?: 'form' | 'json'` to `OAuthProviderAdapter` and `revokeOAuthTokenBestEffort` so `'peloton'` reuses `withTokenRefreshLock` (`oauth_refresh_locks`) and preserves stored `refresh_token` when omitted in refresh responses. |
| G3 | How must Peloton units and Tread pace extremes be normalized? | Resolved Dec 30, 2026 01:04:02 PM PST — **Critical** (`CODING_STANDARDS.md` §4): isolate all parsing inside `apps/server/src/peloton/parsers.ts`, match units strictly via positive allowlists (`mi`, `km`, `m`, `ft`, `mph`, `kph`, `m/s`, `min/mi`, `min/km`, `min/500m`, `s/500m`, `kj`, `w`/`watts`, `rpm`, `spm`, `%`, `bpm`, `kcal`/`cal`) returning `null` for unknown units, treat Tread pace `max_value` as fastest pace (smallest decimal), convert `total_work` J → kJ, handle sentinel `ride.id`, strip placeholder instructors, and fall back `endedAt` to `startedAt + ride.duration` when `end_time <= start_time`. |
| G4 | How does Peloton avoid compounding `#116` unbounded scans and `#117` sync races? | Resolved Dec 30, 2026 01:04:02 PM PST — **Critical** (backlog coordination `#116`/`#117`): index `peloton_workouts.started_at`, use chunked `inArray` cache-skip probes during `backfill`/`full` sync, project lightweight non-`raw_json` columns during matching, load `raw_json` / `performance_series_json` only on single-row drill-down, and wrap `syncPeloton` in `createDbSingleFlight` without modifying Fitbod/Google sync locks. |
| G5 | How must Option A2 matching and standalone IDs guarantee determinism and safe routing? | Resolved Dec 30, 2026 01:04:02 PM PST — **Critical** (`ADR-0003`, `CODING_STANDARDS.md` §2 & §4): sort candidate `(slot, peloton)` edges by `(startDiffMs asc, durationDiffSec asc, compareUtf16(memberId) asc, compareUtf16(pelotonId) asc)` and match greedily 1-to-1; route standalone `peloton:<workoutId>` IDs via `/api/activities/detail?id=...` and keep `DataSourceId` strictly `'fitbod' | 'google-health'`. |
| G6 | What security contracts and ESLint module boundaries apply? | Resolved Dec 30, 2026 01:04:02 PM PST — **Critical** (`CODING_STANDARDS.md` §2, `eslint.config.mjs`): add `POST /auth/peloton/connect`, `POST /auth/peloton/disconnect`, and `POST /api/sync/peloton` to `EXPECTED_MUTATING_ROUTES` in `security-contracts.test.ts`; lift `mapWithConcurrency` and `parseRetryAfterMs` to `apps/server/src/shared/` and forbid cross-imports across `fitbod/`, `google/`, and `peloton/` in `eslint.config.mjs` and `tooling-boundaries.test.ts`. |
| G7 | How should new files stay below ESLint's 500-line `max-lines` warning threshold? | Resolved Dec 30, 2026 01:04:02 PM PST — **Low-risk** (`eslint.config.mjs`): split new code into `packages/core/src/types/peloton.ts`, `domain/peloton.ts`, `api/peloton-client.ts`, `hooks/peloton-hooks.ts`, `apps/server/src/sync/cli.ts`, `apps/web/src/features/settings/PelotonConnectionCard.tsx`, `PelotonSessionSection.tsx`, and `PelotonPerformanceChart.tsx`. |
| G8 | How should the conditional `Peloton` feed filter chip behave across range switches? | Resolved Dec 30, 2026 01:04:02 PM PST — **Low-risk** (`CODING_STANDARDS.md` §5): keep the `Peloton` chip visible whenever `Boolean(data?.hasPelotonData) || sourceFilter === 'peloton'` so switching to an empty time range never hides the active filter chip. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Architecture & types (`Q4`, `G5`) | Isolated **Enrichment Sidecar** (`Option A2`): `peloton_workouts` SQLite table via forward-only Drizzle migration `0005`; `OAuthTokenSource` includes `'peloton'`; `sync_state` tracks key `'peloton'`; `DataSourceId` stays strictly `'fitbod' | 'google-health'`; `HealthResponse.peloton` and `GET /api/peloton/status` expose Peloton status separately from `HealthResponse.sources`. |
| Dual-mode Auth0 & security (`G1`, `G2`, `G6`) | Primary one-time password grant (`POST https://auth.onepeloton.com/oauth/token`, `application/json`, password discarded immediately) + fallback manual `refresh_token` / `Bearer` `access_token` paste verified via `GET /api/me`; best-effort JSON revoke on Disconnect preserving `peloton_workouts`; cross-process `withTokenRefreshLock` reuse; CSRF `403` and strict JSON `415` on all 3 mutating routes. |
| Sync & rate-limit resilience (`Q2`, `G4`) | `backfill` (365d, 50 pages), `incremental` (`lastSyncedAt - 7d`, 20 pages), `full` (all history, 200 pages); skip non-`COMPLETE`; chunked `inArray` cache skip for unchanged completed rows; `every_n=60` performance graph fetch with `concurrency = 2`, monotonic shared `Retry-After` on `429`/`1015`, immediate per-workout SQLite upsert checkpoint, and sibling worker draining. Best-effort in global `POST /api/sync` and bare `wb2 sync`; explicit `wb2 sync --peloton [--full]` and `--source peloton`. |
| Dedup tie-break & Option A2 matching (`G5`) | `compareDefaultPrimary` yields zero-volume, zero-set Fitbod **Workouts** (`totalVolumeKg === 0 && setsCount === 0`) to overlapping Google Health **Activities**, while honoring explicit **Deduplication Overrides** and non-zero strength **Workouts**. Greedy 1-to-1 matching (`±15 min`, `±20%` duration) attaches Peloton enrichment in place and projects unmatched `COMPLETE` Peloton workouts as standalone **Activities** (`source: 'peloton'`). |
| UI, queries & exports (`Q3`, `G7`, `G8`) | Dual-mode `PelotonConnectionCard` in Settings; conditional `Peloton` filter chip in `ActivityFeedList`; enriched/standalone `FeedRow` titles/badges (`+ Peloton`, `Output PR`, `kJ`); `PelotonSessionSection` + Recharts v3 `PelotonPerformanceChart` in both `ActivityDrillDown` and `WorkoutDrillDown` using `DESIGN.md` semantic tokens; cache-first `activity-balance`, `recent-training`, `rollup`, `status`, freshness warnings, and Excel/Google Sheets `Activities` columns with zero network calls on reads. |
| Docs & verification (`Q1`, `Q4`) | Update `GLOSSARY.md`, `ADR-0003`, add `ADR-0007` and `docs/integrations/peloton-api.md`, add opt-in `peloton.live.test.ts`, pass `pnpm verify`, `pnpm test:e2e`, `validate-repo.mjs`, probe scans, `Reviewer` (`L2`), `Acceptance Check` (`T4`), and open ready PR halting at the human merge gate. |
| Out of scope | Any edit to `gh-pages` or `oauth-client.json`, altering migrations `0000`–`0004`, changing `pnpm-lock.yaml` / adding npm dependencies, breaking `DataSourceId`, storing Peloton passwords, headless Playwright SSO login, live in-progress polling, or Fitbod/Google Health scope changes. |

## Grill

**Recorded:** Dec 30, 2026 01:04:02 PM PST

### Design tree

```text
Issue #121 (Peloton Enrichment Sidecar — Option A2)
├── Domain docs (Wave 0 — Complete after check)
│   ├── GLOSSARY.md (Activity provenance + Enrichment Sidecar)
│   ├── docs/adr/0003-lossless-dedup-and-override-precedence.md (zero-volume cardio tie-break)
│   └── docs/adr/0007-peloton-enrichment-sidecar.md (sidecar isolation & Option A2 rationale)
├── Shared Expo-portable contracts & migration 0005 (Phase 1)
│   ├── packages/core/src/types/{core,feed,query-llm,peloton,index}.ts
│   ├── packages/core/src/format/index.ts + domain/peloton.ts
│   ├── packages/core/src/api/{paths,peloton-client,index}.ts + hooks/{keys,peloton-hooks,index}.ts
│   ├── apps/server/src/db/schema.ts + drizzle/0005_*.sql (forward-only, indexed started_at)
│   ├── eslint.config.mjs + tooling-boundaries.test.ts (fitbod / google / peloton isolation)
│   └── Red tests: security-contracts, peloton-{oauth,parsers,sync,matching}.test.ts
├── Server implementation (Phase 2)
│   ├── apps/server/src/shared/{concurrency,retry-after,sync-state,oauth-common,oauth-lifecycle}.ts
│   ├── apps/server/src/peloton/{config,errors,oauth,parsers,client,sync,matching}.ts
│   ├── apps/server/src/dedup/core.ts (compareDefaultPrimary zero-volume cardio rule)
│   ├── apps/server/src/db/fitness-reader/probes.ts + dashboard/query.ts + workouts/{feed,detail}.ts
│   ├── apps/server/src/query/{freshness,health,training,trends-rollup,formatters}.ts + llm/prompt.ts
│   ├── apps/server/src/export/{data-types,data-loader,workbook-builder}.ts + backup/restore.ts
│   ├── apps/server/src/routes/{peloton,data}.ts + sync/{orchestrator,cli}.ts + cli.ts + app.ts
│   └── apps/server/src/__tests__/peloton.live.test.ts + package.json ("test:live")
└── Web UI, integration docs, tests & full verify (Phase 3)
    ├── apps/web/src/features/settings/{PelotonConnectionCard,DataSourcesPanel}.tsx + app/AppShell.tsx
    ├── apps/web/src/features/workouts/components/{ActivityFeedList,FeedRow,ActivityDrillDown,WorkoutDrillDown,PelotonSessionSection,PelotonPerformanceChart}.tsx
    ├── docs/integrations/peloton-api.md
    └── RTL UI tests + Playwright E2E + Stage 4 full verify & write-back
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Immediate password discard (including synchronous React clear), zero raw upstream body leakage, distinct error classification (`mfa_required`, `invalid_credentials`, `429`/`1015`, `5xx`) | Decisions / Phases 1–3 |
| G2 | Critical | Optional `bodyEncoding?: 'form' \| 'json'` on `OAuthProviderAdapter` and `revokeOAuthTokenBestEffort` reusing `withTokenRefreshLock` and preserving omitted `refresh_token` | Decisions / Phase 2 |
| G3 | Critical | Single parser module with positive unit allowlists, Tread fastest-pace `max_value`, sentinel `ride.id` / placeholder instructor cleanup, `end_time <= start_time` fallback | Decisions / Phases 1–2 |
| G4 | Critical | Indexed `started_at`, chunked `inArray` checkpoint probes, lightweight non-`raw_json` match columns, `createDbSingleFlight` (`#116`/`#117` coordination) | Decisions / Phases 1–2 |
| G5 | Critical | Deterministic total-ordered 1-to-1 greedy matching + `/api/activities/detail?id=...` routing for standalone `peloton:<id>` records | Decisions / Phase 2 |
| G6 | Critical | Register 3 mutating routes in `security-contracts.test.ts`; lift shared concurrency/`Retry-After` helpers and ban `fitbod/`/`google/`/`peloton/` cross-imports | Decisions / Phases 1–2 |
| G7 | Low-risk | Split new `@wb2/core`, CLI (`sync/cli.ts`), and web components to stay below ESLint `max-lines: 500` | Decisions / Phases 1–3 |
| G8 | Low-risk | Keep conditional `Peloton` filter chip renderable whenever `data.hasPelotonData \|\| sourceFilter === 'peloton'` | Decisions / Phase 3 |

### Remaining (Other → Open Questions)

_(None — all `Q1`–`Q4` product decisions were confirmed with the user before Wave 0.)_

## Wave 0: Domain Docs & Grilled Plan <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 30, 2026 01:04:02 PM PST

### Phase 0: Branch, Domain Docs, Plan & Issue Claim

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 30, 2026 01:04:02 PM PST

- [x] Create branch `feature/peloton-enrichment-sidecar` off `main`
- [x] Update `GLOSSARY.md` (**Activity** provenance + **Enrichment Sidecar**)
- [x] Update `docs/adr/0003-lossless-dedup-and-override-precedence.md` with zero-volume cardio primary-selection rule
- [x] Create `docs/adr/0007-peloton-enrichment-sidecar.md`
- [x] Author and same-turn grill `plans/peloton-enrichment-sidecar.md` and register in `plans/README.md`
- [x] Claim issue `#121` (`@me`, `work-started`), check off AC #1, and post Wave 0 kickoff comment
- [x] Verify `guard.py --role planner` (noting pre-existing `project-profile.md` schema drift) and `node scripts/validate-repo.mjs` exit `0`, then commit Wave 0

#### Verification Plan

- `node scripts/validate-repo.mjs` — **PASS** (exit `0`, 9/9 checks: Plan Indexes, Archived Plans Hygiene [33], Repo Skills & CLAUDE.md Import, DESIGN.md Token Parity, Debug Probe Scan, Relative Markdown Links [58 files, 0 broken], Workflow Expression Safety [5 files], Hooks & Glossary `_Avoid_` Scan [22 `_Avoid_` terms], Dependabot Config Policy).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` — **pre-existing profile schema error** (exit `1`): `docs/agents/project-profile.md` uses legacy headings (`## Rule list`, `## Release and Merge Bar overrides`, `## Roster and model tiers`) and prose bullet under `## Role Write-Scope Overrides` (untouched per `Risk: High` scope). All 5 Wave 0 files (`GLOSSARY.md`, `docs/adr/0003-*.md`, `docs/adr/0007-*.md`, `plans/README.md`, `plans/peloton-enrichment-sidecar.md`) stay strictly within `Planner` write scope.

#### Phase Summary

Created branch `feature/peloton-enrichment-sidecar` off `main`, updated `GLOSSARY.md` (**Activity** + **Enrichment Sidecar**), updated `ADR-0003` with the zero-volume cardio default primary rule, created `ADR-0007` (referencing `docs/integrations/peloton-api.md` in backticks until Phase 3 adds the file), authored and same-turn grilled `plans/peloton-enrichment-sidecar.md` (`0` blocking Open Questions), updated `plans/README.md`, claimed issue `#121` (`@me`, `work-started`, AC #1 ticked), and posted Wave 0 kickoff comment ([`issuecomment-8234630627`](https://github.com/GCherry/win-by-two/issues/121#issuecomment-8234630627)). Flagged pre-existing `project-profile.md` drift for `Retro`. Proceeding to Wave 1 (`Engineering`) per locked decision `Q1`.

## Wave 1: Contracts, Migration, Server Implementation & UI <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 01:05:23 PM PST

### Phase 1: Dependencies, `@wb2/core` Contracts, Migration `0005`, ESLint Isolation & Red Tests

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 01:05:23 PM PST

- [x] Run `pnpm install --frozen-lockfile` without changing `pnpm-lock.yaml`
- [x] Add Expo-portable Peloton DTOs, formatters, chart/HR-zone domain shapers, API client methods, and TanStack Query keys/hooks in `packages/core/src/` (keeping `DataSourceId` strictly `'fitbod' | 'google-health'`)
- [x] Add `pelotonWorkouts` table (indexed `started_at`, unique `external_id`) to `apps/server/src/db/schema.ts` and generate forward-only Drizzle migration `0005_*.sql` without altering `0000`–`0004`
- [x] Update `eslint.config.mjs` and `tooling-boundaries.test.ts` to isolate `fitbod/`, `google/`, and `peloton/`
- [x] Add `POST /auth/peloton/connect`, `POST /auth/peloton/disconnect`, and `POST /api/sync/peloton` to `EXPECTED_MUTATING_ROUTES` in `security-contracts.test.ts` and write failing-before tests (`peloton-oauth`, `peloton-parsers` + PBT, `peloton-sync`, `peloton-matching` + PBT)

#### Verification Plan

- `pnpm install --frozen-lockfile` — **PASS** (exit `0`, `+492` packages in `4s`, `pnpm-lock.yaml` untouched).
- `pnpm --filter @wb2/server exec drizzle-kit generate` — **PASS** (exit `0`, generated `drizzle/0005_keen_morgan_stark.sql`, `peloton_workouts` 41 columns & 2 indexes; `0000`–`0004` diff empty).
- Red run: `pnpm --filter @wb2/server exec vitest run src/__tests__/security-contracts.test.ts src/__tests__/peloton-oauth.test.ts src/__tests__/peloton-parsers.test.ts src/__tests__/peloton-sync.test.ts src/__tests__/peloton-matching.test.ts` — **expected fail** (`5 failed (5)`: 4 missing `../peloton/*` module errors + missing `POST /auth/peloton/connect` route in `security-contracts.test.ts`).

#### Phase Summary

Installed frozen workspace deps, added Expo-portable Peloton contracts across `@wb2/core`, generated forward-only migration `0005_keen_morgan_stark.sql`, added three-way integration ESLint isolation (`fitbod/`, `google/`, `peloton/`), updated `security-contracts.test.ts`, and confirmed TDD Red failures across all 5 targeted suites. Moving to Phase 2.

### Phase 2: Server Auth0 Lifecycle, Parsers, Sync, Dedup Tie-Break, Option A2 Matching, Queries, CLI & Exports

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 01:08:00 PM PST

- [x] Lift `mapWithConcurrency` and `parseRetryAfterMs` into `apps/server/src/shared/`; widen `recordSyncState` to `SyncStateSource`; add optional `bodyEncoding?: 'form' | 'json'` in `oauth-common.ts` and `oauth-lifecycle.ts`
- [x] Implement `apps/server/src/peloton/{config,errors,auth-helpers,oauth,parsers,client,sync,matching}.ts`
- [x] Update `compareDefaultPrimary` in `apps/server/src/dedup/core.ts` so empty Fitbod cardio (`totalVolumeKg === 0 && setsCount === 0`) yields to Google Health **Activities** while honoring explicit **Deduplication Overrides**
- [x] Wire Option A2 matching and standalone `peloton:<id>` projection into `fitness-reader/probes.ts`, `workouts/{feed,detail}.ts`, `dashboard/query.ts`, `query/{freshness,health,training,trends-rollup,formatters}.ts`, `llm/prompt.ts`, `export/{data-types,peloton-columns,data-loader,workbook-builder}.ts`, and `backup/restore.ts`
- [x] Register `routes/peloton.ts`, expose `peloton` on `GET /api/health`, wire best-effort Peloton sync into `sync/orchestrator.ts` and extracted `sync/cli.ts` (`wb2 sync --peloton [--full]` / `--source peloton`), and add opt-in `peloton.live.test.ts`

#### Verification Plan

- `pnpm --dir /home/antigravity/GCherry/win-by-two verify` — **PASS** (exit `0`): `@wb2/core` `4/4` files (`41/41` tests), `@wb2/server` `43/43` non-live files (`277/277` tests, `3` live skipped including `peloton.live.test.ts`).
- `apps/server/src/__tests__/peloton-integration.test.ts` (`3/3` passed) verifies Option A2 enrichment, standalone `peloton:<id>` detail + 404, dashboard attendance, `status`/`activity-balance`/`recent-training`/`rollup` queries, Excel export Peloton columns + formula neutralization, bare `wb2 sync` exit `0` on Peloton `429`/`1015` vs explicit `--peloton` exit `1`, and backup scrubbing of `peloton` tokens while preserving `peloton_workouts` across restore.
- `apps/server/src/__tests__/query-registry.test.ts` (`5/5` passed) and `apps/server/src/__tests__/fitness-reader.test.ts` (`8/8` passed) verify zero `count(*)` scans in freshness/snapshot paths and zero extra `sync_state`, `oauth_tokens`, or `LIMIT 1` probes when reusing `QueryExecutionContext`.
- `apps/server/src/__tests__/dedup.pbt.test.ts` (`4/4` passed) and `dedup.test.ts` (`20/20` passed) verify strict 3-tier transitivity for zero-volume cardio tie-breaking and `prefer-fitbod` overrides.

#### Phase Summary

Implemented shared concurrency/`Retry-After`/sync-state/JSON OAuth lifecycle helpers, the isolated `apps/server/src/peloton/` module (including `auth-helpers.ts` split for `max-lines` compliance and 3-arg `parsePelotonWorkoutRecord` merging detail over base timestamps), strict 3-tier `compareDefaultPrimary` tie-breaking, zero-extra-probe `QueryExecutionContext` reuse (`syncAndTokens` + `hasPelotonData` + `pelotonFreshness.hasData` gating across `freshness.ts`, `training.ts`, `trends-rollup.ts`, and `health.ts`), `peloton-columns.ts` Excel/Sheets export helper, routes, orchestrator/CLI sync wiring, and backup/restore preservation. Moving to Phase 3.

### Phase 3: Web UI, Integration Docs, UI/E2E Tests & Stage 4 Full Verification

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 01:20:00 PM PST

- [x] Build `PelotonConnectionCard.tsx` (dual-mode Email/Password + Paste Token tabs, immediate password clear, MFA switch helper, Sync Now / Full Backfill / Reconnect / Disconnect), wire into `DataSourcesPanel.tsx`, and update `AppShell.tsx` stale/busy checks
- [x] Update `ActivityFeedList.tsx` (conditional `Peloton` filter chip), `FeedRow.tsx` (`Activity · Peloton`, `+ Peloton`, `Output PR`, `kJ`), `ActivityDrillDown.tsx`, and `WorkoutDrillDown.tsx` with `PelotonSessionSection.tsx` and Recharts v3 `PelotonPerformanceChart.tsx`
- [x] Author `docs/integrations/peloton-api.md` covering verified Auth0/REST quirks and SI mappings
- [x] Add Vitest + RTL tests (`PelotonConnectionCard.test.tsx`, `PelotonFeedAndDrillDown.test.tsx`) and Playwright E2E coverage (`apps/web/e2e/peloton.spec.ts`)
- [x] Run `pnpm verify`, `pnpm test:e2e`, `node scripts/agent-guard.mjs --check-probes`, and `guard.py --check-probes`, complete self-review, sync Issue `#121` checkboxes, fill Recap/Deployment, and commit

#### Verification Plan

- `pnpm --dir /home/antigravity/GCherry/win-by-two verify` — **PASS** (exit `0`): `eslint .` (0 errors/warnings), `pnpm -r typecheck` (`@wb2/core`, `@wb2/server`, `@wb2/web`), `pnpm build` (Vite production build `4.37s`), `@wb2/core` `4/4` files (`41/41` tests), `@wb2/web` `9/9` files (`54/54` tests), `@wb2/server` `43/43` non-live files (`277/277` tests, `3` live skipped), and `node scripts/validate-repo.mjs` (`9/9` checks, `59` Markdown files, `0` broken links, `22` `_Avoid_` terms).
- `pnpm --dir /home/antigravity/GCherry/win-by-two test:e2e` — **PASS** (exit `0`, `9 passed (13.2s)` across `app-shell.spec.ts` and `peloton.spec.ts`).
- `node scripts/agent-guard.mjs --check-probes` — **PASS** (exit `0`, zero debug probes).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` — **PASS** (exit `0`, zero `[DEBUG-...]` probes).
- `git diff --stat pnpm-lock.yaml apps/server/drizzle/0000* apps/server/drizzle/0001* apps/server/drizzle/0002* apps/server/drizzle/0003* apps/server/drizzle/0004* docs/agents/project-profile.md` — **PASS** (exit `0`, empty diff).

#### Phase Summary

Built the dual-mode `PelotonConnectionCard` (with synchronous password clearing and MFA tab switching), integrated Peloton status into `AppShell` stale/busy states, added conditional `Peloton` feed filtering, enriched/standalone `FeedRow` labels, `PelotonSessionSection`, and Recharts v3 `PelotonPerformanceChart` (using `var(--wb2-*)` semantic tokens and an accessible visually-hidden sample table), authored `docs/integrations/peloton-api.md` (and restored the relative link in `ADR-0007`), and added RTL + Playwright E2E tests. Updated `packages/core/src/__tests__/hooks.test.ts` to assert all 9 synced query roots (adding `wb2Keys.pelotonStatus()`) and fixed `PelotonFeedAndDrillDown.test.tsx` to wrap `<AppProviders>` and match `formatWorkKj` integer rounding (`325 kJ`). Resolved L2 Round 1 review findings in follow-up commit (`errors.ts` refresh `403` precedence, `FeedRow.tsx` bodyweight secondary title parity, `docs/integrations/peloton-api.md` unit allowlists & login/backfill notes, `workbook-builder.ts` Summary note, plus regression tests in `peloton-oauth.test.ts` and `PelotonFeedAndDrillDown.test.tsx`). All verification gates exited `0`.

## Final Recap

- Delivered the isolated opt-in Peloton **Enrichment Sidecar** (`Option A2`) across `@wb2/core`, `@wb2/server`, `@wb2/web`, SQLite migration `0005_keen_morgan_stark.sql`, CLI (`wb2 sync --peloton [--full]` / `--source peloton`), Ask WB2 query/prompt enrichment, and Excel/Google Sheets `Activities` columns without altering `DataSourceId` (`'fitbod' | 'google-health'`), shipped migrations `0000`–`0004`, `pnpm-lock.yaml`, `gh-pages`, or `oauth-client.json`.
- Key hardening landed alongside implementation and L2 Round 1 fixes: strict 3-tier transitivity in `compareDefaultPrimary` for zero-volume cardio tie-breaking, Auth0 password discard on server and synchronous clear in React, JSON `OAuthProviderAdapter` + `withTokenRefreshLock` reuse, `unauthorized_client`/`invalid_client` and WAF `403` refresh handling without forced reconnect, bodyweight **Workout** secondary Peloton title parity, positive unit allowlists + Tread fastest-pace normalization, `createDbSingleFlight` + monotonic `Retry-After` worker draining on `429`/`1015`, 3-way ESLint isolation across `fitbod/`/`google/`/`peloton/`, `QueryExecutionContext` reuse eliminating redundant `sync_state`/`oauth_tokens`/`LIMIT 1` probes, and backup token scrubbing with `peloton_workouts` preservation.
- Verification matrix: `pnpm verify` (`exit 0`, `56` passed test files / `372` passed tests / `3` live skipped, `validate-repo.mjs` `9/9` checks), `pnpm test:e2e` (`exit 0`, `9/9` Playwright specs), and both probe guards (`exit 0`).
- Pre-existing follow-up flagged for `Retro`: `chill-hq/bin/guard.py --role planner` exited `1` due to legacy headings in `docs/agents/project-profile.md` (left untouched per scope).

## Deployment Plan

- **Local-first runtime & migration:** `apps/server` runs Drizzle migrations automatically on startup; `0005_keen_morgan_stark.sql` is purely additive (`CREATE TABLE peloton_workouts` + 2 indexes on `started_at` and unique `external_id`). Existing caches migrate forward with zero backfill required and zero impact while Peloton remains disconnected.
- **Configuration & secrets:** Zero new required environment variables or secrets. Users opt in locally via Settings (`PelotonConnectionCard` Auth0 password grant discarded immediately or manual token paste). Tokens live solely in local `oauth_tokens` (`source = 'peloton'`) and are scrubbed by `backup/engine.ts` while `peloton_workouts` snapshots remain restorable.
- **Rollback (two-way door):** Revert the PR commit(s) cleanly. Because `DataSourceId` and shipped migrations `0000`–`0004` are unchanged, reverting stops all Peloton routes/UI/sync calls without breaking Fitbod or Google Health; the additive `peloton_workouts` table can be left dormant or dropped manually from a local backup copy if desired.
- **Post-merge smoke (optional, live account):** Run `WB2_LIVE_PELOTON_TEST=1 pnpm test:live` or connect in Settings → Data Sources to verify live Auth0 exchange, `backfill`, and Option A2 matching against Health Connect sessions.
