# Fitbod MCP OAuth (CIMD), Workout / PR / Muscle-Balance / Strength-Score Sync, and Parallel Sync Orchestrator

**Origin:** Dec 18, 2026 — [Issue #15](https://github.com/GCherry/win-by-two/issues/15) (Parent: [#1](https://github.com/GCherry/win-by-two/issues/1); decisions locked in [#2](https://github.com/GCherry/win-by-two/issues/2), [#8](https://github.com/GCherry/win-by-two/issues/8), [#9](https://github.com/GCherry/win-by-two/issues/9), [#11](https://github.com/GCherry/win-by-two/issues/11))

Connect WB2 to the Fitbod MCP server (`https://fitbod-mcp.fitbod.me/mcp`) over Streamable HTTP (`protocolVersion: 2025-11-25`) using OAuth 2.1 + PKCE `S256` + RFC 8707 `resource` + GitHub Pages CIMD (`https://gcherry.github.io/win-by-two/oauth-client.json`), sync Fitbod **Workouts**, set-level details, PRs, strength score, and muscle-group balance into normalized SI SQLite tables, and coordinate independent parallel syncing across Fitbod and Google Health with Top Bar `Sync Now` and stale-only (> 60m) auto-sync on app open.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`D:\CodingWorkspace\win-by-two`) — read its `AGENTS.md` and `.agents/skills/wb2-react/SKILL.md` before building or testing.

**Branch:** `feature/fitbod-mcp-and-parallel-sync` off `main` (worktree: `.worktrees/feature/fitbod-mcp-and-parallel-sync` if parallel work is active).

**Domain docs:** No `GLOSSARY.md` or `docs/adr/` yet; canonical WB2 domain terms are established in `#1` / `#2` / `#8` / `#9` / `#11` (`Workout`, `WorkoutSet`, `Activity`, `Health Metric`, `Conversation`).

**Related skills:** `wb2-react`, `tdd`, `code-review`, `modern-web-guidance`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| 1 | Strength Score SQLite persistence (new migration table vs. `sync_state`) | Resolved Dec 18, 2026 09:24:43 PM EST — User confirmed adding a dedicated Drizzle migration (`0001_*`) with `strength_score_snapshots` (`id`, `overall_score`, `muscle_scores_json`, `raw_json`, `captured_at`). |
| 2 | Parallel sync orchestrator API & Top Bar `Sync Now` | Resolved Dec 18, 2026 09:24:43 PM EST — User confirmed server-side `POST /api/sync` orchestrator (`Promise.allSettled`, optional `{ sources?, onlyStale? }`) + `POST /api/sync/fitbod` (optional `{ mode?: 'default' | 'full' }`) + Top Bar `Sync Now` button. |
| 3 | Fitbod incremental sync cadence vs. full-history backfill | Resolved Dec 18, 2026 09:24:43 PM EST — User confirmed `365d` default initial backfill, 7-day rolling incremental lookback on regular syncs, and an explicit **Full History Backfill** action in Settings. |
| 4 | Defensive SI unit normalization (`kg` / `m`) | Resolved Dec 18, 2026 09:24:43 PM EST — User confirmed defensive SI normalization (unlabeled/`kg` stored as `kg`, explicit `lb`/`lbs` converted to `kg`, `mi`/`ft` converted to `m`, weight PRs normalized to `kg`, untouched `raw_json` preserved). |
| 5 | Stale-only auto-sync on app open | Resolved Dec 18, 2026 09:24:43 PM EST — User confirmed single mount-time `AppShell` check calling `POST /api/sync` with `{ onlyStale: true }` (zero background polling). |
| 6 | Unit vs. integration test split | Resolved Dec 18, 2026 09:24:43 PM EST — User confirmed mocked unit tests for unit suites and real HTTP/MCP calls in integration tests (local Streamable HTTP MCP test server in CI + opt-in live Fitbod integration test gated by `WB2_LIVE_FITBOD_TEST=1`). |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Fitbod MCP transport & SDK | Server-side `@modelcontextprotocol/sdk` client in `apps/server` over Streamable HTTP (`https://fitbod-mcp.fitbod.me/mcp`, `protocolVersion: 2025-11-25`) to avoid browser `Origin` `403` blocks. |
| OAuth 2.1 + PKCE `S256` + RFC 8707 + CIMD | Local loopback OAuth routes on `apps/server` (`/auth/fitbod/start`, `/auth/fitbod/callback`, `POST /auth/fitbod/disconnect`) using `client_id = https://gcherry.github.io/win-by-two/oauth-client.json` (already live on `gh-pages`), `redirect_uri = http://127.0.0.1:8765/auth/fitbod/callback`, `scope = workouts:read`, PKCE `S256`, single-use cryptographic `state`, and RFC 8707 `resource = https://fitbod-mcp.fitbod.me/mcp`. Pin discovered OAuth endpoints to HTTPS origins and restrict post-callback redirects to `WB2_WEB_URL`. |
| Rotating refresh token persistence | Serialize Fitbod refreshes via `withTokenRefreshLock('fitbod', ...)` and persist rotating `refresh_token`, `access_token`, `expires_at` (`300s` access TTL), and `refresh_token_expires_at` (7-day reconnect window) atomically in `oauth_tokens` (`source = 'fitbod'`) inside a single SQLite transaction (`upsertOAuthToken`). |
| Disconnect cache retention | On Disconnect Fitbod, clear `oauth_tokens` and reset `sync_state` for `'fitbod'` while retaining already-synced SQLite workout/PR/muscle-balance/strength-score rows (matching Google Health's cache-first policy in `#14`). |
| Strength Score schema migration | Add Drizzle migration (`0001_*`) creating `strength_score_snapshots` (`id`, `overall_score`, `muscle_scores_json`, `raw_json`, `captured_at`) alongside existing `workouts`, `workout_sets`, `personal_records`, and `muscle_balance_snapshots` tables. |
| Sync windows, concurrency & retries | Default initial backfill = `365d`; subsequent incremental syncs use a 7-day rolling lookback (`lastSyncedAt - 7d`, clamped to at least 7d); Settings exposes an explicit **Full History Backfill** trigger (`POST /api/sync/fitbod` with `{ mode: 'full' }`). Fitbod detail fetches (`get_workout_details`) are capped at concurrency `2`, with bounded exponential backoff (max 2 retries on `429`/`5xx`, 0 retries on `401`/`403`/`invalid_grant`). |
| Defensive SI normalization | Treat unlabeled or `kg` values as `kg`; convert any explicitly `lb`/`lbs` weights (`× 0.45359237`) to `kg` and `mi`/`ft` distances to meters; normalize weight PRs to `unit: 'kg'` while preserving non-weight PR units canonically; store untouched MCP payloads in `raw_json` on every row. |
| Parallel sync orchestrator | Add `POST /api/sync` on `apps/server` executing connected sources (`fitbod`, `google-health`) independently via `Promise.allSettled` (supporting optional `{ sources?: DataSourceId[], onlyStale?: boolean }`), returning per-source outcomes so a failure, rate limit, or expired token on one source never blocks syncing the other. |
| Top Bar `Sync Now`, Reconnect UX & Auto-Sync | Add Top Bar `Sync Now` button wired to `POST /api/sync`; add Fitbod MCP card (Connect / Reconnect / Sync Now / Full History Backfill / Disconnect + ≤ 24h expiry badge) in `DataSourcesPanel.tsx`; reuse `SourceStatusPills` and `ReconnectBanner` for Fitbod classified failure reasons + auto-sync on callback; run a single mount-time stale-only (> 60m) auto-sync check via `POST /api/sync` (`{ onlyStale: true }`) with zero background polling. |
| Unit vs. Integration Test Strategy | Unit tests (`*.test.ts`) use mocked transports/fetch for pure logic (parsers, `kg` normalization, PKCE/CIMD URLs, rotating token lock, retry/concurrency, stale gating). Integration tests (`*.integration.test.ts`) exercise real HTTP + SQLite + `@modelcontextprotocol/sdk` against a real local loopback Streamable HTTP MCP server in CI, plus an opt-in live integration test (`fitbod.live.test.ts`, gated by `WB2_LIVE_FITBOD_TEST=1`) for real calls to `https://fitbod-mcp.fitbod.me/mcp`. |
| Core package boundary (`@wb2/core`) | Keep `@wb2/core` strictly Expo-portable (zero Node/SQLite/DOM imports); extend `SyncRunCounts`, `ParallelSyncResult`, `Wb2Client` (`triggerAllSync`, `triggerSync` options), and TanStack Query mutation options in `@wb2/core`. |

## Grill

**Recorded:** Dec 18, 2026 09:26:00 PM EST

### Design tree

- Fitbod MCP OAuth 2.1 + CIMD flow (`/auth/fitbod/start`, `/auth/fitbod/callback`, `POST /auth/fitbod/disconnect`)
  - Protected resource & authorization server metadata discovery + HTTPS endpoint pinning
  - Single-use CSRF `state` + PKCE `S256` + RFC 8707 `resource` parameter + CIMD `client_id`
  - Atomic rotating `refresh_token` persistence (`300s` access TTL, 7-day reconnect window) with `withTokenRefreshLock('fitbod', ...)`
  - Non-blocking post-callback auto-sync + local-origin redirect guard
  - Disconnect cache retention (keep SQLite workouts/PRs intact)
- Fitbod MCP Streamable HTTP client & sync engine
  - `@modelcontextprotocol/sdk` Streamable HTTP client (`protocolVersion: 2025-11-25`)
  - Tools: workout listing, `get_workout_details` (concurrency `2`), personal records, strength score, muscle group balance
  - Drizzle migration `0001_*` for `strength_score_snapshots`
  - `365d` initial backfill, 7-day rolling incremental lookback, explicit `mode: 'full'` full-history backfill
  - Defensive SI normalization (`kg` / `m`) + `raw_json` preservation
  - Bounded retries (max 2 on `429`/`5xx`, 0 on `401`/`403`/`invalid_grant`) & classified error persistence
- Parallel sync orchestrator (`POST /api/sync`)
  - Independent `Promise.allSettled` fan-out across `fitbod` and `google-health`
  - `{ onlyStale: true }` (> 60m) filtering on server + `{ sources?: DataSourceId[] }` targeting
  - Partial-failure response shape (never fails healthy source when sibling fails or needs reconnect)
- Web UI (`AppShell`, `DataSourcesPanel`, `SourceStatusPills`, `ReconnectBanner`)
  - Top Bar `Sync Now` button + per-source syncing/error/expiry states
  - Settings Fitbod MCP card + Full History Backfill button
  - Mount-only stale (> 60m) auto-sync without polling
  - Callback query-param cleanup for both `?oauth=fitbod` and `?oauth=google-health`
- Test split
  - Mocked unit tests (`*.test.ts`)
  - Real local HTTP/SQLite/MCP integration tests (`*.integration.test.ts`)
  - Opt-in live Fitbod integration test (`WB2_LIVE_FITBOD_TEST=1`)

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Pin discovered Fitbod OAuth endpoints to HTTPS URLs (rejecting non-HTTPS or untrusted schemes), enforce single-use `state` + PKCE `S256` + RFC 8707 `resource`, and restrict post-callback redirects to `WB2_WEB_URL` | Decisions, Phase 2 |
| G2 | Critical | Guard all Fitbod access-token refreshes with `withTokenRefreshLock('fitbod', ...)` and write rotated `refresh_token` + `access_token` atomically in a single SQLite transaction so concurrent `get_workout_details` calls cannot race or lose a rotated token | Decisions, Phase 2, Phase 3 |
| G3 | Critical | Retain already-synced Fitbod SQLite rows on Disconnect (delete only `oauth_tokens` and reset `sync_state` for `'fitbod'`), matching Google Health's cache-first contract | Decisions, Phase 2 |
| G4 | Critical | Gate real live Fitbod MCP calls behind `WB2_LIVE_FITBOD_TEST=1` (read-only `workouts:read` probes using local SQLite token) while running real local-loopback Streamable HTTP MCP integration tests unconditionally in CI so `pnpm test` stays deterministic | Decisions, Phase 3, Phase 5 |
| G5 | Low-risk | Keep `@wb2/core` strictly platform-agnostic (no Node/DOM imports) when extending sync types, client methods, and TanStack Query hooks | Decisions, Phase 1 |
| G6 | Low-risk | Trigger post-callback Fitbod sync asynchronously right after persisting tokens and updating `sync_state` to `syncing` so browser redirect returns immediately | Decisions, Phase 2, Phase 4 |

### Remaining (Other → Open Questions)

_(None — all design questions resolved in Round 1 grilling.)_

## Parallel Execution

| Wave | Phases | Parallel? | Agent count | Gate |
|------|--------|-----------|-------------|------|
| **0** | 0 | No | 1 | User approves plan |
| **1** | 1 | No | 1 | Schema migration + `@wb2/core` contracts compile & pass tests |
| **2** | 2, 3 | No (sequential in single Engineering pass, or parallel if split) | 1 | Fitbod OAuth + MCP sync + parallel orchestrator pass unit & integration tests |
| **3** | 4, 5 | No | 1 | Full `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm test:e2e` pass |

## Wave 0: Plan Approval & Branch Setup <!-- serial -->

**Triggered by:** Coordinator (Planner) — Dec 18, 2026 09:26:00 PM EST

### Phase 0: Approve Plan & Initialize Branch

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 18, 2026 09:26:00 PM EST

- [x] Sync local `D:\CodingWorkspace\win-by-two` to `origin/main` (`85e2825`) and create branch `feature/fitbod-mcp-and-parallel-sync`
- [x] Claim Issue #15 (`@me`, `work-started`, kickoff comment linking `plans/fitbod-mcp-and-parallel-sync.md`)
- [x] User approves `plans/fitbod-mcp-and-parallel-sync.md` (Wave 0 gate)

#### Verification Plan

- `git -C D:\CodingWorkspace\win-by-two branch --show-current` outputs `feature/fitbod-mcp-and-parallel-sync`
- Issue #15 on GitHub has assignee `GCherry`, label `work-started`, and kickoff comment

#### Phase Summary

Completed Dec 18, 2026 09:29:43 PM EST. Branch `feature/fitbod-mcp-and-parallel-sync` created off `main` (`85e2825`), Issue #15 claimed, and user approved Wave 0 plan to begin Engineering.

## Wave 1: Core Contracts & Drizzle Schema Migration <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 18, 2026 09:29:43 PM EST

### Phase 1: `@wb2/core` Sync Contracts & `strength_score_snapshots` Migration

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 18, 2026 09:29:43 PM EST

- [x] Extend `@wb2/core/types` (`packages/core/src/types/index.ts`):
  - Add Fitbod counts to `SyncRunCounts` (e.g., optional `workouts`, `workoutSets`, `personalRecords`, `muscleBalanceSnapshots`, `strengthScoreSnapshots`, keeping existing Google Health fields intact)
  - Extend `SyncRunResult.mode` to `'backfill' | 'incremental' | 'full'`
  - Add `ParallelSyncSourceOutcome` and `ParallelSyncResponse` types for `POST /api/sync`
  - Add `StrengthScoreSnapshot` domain type
- [x] Extend `@wb2/core/api` (`packages/core/src/api/index.ts`) and `@wb2/core/hooks` (`packages/core/src/hooks/index.ts`):
  - Support `triggerSync(source, { mode?: 'default' | 'full', signal? })`
  - Add `triggerParallelSync(options?: { sources?: DataSourceId[]; onlyStale?: boolean; signal?: Wb2AbortSignal }): Promise<ParallelSyncResponse>` calling `POST /api/sync`
  - Add matching TanStack Query mutation option factory `triggerParallelSyncMutationOptions`
- [x] Add `strengthScoreSnapshots` table (`strength_score_snapshots`) to `apps/server/src/db/schema.ts` and generate Drizzle migration `apps/server/drizzle/0001_wonderful_vanisher.sql` + updated `meta/_journal.json` and snapshot
- [x] Add unit tests in `packages/core/src/__tests__/core.test.ts` and `apps/server/src/__tests__/db.test.ts` covering the new types, client methods, and `strength_score_snapshots` migration/table

#### Verification Plan

- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/core build` — exit `0`
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/core test` — exit `0`, 10/10 passed
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/server exec vitest run src/__tests__/db.test.ts` — exit `0`, 4/4 passed

#### Phase Summary

Completed Dec 18, 2026 09:35:55 PM EST. Extended `@wb2/core` sync contracts (`SyncTriggerMode`, `SyncRunCounts`, `ParallelSyncResponse`, `StrengthScoreSnapshot`, `triggerParallelSync`, `triggerParallelSyncMutationOptions`) while staying 100% Expo-portable, and added Drizzle migration `0001_wonderful_vanisher.sql` for `strength_score_snapshots`.

## Wave 2: Fitbod MCP OAuth (CIMD), Sync Engine & Parallel Orchestrator <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 18, 2026 09:36:00 PM EST

### Phase 2: Fitbod OAuth 2.1 + PKCE `S256` + RFC 8707 + CIMD & Atomic Token Rotation

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 18, 2026 09:36:00 PM EST

- [x] Install `@modelcontextprotocol/sdk` (`1.32.3`) in `apps/server`
- [x] Implement `apps/server/src/fitbod/config.ts` with HTTPS endpoint pinning (`assertSafeOAuthEndpoint`) and official defaults
- [x] Implement `apps/server/src/fitbod/errors.ts` (`FitbodSyncError` & HTTP/MCP error classifier)
- [x] Implement `apps/server/src/fitbod/oauth.ts` (RFC 9728 / RFC 8414 discovery, PKCE `S256` + RFC 8707 `resource` + CIMD URL builder, atomic rotating `refresh_token` persistence via `withTokenRefreshLock('fitbod', ...)`, 7-day reconnect window, cache-retaining Disconnect)
- [x] Wire `/auth/fitbod/start`, `/auth/fitbod/callback` (non-blocking post-callback auto-sync + local-origin redirect guard), and `POST /auth/fitbod/disconnect` in `apps/server/src/app.ts`
- [x] Update `apps/server/src/db/settings.ts` (`getSyncSourceStatuses`) with `fitbodOAuthConfigured`
- [x] Update `.env.example` with optional Fitbod env comments
- [x] Write mocked unit tests in `apps/server/src/__tests__/fitbod-oauth.test.ts`

#### Verification Plan

- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/server test` — exit `0`, `fitbod-oauth.test.ts` 4/4 passed

#### Phase Summary

Completed Dec 18, 2026 09:39:01 PM EST. Implemented Fitbod OAuth 2.1 + PKCE `S256` + RFC 8707 `resource` + GitHub Pages CIMD flow with HTTPS pinning, atomic rotating refresh token persistence (`300s` access TTL, 7-day reconnect window), and cache-retaining Disconnect.

### Phase 3: Fitbod MCP Client, SI Parsers, Sync Engine & Parallel Sync Orchestrator

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 18, 2026 09:36:00 PM EST

- [x] Implement `apps/server/src/fitbod/client.ts` (`@modelcontextprotocol/sdk` Streamable HTTP `2025-11-25`, `mapWithConcurrency(..., 2)`, `withFitbodRetries` max 2 retries on `429`/`5xx`, single forced refresh retry on `401`)
- [x] Implement `apps/server/src/fitbod/parsers.ts` (defensive SI normalization for `kg`/`lb` weights, `m`/`km`/`mi`/`ft` distances, PRs, muscle-group balance, strength score + untouched `raw_json`)
- [x] Implement `apps/server/src/fitbod/sync.ts` (`365d` initial backfill, 7-day rolling incremental lookback, `mode: 'full'` full-history pagination, concurrency `2` detail fetches, transactional SQLite upserts)
- [x] Implement `apps/server/src/sync/orchestrator.ts` (`runParallelSync` via `Promise.allSettled`, independent per-source isolation, `{ sources?, onlyStale? }` filtering)
- [x] Wire `POST /api/sync/fitbod` and `POST /api/sync` in `apps/server/src/app.ts`
- [x] Write unit tests in `fitbod-parsers.test.ts` and `fitbod-sync.test.ts`
- [x] Write real local-HTTP MCP Streamable HTTP + SQLite integration tests in `fitbod.integration.test.ts`
- [x] Write opt-in live integration test in `fitbod.live.test.ts` (gated by `WB2_LIVE_FITBOD_TEST=1`)

#### Verification Plan

- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/server typecheck` — exit `0`
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/server test` — exit `0`, 27 passed, 1 skipped (`fitbod.live.test.ts` opt-in)

#### Phase Summary

Completed Dec 18, 2026 09:39:01 PM EST. Built Streamable HTTP MCP client, defensive SI parsers, Fitbod sync engine (`365d` / 7d incremental / `full`), and server-side parallel sync orchestrator (`POST /api/sync`), verified with mocked unit tests and a real loopback `@modelcontextprotocol/sdk` Streamable HTTP integration test.

## Wave 3: Frontend Top Bar, Settings Fitbod Panel & Full Verification <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 18, 2026 09:39:30 PM EST

### Phase 4: Top Bar `Sync Now`, Settings Fitbod Card & Stale-Only Auto-Sync UI

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 18, 2026 09:39:30 PM EST

- [x] Update `apps/web/src/app/AppShell.tsx` (Top Bar `Sync Now` → `POST /api/sync`, OAuth query-param cleanup for `fitbod` + `google-health`, mount-only stale > 60m auto-sync via `POST /api/sync` `{ onlyStale: true }` with zero polling)
- [x] Update `apps/web/src/features/settings/DataSourcesPanel.tsx` (both Fitbod MCP and Google Health cards, Fitbod **Full Backfill** button, ≤ 24h expiry badges, Connect / Reconnect / Sync Now / Disconnect actions)
- [x] Verify `SourceStatusPills.tsx` and `ReconnectBanner.tsx` support Fitbod expiry badge, classified failure reasons, and `/auth/fitbod/start?returnTo=/` reconnect link
- [x] Update & expand `apps/web/src/__tests__/AppShell.test.tsx` and `apps/web/src/__tests__/SettingsView.test.tsx`

#### Verification Plan

- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/web typecheck` — exit `0`
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/web test` — exit `0`, 15/15 passed

#### Phase Summary

Completed Dec 18, 2026 09:41:21 PM EST. Added Top Bar `Sync Now`, Settings Fitbod MCP connection card with Full History Backfill, generalized OAuth callback param cleanup, and mount-only stale (> 60m) auto-sync gating.

### Phase 5: End-to-End Verification, Code Review & Acceptance Check

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering / Reviewer / Planner / Release) — Dec 18, 2026 09:46:00 PM EST

- [x] Extend Playwright E2E test (`apps/web/e2e/app-shell.spec.ts`) to assert Top Bar `Sync Now` and Settings Fitbod MCP / Google Health cards
- [x] Run repository quality gates (`eslint`, `-r typecheck`, workspace builds, `-r test`, `pnpm audit --prod --audit-level=high`)
- [x] Run fresh read-only `Reviewer` pass (`code-review`) on `ba25d79`; resolve blocking localhost CSRF (`Origin` / `Sec-Fetch-Site`) & strict `Content-Type: application/json` (`415`) finding + non-blocking mount-only auto-sync & concurrent `401` refresh deduplication notes, and re-verify full suite
- [x] Sync `- [x]` checkboxes on Issue #15 and prepare PR via `Release` (`Closes #15`)

#### Verification Plan

- `corepack pnpm --dir D:\CodingWorkspace\win-by-two lint` — exit `0` (0 errors, 0 warnings)
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two -r typecheck` — exit `0` (`@wb2/core`, `@wb2/server`, `@wb2/web`)
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two --filter @wb2/core build && --filter @wb2/server build && --filter @wb2/web build` — exit `0`
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two -r test` — exit `0`: `@wb2/core` 10/10 passed, `@wb2/server` 28/28 passed (+ 1 opt-in live skipped), `@wb2/web` 15/15 passed (53 passed, 0 failed)
- `corepack pnpm --dir D:\CodingWorkspace\win-by-two audit --prod --audit-level=high` — exit `0` (`No known vulnerabilities found`)
- `pnpm test:e2e` — deferred to GitHub Actions CI (`E2E Tests (Playwright)` job) because Playwright Chromium is not installed on this local Windows workstation

#### Phase Summary

Completed Dec 18, 2026 09:46:00 PM EST. Fresh read-only Reviewer pass (`ba25d79`) returned Spec clean and 1 Standards blocking finding (localhost CSRF + `Content-Type` validation on mutating endpoints); fixed with fail-closed `Origin`/`Sec-Fetch-Site` middleware, `415` `Content-Type` enforcement, strict mount-only auto-sync ref, and concurrent `401` refresh deduplication, with full regression tests green (53/53).

## Final Recap

Implemented Issue #15 end-to-end across `@wb2/core`, `@wb2/server`, and `@wb2/web`:

- **Fitbod MCP OAuth 2.1 + PKCE `S256` + RFC 8707 + CIMD:** `/auth/fitbod/start`, `/auth/fitbod/callback`, and `POST /auth/fitbod/disconnect` using GitHub Pages CIMD (`https://gcherry.github.io/win-by-two/oauth-client.json`), HTTPS endpoint pinning, single-use CSRF `state`, open-redirect guard, serialized `withTokenRefreshLock('fitbod', ...)` atomic rotating `refresh_token` persistence (`300s` access TTL, 7-day reconnect window), and cache-retaining Disconnect.
- **Fitbod MCP Streamable HTTP (`2025-11-25`) Sync Engine & SI Schema:** Installed `@modelcontextprotocol/sdk`, added Drizzle migration `0001_wonderful_vanisher.sql` (`strength_score_snapshots`), implemented defensive SI normalization (`kg`/`m` + `raw_json`), `365d` default initial backfill, 7-day rolling incremental sync, Settings `mode: 'full'` full-history backfill, concurrency `2` detail fetches, and bounded retries (max 2 on `429`/`5xx`, 0 on `401`/`invalid_grant`).
- **Parallel Sync Orchestrator & Web UI:** Added server-side `POST /api/sync` (`Promise.allSettled`, `{ sources?, onlyStale? }`) isolating Fitbod and Google Health failures, Top Bar `Sync Now`, Settings **Fitbod MCP** card (+ **Full Backfill**, ≤ 24h expiry badge, Reconnect banner), mount-only stale (> 60m) auto-sync without polling, and fail-closed localhost CSRF + `Content-Type` protection.
- **Verification:** Mocked unit tests, real local loopback Streamable HTTP MCP + SQLite integration test (`fitbod.integration.test.ts`), and opt-in live Fitbod integration test (`fitbod.live.test.ts`, gated by `WB2_LIVE_FITBOD_TEST=1`).

## Deployment Plan

- **Reversibility:** Two-way door via PR revert (additive Drizzle migration `0001_wonderful_vanisher.sql` adds `strength_score_snapshots` without modifying existing tables).
- **Local runtime:** Run `pnpm install --frozen-lockfile` and `pnpm dev`. No new local secrets are required for Fitbod MCP (uses public GitHub Pages CIMD `https://gcherry.github.io/win-by-two/oauth-client.json`).
- **Optional live smoke test:** After connecting Fitbod in Settings (`http://127.0.0.1:5173`), run `WB2_LIVE_FITBOD_TEST=1 pnpm --filter @wb2/server test src/__tests__/fitbod.live.test.ts` to verify live read-only Fitbod MCP responses.
