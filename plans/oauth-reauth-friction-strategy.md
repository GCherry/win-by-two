# OAuth Re-Auth Friction Reduction & Multi-Token Strategy

**Origin:** Dec 25, 2026 — [Issue #47](https://github.com/GCherry/win-by-two/issues/47)

Reduce weekly OAuth re-authentication friction across both **Sync Sources** (`google-health` and `fitbod`) and prepare a clean multi-token Google boundary (`OAuthTokenSource`) for future Google Drive/Sheets export ([#22](https://github.com/GCherry/win-by-two/issues/22)) without violating strict Google Health API `v4` scope separation ([ADR-0002](../docs/adr/0002-google-health-v4-strict-scope-separation.md)) or touching the live **CIMD** branch (`gh-pages`).

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read [`AGENTS.md`](../AGENTS.md), [`CODING_STANDARDS.md`](../CODING_STANDARDS.md), and [`docs/agents/project-profile.md`](../docs/agents/project-profile.md) before building or testing.

**Branch:** `feature/oauth-reauth-friction-strategy` off `main` (`a40dcb2`).

**Domain docs:** [`GLOSSARY.md`](../GLOSSARY.md), [`docs/adr/0002-google-health-v4-strict-scope-separation.md`](../docs/adr/0002-google-health-v4-strict-scope-separation.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md), [`docs/integrations/google-health-api.md`](../docs/integrations/google-health-api.md), [`docs/integrations/fitbod-mcp.md`](../docs/integrations/fitbod-mcp.md).

**Related skills:** `tdd`, `wb2-react`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| Q1 | Resolved Dec 25, 2026 02:22:38 PM PST (maintainer confirmed) — Keep Google OAuth `Testing` mode (7-day refresh token, zero domain/branding setup) as the zero-infra default; add a step-by-step optional personal-use runbook (`In production`, Unverified, `<100` users, CASA-exempt) in `docs/integrations/google-health-api.md`; leave `gh-pages` and `oauth-client.json` completely untouched (`Risk: Critical`). |
| Q2 | Resolved Dec 25, 2026 02:22:38 PM PST (maintainer confirmed) — Keep `DataSourceId = 'fitbod' \| 'google-health'` strictly for **Sync Sources** (`GLOSSARY.md`). Widen the token/lock layer (`oauth_tokens`, `oauth_refresh_locks`, `apps/server/src/db/oauth.ts`) to `OAuthTokenSource = DataSourceId \| 'google-drive'` with zero SQLite migration. Parameterize `apps/server/src/google/oauth.ts` so `#22` can reuse it cleanly for `drive.file`, sync `#22`'s issue body to remove the superseded bundled-scope wording, and defer `/auth/google-drive/*` routes and Drive UI to `#22`. |
| Q3 | Resolved Dec 25, 2026 02:22:38 PM PST (maintainer confirmed) — Ship all three reconnect/UX fixes: (1) auto-revoke poisoned `google-health` tokens on `/auth/google/start` when the prior error was `DISALLOWED_OAUTH_SCOPES`, (2) surface `expiringSoon` (`<= 24h`) as a non-blocking reconnect banner and preserve active view via `returnTo` instead of hardcoding `/`, and (3) set `google-health` to `status: 'syncing'` before background auto-sync, show dismissible callback feedback, and poll `/api/health` briefly while post-reconnect sync finishes. |
| Q4 | Resolved Dec 25, 2026 02:22:38 PM PST (maintainer confirmed) — Always attempt a real Fitbod token refresh when a `refreshToken` is stored (do not prematurely lock out on a locally guessed Day-7 expiry), cache Fitbod RFC 9728 / RFC 8414 discovery metadata in memory (1h TTL, invalidated on auth error), validate RFC 9207 `iss` when returned on callback, and keep OAuth initiation strictly in the web UI (no `wb2 auth` CLI browser launcher). |
| G1 | Resolved Dec 25, 2026 02:22:38 PM PST (auto-taken Critical) — Reject unauthenticated `?reset=1` on `GET /auth/google/start` (prevents cross-site `<img>`/`<iframe>` CSRF token-revocation DoS). Keep `classifyGoogleHttpError` returning `code: 'auth_revoked'` (preserves `ADR-0002` and `contract-invariants.test.ts`). Add `isDisallowedOAuthScopesSyncState(row)` and auto-revoke/delete in `GET /auth/google/start` only when that predicate matches and `Sec-Fetch-Site !== 'cross-site'` (and `Sec-Fetch-Mode`, if present, equals `'navigate'`). |
| G2 | Resolved Dec 25, 2026 02:22:38 PM PST (auto-taken Critical) — Export `GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const` strictly separate from `GOOGLE_HEALTH_SCOPES` in `apps/server/src/google/config.ts`. Parameterize `apps/server/src/google/oauth.ts` so `recordSyncState` runs only for `'google-health'` (never writing `'google-drive'` into `sync_state`). Keep `include_granted_scopes` omitted unconditionally. |
| G3 | Resolved Dec 25, 2026 02:22:38 PM PST (auto-taken Critical) — Store `refreshTokenExpiresAt: null` in `exchangeFitbodAuthCode` when `refresh_token_expires_in` is omitted (parity with `google/oauth.ts`). In `refreshFitbodAccessToken`, reset `refreshTokenExpiresAt` to `null` when `payload.refresh_token` rotates (`payload.refresh_token && payload.refresh_token !== current.refreshToken`) without returning `refresh_token_expires_in`. Clear stale `token_expired` state in `sync_state` when a refresh succeeds. |
| G4 | Resolved Dec 25, 2026 02:22:38 PM PST (auto-taken Critical) — Capture `issuer` and `authorization_response_iss_parameter_supported` from RFC 8414 discovery, add optional `expectedIssuer` and `requireIssuerParam` fields on `PendingAuthEntry`, and validate callback `iss` fail-closed in `/auth/fitbod/callback` per RFC 9207 §2.4 (reject mismatch or missing required `iss` with `status=error&reason=invalid_issuer` before exchanging the code). |
| G5 | Resolved Dec 25, 2026 02:22:38 PM PST (auto-taken Low-risk) — Keep `AppShell.tsx` and `fitbod/oauth.ts` below ESLint's 500-line `max-lines` warning threshold by extracting `apps/server/src/fitbod/discovery.ts` (`WeakMap<ServerFetch, Map<string, CachedDiscovery>>` cache, 1h TTL via injected `now`, `clearFitbodOAuthMetadataCache`) and `apps/web/src/features/sync/{oauth-links.ts,OAuthFeedbackBanner.tsx,useOAuthCallbackFeedback.ts}`. Preserve existing `AppShell.test.tsx` assertions (`returnTo=/` on default `dashboard`; unique `Expires ≤ 24h` accessible name on `SourceStatusPills`, distinct `Reconnect <label>` / `Renew <label>` CTA on `ReconnectBanner`). |
| G6 | Resolved Dec 25, 2026 02:22:38 PM PST (auto-taken Low-risk) — Keep `gh-pages` and `oauth-client.json` completely untouched, require zero SQLite migrations, update `docs/adr/0002-google-health-v4-strict-scope-separation.md` with a one-line clarification distinguishing `OAuthTokenSource` from **Sync Source**, and leave `#79` / `#46` out of scope. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Google OAuth longevity (`Q1`, `G6`) | Keep Google OAuth `Testing` mode (7-day refresh token, zero domain/branding setup) as the zero-infra default; add a step-by-step optional personal-use runbook (`In production`, Unverified, `<100` users, CASA-exempt) in `docs/integrations/google-health-api.md`; leave `gh-pages` and `oauth-client.json` completely untouched (`Risk: Critical`). |
| Multi-token Google boundary (`Q2`, `G2`) | Keep `DataSourceId = 'fitbod' \| 'google-health'` strictly for **Sync Sources** (`GLOSSARY.md`). Introduce `OAuthTokenSource = DataSourceId \| 'google-drive'` in `packages/core/src/types/core.ts` and widen `apps/server/src/db/oauth.ts` (`getOAuthToken`, `upsertOAuthToken`, `deleteOAuthToken`, `withTokenRefreshLock`, `OAuthRefreshLockTimeoutError`) to accept `OAuthTokenSource` — zero SQLite schema migration (`oauth_tokens.source` and `oauth_refresh_locks.source` are plain `TEXT PRIMARY KEY` with no `CHECK` constraint). Export `GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const` in `apps/server/src/google/config.ts` (strictly separate from `GOOGLE_HEALTH_SCOPES`). Parameterize `apps/server/src/google/oauth.ts` (`buildGoogleAuthUrl`, `exchangeGoogleAuthCode`, `getValidGoogleAccessToken`, `disconnectGoogleToken` / `disconnectGoogleHealth`) by `source: OAuthTokenSource`, `scopes: readonly string[]`, `redirectUri`, and optional sync-state recording (`recordSyncState` runs only for `'google-health'`, never polluting `sync_state` for `'google-drive'`). Keep `include_granted_scopes` omitted unconditionally. Defer `/auth/google-drive/*` routes and Drive UI to `#22`, and update `#22`'s issue body in Wave 0. |
| CSRF-safe `DISALLOWED_OAUTH_SCOPES` auto-revoke (`Q3`, `G1`) | Do **not** expose an unauthenticated `?reset=1` query parameter on `GET /auth/google/start` (prevents cross-site `<img>`/`<iframe>` CSRF token-revocation DoS). Keep `classifyGoogleHttpError` returning `code: 'auth_revoked'` (preserving `ADR-0002` and `contract-invariants.test.ts`). Add a server helper `isDisallowedOAuthScopesSyncState(row)` checking `row.status === 'needs-reconnect' && row.lastErrorCode === 'auth_revoked' && (row.lastErrorMessage ?? '').includes('DISALLOWED_OAUTH_SCOPES')`. In `GET /auth/google/start`, auto-revoke (`revokeOAuthTokenBestEffort`) and delete the poisoned `google-health` `oauth_tokens` row before redirecting **only** when `isDisallowedOAuthScopesSyncState` is true **and** `Sec-Fetch-Site` is not `'cross-site'` (and `Sec-Fetch-Mode`, if present, is `'navigate'`). |
| Post-reconnect sync state, `returnTo`, `expiringSoon` banner, and toast (`Q3`, `G5`) | (1) `exchangeGoogleAuthCode` records `status: 'syncing'` (matching Fitbod) before background `syncGoogleHealth` starts. (2) Add `buildOAuthStartHref(source, activeNav)` in `apps/web/src/features/sync/oauth-links.ts`: emits `returnTo=/` on default `dashboard` (preserving existing `AppShell.test.tsx` link assertions) and `returnTo=${encodeURIComponent(\`/?nav=${activeNav}\`)}` on non-dashboard views; initialize `activeNav` in `apps/web/src/app/providers.tsx` from allowlisted `?nav=` query param and strip `nav` alongside `oauth`/`status`/`reason`. (3) Extend `ReconnectBanner.tsx` to also render a dismissible warning banner for `expiringSoon` (`<= 24h`) sources using a distinct CTA label (`Reconnect <label>` / `Renew <label>`, not `Expires ≤ 24h`, keeping `SourceStatusPills` link accessible names unique). (4) Extract `useOAuthCallbackFeedback.ts` + `OAuthFeedbackBanner.tsx` under `apps/web/src/features/sync/` (keeping `AppShell.tsx` under ESLint's 500-line `max-lines` limit) to show dismissible feedback for `connected` / syncing / `error` (with safe sanitized reason mapping) and poll `/api/health` boundedly (every 1.5s up to 20s, stopping as soon as the source leaves `'syncing'` or on unmount, invalidating synced queries when it settles). |
| Fitbod token lifecycle, discovery cache, and RFC 9207 `iss` (`Q4`, `G3`, `G4`) | (1) Extract `apps/server/src/fitbod/discovery.ts` (re-exported from `fitbod/oauth.ts`, keeping `fitbod/oauth.ts` well under ESLint's 500-line `max-lines` limit) with `WeakMap<ServerFetch, Map<string, CachedDiscovery>>` in-memory caching (default 1h TTL via injected `now`, invalidated on token/auth error, plus `clearFitbodOAuthMetadataCache` for tests) so production shares global `fetch` while unit tests with distinct `fetchMock` instances stay isolated. (2) In `exchangeFitbodAuthCode`, store `refreshTokenExpiresAt: null` when `payload.refresh_token_expires_in` is omitted (exact parity with `google/oauth.ts`). In `refreshFitbodAccessToken`, when `payload.refresh_token` rotates (`payload.refresh_token && payload.refresh_token !== current.refreshToken`) without returning `refresh_token_expires_in`, reset `refreshTokenExpiresAt` to `null` instead of retaining a stale pre-rotation expiry. (3) In `refreshFitbodAccessToken` / `getValidFitbodAccessToken`, when `current.refreshToken` is present, always attempt a real refresh against Fitbod's token endpoint even if local `refreshTokenExpiresAt` has elapsed; only transition to `needs-reconnect` if Fitbod rejects the refresh (`400 invalid_grant` / `401`) or `refreshToken` is absent. Clear stale `token_expired` error state in `sync_state` when a refresh succeeds. (4) Capture `issuer` and `authorization_response_iss_parameter_supported` from RFC 8414 discovery, store `expectedIssuer` + `requireIssuerParam` on `PendingAuthEntry` (optional fields), and validate callback `iss` fail-closed in `/auth/fitbod/callback` per RFC 9207 §2.4 (rejecting mismatch or missing required `iss` with `status=error&reason=invalid_issuer` without exchanging the code). Keep OAuth sign-in strictly in the web UI (no `wb2 auth` CLI flow). |
| Scope exclusions | No `gh-pages` or `oauth-client.json` changes, no `/auth/google-drive/*` HTTP routes or Export modal UI (owned by `#22`), no SQLite migrations, no `wb2 auth` CLI browser launcher, no `#79` or `#46` work. |

## Grill

**Recorded:** Dec 25, 2026 02:22:38 PM PST

### Design tree

- Google OAuth longevity & `gh-pages` safety (`Q1`, `G6`)
  - Keep `Testing` mode (7-day refresh token, zero infra) as default vs. forcing domain/branding setup (rejected — breaks zero-infra local onboarding).
  - Add optional `In production` (Unverified, `<100` users, CASA-exempt) runbook in `docs/integrations/google-health-api.md`.
  - Leave `gh-pages` and `oauth-client.json` untouched (`Risk: Critical`).
- Multi-token Google boundary (`Q2`, `G2`)
  - Keep `DataSourceId` strictly `'fitbod' | 'google-health'` (**Sync Sources** only) vs. adding `'google-drive'` to `DataSourceId` (rejected — leaks Drive into parallel sync, freshness, and top-bar pills).
  - Widen `db/oauth.ts` keys to `OAuthTokenSource = DataSourceId | 'google-drive'` with zero DB migration (`oauth_tokens` and `oauth_refresh_locks` use `TEXT PRIMARY KEY`).
  - Export separate `GOOGLE_DRIVE_SCOPES` constant and skip `recordSyncState` for non-`'google-health'` token sources; defer `/auth/google-drive/*` routes and Drive UI to `#22`.
- `DISALLOWED_OAUTH_SCOPES` auto-revoke & CSRF defense (`Q3`, `G1`)
  - Auto-revoke only inside `/auth/google/start` when `isDisallowedOAuthScopesSyncState(row)` matches and `Sec-Fetch-Site !== 'cross-site'` (and `Sec-Fetch-Mode`, if present, is `'navigate'`).
  - Do NOT add unauthenticated `?reset=1` (prevents cross-site `<img>`/`<iframe>` revocation DoS).
  - Preserve `code: 'auth_revoked'` classification per `ADR-0002` and `contract-invariants.test.ts`.
- Fitbod refresh lifecycle & premature Day-7 lockout (`Q4`, `G3`)
  - Omit guessed 7-day `refreshTokenExpiresAt` fallback on exchange (`null` when server omits `refresh_token_expires_in`); clear stale expiry when a rotated refresh token returns without `refresh_token_expires_in`.
  - Always attempt a real refresh when `refreshToken` is present; only enter `needs-reconnect` on upstream rejection (`400 invalid_grant` / `401`) or missing `refreshToken`.
  - Clear stale `token_expired` error fields in `sync_state` on successful refresh.
- Fitbod discovery cache & RFC 9207 `iss` validation (`Q4`, `G4`, `G5`)
  - Extract `apps/server/src/fitbod/discovery.ts` (keeps `fitbod/oauth.ts` under ESLint `max-lines: 500`) with `WeakMap<ServerFetch, Map<string, CachedDiscovery>>` cache (1h TTL via injected `now`, error invalidation, `clearFitbodOAuthMetadataCache`).
  - Store optional `expectedIssuer` and `requireIssuerParam` on `PendingAuthEntry`; validate callback `iss` fail-closed per RFC 9207 §2.4 before token exchange (`reason=invalid_issuer`).
- Web reconnect UX, `returnTo`, and modular file sizing (`Q3`, `G5`)
  - Set `google-health` callback state to `'syncing'` before background auto-sync starts.
  - Use `buildOAuthStartHref(source, activeNav)` preserving `returnTo=/` on `dashboard` and allowlisted `?nav=` on other views.
  - Add dismissible `expiringSoon` banner in `ReconnectBanner.tsx` with distinct CTA label (`Reconnect <label>` / `Renew <label>`).
  - Extract `useOAuthCallbackFeedback.ts` + `OAuthFeedbackBanner.tsx` (keeps `AppShell.tsx` under ESLint `max-lines: 500`) with bounded `/api/health` polling (`1.5s` interval, `20s` cap, unmount cleanup, query invalidation on settle).

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Omit `?reset=1`; gate `DISALLOWED_OAUTH_SCOPES` auto-revoke in `GET /auth/google/start` on `isDisallowedOAuthScopesSyncState` + `Sec-Fetch-Site !== 'cross-site'` + `Sec-Fetch-Mode` check; keep `code: 'auth_revoked'` | Decisions / Phase 1A |
| G2 | Critical | Export separate `GOOGLE_DRIVE_SCOPES` constant, omit `include_granted_scopes`, and guard `recordSyncState` strictly to `'google-health'` inside parameterized `google/oauth.ts` | Decisions / Phase 1A |
| G3 | Critical | Store `refreshTokenExpiresAt: null` when omitted, reset on rotation without `refresh_token_expires_in`, always attempt refresh when `refreshToken` exists, and clear stale `token_expired` on refresh success | Decisions / Phase 1B |
| G4 | Critical | Store optional `expectedIssuer` / `requireIssuerParam` on `PendingAuthEntry` and validate RFC 9207 `iss` fail-closed before exchanging Fitbod auth code | Decisions / Phase 1B |
| G5 | Low-risk | Extract `fitbod/discovery.ts` (`WeakMap<ServerFetch, ...>` cache) and `features/sync/{oauth-links.ts,OAuthFeedbackBanner.tsx,useOAuthCallbackFeedback.ts}` to stay under ESLint `max-lines: 500`; preserve `returnTo=/` on `dashboard` and unique `Expires ≤ 24h` accessible label | Decisions / Phase 1B & 2A |
| G6 | Low-risk | Zero DB migration, untouched `gh-pages`/`oauth-client.json`, one-line `OAuthTokenSource` vs. **Sync Source** note in ADR-0002, `#79`/`#46` excluded | Decisions / Phase 2B |

### Remaining (Other → Open Questions)

None (`0` unresolved `Other` recommendations). Halting at the Wave 0 Ask-First Gate (`Risk: High` — OAuth lifecycle and security boundaries) for maintainer approval before `Engineering` edits code.

## Parallel Execution

| Wave | Phases | Parallel? | Agent count | Gate |
|------|--------|-----------|-------------|------|
| **0** | 0 | No (serial) | 1 | Maintainer approves plan (Wave 0 Gate) |
| **1** | 1A, 1B | No (serial — both edit `apps/server/src/routes/auth-sync.ts`) | 1 | After Wave 0; `pnpm verify` green |
| **2** | 2A, 2B | **Yes** (disjoint `apps/web/` vs. `docs/`) | 2 | After Wave 1; `pnpm verify` + `pnpm validate:repo` green |

## Wave 0: Triage, Spec Sync & Plan Approval <!-- serial -->

**Triggered by:** User request (`/coordinator Start the next issue you recommend us working on for this project.`) — Dec 25, 2026 02:22:38 PM PST

### Phase 0: Triage, Scope Lock, `#22` Spec Sync & Wave 0 Gate

Status: In Progress <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Planner`) — Dec 25, 2026 02:22:38 PM PST

- [x] Verify `#47` against `main` (`a40dcb2`) and lock `Q1`–`Q4` decisions with maintainer.
- [x] Create branch `feature/oauth-reauth-friction-strategy` off `main` (`a40dcb2`).
- [x] Author `plans/oauth-reauth-friction-strategy.md` with same-turn `## Grill` pass (`G1`–`G6` locked; `0` blocking Open Questions) and register in `plans/README.md`.
- [x] Triage and claim Issue `#47` (`@me`, `ready-for-agent`, `work-started`, remove `needs-triage`, post AI-disclaimer `## Agent Brief` + Wave 0 kickoff comment).
- [x] Sync Issue `#22` body to remove superseded bundled-scope references in favor of the separate `google-drive` OAuth flow (`ADR-0002`, `#47`).
- [ ] Obtain maintainer Wave 0 approval to proceed to `Engineering` (`High`-risk Ask-First Gate for OAuth).

#### Verification Plan

- `node scripts/validate-repo.mjs` exits `0` (`Plan Indexes` and `Hooks & Glossary _Avoid_ Scan` passing).
- `git diff --name-only main` shows only `plans/oauth-reauth-friction-strategy.md` and `plans/README.md` on `feature/oauth-reauth-friction-strategy`.
- `gh issue view 47 --repo GCherry/win-by-two --json assignees,labels,comments` confirms `@me`, `ready-for-agent`, `work-started` (no `needs-triage`), and kickoff comment beginning with `> *This was generated by AI during triage.*`.
- `gh issue view 22 --repo GCherry/win-by-two --json body,comments` confirms bundled-scope references are replaced with the separate `google-drive` OAuth flow.

#### Phase Summary

_(complete once maintainer approves Wave 0 Gate)_

## Wave 1: Server Multi-Token Boundary, Auto-Revoke & Fitbod Hardening <!-- serial -->

**Triggered by:** Pending Wave 0 approval

### Phase 1A: Multi-Token `OAuthTokenSource`, Parameterized Google OAuth & CSRF-Safe Auto-Revoke

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Pending Wave 0 approval

- [ ] Add `export type OAuthTokenSource = DataSourceId | 'google-drive';` in `packages/core/src/types/core.ts` (keep `DataSourceId` strictly `'fitbod' | 'google-health'`).
- [ ] Widen `apps/server/src/db/oauth.ts` (`OAuthRefreshLockTimeoutError`, `OAuthTokenRecord`, `UpsertOAuthTokenInput`, `refreshQueuesByDb`, `getOAuthToken`, `upsertOAuthToken`, `deleteOAuthToken`, `withTokenRefreshLock`, helpers) from `DataSourceId` to `OAuthTokenSource` with zero SQLite migration.
- [ ] Export `GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const` in `apps/server/src/google/config.ts` (strictly isolated from `GOOGLE_HEALTH_SCOPES`).
- [ ] Parameterize `apps/server/src/google/oauth.ts` (`buildGoogleAuthUrl`, `exchangeGoogleAuthCode`, `getValidGoogleAccessToken`, `disconnectGoogleToken`, preserving `disconnectGoogleHealth` wrapper) by `source: OAuthTokenSource`, `scopes: readonly string[]`, and `redirectUri`; omit `include_granted_scopes` unconditionally; guard `recordSyncState` strictly to `source === 'google-health'`; set `google-health` `status: 'syncing'` in `exchangeGoogleAuthCode` before background auto-sync starts.
- [ ] Add `isDisallowedOAuthScopesSyncState(row)` helper (checks `status === 'needs-reconnect' && lastErrorCode === 'auth_revoked' && (lastErrorMessage ?? '').includes('DISALLOWED_OAUTH_SCOPES')`).
- [ ] Update `GET /auth/google/start` in `apps/server/src/routes/auth-sync.ts` (no `?reset=1` param) to best-effort revoke (`revokeOAuthTokenBestEffort`) and delete the poisoned `google-health` token before redirecting only when `isDisallowedOAuthScopesSyncState` is true, `Sec-Fetch-Site !== 'cross-site'`, and `Sec-Fetch-Mode` (if present) is `'navigate'`.
- [ ] Add unit/integration tests in `apps/server/src/__tests__/db.test.ts` and `apps/server/src/__tests__/google-oauth.test.ts` covering `'google-drive'` token storage & lock isolation (no `sync_state` pollution), `google-health` `'syncing'` post-callback state, `DISALLOWED_OAUTH_SCOPES` auto-revoke happy path, cross-site `Sec-Fetch-Site: cross-site` refusal, non-navigate `Sec-Fetch-Mode` refusal, and unchanged `401 invalid_grant` behavior (no auto-revoke).

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/db.test.ts src/__tests__/google-oauth.test.ts src/__tests__/google-sync.test.ts src/__tests__/contract-invariants.test.ts` exits `0`.
- `pnpm --filter @wb2/server exec eslint src/db/oauth.ts src/google/config.ts src/google/oauth.ts src/routes/auth-sync.ts` exits `0` with `0` warnings.

#### Phase Summary

_(write when phase completes)_

### Phase 1B: Fitbod Discovery Cache, Refresh Lifecycle & RFC 9207 `iss` Validation

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Pending Phase 1A completion

- [ ] Add optional `expectedIssuer?: string` and `requireIssuerParam?: boolean` fields to `PendingAuthEntry` in `apps/server/src/shared/oauth-common.ts`.
- [ ] Extract `apps/server/src/fitbod/discovery.ts` (re-exported from `apps/server/src/fitbod/oauth.ts`) capturing `issuer` and `authorization_response_iss_parameter_supported` from RFC 8414 metadata, with `WeakMap<ServerFetch, Map<string, CachedDiscovery>>` cache (1h TTL via injected `now`), error invalidation (`invalidateFitbodOAuthMetadataCache`), and `clearFitbodOAuthMetadataCache` for tests.
- [ ] Update `apps/server/src/fitbod/oauth.ts`:
  - `buildFitbodAuthUrl` persists `expectedIssuer` and `requireIssuerParam` in `PendingAuthEntry`.
  - `exchangeFitbodAuthCode` stores `refreshTokenExpiresAt: null` when `payload.refresh_token_expires_in` is omitted (parity with `google/oauth.ts`).
  - `refreshFitbodAccessToken` resets `refreshTokenExpiresAt` to `null` when `payload.refresh_token` rotates without returning `refresh_token_expires_in`, invalidates the discovery cache on auth/token errors, and clears stale `token_expired` error state in `sync_state` on refresh success.
  - `refreshFitbodAccessToken` and `getValidFitbodAccessToken` always attempt a real refresh when `current.refreshToken` is present even if local `refreshTokenExpiresAt` has elapsed; enter `needs-reconnect` only on upstream rejection (`400 invalid_grant` / `401`) or missing `refreshToken`.
- [ ] Validate RFC 9207 §2.4 `iss` fail-closed in `/auth/fitbod/callback` (`apps/server/src/routes/auth-sync.ts`) before calling `exchangeFitbodAuthCode`, redirecting with `status=error&reason=invalid_issuer` on mismatch or missing required `iss`.
- [ ] Add unit/integration tests in `apps/server/src/__tests__/fitbod-oauth.test.ts` and `apps/server/src/__tests__/oauth-parity.test.ts` covering discovery cache hit/TTL expiry/invalidation, distinct `fetchMock` isolation, omitted `refresh_token_expires_in` → `null`, rotation clearing stale expiry, refresh attempt past local `refreshTokenExpiresAt` (succeeds when upstream accepts; enters `needs-reconnect` on `400 invalid_grant`), clearing stale `token_expired` error state, and RFC 9207 `iss` match/mismatch/missing-required cases.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/fitbod-oauth.test.ts src/__tests__/oauth-parity.test.ts src/__tests__/oauth-refresh-lock.test.ts` exits `0`.
- `wc -l apps/server/src/fitbod/oauth.ts apps/server/src/fitbod/discovery.ts apps/server/src/routes/auth-sync.ts` shows each file below `500` lines; ESLint exits `0` with `0` warnings.

#### Phase Summary

_(write when phase completes)_

## Wave 2: Reconnect UX & Documentation Runbook <!-- parallel: up to 2 tracks -->

**Triggered by:** Pending Wave 1 completion

### Phase 2A: Web Reconnect UX, `returnTo` Preservation, `expiringSoon` Banner & Post-Reconnect Feedback

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Pending Wave 1 completion

- [ ] Add `apps/web/src/features/sync/oauth-links.ts` exporting `buildOAuthStartHref(source, activeNav)` (`returnTo=/` on default `dashboard`; `returnTo=${encodeURIComponent(\`/?nav=${activeNav}\`)}` on non-dashboard views) and allowlist helper for `?nav=` query values matching `NavDestination`.
- [ ] Initialize `activeNav` in `apps/web/src/app/providers.tsx` from the allowlisted `?nav=` query parameter.
- [ ] Update `SourceStatusPills.tsx`, `ReconnectBanner.tsx`, and `DataSourcesPanel.tsx` to use `buildOAuthStartHref(source, activeNav)`.
- [ ] Extend `ReconnectBanner.tsx` to render a dismissible non-blocking warning banner for `expiringSoon` (`<= 24h`) sources using a distinct CTA label (`Reconnect <label>` / `Renew <label>`, preserving `SourceStatusPills`'s unique `Expires ≤ 24h` accessible name).
- [ ] Extract `apps/web/src/features/sync/useOAuthCallbackFeedback.ts` and `apps/web/src/features/sync/OAuthFeedbackBanner.tsx`, wire them into `apps/web/src/app/AppShell.tsx` (stripping `oauth`, `status`, `reason`, and `nav` from the URL):
  - Show dismissible feedback for `connected` / syncing / `error` (sanitized reason mapping, never echoing raw untrusted query strings).
  - Poll `/api/health` boundedly (every `1500ms`, max `20_000ms`), stopping immediately when the source leaves `'syncing'` or on unmount, and invalidating synced TanStack Query keys when sync settles.
- [ ] Add tests in `apps/web/src/__tests__/AppShell.test.tsx` and `apps/web/src/__tests__/SettingsView.test.tsx` covering `returnTo` on `dashboard` vs. `settings`/`workouts-biometrics`, `?nav=` restoration, dismissible `expiringSoon` banner (distinct accessible CTA label), callback feedback states (`connected`, `syncing`, `error`/`invalid_state`/`invalid_issuer`), bounded polling stop + cleanup, and full `AppShell` navigation usability.

#### Verification Plan

- `pnpm --filter @wb2/web exec vitest run src/__tests__/AppShell.test.tsx src/__tests__/SettingsView.test.tsx` exits `0`.
- `pnpm verify` exits `0` (lint with `0` warnings, typecheck, build, all unit/integration tests, and `pnpm validate:repo`).
- `wc -l apps/web/src/app/AppShell.tsx` stays below `500` lines.

#### Phase Summary

_(write when phase completes)_

### Phase 2B: OAuth Production Runbook, Integration Docs & ADR-0002 Clarification

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Pending Wave 1 completion

- [ ] Update `docs/integrations/google-health-api.md` with a concise step-by-step optional runbook for switching a single-user personal Google Cloud OAuth app from `Testing` (7-day refresh token, zero-infra default) to `In production` (Unverified, `<100` users, CASA-exempt), plus the new `GOOGLE_DRIVE_SCOPES` / `OAuthTokenSource` separation note and CSRF-safe `DISALLOWED_OAUTH_SCOPES` auto-revoke behavior.
- [ ] Update `docs/integrations/fitbod-mcp.md` to document the `WeakMap<ServerFetch, ...>` discovery cache (`fitbod/discovery.ts`), real-refresh-first behavior when `refresh_token_expires_in` is omitted or rotated, and RFC 9207 `iss` validation.
- [ ] Add a one-line clarification to `docs/adr/0002-google-health-v4-strict-scope-separation.md` noting that `google-drive` lives under `OAuthTokenSource` rather than **Sync Source** (`DataSourceId`).

#### Verification Plan

- `node scripts/validate-repo.mjs` exits `0` (relative links, plan indexes, and glossary `_Avoid_` scan all pass).
- Verify `git diff` touches zero files on `gh-pages` and leaves `oauth-client.json` untouched.

#### Phase Summary

_(write when phase completes)_

## Final Recap

_(write when all phases complete)_

## Deployment Plan

_(write when all phases complete)_
