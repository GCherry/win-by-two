# Server OAuth/Env/Sync Parity, POSIX DB Hardening & Centralized 415 Guard

**Origin:** Dec 21, 2026 — [Issue #59](https://github.com/GCherry/win-by-two/issues/59)

Eliminate cross-module imports from `fitbod/` into `google/` by extracting shared server plumbing into `apps/server/src/shared/`, fix Fitbod and Google OAuth/sync parity and endpoint-safety bugs, harden POSIX SQLite token-file permissions, enforce strict `415 Content-Type: application/json` across all mutating HTTP routes, and align `docs/integrations/fitbod-mcp.md`.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md` before building or testing.

**Branch:** `fix/server-oauth-parity-and-415` off `main` (`bf32b2b`).

**Domain docs:** none yet (`GLOSSARY.md` and `docs/adr/` do not exist in this repo).

**Related skills:** `tdd`, `code-review`, `show-me`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| G1 | Resolved Dec 21, 2026 07:05:35 PM PST — Strict media-type parsing (`split(';', 1)[0].trim().toLowerCase() === 'application/json'`) rejects spoofed headers like `text/plain; x=application/json`. |
| G2 | Resolved Dec 21, 2026 07:05:35 PM PST — Pre-create missing DB file with mode `0o600`, tighten `-wal`/`-shm` sidecars to `0o600`, and never `chmodSync` `os.tmpdir()`. |
| G3 | Resolved Dec 21, 2026 07:05:35 PM PST — Clone-check non-empty body when `Content-Type` is omitted on mutating requests while allowing genuinely bodyless calls without `Content-Type`. |
| G4 | Resolved Dec 21, 2026 07:05:35 PM PST — Migrate `cli.ts`, `sync/orchestrator.ts`, and `app.ts` shared imports to `shared/` alongside `fitbod/` and `google/`. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Shared module layout | Create `apps/server/src/shared/{env,oauth-common,sync-state,http-errors,sleep}.ts` for `.env`/port/web-URL loading, OAuth PKCE/state/endpoint-safety/revocation helpers, unified `recordSyncState` + `createDbSingleFlight`, `mapSyncErrorCodeToHttpStatus`/`isJsonContentType`/`readOptionalJsonObject`, and `defaultSleep`. |
| Strict `Content-Type` guard | Parse media type strictly (`split(';', 1)[0].trim().toLowerCase() === 'application/json'`). Enforce `415` centrally in `app.use('*', ...)` for all mutating routes whenever a non-JSON `Content-Type` is supplied or a non-empty body omits `Content-Type`, while permitting bodyless requests without `Content-Type`. Refactor `PUT /api/settings` to use `readOptionalJsonObject`. |
| Fitbod `.env` & `PORT` | Add optional `repoRoot?: string` to `LoadFitbodConfigOptions` and resolve `.env` + `PORT` + `WB2_WEB_URL` via `shared/env.ts` (explicit env overrides `.env`). |
| Fitbod discovered revocation | `disconnectFitbod` calls explicit `config.revocationUri` if present, otherwise runs `discoverFitbodOAuthMetadata(config, deps)` best-effort and invokes `revocationEndpoint` via `revokeOAuthTokenBestEffort`. Local disconnect always deletes the token, marks `disconnected`, and preserves cached workouts. |
| Single-flight sync lock | Use `createDbSingleFlight<SyncRunResult>()` (`WeakMap<Wb2Database, Promise<SyncRunResult>>`) in both `syncFitbod` and `syncGoogleHealth`, releasing in `.finally()` on both success and failure. |
| Google `explicitConfig` safety | Remove dead `auth_uri`/`token_uri` fields from `GoogleClientSecretFile`, add optional `allowInsecureLocalEndpoints?: boolean` to `GoogleOAuthConfig`, and validate `explicitConfig.authUri`/`tokenUri`/`revokeUri` via `assertSafeOAuthEndpoint`. |
| POSIX SQLite permissions | On non-Windows platforms, create DB parent dir with `0o700` (skip `chmod` if parent resolves to `os.tmpdir()`), atomically pre-create missing DB file with `0o600`, and tighten `dbPath`, `-wal`, and `-shm` to `0o600` after WAL/migrate setup. |
| Scope exclusions | Leave bracketed IPv6 loopback `[::1]` to `#71` and cross-process SQLite refresh-token leasing to `#72`. |

## Grill

**Recorded:** Dec 21, 2026 07:05:35 PM PST

### Design tree

- Mutating-route `415` enforcement
  - Header check (`application/json` substring vs exact media type before `;`)
  - Missing `Content-Type` on bodyless routes vs non-empty body routes
  - `PUT /api/settings` empty/malformed/non-object JSON handling
- Shared module extraction
  - `fitbod/` imports from `../google/oauth.js` → `shared/oauth-common.ts`
  - `cli.ts`, `sync/orchestrator.ts`, `app.ts` imports from `google/oauth.js` → `shared/`
  - Duplicated `record*SyncState`, `defaultSleep`, HTTP error status mapping
- OAuth parity & safety
  - `loadFitbodOAuthConfig` `.env` + `PORT` parity with Google
  - `disconnectFitbod` best-effort discovered `revocationEndpoint` (note: explicit `authUri`/`tokenUri` without `revocationUri` skips network discovery)
  - `loadGoogleOAuthConfig` `explicitConfig` HTTPS/credentials guard + dead JSON fields
- POSIX SQLite permissions
  - Directory `0o700` (never `chmod` `os.tmpdir()`), DB pre-creation `0o600`, `-wal`/`-shm` tightening

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Use strict media-type comparison (`split(';', 1)[0].trim().toLowerCase() === 'application/json'`) instead of `.includes()` so spoofed headers return `415`. | Decisions / Wave 2 / Wave 3 |
| G2 | Critical | Pre-create missing DB file with `0o600`, tighten `-wal`/`-shm` sidecars to `0o600`, and guard against `chmodSync(os.tmpdir())`. | Decisions / Wave 3 |
| G3 | Critical | Clone-read request body when `Content-Type` is omitted on mutating requests so non-empty bodyless-header bypasses return `415` while legitimate bodyless requests succeed. | Decisions / Wave 3 |
| G4 | Low-risk | Migrate `cli.ts`, `sync/orchestrator.ts`, and `app.ts` imports from `google/oauth.js` to `shared/` for clean module symmetry. | Decisions / Wave 3 |

### Remaining (Other → Open Questions)

None.

## Wave 1: Failing-Before Red Regression Suites <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 07:05:35 PM PST

### Phase 1: Add Red Contract & Parity Tests Before Production Edits

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 07:06:22 PM PST

- [x] Create `apps/server/src/__tests__/security-contracts.test.ts` iterating all mutating routes in `app.routes` for `403` CSRF, `415` `text/plain`, strict media-type parsing, `PUT /api/settings` cases, and legitimate bodyless requests.
- [x] Create `apps/server/src/__tests__/oauth-parity.test.ts` covering `.env` + `PORT` in `loadFitbodOAuthConfig`, discovered `revocationEndpoint` in `disconnectFitbod` (plus failure resilience), concurrent `syncFitbod` single-flight lock (plus retry after failure), POSIX `0o700`/`0o600` DB permissions (plus tightening pre-existing files), Google `explicitConfig` `assertSafeOAuthEndpoint`, and `0` `../google/` imports in `apps/server/src/fitbod/`.
- [x] Run both suites against unmodified `main` production code and record exact failing-before output.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/security-contracts.test.ts src/__tests__/oauth-parity.test.ts` → **exit `1`** (**8 failed / 3 passed**, 0 import errors):
  - `security-contracts.test.ts`: 7/12 mutating routes failed `415` (`PUT /api/settings -> 200`, `POST /auth/google/disconnect -> 200`, `POST /auth/fitbod/disconnect -> 200`, `POST /api/sync/google-health -> 503`, `DELETE /api/dedup/overrides/:id -> 404`, `DELETE /api/conversations -> 200`, `DELETE /api/conversations/:id -> 404`); `PUT /api/settings` `text/plain` returned `200` instead of `415`.
  - `oauth-parity.test.ts`: `.env`/`PORT` test returned `https://fitbod-mcp.fitbod.me/mcp` instead of custom `.env` URL; `disconnectFitbod` made `0` revoke calls; `syncFitbod` called `mcpClientFactory` `2` times instead of `1`; POSIX dir mode was `493` (`0o755`) instead of `448` (`0o700`); Google `explicitConfig` HTTP `tokenUri` did not throw; `fitbod/` had `3` offenders importing `../google/` (`client.ts`, `oauth.ts`, `sync.ts`).

#### Phase Summary

Authored both failing-before suites against unmodified `main@bf32b2b` and confirmed all 8 production defects reproduced cleanly before writing any production edits.

## Wave 2: Shared Server Plumbing Extraction <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 07:06:57 PM PST

### Phase 2: Create `apps/server/src/shared/` Modules

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 07:06:57 PM PST

- [x] Create `apps/server/src/shared/sleep.ts` (`defaultSleep`).
- [x] Create `apps/server/src/shared/env.ts` (`DEFAULT_REPO_ROOT`, `DEFAULT_SERVER_PORT`, `DEFAULT_WEB_APP_URL`, `parseDotEnvFile`, `loadMergedEnv`, `resolveServerPort`, `resolveWebAppUrl`).
- [x] Create `apps/server/src/shared/oauth-common.ts` (`ServerFetch`, `PendingAuthEntry`, `PendingOAuthStateStore`, `sanitizeReturnPath`, `generatePkcePair`, `assertSafeOAuthEndpoint`, `revokeOAuthTokenBestEffort`).
- [x] Create `apps/server/src/shared/sync-state.ts` (`SyncStatePatch`, `recordSyncState`, `createDbSingleFlight`).
- [x] Create `apps/server/src/shared/http-errors.ts` (`mapSyncErrorCodeToHttpStatus`, `isJsonContentType`, `readOptionalJsonObject`).

#### Verification Plan

- `pnpm --filter @wb2/server typecheck` → **exit `0`** (verified via full `pnpm typecheck` after Wave 3 wiring).

#### Phase Summary

Extracted all 5 shared helper modules under `apps/server/src/shared/`, preserving exact repo-root relative depth (`../../../../`) in `env.ts` and ensuring `loadMergedEnv` ignores `undefined` overlay keys so `.env` values are never clobbered.

## Wave 3: Parity, Security, DB Permission & Docs Fixes <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 07:07:21 PM PST

### Phase 3: Wire Shared Modules, Fix All Bugs & Align Docs

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 07:07:21 PM PST

- [x] Update `apps/server/src/fitbod/{config,oauth,client,sync}.ts` to use `shared/`, parse `.env` + `PORT`, call discovered `revocationEndpoint` best-effort in `disconnectFitbod`, and deduplicate concurrent `syncFitbod` runs via `createDbSingleFlight`.
- [x] Update `apps/server/src/google/{config,oauth,client,sync}.ts` to remove dead `auth_uri`/`token_uri` JSON fields, validate `explicitConfig` endpoints with `assertSafeOAuthEndpoint`, and adopt `shared/`.
- [x] Update `apps/server/src/cli.ts` and `apps/server/src/sync/orchestrator.ts` to import `ServerFetch` from `shared/oauth-common.js`.
- [x] Harden `apps/server/src/db/client.ts` with POSIX `0o700` dir / `0o600` DB + `-wal`/`-shm` permissions (never chmodding `os.tmpdir()`).
- [x] Update `apps/server/src/app.ts` to enforce centralized `415` middleware, migrate `PUT /api/settings` to `readOptionalJsonObject`, adopt `mapSyncErrorCodeToHttpStatus`, and use `shared/` imports.
- [x] Update existing test imports (`fitbod-oauth.test.ts`, `fitbod-sync.test.ts`, `dashboard.test.ts`) and add `mapSyncErrorCodeToHttpStatus` assertions to `oauth-parity.test.ts`.
- [x] Update `docs/integrations/fitbod-mcp.md` to document `shared/`, discovered best-effort revocation, and in-process single-flight sync locking.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/security-contracts.test.ts src/__tests__/oauth-parity.test.ts` → **exit `0`** (**2/2 files, 12/12 tests passed**).
- `rg -n "\.\./google/" apps/server/src/fitbod` → **0 matches (exit `1`)**.
- Full monorepo `pnpm lint && pnpm typecheck && pnpm build && pnpm test` → **exit `0`** (`@wb2/core` 17/17, `@wb2/server` 73 passed / 1 skipped `fitbod.live.test.ts`, `@wb2/web` 33/33; total **123 passed, 1 skipped**).

#### Phase Summary

Removed 418 lines of duplicated/cross-coupled server code across 16 modified files (+242 insertions), added the 5 `shared/` modules, fixed all 7 Issue `#59` bugs, hardened POSIX SQLite permissions and centralized strict `415` enforcement, and updated `docs/integrations/fitbod-mcp.md`. All tests, lint, typecheck, and builds pass.

## Wave 4: Full Verification, Review, Archival & PR Prep <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026 07:05:35 PM PST

### Phase 4: Verify, Review, Archive Plan & Open Ready PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 21, 2026 07:16:13 PM PST

- [x] Run full monorepo `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test`.
- [x] Commit implementation + plan write-back (`27c4c2d`) and run fresh read-only two-axis `code-review` (`L2`) — Round 1 caught 1 blocking Spec coverage gap (`security-contracts.test.ts` string body auto-setting `text/plain;charset=UTF-8`), fixed in `d4577cb`; Round 2 returned `Standards: PASS`, `Spec: PASS`, `Overall: PASS` (`0` blocking findings).
- [x] Complete Planner `Acceptance Check` (`T4`) against every plan checkbox and Issue `#59` acceptance criterion (`3/3` met).
- [x] Fill **Final Recap** and **Deployment Plan**, archive plan to `plans/archive/server-oauth-parity-and-415-guard.md`, push branch, verify remote SHA, open PR with `Closes #59`, sync Issue `#59` checkboxes, and stop at human merge gate.

#### Verification Plan

- `pnpm lint && pnpm typecheck && pnpm build && pnpm test` → **exit `0`** (`@wb2/core`: 1/1 file, 17/17 tests; `@wb2/server`: 17 passed / 1 skipped `fitbod.live.test.ts`, 73 passed / 1 skipped tests; `@wb2/web`: 5/5 files, 33/33 tests; total **123 passed, 1 skipped**).
- Independent read-only review (`693e4a908cdc2d6f0e5108db2381f2f9`) Round 2 on `d4577cb` → **Standards: `PASS`**, **Spec: `PASS`**, **Overall: `PASS`** (`0` blocking findings, Narrowing Gate clean).
- `git ls-remote origin fix/server-oauth-parity-and-415` matches `git rev-parse HEAD` and PR `head.sha` (verified on push in Release `Mode 1`).

#### Phase Summary

Completed full monorepo verification, resolved Round 1's blocking Spec test gap plus symlink/sidecar/determinism polish in `d4577cb`, passed Round 2 read-only two-axis review (`PASS`/`PASS`), passed Planner `Acceptance Check` (`met` on all items), and archived this plan to `plans/archive/server-oauth-parity-and-415-guard.md` prior to opening the ready PR (`Risk: High` — stops at human merge gate).

## Final Recap

- **Delivered:**
  - Extracted 5 shared modules under `apps/server/src/shared/`: `env.ts`, `oauth-common.ts`, `sync-state.ts`, `http-errors.ts`, `sleep.ts`.
  - Eliminated all cross-imports from `fitbod/` into `google/` (`0` matches via `rg`) and migrated `cli.ts`, `sync/orchestrator.ts`, and `app.ts` to `shared/`.
  - Fixed `loadFitbodOAuthConfig` to load `.env` and `PORT` (with explicit env overriding `.env`).
  - Updated `disconnectFitbod` to call discovered `revocationEndpoint` best-effort while preserving cached workouts.
  - Added `createDbSingleFlight` (`WeakMap` lock) to `syncFitbod` and reused it in `syncGoogleHealth`.
  - Removed dead `auth_uri`/`token_uri` JSON fields from `GoogleClientSecretFile` and validated Google `explicitConfig` URIs via `assertSafeOAuthEndpoint`.
  - Hardened POSIX SQLite directory (`0o700`, skipping `os.tmpdir()` via `realpathSync`), DB file (`O_CREAT | O_APPEND | O_NOFOLLOW` + `0o600`), and `-wal`/`-shm` sidecars (`0o600`).
  - Added centralized strict `415 Content-Type: application/json` middleware across all 12 mutating routes (including `PUT /api/settings` and omitted-`Content-Type` non-empty `Uint8Array` bodies), while preserving bodyless legitimate requests.
  - Aligned `docs/integrations/fitbod-mcp.md` with `shared/`, `PORT` redirect note, discovered best-effort revocation, and single-flight sync locking.
- **Red → Green Proof:**
  - Red (before production edits): `8 failed / 3 passed` (0 import errors) across `security-contracts.test.ts` and `oauth-parity.test.ts`.
  - Green (after fixes, `d4577cb`): `12/12` new contract/parity tests passing; **123 passed / 1 skipped** across `@wb2/core`, `@wb2/server`, and `@wb2/web`.
- **Commits:** `27c4c2d` (implementation + Red/Green suites + Phases 1–3 write-back), `d4577cb` (Round 1 review fixes), archival commit on `fix/server-oauth-parity-and-415`.
- **Out of Scope (tracked separately):** `#71` (`[::1]` bracketed IPv6 loopback in `isLoopbackHost`), `#72` (cross-process SQLite refresh-token lease), `#60`, `#61`.

## Deployment Plan

- **Local-only server change (two-way door / revertable PR):** No DB schema migrations, no new dependencies, and no env-var breaking changes.
- **Upgrade behavior:** On next server/CLI start on POSIX systems, `createDb` automatically tightens the DB parent directory (unless `os.tmpdir()`) to `0o700` and `wb2.sqlite` + `-wal`/`-shm` sidecars to `0o600`.
- **Rollback:** Revert the PR merge commit on `main` and restart the local server.
- **Release Gate:** `Risk: High` targeting `main` — awaits human review of CI and manual PR merge.
