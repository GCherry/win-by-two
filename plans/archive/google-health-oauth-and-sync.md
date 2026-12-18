# Google Health API OAuth, `dailyRollUp` / `reconcile` Sync, and Reconnect UX

**Origin:** Dec 15, 2026 — [Issue #14](https://github.com/GCherry/win-by-two/issues/14) (Parent: [#1](https://github.com/GCherry/win-by-two/issues/1); decisions locked in [#4](https://github.com/GCherry/win-by-two/issues/4), [#7](https://github.com/GCherry/win-by-two/issues/7), [#8](https://github.com/GCherry/win-by-two/issues/8), [#11](https://github.com/GCherry/win-by-two/issues/11))

Connect WB2 to the Google Health API (`v4`) via a single local Desktop/loopback OAuth flow requesting the `.readonly` Health scopes plus `drive.file`, sync personal Fitbit/Google Health metrics into normalized SI SQLite tables with `raw_json` snapshots (`dailyRollUp` + `reconcile`), and surface proactive ≤ 24h expiry badges and a non-blocking Reconnect banner with classified failure reasons in the Top Bar and Settings.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `feature/google-health-oauth-and-sync` off `main` (worktree: `.worktrees/feature/google-health-oauth-and-sync` if parallel work is active).

**Domain docs:** No `GLOSSARY.md` or `docs/adr/` yet; canonical WB2 domain terms are established in `#1` / `#4` / `#7` / `#8` / `#11` (`Workout`, `Activity`, `Health Metric`, `Conversation`).

**Related skills:** `wb2-react`, `tdd`, `code-review`, `modern-web-guidance`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| 1 | On **Disconnect** Google Health in Settings, should WB2 keep already-synced SQLite health records intact or purge cached Google Health rows? | Resolved Dec 17, 2026 03:31:41 AM PST — User approved plan and confirmed keeping cached SQLite health records intact on Disconnect (clear only `oauth_tokens` and `sync_state` to preserve cache-first browsing/export). |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Single Google OAuth flow & scopes | Local Desktop/loopback OAuth 2.0 + PKCE (`S256`) on `apps/server` (`/auth/google/start`, `/auth/google/callback`, `POST /auth/google/disconnect`) requesting `googlehealth.activity_and_fitness.readonly`, `googlehealth.health_metrics_and_measurements.readonly`, `googlehealth.sleep.readonly`, `googlehealth.profile.readonly`, `googlehealth.settings.readonly`, and `drive.file` (for later Sheets export). |
| Disconnect cache retention | On Disconnect, revoke token best-effort, delete `oauth_tokens` row and reset `sync_state` for `'google-health'`, while keeping already-synced SQLite health records intact for cache-first offline browsing/export. |
| Credential loading & secret hygiene | Read static Google OAuth client credentials from gitignored `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `GOOGLE_CLIENT_SECRET_PATH`, `GOOGLE_REDIRECT_URI`, `WB2_WEB_URL`) or root `client_secret.json` (`installed` or `web` format). Add `.env.example` with placeholders only; never commit secrets or tokens. |
| Atomic SQLite token storage & refresh lock | Persist `access_token`, `refresh_token`, `scope`, `expires_at`, and `refresh_token_expires_at` (from Google's `refresh_token_expires_in` when returned) atomically in `oauth_tokens` (`source = 'google-health'`) using `upsertOAuthToken` and `withTokenRefreshLock('google-health', ...)`. |
| Existing SQLite schema reuse | Reuse the existing normalized SI tables from #13 (`daily_health_metrics`, `sleep_sessions`, `activities`, `body_measurements`, `oauth_tokens`, `sync_state`) with zero breaking schema migrations. Store per-data-type `reconcile` sync tokens as a JSON map in `sync_state.sync_cursor`. |
| `dailyRollUp` vs. `reconcile` split | Use `POST .../dataPoints:dailyRollUp` with `CivilDateTime` (`{ date: { year, month, day } }`) and `dataSourceFamily: "users/me/dataSourceFamilies/all-sources"` for `steps`, `active-zone-minutes`, and `total-calories`. Use `GET .../dataPoints:reconcile` (with persisted sync token) for `sleep` (max `pageSize=25`, filter on `end_time`/`civil_end_time`), `exercise` (max `pageSize=25` → **Activities**), `weight`, `body-fat`, `daily-resting-heart-rate`, and `daily-heart-rate-variability`. |
| Initial backfill & incremental lookback | Default initial backfill = `365d`; subsequent syncs use a 7-day rolling incremental lookback for `dailyRollUp` plus persisted `reconcile` sync tokens (falling back to 7-day lookback if a sync token is rejected/expired), with idempotent `onConflictDoUpdate` upserts preserving `raw_json` snapshots. |
| Retry & error classification | Bounded exponential backoff: max 2 retries on `429` / `5xx`, 0 retries on `401` / `403` / `invalid_grant`. Classify and persist exact failure codes & messages in `sync_state`: `token_expired`, `auth_revoked` (`401/invalid_grant`), `rate_limited` (`429`), `upstream_error` (`5xx`), `network_error`, `missing_credentials`. |
| Proactive expiry & Reconnect UX | Compute `expiringSoon` (`<= 24h` before `refreshTokenExpiresAt`) and expired state (`refreshTokenExpiresAt <= now` → `needs-reconnect`). Show live freshness/connection state and ≤ 24h yellow expiry badge in Top Bar and Settings connection panel, plus a non-blocking Reconnect banner below the header displaying exact classified failure reasons and auto-triggering a Google Health sync upon successful OAuth callback. |
| Core package boundary (`@wb2/core`) | Keep `@wb2/core` strictly Expo-portable (zero Node/SQLite/DOM imports); add `SyncErrorCode`, `SyncRunResult`, enriched `SyncSourceStatus` fields, pure expiry/freshness helpers, and `triggerSync` / `disconnectSource` client methods + query/mutation options. |

## Grill

**Recorded:** Dec 15, 2026 08:34:00 PM PST

### Design tree

- Google OAuth loopback flow (`/auth/google/start`, `/auth/google/callback`, `POST /auth/google/disconnect`)
  - Credential discovery (`.env` vs. `client_secret.json` `installed`/`web`)
  - CSRF `state` + PKCE `S256` validation and open-redirect guard on post-callback redirect
  - Token persistence (`refresh_token_expires_in` handling, preserving existing `refresh_token` on refresh)
  - Auto-sync trigger after callback (async non-blocking redirect vs. blocking callback)
  - Disconnect data-retention behavior (Open Question #1)
- Google Health API `v4` sync engine
  - `dailyRollUp` (`CivilDateTime`, `steps`, `active-zone-minutes`, `total-calories`)
  - `reconcile` (`sleep` end-time filter & `pageSize <= 25`, `exercise` `pageSize <= 25`, `weight`, `body-fat`, `daily-resting-heart-rate`, `daily-heart-rate-variability`)
  - Per-data-type `sync_cursor` JSON map & expired-token fallback
  - Partial merge on `daily_health_metrics` so `reconcile` RHR/HRV updates never wipe `dailyRollUp` steps/AZM/calories (and vice versa)
  - Retry policy (max 2 retries on `429`/`5xx`, 0 on `401`/`403`/`invalid_grant`) & error classification
- Frontend Top Bar, Reconnect Banner, and Settings Connection Panel
  - Proactive ≤ 24h expiry badge + live freshness state in Top Bar and Settings
  - Non-blocking Reconnect banner below `<header>` (accessible `role="status"` / `role="alert"`, exact classified reason + Reconnect / Retry button)
  - Callback query-param cleanup (`?oauth=google-health&status=...`) and stale (> 60m) auto-sync on app open

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Enforce single-use cryptographic `state` + PKCE `S256` on `/auth/google/start` → `/auth/google/callback` and restrict post-callback redirect URL to local web origin (`WB2_WEB_URL`, defaulting to `http://127.0.0.1:5173`) to prevent CSRF and open redirects | Decisions, Phase 2 |
| G2 | Critical | Merge `daily_health_metrics` updates by column (coalescing existing non-null values on conflict) so `reconcile` updates for RHR/HRV never overwrite `dailyRollUp` steps/AZM/calories and vice versa | Decisions, Phase 3 |
| G3 | Critical | Enforce `pageSize <= 25` for `sleep` and `exercise`, filter `sleep` strictly by `end_time`/`civil_end_time`, and always pass `CivilDateTime` (`{ date: { year, month, day } }`) to `dailyRollUp` per #4/#8 live findings | Decisions, Phase 3 |
| G4 | Critical | Parameterize `fetch`, `now()`, `sleep()`, and OAuth credential config in `createApp()` / sync services so all automated tests run deterministically offline against mocked API fixtures without touching live Google endpoints or real secrets | Decisions, Phase 2, Phase 3 |
| G5 | Low-risk | Trigger post-callback sync asynchronously right after persisting tokens and updating `sync_state` to `syncing` so the browser redirect returns immediately while the UI polls/refreshes live status | Decisions, Phase 2, Phase 4 |
| G6 | Low-risk | Add `.env.example` (already allowlisted in `.gitignore`) documenting `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CLIENT_SECRET_PATH`, `GOOGLE_REDIRECT_URI`, and `WB2_WEB_URL` | Decisions, Phase 2 |

### Remaining (Other → Open Questions)

- **Question 1:** Resolved at Wave 0.

## Wave 0: Plan Approval & Branch Setup <!-- serial -->

**Triggered by:** Coordinator (Planner) — Dec 15, 2026 08:34:00 PM PST

### Phase 0: Approve Plan & Initialize Branch

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 15, 2026 08:34:00 PM PST

- [x] Claim Issue #14 (`@me`, `work-started`, kickoff comment)
- [x] Resolve Open Question #1 (Disconnect cache retention) and get user approval of this plan
- [x] Create branch `feature/google-health-oauth-and-sync` off `main`

#### Verification Plan

- `git branch --show-current` outputs `feature/google-health-oauth-and-sync`. — **Passed** (`exit 0`, output: `feature/google-health-oauth-and-sync`).

#### Phase Summary

User approved the plan and confirmed keeping cached SQLite health records intact on Disconnect (clearing only `oauth_tokens` and `sync_state`). Branch `feature/google-health-oauth-and-sync` created off `main`.

## Wave 1: Core Contracts, Google OAuth, and Sync Engine <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 17, 2026 03:32:18 AM PST

### Phase 1: `@wb2/core` Sync Status, Expiry Helpers, API Client & Hooks

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 17, 2026 03:32:18 AM PST

- [x] Extend `packages/core/src/types/index.ts` with `SyncErrorCode`, `SyncRunResult`, and enriched `SyncSourceStatus` fields (`refreshTokenExpiresAt`, `expiringSoon`, `lastAttemptAt`, `errorCode`, `oauthConfigured`)
- [x] Add pure Expo-portable sync/expiry helper functions in `packages/core/src/domain/index.ts` (`isRefreshTokenExpiringSoon`, `isRefreshTokenExpired`, `isSourceStale`, `formatSyncFreshness`, `SYNC_STALE_THRESHOLD_MS`, `REFRESH_EXPIRY_WARNING_MS`)
- [x] Add `triggerSync(source, options)` and `disconnectSource(source, options)` to `Wb2Client` in `packages/core/src/api/index.ts`
- [x] Add `triggerSyncMutationOptions` and `disconnectSourceMutationOptions` to `packages/core/src/hooks/index.ts`
- [x] Add unit tests in `packages/core/src/__tests__/core.test.ts` covering expiry warning boundary (`<= 24h` vs `> 24h` vs expired), stale (> 60m) detection, and client sync/disconnect calls

#### Verification Plan

- `pnpm --filter @wb2/core build && pnpm --filter @wb2/core test && pnpm --filter @wb2/core typecheck` — **Passed** (`exit 0`, 9/9 tests passed).

#### Phase Summary

Extended `@wb2/core` (zero Node/DOM imports) with `SyncErrorCode`, `SyncRunCounts`, `SyncRunResult`, enriched `SyncSourceStatus`, pure expiry/freshness helpers, `triggerSync`/`disconnectSource` API methods, TanStack Query mutation options, and 2 new unit test suites (9/9 passing).

### Phase 2: Google OAuth Loopback Flow, Credential Loader & Token Refresh (`apps/server`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 17, 2026 03:33:40 AM PST

- [x] Add `.env.example` at repo root documenting `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CLIENT_SECRET_PATH`, `GOOGLE_REDIRECT_URI`, and `WB2_WEB_URL`
- [x] Add `apps/server/src/google/config.ts` loading Google OAuth client credentials from env vars or gitignored `client_secret.json` (`installed` or `web` format) without logging or persisting secrets to tracked files
- [x] Add `apps/server/src/google/errors.ts` classifying Google OAuth & Health API errors (`token_expired`, `auth_revoked`, `rate_limited`, `upstream_error`, `network_error`, `missing_credentials`) with exact user-facing messages from #11
- [x] Add `apps/server/src/google/oauth.ts` implementing PKCE `S256` + single-use `state` authorization URL generation, code-for-token exchange, serialized `getValidGoogleAccessToken` refresh via `withTokenRefreshLock('google-health', ...)`, and best-effort revoke + disconnect cleanup
- [x] Wire `GET /auth/google/start`, `GET /auth/google/callback` (persisting tokens atomically in SQLite, updating `sync_state`, and automatically triggering a Google Health sync), and `POST /auth/google/disconnect` in `apps/server/src/app.ts`
- [x] Update `getSyncSourceStatuses` in `apps/server/src/db/settings.ts` to join `sync_state` with `oauth_tokens` and compute live `expiringSoon`, `needs-reconnect` on expired refresh token, `lastAttemptAt`, `errorCode`, and `oauthConfigured`
- [x] Add unit & route tests in `apps/server/src/__tests__/google-oauth.test.ts` covering start/callback PKCE+state validation, atomic SQLite token persistence, refresh token rotation/expiry classification (`401`/`invalid_grant`), auto-sync trigger on callback, and disconnect

#### Verification Plan

- `pnpm --filter @wb2/server test` — **Passed** (`exit 0`, 5/5 tests in `google-oauth.test.ts`, 16/16 total server tests).

#### Phase Summary

Implemented `.env.example`, credential loader (`apps/server/src/google/config.ts`), error classifier (`errors.ts`), PKCE `S256` + single-use `state` OAuth flow & serialized refresh lock (`oauth.ts`), enriched `getSyncSourceStatuses`, Hono auth routes in `app.ts`, and 5 passing tests in `google-oauth.test.ts` (including preserving cached SQLite rows on Disconnect).

### Phase 3: Google Health API `v4` Client & `dailyRollUp` / `reconcile` Sync Engine (`apps/server`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 17, 2026 03:35:00 AM PST

- [x] Add `apps/server/src/google/client.ts` implementing typed `v4` REST calls (`dailyRollUp` with `CivilDateTime` + `all-sources` family, `reconcile` with `pageSize <= 25` for `sleep`/`exercise` and `syncToken`/`pageToken` pagination) plus bounded exponential backoff (max 2 retries on `429`/`5xx`, 0 retries on `401`/`403`)
- [x] Add `apps/server/src/google/parsers.ts` normalizing `dailyRollUp` (`steps`, `active-zone-minutes`, `total-calories`) and `reconcile` (`sleep`, `exercise` → **Activities**, `weight`, `body-fat`, `daily-resting-heart-rate`, `daily-heart-rate-variability`) payloads into canonical SI records (`kg`, `m`, `s`, UTC ISO timestamps) with `raw_json` snapshots
- [x] Add `apps/server/src/google/sync.ts` orchestrating 365-day default initial backfill vs. 7-day rolling incremental lookback + persisted per-type `reconcile` sync tokens in `sync_state.sync_cursor`, idempotent upserts (`onConflictDoUpdate` with column-preserving merge on `daily_health_metrics`), and classified error persistence to `sync_state`
- [x] Wire `POST /api/sync/google-health` in `apps/server/src/app.ts` (with in-process sync lock preventing overlapping Google Health syncs)
- [x] Add comprehensive unit & integration tests in `apps/server/src/__tests__/google-sync.test.ts` using mocked Google Health `v4` API fixtures covering `dailyRollUp` parsing, `reconcile` parsing across all 6 data types, 365d initial backfill vs. 7d incremental + sync token reuse, idempotent upserts without duplicates, and `401/invalid_grant`, `429`, `5xx`, and network error classification/retry caps

#### Verification Plan

- `pnpm --filter @wb2/server test && pnpm --filter @wb2/server typecheck` — **Passed** (`exit 0`, 16/16 server tests passed with zero live network calls).

#### Phase Summary

Implemented Google Health `v4` REST client (`client.ts`), canonical SI normalizers (`parsers.ts`), sync engine (`sync.ts`), `POST /api/sync/google-health` route, and full fixture-mocked tests (`google-sync.test.ts`) verifying 365d backfill, 7d incremental + sync token reuse, zero-duplicate idempotency, and `401`/`429`/`5xx`/network error classification & retry caps.

## Wave 2: Top Bar Freshness, Expiry Badge, Reconnect Banner & Settings Connection Panel <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 17, 2026 03:37:25 AM PST

### Phase 4: Web UI — Top Bar Status, Non-Blocking Reconnect Banner & Settings Connection Panel (`apps/web`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 17, 2026 03:37:25 AM PST

- [x] Update `apps/web/src/app/AppShell.tsx`:
  - Show live Google Health freshness/connection state in the Top Bar (including a proactive yellow **Expires ≤ 24h** badge with quick Reconnect action)
  - Render a non-blocking **Reconnect / Sync Error Banner** directly below `<header>` whenever a source is in `needs-reconnect` or `error`, displaying the exact classified failure reason (`401/invalid_grant`, `429`, `5xx`, network, token expired), last-attempt timestamp, and a direct **Reconnect** (or **Retry Sync**) action while keeping the app 100% usable
  - Handle post-OAuth callback query params (`?oauth=google-health&status=...`) by cleaning the URL and refreshing health status, and trigger non-blocking cache-first auto-sync on app open when connected and stale (> 60m)
- [x] Update `apps/web/src/features/settings/SettingsView.tsx` to add a **Data Sources & Connections** panel for Google Health showing connection state, last synced time, proactive ≤ 24h expiry badge, classified error reason, and **Connect / Reconnect**, **Sync Now**, and **Disconnect** controls (plus non-secret credential setup hint when `oauthConfigured === false`)
- [x] Add/update unit tests in `apps/web/src/__tests__/AppShell.test.tsx` and `apps/web/src/__tests__/SettingsView.test.tsx` verifying live freshness states, ≤ 24h expiry badge, non-blocking Reconnect banner for `401/invalid_grant`, `429`, `5xx`, and network failures, and Settings Connect/Sync/Disconnect controls

#### Verification Plan

- `pnpm build && pnpm test && pnpm typecheck && pnpm lint` — **Passed** (`exit 0`, 36/36 tests: 9 core + 16 server + 11 web, 0 typecheck errors, 0 lint warnings/errors).

#### Phase Summary

Added semantic status soft tokens in `tokens.css`, created `SourceStatusPills.tsx`, `ReconnectBanner.tsx`, and `DataSourcesPanel.tsx`, wired OAuth callback URL cleanup and stale (> 60m) auto-sync in `AppShell.tsx`, and added 4 new React Testing Library tests (11/11 web tests passing).

## Wave 3: Verification, Review, PR & Closeout <!-- serial -->

**Triggered by:** Coordinator (Reviewer / Planner / Release) — Dec 17, 2026 03:40:28 AM PST

### Phase 5: Code Review, Acceptance Check, PR & Plan Archival

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Reviewer / Planner / Release) — Dec 17, 2026 03:40:28 AM PST

- [x] Run fresh read-only `Reviewer` pass (`code-review`: Standards + Spec)
- [x] Run read-only `Planner` `Acceptance Check` against Issue #14 and this plan
- [x] Update Issue #14 acceptance checkboxes (`- [x]`), archive this plan to `plans/archive/google-health-oauth-and-sync.md`, and open PR with `Closes #14`

#### Verification Plan

- Fresh read-only `Reviewer` + `Planner` `Acceptance Check` verified AC1–AC5 (`met`) and caught 1 blocking OAuth callback state-validation finding (`app.ts`), which was fixed and regression-tested.
- Final verification suite: `pnpm build && pnpm test && pnpm typecheck && pnpm lint` — **Passed** (`exit 0`, 36/36 tests: 9 `@wb2/core`, 16 `@wb2/server`, 11 `@wb2/web`, 0 typecheck errors, 0 lint errors).

#### Phase Summary

Completed read-only 2-axis code review and Acceptance Check (all 5 Issue #14 acceptance criteria `met`), resolved the blocking OAuth callback state-validation finding plus non-blocking polish (syncing poll interval, empty env var fallbacks, disabled Connect link keyboard focus), archived this plan to `plans/archive/google-health-oauth-and-sync.md`, synced Issue #14 checkboxes, and opened the PR with `Closes #14`.

## Final Recap

- **OAuth & Secret Hygiene:** Implemented single local Google OAuth 2.0 + PKCE (`S256`) loopback flow (`/auth/google/start`, `/auth/google/callback`, `POST /auth/google/disconnect`) requesting all 5 Google Health `.readonly` scopes plus `drive.file`, loading credentials from gitignored `.env` / `client_secret.json` (documented in `.env.example`), persisting tokens atomically in SQLite (`oauth_tokens` + `withTokenRefreshLock`), preserving cached SQLite rows on Disconnect, and auto-triggering a sync upon callback.
- **Google Health `v4` Sync Engine:** Implemented `dailyRollUp` (`CivilDateTime`, `steps`/`active-zone-minutes`/`total-calories`) and `reconcile` (`sleep` with `end_time` filter & `pageSize <= 25`, `exercise` → **Activities** with `pageSize <= 25`, `weight`, `body-fat`, `daily-resting-heart-rate`, `daily-heart-rate-variability`) with 365d initial backfill, 7d rolling incremental lookback + persisted `reconcile` sync tokens in `sync_state.sync_cursor`, column-preserving daily metric merges, idempotent SI upserts with `raw_json` snapshots, and bounded retry/error classification (`401/invalid_grant`, `429`, `5xx`, network).
- **Reconnect & Expiry UX:** Added live Top Bar freshness pills + proactive ≤ 24h expiry badge, non-blocking Reconnect / Retry Sync banner below the header displaying exact classified failure reasons, and the Settings **Data Sources & Connections** panel.

## Deployment Plan

Local-only desktop/loopback web application (`pnpm dev`). To connect a real Google account locally:
1. Copy `.env.example` to `.env` (or place your Google Cloud Desktop OAuth `client_secret.json` at the repo root — both are gitignored).
2. Run `pnpm dev` and click **Connect Google Health** in **Settings** (or open `http://127.0.0.1:8765/auth/google/start`).
3. No new SQLite schema migrations are required (reuses tables from #13).

