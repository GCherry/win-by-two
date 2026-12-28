# Unify OAuth Token Lifecycle & Callback State Machine

**Origin:** Dec 28, 2026 — Issue [#98](https://github.com/GCherry/win-by-two/issues/98) (`enhancement`, `priority: soon`), triaged and pre-approved at Wave 0 via maintainer answers `A1`–`A3`.

Consolidate OAuth token acquisition, serialized refresh locking, callback state consumption, best-effort revocation, expiry status projection, and base provider error mapping into deep shared modules under `apps/server/src/shared/` (`oauth-errors.ts`, `oauth-lifecycle.ts`, `oauth-callback.ts`), leaving Fitbod (**CIMD**, discovery, RFC 9207 `iss`), Google Health (403 `DISALLOWED_OAUTH_SCOPES`, **Sync Source** `sync_state` hooks), and Google Drive (export-only token isolated from `sync_state`) behind thin protocol adapters.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read [`AGENTS.md`](../../AGENTS.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), and [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md) before building or testing.

**Branch:** `refactor/unify-oauth-lifecycle` off `main` (`781504c`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`docs/adr/0002-google-health-v4-strict-scope-separation.md`](../../docs/adr/0002-google-health-v4-strict-scope-separation.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md), [`docs/integrations/fitbod-mcp.md`](../../docs/integrations/fitbod-mcp.md), [`docs/integrations/google-health-api.md`](../../docs/integrations/google-health-api.md).

**Related skills:** `tdd`, `code-review`, `real-work`.

## Open Questions

_(None — all design decisions are locked below or verified against repository facts.)_

### Resolved

| # | Question | Resolution |
|---|---|---|
| Q1 (`A1`) | How should local `isRefreshTokenExpired` short-circuiting behave across Fitbod, Google Health, and Google Drive given PR #93's real-refresh-first Fitbod rule? | Resolved Dec 28, 2026 06:32:14 AM PST (maintainer confirmed) — Keep PR #93 real-refresh-first for Fitbod (`shortCircuitOnExpiredRefreshToken: false`); keep fail-fast `isRefreshTokenExpired` on Google Health and Google Drive (`shortCircuitOnExpiredRefreshToken: true`) **only when a refresh is needed** (after the pre-lock access-token freshness fast-path). |
| Q2 (`A2`) | Should `fitbod/` and `google/` remain strictly isolated from cross-importing each other? | Resolved Dec 28, 2026 06:32:14 AM PST (maintainer confirmed) — Keep `fitbod/` <-> `google/` strictly isolated via `apps/server/src/shared/`, preserving `eslint.config.mjs`, `tooling-boundaries.test.ts`, and `oauth-parity.test.ts` unchanged. |
| Q3 (`A3`) | How should Wave 0 planning and the `main` merge gate proceed? | Resolved Dec 28, 2026 06:32:14 AM PST (maintainer confirmed) — Treat `A1`–`A3` as Wave 0 plan approval and per-PR squash-merge authorization; run the full Coordinator pipeline (`Planner` → `Engineering` → `Reviewer` [`L2`] → `Planner` `Acceptance Check` [`T4`] → `Release`), address any PR comments/CI, and squash-merge to `main` once green. |
| G1 | How should `ProviderSyncError` avoid triple error translation between `GoogleSyncError` and `GoogleDriveExportError`? | Resolved Dec 28, 2026 06:36:27 AM PST — **Critical**: introduce `ProviderSyncError<TCode extends string = SyncErrorCode>` in `apps/server/src/shared/oauth-errors.ts`; have `FitbodSyncError`, `GoogleSyncError`, and `GoogleDriveExportError` extend it directly, delete `mapGoogleSyncErrorToDriveError`, and pass `GOOGLE_DRIVE_EXPORT_OAUTH_ERRORS` into `createGoogleDriveOAuthAdapter` so Google Drive throws `GoogleDriveExportError` directly. |
| G2 | How should Google Health and Google Drive eliminate scattered `if (source === 'google-health')` conditionals? | Resolved Dec 28, 2026 06:36:27 AM PST — **Critical**: make `syncStateSource: DataSourceId | null` a declarative adapter property (`'google-health'` vs. `null`) in `shared/oauth-lifecycle.ts` and `shared/oauth-callback.ts` (using a `GOOGLE_CALLBACK_TARGETS` map in `routes/oauth-callback.ts`), deleting `recordGoogleSyncStateIfApplicable` and all `=== 'google-health'` branches in `google/oauth.ts` and `routes/oauth-callback.ts`. |
| G3 | How should `oauth_tokens` expiry projection stay identical across `db/settings.ts` and `export/google-drive.ts`? | Resolved Dec 28, 2026 06:36:27 AM PST — **Low-risk**: export `projectOAuthTokenExpiry(token, nowMs)` from `apps/server/src/shared/oauth-lifecycle.ts` (backed by `isRefreshTokenExpired` / `isRefreshTokenExpiringSoon` in `@wb2/core/domain`) and reuse it in both `getSyncSourceStatuses` and `getGoogleDriveExportStatus`. |
| G4 | How should Fitbod RFC 9207 `iss` checks and single-use `state` consumption stay fail-closed inside the shared callback state machine? | Resolved Dec 28, 2026 06:36:27 AM PST — **Critical**: `executeOAuthCallback` consumes single-use `PendingOAuthStateStore.consume` before mutating `sync_state` on `error=` or exchanging codes, runs optional `target.validatePending` (invoking `validateFitbodCallbackIssuer` for duplicate/missing-required/mismatched `iss`), and sanitizes every redirect target with `sanitizeReturnPath`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| `isRefreshTokenExpired` policy (`Q1`) | Fitbod sets `shortCircuitOnExpiredRefreshToken: false` (real-refresh-first per PR #93); Google Health and Google Drive set `shortCircuitOnExpiredRefreshToken: true`, evaluated inside the refresh lock **after** the pre-lock access-token freshness fast-path. |
| Module boundary (`Q2`) | Shared lifecycle, error base class, and callback state machine live in `apps/server/src/shared/`. Zero `fitbod/` <-> `google/` cross-imports; `eslint.config.mjs` and boundary tests remain unchanged. |
| Execution & merge authorization (`Q3`) | Pre-approved end-to-end Coordinator flow with per-PR squash-merge authorization once `Reviewer` (`L2`), `Acceptance Check` (`T4`), PR comments, and all CI checks pass (`--delete-branch --match-head-commit`). |
| Shared error base (`G1`) | `apps/server/src/shared/oauth-errors.ts` exports `ProviderSyncError`, shared messages, and option helpers. `FitbodSyncError`, `GoogleSyncError`, and `GoogleDriveExportError` extend `ProviderSyncError`. `mapGoogleSyncErrorToDriveError` is removed. |
| Shared OAuth lifecycle (`G2`, `G3`) | `apps/server/src/shared/oauth-lifecycle.ts` owns `projectOAuthTokenExpiry`, `isAccessTokenFresh`, `buildOAuthAuthUrl`, `exchangeOAuthAuthCode`, `refreshOAuthAccessToken`, `getValidOAuthAccessToken`, and `disconnectOAuthToken` behind `OAuthProviderAdapter<TError>`. Adds Google pre-lock freshness fast-path, `staleAccessToken` dedup, missing `access_token` validation on refresh, and transactional stale `token_expired` recovery. |
| Shared callback state machine (`G4`) | `apps/server/src/shared/oauth-callback.ts` owns `buildWebRedirectUrl` (using `sanitizeReturnPath`) and `executeOAuthCallback`. `apps/server/src/routes/oauth-callback.ts` replaces `apps/server/src/routes/google-callback.ts` and handles both Fitbod and Google callbacks via declarative target maps. |
| Out of scope | Zero changes to `gh-pages` or `oauth-client.json` (**CIMD**), zero SQLite schema or Drizzle migrations, zero `pnpm-lock.yaml` edits, zero `eslint.config.mjs` changes, zero `#96` hardening/UI items, and zero `wb2` CLI changes. |

## Grill

**Recorded:** Dec 28, 2026 06:36:27 AM PST

### Design tree

```text
Issue #98 (unify OAuth token lifecycle & callback state machine)
├── Refresh-token expiry policy (Q1 / A1)
│   ├── Fitbod: shortCircuitOnExpiredRefreshToken = false (PR #93 real-refresh-first)
│   └── Google Health & Drive: shortCircuitOnExpiredRefreshToken = true (post-fast-path only)
├── Module isolation boundary (Q2 / A2)
│   └── Shared modules in apps/server/src/shared/; zero fitbod/ <-> google/ cross-imports
├── Shared modules
│   ├── shared/oauth-errors.ts (ProviderSyncError + shared message/option helpers)
│   ├── shared/oauth-lifecycle.ts (OAuthProviderAdapter, pre-lock fast-path, staleAccessToken dedup, tx recovery, expiry projection)
│   └── shared/oauth-callback.ts (buildWebRedirectUrl + single-use state-first executeOAuthCallback)
├── Provider adapters & route callers
│   ├── fitbod/{errors,oauth}.ts (CIMD + discovery cache invalidation + RFC 9207 validateFitbodCallbackIssuer)
│   ├── google/{errors,oauth}.ts (isGoogleInvalidGrantBody, 403 DISALLOWED_OAUTH_SCOPES, Health vs Drive adapters, zero === 'google-health' branches)
│   ├── export/google-drive.ts (GoogleDriveExportError direct mapping, zero mapGoogleSyncErrorToDriveError, projectOAuthTokenExpiry)
│   ├── db/settings.ts (projectOAuthTokenExpiry)
│   ├── routes/oauth-callback.ts (replaces routes/google-callback.ts) + auth-sync.ts + export.ts + context.ts
│   └── docs/integrations/{fitbod-mcp,google-health-api}.md (updated module links)
└── Regression & structural guards
    └── apps/server/src/__tests__/oauth-lifecycle.test.ts (behavioral + static invariants, pinned clocks, low-entropy synthetic tokens)
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Base `ProviderSyncError` in `shared/oauth-errors.ts`; direct `GoogleDriveExportError` adapter factory; remove `mapGoogleSyncErrorToDriveError` (`ADR-0002`, `CODING_STANDARDS.md` Section 2) | Decisions / Phase 2 |
| G2 | Critical | Declarative `syncStateSource: DataSourceId \| null` on adapters and callback targets; remove `recordGoogleSyncStateIfApplicable` and all `=== 'google-health'` branching in `google/oauth.ts` and `routes/oauth-callback.ts` | Decisions / Phase 1 & 2 |
| G3 | Low-risk | Share `projectOAuthTokenExpiry` across `db/settings.ts` and `export/google-drive.ts` | Decisions / Phase 2 |
| G4 | Critical | Consume single-use `PendingOAuthStateStore.consume` before side effects, validate Fitbod RFC 9207 `iss` fail-closed before exchange, and enforce `sanitizeReturnPath` in `buildWebRedirectUrl` (`ADR-0005`) | Decisions / Phase 1 & 2 |

### Remaining (Other → Open Questions)

_(None — zero `Other` recommendations or blocking Open Questions remain; maintainer approved `A1`–`A3`.)_

## Wave 0: Triage & Plan <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 28, 2026 06:36:27 AM PST

### Phase 0: Issue Triage, Claim & Grilled Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 28, 2026 06:36:27 AM PST

- [x] Sync `main` (`781504c`), create branch `refactor/unify-oauth-lifecycle`, and run `pnpm install --frozen-lockfile`
- [x] Update Issue `#98` labels (`ready-for-agent`, `work-started`; remove `needs-triage`) and assign `@me`
- [x] Post AI-disclaimed `## Agent Brief` and kickoff comment on Issue `#98`
- [x] Author and same-turn grill `plans/unify-oauth-lifecycle.md` and register it in `plans/README.md`

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` exits `0`.
  - **Result (`exit 0`):** `[PASS] Role 'planner' write-scope check passed.`

#### Phase Summary

Issue `#98` triaged and claimed (`@me`, `ready-for-agent`, `work-started`, `enhancement`, `priority: soon`), AI-disclaimed Agent Brief and kickoff comments posted, and `plans/unify-oauth-lifecycle.md` authored and grilled with `0` blocking Open Questions after maintainer approval (`A1`–`A3`).

## Wave 1: Tests, Unified OAuth Lifecycle & Verification <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 06:36:27 AM PST

### Phase 1: Failing-Before Regression & Structural Guard Tests (Red)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 06:37:36 AM PST

- [x] Add `apps/server/src/__tests__/oauth-lifecycle.test.ts` covering Google pre-lock fast-path, `staleAccessToken` dedup, transactional stale `token_expired` recovery, `isRefreshTokenExpired` gating (`A1`), missing `access_token` on refresh, direct `GoogleDriveExportError` throwing without `GoogleSyncError` wrapping, `projectOAuthTokenExpiry` parity, `executeOAuthCallback` single-use state + ADR-0002 + RFC 9207 `iss` invariants, and static structural checks (pinned clocks, low-entropy synthetic tokens)
- [x] Run targeted server tests and confirm expected failing-before Red phase prior to production edits

#### Verification Plan

- `pnpm --filter @wb2/server test -- src/__tests__/oauth-lifecycle.test.ts` exits `1` on the expected pre-refactor gaps before editing production code.
  - **Result (`exit 1`, task-149):** `1 failed | 33 passed | 2 skipped (36)` test files, `6 failed | 228 passed | 2 skipped (236)` tests. Expected failures: (1) Google pre-lock fast-path, (2) Google transactional stale `token_expired` recovery, (3) Google `isRefreshTokenExpired` post-fast-path gating, (4) Google refresh HTTP 200 missing `access_token`, (5) `GoogleDriveExportError` direct throw without `GoogleSyncError` wrapping, (6) static structural invariants (`mapGoogleSyncErrorToDriveError`, `recordGoogleSyncStateIfApplicable`, `routes/google-callback.ts` removal, and `=== 'google-health'` branching).

#### Phase Summary

Added `apps/server/src/__tests__/oauth-lifecycle.test.ts` using pinned clocks and low-entropy synthetic fixture tokens. Confirmed 6 expected failing-before tests prior to editing production code.

### Phase 2: Shared OAuth Engine, Provider Adapters, Callback State Machine & Doc Sync (Green + Refactor)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 06:38:25 AM PST

- [x] Create `apps/server/src/shared/oauth-errors.ts` (`ProviderSyncError` and shared error constants/option helpers)
- [x] Create `apps/server/src/shared/oauth-lifecycle.ts` (`OAuthProviderAdapter`, `projectOAuthTokenExpiry`, `isAccessTokenFresh`, `buildOAuthAuthUrl`, `exchangeOAuthAuthCode`, `refreshOAuthAccessToken`, `getValidOAuthAccessToken`, `disconnectOAuthToken`)
- [x] Create `apps/server/src/shared/oauth-callback.ts` (`buildWebRedirectUrl` with `sanitizeReturnPath` and `executeOAuthCallback`)
- [x] Refactor `apps/server/src/fitbod/{errors,oauth}.ts` (`FitbodSyncError`, `createFitbodOAuthAdapter`, `validateFitbodCallbackIssuer`)
- [x] Refactor `apps/server/src/google/{errors,oauth}.ts` (`GoogleSyncError`, `isGoogleInvalidGrantBody`, `createGoogleHealthOAuthAdapter`, `createGoogleDriveOAuthAdapter`, delete `recordGoogleSyncStateIfApplicable` and conditional `=== 'google-health'` branching)
- [x] Refactor `apps/server/src/export/google-drive.ts` (`GoogleDriveExportError` direct adapter factory, delete `mapGoogleSyncErrorToDriveError`, reuse `projectOAuthTokenExpiry`) and `apps/server/src/db/settings.ts` (reuse `projectOAuthTokenExpiry`)
- [x] Add `apps/server/src/routes/oauth-callback.ts`, remove `apps/server/src/routes/google-callback.ts`, and wire `routes/{auth-sync,export,context}.ts`
- [x] Update `docs/integrations/fitbod-mcp.md` and `docs/integrations/google-health-api.md` module links

#### Verification Plan

- All tests in `apps/server/src/__tests__/oauth-lifecycle.test.ts` and existing OAuth/security/export/contract test suites pass with zero regressions.
  - **Result (`exit 0`, task-190):** `oauth-lifecycle.test.ts` and all 34 server test files passed (`234 passed | 2 skipped`). Note: Strengthened the `staleAccessToken` test to assert both rotated (`0` HTTP calls) and matching (`1` HTTP call) paths without type casts, and narrowed the static `google/oauth.ts` check to forbid conditional `if (...) === 'google-health'` and ternary branching while allowing the `.find((s) => s.source === 'google-health')` lookup inside `disconnectGoogleHealth`.

#### Phase Summary

Implemented `shared/oauth-errors.ts`, `shared/oauth-lifecycle.ts`, and `shared/oauth-callback.ts`; migrated Fitbod, Google Health, Google Drive, `db/settings.ts`, and callback route handlers onto declarative adapter/target maps; removed `mapGoogleSyncErrorToDriveError`, `recordGoogleSyncStateIfApplicable`, and `routes/google-callback.ts`; and updated integration docs links.

### Phase 3: Full Verification, Self-Review & Plan Write-Back

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 28, 2026 06:41:46 AM PST

- [x] Run `pnpm verify && pnpm exec eslint . --max-warnings 0` (exit `0`, `0` errors, `0` warnings)
- [x] Run `guard.py --check-probes` and `guard.py --role engineering --base main` (exit `0`)
- [x] Verify `git diff --stat main` touches zero forbidden surfaces (`gh-pages`, `oauth-client.json`, `pnpm-lock.yaml`, `apps/server/drizzle/`, `apps/server/src/db/schema.ts`, `eslint.config.mjs`)
- [x] Complete self-review of `git diff main`, record exact Verification Evidence, fill `## Final Recap` and `## Deployment Plan`, commit cleanly, and sync Issue `#98` checkboxes

#### Verification Plan

- `pnpm verify && pnpm exec eslint . --max-warnings 0` exits `0`.
  - **Result (`pnpm verify`, `exit 0`, `task-190`):**
    - `eslint .`: `0` errors, `0` warnings
    - `pnpm -r typecheck` & `pnpm build`: all 3 workspace packages clean
    - `packages/core`: `4 passed (4)` test files, `41 passed (41)` tests
    - `apps/server`: `34 passed | 2 skipped (36)` test files, `234 passed | 2 skipped (236)` tests (opt-in `fitbod.live.test.ts` and `google.live.test.ts` skipped)
    - `apps/web`: `6 passed (6)` test files, `46 passed (46)` tests
    - `pnpm validate:repo`: `9/9` `[PASS]` (`30` archived plans checked, `53` Markdown files / `0` broken relative links, `18` glossary `_Avoid_` terms checked)
    - Explicitly skipped locally: opt-in `*.live.test.ts` smoke tests and Playwright `pnpm test:e2e` (covered by PR CI).
  - **Result (`pnpm exec eslint . --max-warnings 0`, `exit 0`, standalone run after `2376c97`):** `ESLINT_MAX_WARNINGS_0_EXIT=0` (`0` errors, `0` warnings; `eslint` emits no stdout when clean).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two --base main` exits `0`.
  - **Result (`exit 0`):** `[PASS] Zero [DEBUG-...] probes detected.`
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main` exits `0`.
  - **Result (`exit 0`):** `[PASS] Role 'engineering' write-scope check passed.`
  - *(Note: Wave 0 `guard.py --role planner --base main` exited `0` prior to Wave 1 with no persisted log file; `git show --stat 67d8d22` confirms Wave 0 modified only `plans/README.md` and `plans/unify-oauth-lifecycle.md`.)*

#### Phase Summary

All verification gates passed with `0` errors and `0` warnings. Diff touches zero forbidden surfaces (`gh-pages`, `oauth-client.json`, `pnpm-lock.yaml`, migrations, `schema.ts`, `eslint.config.mjs`). Ready for independent read-only `Reviewer` (`L2`) and `Planner` `Acceptance Check` (`T4`).

## Final Recap

Unified OAuth token acquisition, serialized refresh locking, callback state consumption, best-effort revocation, refresh-token expiry projection, and base provider error mapping behind three shared modules under `apps/server/src/shared/` (`oauth-errors.ts`, `oauth-lifecycle.ts`, `oauth-callback.ts`), migrating Fitbod, Google Health, Google Drive, `db/settings.ts`, and `routes/oauth-callback.ts` (replacing `routes/google-callback.ts`). Preserved PR #93 real-refresh-first on Fitbod and post-fast-path `isRefreshTokenExpired` gating on Google (`A1`), maintained strict `fitbod/` <-> `google/` isolation (`A2`), and eliminated `mapGoogleSyncErrorToDriveError`, `recordGoogleSyncStateIfApplicable`, and scattered `=== 'google-health'` branching.

## Deployment Plan

**Two-way door (local server refactor):** Zero SQLite migrations, zero `gh-pages`/`oauth-client.json` changes, zero `pnpm-lock.yaml` edits, and zero wire-contract changes. Reverting the squash-merge PR cleanly restores the prior per-provider OAuth implementations. Archive this plan to `plans/archive/unify-oauth-lifecycle.md` during `Release` (`pre-merge`) after `Reviewer` (`L2`) and `Acceptance Check` (`T4`) pass.
