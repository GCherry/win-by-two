# Integration Live Smoke Tests & Offline API Contract Invariants

**Origin:** Dec 24, 2026 — [Issue #62](https://github.com/GCherry/win-by-two/issues/62) (Retro Impact Rank #4)

Add CI-run offline API contract invariants (`contract-invariants.test.ts`) guarding Fitbod MCP and Google Health API `v4` contracts against regressions from PRs `#41`, `#43`, and `#48`, expose `FitbodMcpClient.listTools()` and `GoogleHealthClient` `maxPages` cap, expand `fitbod.live.test.ts` to all 5 read-only tools, add opt-in `google.live.test.ts` covering all 9 Google Health types (`dailyRollUp` + `reconcile`), wire cross-platform `pnpm test:live`, and document `WB2_LIVE_GOOGLE_TEST=1` in `.env.example`.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md` before building or testing.

**Branch:** `test/integration-live-smoke-and-contract-invariants` off `main` (`3744f30`).

**Domain docs:** none yet (`GLOSSARY.md` and `docs/adr/` do not exist in this repo; `CODING_STANDARDS.md`, `docs/integrations/fitbod-mcp.md`, and `docs/integrations/google-health-api.md` govern integration contracts).

**Related skills:** `tdd`, `code-review`, `real-work`, `coordinator`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| G1 | Resolved Dec 24, 2026 01:40:35 PM PST — Add `listTools(): Promise<readonly FitbodMcpToolDescriptor[]>` to `FitbodMcpClient` (`apps/server/src/fitbod/client.ts`) with `withFitbodRetries`, access-token refresh, and bounded pagination (`FITBOD_MAX_LIST_TOOLS_PAGES = 10`); update the 5 test mocks in `oauth-parity.test.ts` and `fitbod-sync.test.ts`. |
| G2 | Resolved Dec 24, 2026 01:40:35 PM PST — Add optional `maxPages?: number` to `DailyRollUpRequest` and `ReconcileRequest` (`apps/server/src/google/client.ts`) so `google.live.test.ts` runs `pageSize: 1, maxPages: 1` (strictly 1 HTTP request per type instead of paginating the entire user history). |
| G3 | Resolved Dec 24, 2026 01:40:35 PM PST — Implement root `package.json` `scripts["test:live"]` using Node `spawnSync(process.execPath, [path.resolve('node_modules/vitest/vitest.mjs'), ...])` without `shell: true` and without new dependencies (zero `pnpm-lock.yaml` diff, zero Windows DEP0190 / PowerShell env-var syntax errors), defaulting `WB2_LIVE_FITBOD_TEST` and `WB2_LIVE_GOOGLE_TEST` to `'1'` only when unset/empty. |
| G4 | Resolved Dec 24, 2026 01:40:35 PM PST — Pin all timestamps in `apps/server/src/__tests__/contract-invariants.test.ts` (never call unpinned `new Date()`, `Date.now()`, or `Date()`, enforced by `eslint.config.mjs:260-265`), while `fitbod.live.test.ts` and `google.live.test.ts` stay exempt via `*.live.test.ts`. |
| G5 | Resolved Dec 24, 2026 01:40:35 PM PST — Export `FITBOD_READ_ONLY_TOOLS` from `apps/server/src/fitbod/config.ts` and `DAILY_ROLLUP_TYPES`, `RECONCILE_TYPES`, `buildReconcileFilter` from `apps/server/src/google/sync.ts` so production sync, offline contract invariants, and live smoke tests share one source of truth; document that live OAuth token execution is deferred to local checkouts with `data/wb2.sqlite`. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Shared Fitbod tool list | Export `FITBOD_READ_ONLY_TOOLS` and `FitbodReadOnlyToolName` from `apps/server/src/fitbod/config.ts`. |
| `FitbodMcpClient.listTools()` | Add `FitbodMcpToolDescriptor` and paginated/retried `listTools()` capped at `FITBOD_MAX_LIST_TOOLS_PAGES = 10` on `FitbodMcpClient`; update all 5 existing mock objects in `oauth-parity.test.ts` and `fitbod-sync.test.ts`. |
| Google Health `maxPages` cap | Add optional `maxPages?: number` to `DailyRollUpRequest` and `ReconcileRequest` (`apps/server/src/google/client.ts`) and enforce `Math.max(1, Math.floor(request.maxPages))` when finite. |
| Shared Google sync exports | Export `DAILY_ROLLUP_TYPES`, `RECONCILE_TYPES`, and `buildReconcileFilter` from `apps/server/src/google/sync.ts`. |
| Offline CI contract suite | Add `apps/server/src/__tests__/contract-invariants.test.ts` with pinned timestamps covering: (1) Google OAuth scopes + auth URL + `403 DISALLOWED_OAUTH_SCOPES`, (2) AIP-160 filters + `dataSourceFamily` + `pageSize` + `dailyRollUp` body + `maxPages: 1` cap, (3) Fitbod `FITBOD_READ_ONLY_TOOLS` + `syncFitbod` tool calls + local `McpServer` `listTools()` + transport headers, (4) sanitized live-payload fixture parsing for all 5 Fitbod + 9 Google Health types, and (5) `package.json` `test:live` + `.env.example` wiring. |
| Live smoke tests | Expand `fitbod.live.test.ts` (`WB2_LIVE_FITBOD_TEST=1`) to call `listTools()` and all 5 read-only tools (widening history window once to `2010-01-01T00:00:00Z` if 30d returns 0 workouts); add `google.live.test.ts` (`WB2_LIVE_GOOGLE_TEST=1`) exercising 1-day `dailyRollUp` (`maxPages: 1`) for all 3 rollup types and `pageSize: 1, maxPages: 1` `reconcile` for all 6 reconcile types. |
| Cross-platform `test:live` script | Spawn `process.execPath` directly on `node_modules/vitest/vitest.mjs` with `cwd: path.resolve('apps/server')`, zero `shell: true`, zero new dependencies (no `pnpm-lock.yaml` diff), defaulting `WB2_LIVE_FITBOD_TEST` and `WB2_LIVE_GOOGLE_TEST` to `'1'` when unset/empty. |
| Scope exclusions | `#63`–`#65`, `#67`, `#69`–`#73`, `#79`, `#47`, `#22`, CI workflow edits, lockfile edits, and live network calls in sandbox/CI are out of scope. |

## Grill

**Recorded:** Dec 24, 2026 01:40:35 PM PST

### Design tree

- Fitbod MCP tool discovery surface
  - `FitbodMcpClient` only exposes `callTool` and `close`; adding `listTools()` enables both live verification and local `McpServer` contract tests, requiring 5 existing mock updates.
  - History fallback when 30-day workout list is empty so `get_workout_details` is genuinely exercised.
- Google Health live test pagination safety
  - `fetchReconcile` loops on `nextPageToken` unconditionally; `pageSize: 1` without `maxPages: 1` would paginate a user's entire history.
  - Sharing `DAILY_ROLLUP_TYPES`, `RECONCILE_TYPES`, and `buildReconcileFilter` prevents test/production drift.
- Cross-platform `test:live` execution without new dependencies
  - POSIX `VAR=1 cmd` breaks on Windows PowerShell; `spawnSync('pnpm', ..., { shell: true })` triggers Node 22 DEP0190.
  - Direct `process.execPath` → `node_modules/vitest/vitest.mjs` avoids both and keeps `pnpm-lock.yaml` untouched.
- ESLint test clock determinism
  - `contract-invariants.test.ts` is checked by `eslint.config.mjs:260-265` and must use pinned timestamps only; `*.live.test.ts` remain exempt.
- Live token execution boundary
  - CI and cloud sandboxes have no `data/wb2.sqlite` OAuth tokens; offline contract tests run in CI while `test:live` runs locally on connected checkouts.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Add paginated/retried `listTools()` (`FITBOD_MAX_LIST_TOOLS_PAGES = 10`) to `FitbodMcpClient` and update the 5 mock objects in `oauth-parity.test.ts` and `fitbod-sync.test.ts`. | Decisions / Wave 2 |
| G2 | Critical | Add optional `maxPages?: number` to `DailyRollUpRequest` and `ReconcileRequest` so `google.live.test.ts` makes strictly 1 HTTP call per data type. | Decisions / Wave 2 |
| G3 | Critical | Implement `test:live` via Node `spawnSync(process.execPath, [vitest.mjs, ...])` without `shell: true` or new dependencies. | Decisions / Wave 2 |
| G4 | Critical | Pin all timestamps in `contract-invariants.test.ts` (`FIXED_NOW_ISO` / `FIXED_NOW_MS`) to comply with ESLint clock bans. | Decisions / Wave 1 |
| G5 | Low-risk | Export `FITBOD_READ_ONLY_TOOLS`, `DAILY_ROLLUP_TYPES`, `RECONCILE_TYPES`, and `buildReconcileFilter` as single sources of truth; document local-only live token execution. | Decisions / Wave 2 |

### Remaining (Other → Open Questions)

None.

## Wave 1: Failing-Before Red Verification <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 01:40:35 PM PST

### Phase 1: Add Red Offline API Contract Invariants Suite

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 01:40:35 PM PST

- [x] Create `apps/server/src/__tests__/contract-invariants.test.ts` with pinned timestamps covering: (1) Google Health OAuth strict `googlehealth.*` scopes, no `include_granted_scopes`, negative regression assertions, and `403 DISALLOWED_OAUTH_SCOPES` classification; (2) AIP-160 filters, full `dataSourceFamily`, `pageSize` bounds, `dailyRollUp` body shape, negative regression assertions, and `maxPages: 1` pagination cap; (3) Fitbod `FITBOD_READ_ONLY_TOOLS`, `syncFitbod` invocations, legacy-tool rejection, and in-process `McpServer` `listTools()` + transport headers; (4) sanitized live-payload fixture parsing for all 5 Fitbod MCP tools and all 9 Google Health API `v4` data types; (5) root `package.json` `test:live` and `.env.example` wiring contracts.
- [x] Run `pnpm --filter @wb2/server exec vitest run src/__tests__/contract-invariants.test.ts` against unmodified `main` and record exact failing-before output.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/contract-invariants.test.ts` (against unmodified `main@3744f30`) → **exit `1`** (**`1 failed` file, `3 failed | 2 passed (5)` tests**):
  - Failed test 2: `TypeError: RECONCILE_TYPES is not iterable` (missing exports in `google/sync.ts`)
  - Failed test 3: `TypeError: FITBOD_READ_ONLY_TOOLS is not iterable` (missing export in `fitbod/config.ts`)
  - Failed test 5: `AssertionError: expected '' to contain 'fitbod.live.test.ts'` (missing `scripts['test:live']` in root `package.json`)
  - Passed tests 1 & 4: already-fixed PR `#48`/`#41` contracts + negative regression guards.

#### Phase Summary

Added `apps/server/src/__tests__/contract-invariants.test.ts` with pinned timestamps (`FIXED_NOW_ISO` / `FIXED_NOW_MS`) covering all 5 contract areas and verified Red failure (`3 failed | 2 passed (5)`) against unmodified `main@3744f30`.

## Wave 2: Production Support, Live Smoke Tests & Script Wiring <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 01:40:35 PM PST

### Phase 2: Implement Exports, `listTools()`, `maxPages`, Live Suites & `test:live`

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 01:40:35 PM PST

- [x] Export `FITBOD_READ_ONLY_TOOLS` and `FitbodReadOnlyToolName` from `apps/server/src/fitbod/config.ts`.
- [x] Add `FITBOD_MAX_LIST_TOOLS_PAGES = 10`, `FitbodMcpToolDescriptor`, and `listTools()` to `apps/server/src/fitbod/client.ts`; update all 5 mock `FitbodMcpClient` implementations in `oauth-parity.test.ts` and `fitbod-sync.test.ts`.
- [x] Add optional `maxPages?: number` to `DailyRollUpRequest` and `ReconcileRequest` in `apps/server/src/google/client.ts`.
- [x] Export `DAILY_ROLLUP_TYPES`, `RECONCILE_TYPES`, and `buildReconcileFilter` from `apps/server/src/google/sync.ts`.
- [x] Expand `apps/server/src/__tests__/fitbod.live.test.ts` to assert `listTools()` and exercise all 5 read-only Fitbod MCP tools.
- [x] Add `apps/server/src/__tests__/google.live.test.ts` (`WB2_LIVE_GOOGLE_TEST=1`) exercising 1-day `dailyRollUp` (`maxPages: 1`) across all 3 rollup types and all 6 `reconcile` types (`pageSize: 1, maxPages: 1`).
- [x] Add cross-platform `"test:live"` script to root `package.json` and document `# WB2_LIVE_GOOGLE_TEST=1` in `.env.example`.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/contract-invariants.test.ts` → **exit `0`** (**`1 passed (1)` file, `5 passed (5)` tests**, `202ms`).

#### Phase Summary

Implemented `FITBOD_READ_ONLY_TOOLS`, paginated/retried `FitbodMcpClient.listTools()` (`FITBOD_MAX_LIST_TOOLS_PAGES = 10`), updated all 5 existing `FitbodMcpClient` test mocks, added optional `maxPages` enforcement to `GoogleHealthClient`, exported `DAILY_ROLLUP_TYPES`/`RECONCILE_TYPES`/`buildReconcileFilter`, expanded `fitbod.live.test.ts` to all 5 tools (with 2010-01-01 history fallback if 30d is empty), added opt-in `google.live.test.ts` covering all 9 types with `maxPages: 1`, added zero-dep cross-platform `pnpm test:live`, and documented `WB2_LIVE_GOOGLE_TEST=1` in `.env.example`.

## Wave 3: Full Verification, Review, Archival & PR Prep <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 01:40:35 PM PST

### Phase 3: Verify, Self-Review, Independent Review, Acceptance Check & PR Prep

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 24, 2026 01:50:00 PM PST

- [x] Run `pnpm --filter @wb2/server exec vitest run src/__tests__/contract-invariants.test.ts` and confirm exit `0`.
- [x] Run `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test`) and confirm exit `0` with both live suites cleanly skipped in offline CI mode.
- [x] Run `WB2_LIVE_FITBOD_TEST=0 WB2_LIVE_GOOGLE_TEST=0 pnpm test:live` and confirm exit `0` selecting both live suites (`2 skipped (2)`).
- [x] Verify `0` `[DEBUG-` probes and clean `git status`, self-review `git diff main`, commit cleanly, and pass independent read-only two-axis review (`L2`) and Planner `Acceptance Check` (`T4`).
- [x] Fill **Final Recap** and **Deployment Plan**, archive plan to `plans/archive/integration-live-smoke-and-contract-invariants.md`, push, open PR (`Closes #62`), sync Issue `#62` checkboxes, watch CI, and stop at human merge gate.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/contract-invariants.test.ts` → **exit `0`** (`1 passed (1)` file, `5 passed (5)` tests).
- `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test`) → **exit `0`**:
  - `eslint .` → `✖ 12 problems (0 errors, 12 warnings)` (same 12 pre-existing `max-lines` warnings; 0 errors/warnings on changed or added files).
  - `pnpm -r typecheck` → exit `0` (`@wb2/core`, `@wb2/server`, `@wb2/web`).
  - `pnpm build` → exit `0` (`@wb2/core`, `@wb2/server`, `@wb2/web`; Vite built in `5.36s`).
  - `pnpm -r test` → `@wb2/core`: `1 passed (1)` / `20 passed (20)`; `@wb2/web`: `5 passed (5)` / `36 passed (36)`; `@wb2/server`: `23 passed | 2 skipped (25)` / `119 passed | 2 skipped (121)`; total **`175 passed | 2 skipped (177)`**.
- `WB2_LIVE_FITBOD_TEST=0 WB2_LIVE_GOOGLE_TEST=0 pnpm test:live` → **exit `0`** (`2 skipped (2)` files: `fitbod.live.test.ts`, `google.live.test.ts`, `2 skipped (2)` tests).
- `rg -n '\[DEBUG-' packages apps` → **`0`** matches.
- Independent read-only review (`L2`, Round 1, `4981a10ccb848cb737c259f45250e745`, `33e106b`) → **Standards: `PASS`**, **Spec: `FAIL`** (1 blocking finding: `google.live.test.ts` discarded/skipped `null` parser results). Fixed in `2ff8cc5` by asserting non-null parsed records, IDs/dates, and finite metrics for all 3 `dailyRollUp` and 6 `reconcile` types (field keys only in error messages).
- Post-fix `pnpm lint && pnpm typecheck && WB2_LIVE_FITBOD_TEST=0 WB2_LIVE_GOOGLE_TEST=0 pnpm test:live` → **exit `0`** (`eslint`: `✖ 12 problems (0 errors, 12 warnings)`, `typecheck`: exit `0`, `test:live`: `2 skipped (2)`).
- Independent read-only review (`L2`, Round 2 Narrowing Gate, `70aa170904bdef4c22619588764ba1a2`, `2ff8cc5`) → Round 1 finding **RESOLVED**; **Standards: `PASS`**, **Spec: `PASS`**, **Overall: `PASS`** (`0` blocking findings; non-blocking notes preserved for PR `## Code Review Summary`).
- Read-only Planner `Acceptance Check` (`T4`, Run 1, `f983fd1d23c574690064d37c61dbccb6`, `2ff8cc5`) → **`ALL MET`** (all implemented items verified; `lint`/`typecheck`/`test`/`test:live` re-run read-only).
- **Explicit skipped / deferred scope:** Live OAuth network execution of `fitbod.live.test.ts` and `google.live.test.ts` against real Fitbod / Google Health accounts is deferred to local checkouts containing `data/wb2.sqlite` tokens (CI and this sandbox have no live OAuth credentials). Playwright E2E and full GitHub Actions CI run on the PR after push.

#### Phase Summary

Completed offline verification, passed Round 2 independent two-axis review (`PASS`/`PASS`, `0` blocking after fixing Round 1's `google.live.test.ts` assertion gap in `2ff8cc5`) and Planner `Acceptance Check` (`ALL MET`), refreshed **Final Recap** and **Deployment Plan**, and archived this plan to `plans/archive/integration-live-smoke-and-contract-invariants.md` ahead of push/PR (`Risk: Medium` — stops at human merge gate).

## Final Recap

- **Delivered:**
  - Exported `FITBOD_READ_ONLY_TOOLS` / `FitbodReadOnlyToolName` (`apps/server/src/fitbod/config.ts`) and `DAILY_ROLLUP_TYPES` / `RECONCILE_TYPES` / `buildReconcileFilter` (`apps/server/src/google/sync.ts`). (Note: `fitbod/sync.ts` retains string literals checked for exact parity by `contract-invariants.test.ts`.)
  - Added paginated, retried `listTools()` (`FITBOD_MAX_LIST_TOOLS_PAGES = 10`) and `FitbodMcpToolDescriptor` to `FitbodMcpClient` (`apps/server/src/fitbod/client.ts`); updated all 5 existing mock objects in `oauth-parity.test.ts` and `fitbod-sync.test.ts`.
  - Added optional `maxPages?: number` cap to `DailyRollUpRequest` and `ReconcileRequest` (`apps/server/src/google/client.ts`) so live smoke tests issue strictly 1 HTTP call per data type.
  - Added 5-test offline CI contract suite `apps/server/src/__tests__/contract-invariants.test.ts` (pinned timestamps, negative regression proofs for PR `#41`/`#48`, real `syncGoogleHealth` / `syncFitbod` capture checks, in-process `McpServer` `listTools()` + header checks, sanitized live-payload fixture parsing for all 5 Fitbod + 9 Google Health types, and `test:live` / `.env.example` wiring checks).
  - Expanded `apps/server/src/__tests__/fitbod.live.test.ts` to assert `listTools()` and exercise all 5 read-only tools; added opt-in `apps/server/src/__tests__/google.live.test.ts` (`WB2_LIVE_GOOGLE_TEST=1`) exercising 1-day `dailyRollUp` (`maxPages: 1`) across all 3 rollup types and `pageSize: 1, maxPages: 1` `reconcile` across all 6 reconcile types with strict non-null parsed-shape and finite-metric assertions.
  - Added zero-dependency cross-platform `"test:live"` script to root `package.json` and documented `# WB2_LIVE_GOOGLE_TEST=1` in `.env.example`.
- **Red → Green Proof:**
  - Red (`main@3744f30`): `contract-invariants.test.ts` failed `3 failed | 2 passed (5)` (missing `RECONCILE_TYPES`, `FITBOD_READ_ONLY_TOOLS`, and `scripts['test:live']`).
  - Green: `contract-invariants.test.ts` passed `5/5`; full `pnpm verify` exited `0` (`0 errors, 12 warnings`, **`175 passed | 2 skipped (177)`**); post-fix `pnpm lint && pnpm typecheck && WB2_LIVE_FITBOD_TEST=0 WB2_LIVE_GOOGLE_TEST=0 pnpm test:live` exited `0` (`2 skipped (2)`).
- **Commits:** `33e106b` (implementation + tests + write-back), `2ff8cc5` (Reviewer Round 1 fix: non-null parsed-shape assertions in `google.live.test.ts`), archival commit on `test/integration-live-smoke-and-contract-invariants`.
- **Out of Scope (tracked separately):** `#63`–`#65`, `#67`, `#69`–`#73`, `#79`, `#47`, `#22`, and live execution against real user OAuth tokens in CI.

## Deployment Plan

- **Additive test & contract change (two-way door / revertable PR):** Zero DB migrations, zero CI workflow changes, zero lockfile/dependency changes, and zero UI changes.
- **Local live verification (optional human step):** On a local checkout where Fitbod and Google Health are connected (`data/wb2.sqlite`), run `pnpm test:live` to smoke-test all 5 Fitbod MCP tools and all 9 Google Health API `v4` types against live endpoints.
- **Rollback:** Revert the PR merge commit on `main`.
- **Release Gate:** `Risk: Medium` targeting `main` — awaits human review of CI and manual PR merge.
