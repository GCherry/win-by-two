# Cross-Process SQLite OAuth Refresh-Token Lock

**Origin:** Dec 24, 2026 — [Issue #72](https://github.com/GCherry/win-by-two/issues/72)

Replace the process-local `refreshLocks` `Map` in `apps/server/src/db/oauth.ts` with a SQLite-backed cross-process lease (`oauth_refresh_locks` table via Drizzle migration `0003`) layered beneath a per-`Wb2Database` in-process queue, so `wb2-server` and `wb2 sync` CLI serialize OAuth token refreshes cleanly across processes with automatic crash recovery and fail-closed timeout handling.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md` and `CODING_STANDARDS.md` before building or testing.

**Branch:** `fix/oauth-cross-process-refresh-lock` off `main` (`05f8419`).

**Domain docs:** none yet (`GLOSSARY.md` and `docs/adr/` do not exist in this repo).

**Related skills:** `tdd`, `diagnosing-bugs`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| G1 | Resolved Dec 24, 2026 06:17:53 PM PST — Add a dedicated `oauth_refresh_locks` SQLite table via immutable forward-only Drizzle migration `0003_*.sql`, acquire leases via a single atomic conditional upsert (`ON CONFLICT(source) DO UPDATE ... WHERE oauth_refresh_locks.expires_at_ms <= excluded.acquired_at_ms RETURNING owner_id`) using `ownerId = randomUUID()`, and release inside `finally` with `WHERE source = ? AND owner_id = ?`. Works identically for file-backed and `:memory:` SQLite DBs, avoids OS lockfile portability bugs, obeys `CODING_STANDARDS.md §1`, and remains acquirable even when `oauth_tokens` is absent during disconnect/reconnect. |
| G2 | Resolved Dec 24, 2026 06:17:53 PM PST — Default to `leaseTtlMs = 30_000`, `waitTimeoutMs = 35_000` (strictly `> leaseTtlMs` so a waiter can recover from a crashed holder's stale lease in one call), and `pollIntervalMs = 50`. Validate numeric options fail-closed (`Number.isFinite` and `> 0`, throwing `RangeError` otherwise). On wait timeout, throw typed `OAuthRefreshLockTimeoutError` (never fall through unlocked) and classify it explicitly in `classifyFitbodError` and `classifyGoogleError` as `code: 'upstream_error'`, `retryable: true`, `requiresReconnect: false` (preventing false `needs-reconnect` states and preventing `classifyFitbodError`'s `/\b(401|403|429|5\d\d)\b/` regex from misfiring on millisecond numbers), keeping `@wb2/core`'s `SyncErrorCode` union unchanged. |
| G3 | Resolved Dec 24, 2026 06:17:53 PM PST — Set `sqlite.pragma('busy_timeout = 5000')` explicitly in `apps/server/src/db/client.ts` alongside `journal_mode = WAL` and `foreign_keys = ON`. Treat transient `SQLITE_BUSY` / `SQLITE_LOCKED` errors during lease-acquire polling as contention and retry after `pollIntervalMs` until `waitTimeoutMs`. |
| G4 | Resolved Dec 24, 2026 06:17:53 PM PST — Replace module-global `refreshLocks` `Map<DataSourceId, Promise<unknown>>` in `apps/server/src/db/oauth.ts` with a `WeakMap<Wb2Database, Map<DataSourceId, Promise<unknown>>>` layered outside the SQLite lease. Callers sharing one `db` handle serialize with zero polling jitter; distinct `Wb2Database` handles or separate OS processes bypass the in-process queue and coordinate through `oauth_refresh_locks`. |
| G5 | Resolved Dec 24, 2026 06:17:53 PM PST — Change internal signature to `withTokenRefreshLock<T>(db: Wb2Database, source: DataSourceId, fn: () => Promise<T>, options?: TokenRefreshLockOptions): Promise<T>` (3 call sites: `fitbod/oauth.ts:301`, `google/oauth.ts:160`, `db.test.ts:147,152`) with injectable `now?: () => Date`, `sleep?: (ms: number) => Promise<void>`, `leaseTtlMs`, `waitTimeoutMs`, and `pollIntervalMs`. Thread optional `sleep` (and optional lock options for tests) through `FitbodOAuthDeps` and `GoogleOAuthDeps`. |
| G6 | Resolved Dec 24, 2026 06:17:53 PM PST — Bound Fitbod and Google token-refresh `fetchFn` calls (`apps/server/src/fitbod/oauth.ts`, `apps/server/src/google/oauth.ts`) with a default timeout signal (`25_000` ms `< leaseTtlMs = 30_000` ms, overridable via optional `refreshTimeoutMs` while keeping the timeout active and forwarding any caller `upstream` `signal`) so a hung token endpoint aborts before the lease expires; verify existing mock `fetchFn` tests stay compatible. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Lock storage & schema (`G1`) | Add `oauthRefreshLocks` (`oauth_refresh_locks`: `source TEXT PRIMARY KEY NOT NULL`, `owner_id TEXT NOT NULL`, `acquired_at_ms INTEGER NOT NULL`, `expires_at_ms INTEGER NOT NULL`) in `apps/server/src/db/schema.ts` with immutable forward-only Drizzle migration `0003_*.sql` (`pnpm --filter @wb2/server exec drizzle-kit generate`). Prefer a dedicated SQLite table over OS lockfiles (works on `:memory:` and file DBs, obeys `CODING_STANDARDS.md §1`) and over `oauth_tokens` columns (acquirable even when `oauth_tokens` row is absent or deleted). |
| Atomic acquire & owner-checked release (`G1`) | Acquire with `INSERT INTO oauth_refresh_locks (...) VALUES (...) ON CONFLICT(source) DO UPDATE SET owner_id = excluded.owner_id, acquired_at_ms = excluded.acquired_at_ms, expires_at_ms = excluded.expires_at_ms WHERE oauth_refresh_locks.expires_at_ms <= excluded.acquired_at_ms RETURNING owner_id` using unique `ownerId = randomUUID()` per attempt. Release in `finally` with `DELETE FROM oauth_refresh_locks WHERE source = ? AND owner_id = ?` so an expired holder cannot delete a successor's lease. |
| TTL, wait timeout & fail-closed error (`G2`) | Defaults: `leaseTtlMs = 30_000`, `waitTimeoutMs = 35_000` (`> leaseTtlMs`), `pollIntervalMs = 50`. Validate numeric options with `Number.isFinite` and `> 0` (`RangeError` otherwise). Throw typed `OAuthRefreshLockTimeoutError` on timeout (never proceed unlocked). Classify it explicitly in `classifyFitbodError` (`apps/server/src/fitbod/errors.ts`) and `classifyGoogleError` (`apps/server/src/google/errors.ts`) as `code: 'upstream_error'`, `retryable: true`, `requiresReconnect: false`; leave `@wb2/core`'s `SyncErrorCode` union untouched. |
| SQLite `busy_timeout` & contention retries (`G3`) | Set `sqlite.pragma('busy_timeout = 5000')` in `apps/server/src/db/client.ts` alongside `journal_mode = WAL` and `foreign_keys = ON`. Treat transient `SQLITE_BUSY` / `SQLITE_LOCKED` during acquire polling as contention and retry after `pollIntervalMs` until `waitTimeoutMs`. |
| Per-DB in-process fast-path queue (`G4`) | Replace global `refreshLocks` `Map<DataSourceId, Promise<unknown>>` in `apps/server/src/db/oauth.ts` with `WeakMap<Wb2Database, Map<DataSourceId, Promise<unknown>>>` layered outside the SQLite lease. Shared-handle callers serialize without polling jitter; separate handles and OS processes coordinate through `oauth_refresh_locks`. |
| Signature & testability (`G5`) | Update `withTokenRefreshLock<T>(db: Wb2Database, source: DataSourceId, fn: () => Promise<T>, options?: TokenRefreshLockOptions): Promise<T>` (internal seam: `fitbod/oauth.ts:301`, `google/oauth.ts:160`, `db.test.ts:147,152`) with injectable `now?: () => Date`, `sleep?: (ms: number) => Promise<void>`, `leaseTtlMs`, `waitTimeoutMs`, and `pollIntervalMs`. Thread optional `sleep` (and optional lock tuning for tests) through `FitbodOAuthDeps` and `GoogleOAuthDeps`. |
| Bounded refresh HTTP timeout (`G6`) | Bound Fitbod and Google refresh `fetchFn` calls (`apps/server/src/fitbod/oauth.ts`, `apps/server/src/google/oauth.ts`) with a default timeout signal (`25_000` ms `< leaseTtlMs = 30_000` ms, overridable via optional `refreshTimeoutMs` while keeping the timeout active and forwarding any caller `upstream` `signal`) so a hung token endpoint aborts before lease expiry. |
| Scope exclusions | Leave `#71` (IPv6 `[::1]` loopback), `#47` (Google Cloud verification / multi-token OAuth UX strategy), `#70` (dedup transitive `keep-both`), `plans/README.md` (`#65`/`#63`), and cross-process sync-run orchestration out of scope. |

## Grill

**Recorded:** Dec 24, 2026 06:17:53 PM PST

### Design tree

- Cross-process coordination mechanism
  - Dedicated SQLite table `oauth_refresh_locks` (selected) vs OS lockfile (fails portability / `:memory:` tests) vs columns on `oauth_tokens` (cannot lock when row is missing/deleted during disconnect/reconnect).
  - Atomic single-statement upsert with `WHERE expires_at_ms <= excluded.acquired_at_ms RETURNING owner_id` prevents TOCTOU race between two processes.
- Crash / stale-lease recovery & timeout bounds
  - `leaseTtlMs = 30_000` and `waitTimeoutMs = 35_000` (`> leaseTtlMs`) lets a waiter survive a crashed holder's lease in one call without failing prematurely.
  - Option validation rejects non-finite or `<= 0` numbers with `RangeError`.
- Owner-checked release & SQLite write contention
  - `DELETE ... WHERE source = ? AND owner_id = ?` prevents a stalled process from deleting a newer owner's lease.
  - Explicit `PRAGMA busy_timeout = 5000` plus polling retry on transient `SQLITE_BUSY` / `SQLITE_LOCKED` avoids spurious failures under concurrent writes.
- Timeout error classification
  - Typed `OAuthRefreshLockTimeoutError` avoids proceeding unlocked and avoids `needs-reconnect`.
  - Explicit `instanceof OAuthRefreshLockTimeoutError` check in `classifyFitbodError` prevents the `/\b(401|403|429|5\d\d)\b/` regex from misclassifying numeric ms values in error messages.
  - Keeps `@wb2/core` `SyncErrorCode` unchanged (`code: 'upstream_error'`, `retryable: true`, `requiresReconnect: false`).
- Per-DB in-process queue vs module-global `Map`
  - `WeakMap<Wb2Database, Map<DataSourceId, Promise<unknown>>>` keeps same-handle callers serialized without polling while allowing two `Wb2DbHandle` instances in one test process to genuinely exercise SQLite cross-handle contention.
- Refresh HTTP call timeout vs lease TTL
  - Default `25_000` ms `< 30_000` ms lease TTL ensures a stalled HTTP token refresh aborts before another process takes over the lease and spends the rotating refresh token concurrently.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Dedicated `oauth_refresh_locks` table + migration `0003`, atomic conditional upsert with `randomUUID()` `owner_id`, owner-checked `DELETE` release | Decisions / Wave 1 |
| G2 | Critical | Fail-closed option validation, `waitTimeoutMs > leaseTtlMs` (`35_000 > 30_000`), typed `OAuthRefreshLockTimeoutError` classified as `upstream_error` (`retryable: true`, `requiresReconnect: false`) | Decisions / Wave 1 & 2 |
| G3 | Critical | Explicit `sqlite.pragma('busy_timeout = 5000')` and retry transient `SQLITE_BUSY` / `SQLITE_LOCKED` during acquire polling | Decisions / Wave 1 |
| G4 | Critical | Per-`Wb2Database` `WeakMap` in-process queue instead of global `Map` so separate handles exercise SQLite locking | Decisions / Wave 1 |
| G5 | Low-risk | Thread injectable `now`, `sleep`, and optional lock options into `withTokenRefreshLock`, `FitbodOAuthDeps`, and `GoogleOAuthDeps` | Decisions / Wave 1 & 2 |
| G6 | Low-risk | Bound Fitbod/Google refresh `fetchFn` calls with `25_000` ms default timeout signal (`< leaseTtlMs`) | Decisions / Wave 2 |

### Remaining (Other → Open Questions)

None (`0` unresolved `Other` recommendations). Halting at the Wave 0 Ask-First Gate (`High` risk: OAuth token handling + Drizzle migration `0003`) for maintainer approval before `Engineering` edits code.

## Wave 0: Triage, Architecture & Plan Approval <!-- serial -->

**Triggered by:** User request (`/coordinator Start the next issue you recommend us working on for this project.`) — Dec 24, 2026 06:17:53 PM PST

### Phase 0: Triage, Scope Lock & Wave 0 Gate

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Planner`) — Dec 24, 2026 06:17:53 PM PST

- [x] Verify `#72` against `main` (`05f8419`): confirmed process-local `refreshLocks` `Map` at `apps/server/src/db/oauth.ts:27`, called from `apps/server/src/fitbod/oauth.ts:301` and `apps/server/src/google/oauth.ts:160`, with no `busy_timeout` pragma in `apps/server/src/db/client.ts`.
- [x] Author `plans/oauth-cross-process-refresh-lock.md` with same-turn `## Grill` pass (`G1`–`G6` locked; `0` blocking Open Questions).
- [x] Triage and claim Issue `#72` (`@me`, `ready-for-agent`, `work-started`, remove `needs-triage`, post AI-disclaimer brief + kickoff comment).
- [x] Obtain maintainer Wave 0 approval to proceed to `Engineering` (`High`-risk Ask-First Gate for OAuth + Drizzle migration `0003`).

#### Verification Plan

- `git status -sb` and `git diff --name-only main` show only `plans/oauth-cross-process-refresh-lock.md` on branch `fix/oauth-cross-process-refresh-lock`.
- `gh issue view 72 --repo GCherry/win-by-two --json assignees,labels,comments` confirms `@me`, `ready-for-agent`, `work-started`, `bug`, `priority: soon` (no `needs-triage`), and kickoff comment starting with `> *This was generated by AI during triage.*`.

#### Phase Summary

Completed Dec 24, 2026 06:30:15 PM PST — Verified `#72` against `main` (`05f8419`), triaged and claimed the issue (`GCherry`, `ready-for-agent`, `work-started`, kickoff comment `#8053224237`), authored and grilled `plans/oauth-cross-process-refresh-lock.md` (`6513a6a`), and received maintainer Wave 0 approval (`Approved`) to begin `Engineering` Waves 1–2.

## Wave 1: Schema Migration & SQLite Refresh Lease <!-- serial -->

**Triggered by:** User approval (Wave 0 Gate) — Dec 24, 2026 06:30:15 PM PST

### Phase 1: `oauth_refresh_locks` Table, `busy_timeout` & `withTokenRefreshLock`

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 24, 2026 06:30:15 PM PST

- [x] Add `oauthRefreshLocks` table (`oauth_refresh_locks`: `source`, `owner_id`, `acquired_at_ms`, `expires_at_ms`) to `apps/server/src/db/schema.ts`.
- [x] Generate immutable forward-only Drizzle migration `0003_*.sql` via `pnpm --filter @wb2/server exec drizzle-kit generate` and verify migration SQL and snapshot/journal integrity (`apps/server/drizzle/0003_whole_arclight.sql`, `meta/0003_snapshot.json`, `meta/_journal.json` idx `3`; `0000`–`0002` untouched).
- [x] Set `sqlite.pragma('busy_timeout = 5000')` in `apps/server/src/db/client.ts` alongside `journal_mode = WAL` and `foreign_keys = ON`.
- [x] Implement `OAuthRefreshLockTimeoutError`, `TokenRefreshLockOptions`, and updated `withTokenRefreshLock(db, source, fn, options)` in `apps/server/src/db/oauth.ts`:
  - Per-`Wb2Database` `WeakMap<Wb2Database, Map<DataSourceId, Promise<unknown>>>` fast-path queue.
  - Fail-closed option validation (`leaseTtlMs`, `waitTimeoutMs`, `pollIntervalMs` finite & `> 0`, throwing `RangeError` otherwise).
  - Atomic conditional upsert acquire with unique `ownerId = randomUUID()` and stale-lease takeover (`setWhere: lte(oauthRefreshLocks.expiresAtMs, nowMs)` with `.returning({ ownerId: oauthRefreshLocks.ownerId })`).
  - Retry transient `SQLITE_BUSY` / `SQLITE_LOCKED` errors after `pollIntervalMs` until `waitTimeoutMs`; throw `OAuthRefreshLockTimeoutError` on timeout (never run unlocked).
  - Owner-checked release in `finally` (`DELETE FROM oauth_refresh_locks WHERE source = ? AND owner_id = ?`).
- [x] Add unit tests in `apps/server/src/__tests__/db.test.ts` (update existing `withTokenRefreshLock` call sites) covering valid/invalid option bounds at both ends, in-process serialization, stale-lease takeover, owner-checked release, thrown-callback cleanup, `SQLITE_BUSY` contention retry, and `OAuthRefreshLockTimeoutError`.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/db.test.ts` (covered inside `pnpm verify`): `10 passed (10)` in `1221ms` (`exit 0`).
- Option bounds tests verified `0`, `-1`, `NaN`, and `Infinity` throw `RangeError` while `1` ms test bounds and defaults (`30_000`, `35_000`, `50`) behave as specified.
- Owner-checked release test verified an expired holder finishing late does not delete a successor's active row in `oauth_refresh_locks`.

#### Phase Summary

Completed Dec 24, 2026 06:33:54 PM PST — Added `oauthRefreshLocks` schema, generated forward-only Drizzle migration `0003_whole_arclight.sql`, added `PRAGMA busy_timeout = 5000` in `apps/server/src/db/client.ts`, implemented the two-layer lock (per-`Wb2Database` `WeakMap` queue + atomic SQLite lease with owner-checked release and fail-closed timeout) in `apps/server/src/db/oauth.ts`, and expanded `apps/server/src/__tests__/db.test.ts` to 10 passing tests. (Note: running `pnpm --filter @wb2/server test -- src/__tests__/db.test.ts` mid-way before Wave 2 ran all 25 test files; all 10 `db.test.ts` tests passed, and the 7 failures were solely the unwired Wave 2 call sites in `fitbod/oauth.ts` and `google/oauth.ts`.)

## Wave 2: OAuth Wiring, Cross-Process Tests & Full Verification <!-- serial -->

**Triggered by:** User approval (Wave 0 Gate) — Dec 24, 2026 06:30:15 PM PST

### Phase 2: Wire Fitbod/Google OAuth, Cross-Process Regression Tests & Closeout

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 24, 2026 06:30:15 PM PST

- [x] Update `refreshFitbodAccessToken` (`apps/server/src/fitbod/oauth.ts`) and `getValidGoogleAccessToken` (`apps/server/src/google/oauth.ts`) to pass `db` plus injectable `{ now, sleep }` (and optional `lockOptions` / `refreshTimeoutMs` / `signal` via `FitbodOAuthDeps` / `GoogleOAuthDeps`) into `withTokenRefreshLock`, and thread `sleep` into all `getValidFitbodAccessToken` / `getValidGoogleAccessToken` calls in `apps/server/src/fitbod/client.ts` (initial connect, 401 retry, `listTools`, `callTool`) and `apps/server/src/google/sync.ts`.
- [x] Bound Fitbod and Google refresh `fetchFn` calls (plus Fitbod discovery inside refresh) with `createOAuthTimeoutSignal` (`apps/server/src/shared/oauth-common.ts`, default `25_000` ms `< leaseTtlMs = 30_000` ms, overridable via `refreshTimeoutMs` and forwarding optional upstream `signal`).
- [x] Handle `OAuthRefreshLockTimeoutError` explicitly in `classifyFitbodError` (`apps/server/src/fitbod/errors.ts`, ahead of the HTTP status regex) and `classifyGoogleError` (`apps/server/src/google/errors.ts`) returning `code: 'upstream_error'`, `retryable: true`, `requiresReconnect: false` with `cause` preserved; added optional `cause` to `FitbodSyncError` and `GoogleSyncError`.
- [x] Add cross-process & multi-handle regression tests (`apps/server/src/__tests__/oauth-refresh-lock.test.ts` + `apps/server/src/__tests__/fixtures/oauth-refresh-worker.ts`):
  - Two separate `Wb2DbHandle` instances on one temp `.sqlite` file running concurrent `getValidFitbodAccessToken` and `getValidGoogleAccessToken` issue **exactly 1** upstream HTTP refresh call and both receive the rotated access token.
  - Real two-OS-process test (`node:child_process` spawning `tsx` workers against the same temp `.sqlite` file and local `127.0.0.1:0` single-use `/oauth/token` HTTP server) serializes concurrent refreshes so only **1** HTTP `POST` hits `/oauth/token` and both exit `0` with `'fresh-v2'`.
  - Stale lease left in `oauth_refresh_locks` (simulating a `SIGKILL` crash) recovers automatically once clock crosses `expiresAtMs`.
  - Lock timeout (`waitTimeoutMs: 500`) in Fitbod and Google refresh flows maps to `code: 'upstream_error'`, `retryable: true`, `requiresReconnect: false` (never `needs-reconnect` and immune to `500` regex) with `cause instanceof OAuthRefreshLockTimeoutError`.
  - Hanging refresh HTTP call aborts at `refreshTimeoutMs: 30`, releases the lease, and lets a subsequent refresh succeed.
  - Existing in-process concurrency tests continue to pass (`fitbod-oauth.test.ts`, `google-oauth.test.ts`, `oauth-parity.test.ts`).
- [x] Run `pnpm install --frozen-lockfile`, full `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test`), and Stage 4 self-review against `CODING_STANDARDS.md`.

#### Verification Plan

- `pnpm install --frozen-lockfile`: `exit 0` (`Done in 5.6s using pnpm v12.21.0`, `pnpm-lock.yaml` unchanged; run in shell before `pnpm verify`).
- `pnpm verify` (`eslint . && pnpm -r typecheck && build && pnpm -r test`): `exit 0` (re-run after `fitbod/client.ts:127` fix).
  - `eslint .`: `0` errors, `12` pre-existing `max-lines` warnings (none on modified files, including `apps/server/src/fitbod/oauth.ts`).
  - `pnpm -r typecheck`: `@wb2/core`, `@wb2/server`, `@wb2/web` all `Done`.
  - `build`: `@wb2/core`, `@wb2/server`, `@wb2/web` (`vite build` in `5.69s`) all succeeded.
  - `packages/core test`: `1 passed (1)`, `20 passed (20)`.
  - `apps/web test`: `5 passed (5)`, `36 passed (36)`.
  - `apps/server test`: `24 passed | 2 skipped (26)`, `131 passed | 2 skipped (133)` (`db.test.ts`: `10 passed` in `932ms`, `oauth-refresh-lock.test.ts`: `6 passed` in `4137ms`). Skipped: `google.live.test.ts` and `fitbod.live.test.ts` (opt-in live network tests requiring real credentials).
- Stage 4 self-review (`CODING_STANDARDS.md`): checked §1 lock boundary (`WeakMap` + SQLite table) & bounded I/O (`25_000` ms `< 30_000` ms TTL), §2 secret/error hygiene (`OAuthRefreshLockTimeoutError` exposes only `source`/`waitTimeoutMs`), §3 forward-only migration `0003` & parameterized SQL, §4 fail-closed positive-finite validation & injected clocks, and §6 pinned-clock hermetic tests.
- `rg -n "\[DEBUG-" apps/ packages/`: no matches.
- `git status --short`: only `#72` changes + `plans/oauth-cross-process-refresh-lock.md` (`pnpm-lock.yaml`, `@wb2/core`, and `plans/README.md` untouched).
- Failing-before note: pre-change code used process-local `refreshLocks = new Map<DataSourceId, Promise<unknown>>()` (`apps/server/src/db/oauth.ts:27`) without `oauth_refresh_locks` or `busy_timeout`; a standalone failing-before run against `main` was not executed separately prior to editing the signature.

#### Phase Summary

Completed Dec 24, 2026 06:33:54 PM PST (updated after Acceptance Check Run 1) — Wired `db`-backed `withTokenRefreshLock`, `createOAuthTimeoutSignal` (`25_000` ms default `< 30_000` ms lease TTL), and explicit `OAuthRefreshLockTimeoutError` classification across Fitbod and Google OAuth flows; Round 1 **Reviewer** passed clean (`Standards: clean`, `Spec: clean`, `0` blocking findings); **Acceptance Check** Run 1 caught a missing `sleep` arg on the initial `getValidFitbodAccessToken` call in `apps/server/src/fitbod/client.ts:127-130`, now fixed and re-verified.

## Final Recap

- **Issue:** [GCherry/win-by-two#72](https://github.com/GCherry/win-by-two/issues/72) — replaced the process-local `refreshLocks` `Map` with a two-layer lock (per-`Wb2Database` `WeakMap` queue + cross-process SQLite `oauth_refresh_locks` lease) so `wb2-server` and `wb2 sync` CLI serialize OAuth refreshes safely without burning single-use rotating refresh tokens.
- **Database & Concurrency Changes:** Added `oauthRefreshLocks` (`apps/server/src/db/schema.ts`), immutable forward-only Drizzle migration `0003_whole_arclight.sql` (plus `meta/0003_snapshot.json` and `_journal.json` idx `3`), `PRAGMA busy_timeout = 5000` (`apps/server/src/db/client.ts`), and atomic conditional-upsert leasing with stale-TTL takeover, `SQLITE_BUSY`/`SQLITE_LOCKED` contention retries, owner-checked `DELETE` release, fail-closed option validation, and `OAuthRefreshLockTimeoutError` (`apps/server/src/db/oauth.ts`).
- **OAuth & Error-Classification Changes:** Added shared `createOAuthTimeoutSignal` (`25_000` ms default `< 30_000` ms lease TTL) in `apps/server/src/shared/oauth-common.ts`, wired Fitbod and Google refresh paths (plus `fitbod/client.ts` and `google/sync.ts` `sleep` threading), and explicitly classified `OAuthRefreshLockTimeoutError` ahead of Fitbod's HTTP status regex as retryable `upstream_error` (`requiresReconnect: false`) with `{ cause }` preserved.
- **Tests Added:** Expanded `apps/server/src/__tests__/db.test.ts` (10 tests) and added `apps/server/src/__tests__/oauth-refresh-lock.test.ts` (6 tests) with `apps/server/src/__tests__/fixtures/oauth-refresh-worker.ts` covering two separate DB handles, two real OS processes against a local single-use `/oauth/token` HTTP server, stale-lease crash recovery, lock-timeout classification (immune to `500` regex), and bounded HTTP timeout release.
- **Verification:** `pnpm verify` exited `0` (`@wb2/core` 20/20, `@wb2/web` 36/36, `@wb2/server` 131/131 with 2 opt-in live tests skipped; `0` ESLint errors, `0` new warnings).

## Deployment Plan

- **Migration safety:** Forward-only additive Drizzle migration `apps/server/drizzle/0003_whole_arclight.sql` creates `oauth_refresh_locks` automatically on next `createDb()` startup (both `wb2-server` and `wb2` CLI). No existing tables or tokens are altered.
- **Risk & rollback (`High` — one-way migration table + OAuth path):** Safe forward-only rollout. To revert after merging, revert the PR commit; if removing the unused table manually from a local SQLite cache, run `DROP TABLE IF EXISTS oauth_refresh_locks;`.
- **Manual post-merge steps:** None required (restart running `wb2-server` after pulling `main` so it picks up the migration and new lease logic).
