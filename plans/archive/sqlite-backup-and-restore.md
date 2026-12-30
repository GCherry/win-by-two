# Periodic Scrubbed SQLite Backup Snapshots and Verified Offline Restore

**Origin:** Dec 30, 2026 — Issue [#46](https://github.com/GCherry/win-by-two/issues/46) (`enhancement`, `priority: later`), triaged and grilled off `main@9da96cd`.

Add crash-consistent, secret-scrubbed SQLite **Backup Snapshots** with automatic post-sync scheduling (24-hour debounce, enabled by default), rolling retention pruning, Settings UI management (including inline two-step snapshot deletion and one-click copyable restore commands), and a verified offline `wb2 restore` CLI protected by live-server PID and lock checks.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `feature/sqlite-backup-and-restore` off `main` (`9da96cd`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), [`DESIGN.md`](../../DESIGN.md), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md), [`docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md`](../../docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md).

**Related skills:** `tdd`, `wb2-react`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|
| _(none)_ | — | — | — | — |

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| Q1 | Should `#46` ship both a Settings UI card and `wb2` CLI commands, or CLI-only? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose **both** Settings UI card (`DatabaseBackupsPanel`) and `wb2` CLI (`wb2 backup`, `wb2 backup --list`, `wb2 restore`). |
| Q2 | When should automatic **Backup Snapshots** run? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose **automatic post-sync** (debounced to at most once every 24h whenever a sync succeeds) plus manual triggers ("Backup Now" in Settings UI and `wb2 backup`). |
| Q3 | Should **Backup Snapshots** scrub credentials or include raw tokens? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose **always scrub secrets** (`oauth_tokens`, `oauth_refresh_locks`, and `llm_settings.*ApiKey`), resetting `sync_state.status` to `'disconnected'` while preserving `sync_cursor` and `last_synced_at`. |
| Q4 | Default backup directory and rolling retention policy? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose default `./data/backups/`, configurable local directory (`WB2_BACKUP_DIR` env override), and rolling retention keeping the last `14` `wb2-backup-*.sqlite` files (configurable integer `1`–`365`). |
| Q5 | Should restore run offline via CLI or live via an in-app HTTP route? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose **offline CLI-only** `wb2 restore <snapshot-path>` plus a one-click `[Copy Restore Command]` button per snapshot in Settings UI. |
| Q6 | Default enabled state and error handling for post-sync auto-backups? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose **enabled by default** (toggleable in Settings UI), triggered after any successful sync across HTTP routes, OAuth callback `scheduleAutoSync`, and `wb2 sync`, with **non-blocking** failure recording surfaced in Settings UI and `wb2 backup`. |
| Q7 | Backup settings storage, directory guardrails, and manual snapshot deletion? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose dedicated singleton `backup_settings` table (migration `0004_*`), `WB2_BACKUP_DIR` override, strict directory guardrails, retention auto-pruning, **plus** an inline two-step `[Delete]` button per snapshot in Settings UI backed by `DELETE /api/backups/snapshots/:filename`. |
| Q8 | Offline restore safety rails against live servers and mistaken overwrites? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose `<dbPath>.server.pid` live-PID guard + SQLite `BEGIN EXCLUSIVE` check, read-only dry-run preview by default (`--yes` to apply), automatic unpruned `wb2-pre-restore-<UTC-timestamp>.sqlite` safety snapshot, `-wal`/`-shm` cleanup, `0o600` enforcement, and `createDb` forward migrations. |
| Q9 | Record domain terminology and design rationale in repo docs? | Resolved Dec 30, 2026 04:54:43 AM PST — User chose adding **Backup Snapshot** to `GLOSSARY.md` and creating `docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md`. |
| G1 | How should snapshot creation guarantee crash consistency, scrubbing, single-file layout, and cleanup? | Resolved Dec 30, 2026 04:59:55 AM PST — **Critical** (`CODING_STANDARDS.md` §3, `ADR-0006`): `await sqlite.backup(tempPath)` to a `0o600` temp file in target directory, scrub inside one transaction on the temp copy, set `PRAGMA journal_mode = DELETE`, verify `PRAGMA integrity_check === 'ok'`, close, enforce `0o600`, atomically rename, and remove temp files in `finally` on error. |
| G2 | How should directory validation and `DELETE /api/backups/snapshots/:filename` prevent traversal or accidental deletion? | Resolved Dec 30, 2026 04:59:55 AM PST — **Critical** (`CODING_STANDARDS.md` §2 & §4, `Q7`): reject empty strings, null bytes, symlinks on any existing path component, filesystem root, repo root, and live `wb2.sqlite` parent dir; allowlist delete basenames with `^wb2-(?:backup|pre-restore)-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sqlite$`, verify non-symlink regular file inside resolved active backup dir, return `400` on invalid/symlink and `404` if missing. |
| G3 | How should post-sync auto-backup behave under concurrency, `:memory:` DBs, and snapshot deletion? | Resolved Dec 30, 2026 04:59:55 AM PST — **Critical** (`CODING_STANDARDS.md` §1 & §2, `Q6`): serialize per `Wb2DbHandle` via `createDbSingleFlight`, skip `:memory:` DBs unless an explicit backup directory is configured, catch/sanitize failures into `last_error_at`/`last_error_message` without failing sync, and keep `last_backup_at` intact when a snapshot file is manually deleted so 24h debounce stays honest (clearing `last_backup_filename` only if that exact file was deleted). |
| G4 | How should `wb2 restore` handle stale PIDs, `EPERM`, schema checks, and older snapshots? | Resolved Dec 30, 2026 04:59:55 AM PST — **Critical** (`Q8`, `ADR-0001`, `ADR-0006`): validate snapshot readability, non-symlink status, `PRAGMA integrity_check === 'ok'`, and required WB2 tables; treat `process.kill(pid, 0)` `ESRCH` as stale PID and `EPERM` as live; require `BEGIN EXCLUSIVE` on existing target DB; write unpruned `wb2-pre-restore-<UTC-timestamp>.sqlite` before swapping; unlink stale `-wal`/`-shm`; apply atomic temp-file swap (`0o600`); open `createDb(targetDbPath)` and close to run forward Drizzle migrations. |
| G5 | What security and portability contracts apply to the new routes and `@wb2/core` modules? | Resolved Dec 30, 2026 04:59:55 AM PST — **Critical** (`CODING_STANDARDS.md` §2, `ADR-0001`): add `PUT /api/backups/settings`, `POST /api/backups/run`, and `DELETE /api/backups/snapshots/:filename` to `EXPECTED_MUTATING_ROUTES` in `apps/server/src/__tests__/security-contracts.test.ts`; keep `@wb2/core` free of Node/DOM globals. |
| G6 | Where should new CLI and `@wb2/core` code live to stay under ESLint's 500-line `max-lines` limit? | Resolved Dec 30, 2026 04:59:55 AM PST — **Low-risk** (`eslint.config.mjs`): put backup/restore CLI handlers in `apps/server/src/backup/cli.ts` (`cli.ts` is 486 lines) and add `packages/core/src/types/backup.ts`, `packages/core/src/api/backup-client.ts`, and `packages/core/src/hooks/backup-mutations.ts` (`api/index.ts` is 460 lines, `hooks/mutations.ts` is 443 lines, `types/query-llm.ts` is 438 lines). |
| G7 | How should `DatabaseBackupsPanel` stay synchronized with server state and design tokens? | Resolved Dec 30, 2026 04:59:55 AM PST — **Low-risk** (`CODING_STANDARDS.md` §5, `DESIGN.md`): key draft form state on `${settings.updatedAt}:${settings.effectiveBackupDir}:${settings.isEnvOverride}`, add `wb2Keys.backups()` to `WB2_SYNCED_DATA_QUERY_KEYS` so sync invalidations refresh backup status, and use `--wb2-*` semantic Tailwind tokens only. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Category & state labels | Issue `#46` transitioned from `needs-triage` to `ready-for-agent`, `work-started` (keeping `enhancement`, `priority: later`), assigned `@me`. |
| User surfaces (`Q1`) | Ship both Settings UI card (`DatabaseBackupsPanel` inside `apps/web/src/features/settings/SettingsView.tsx`) and `wb2` CLI commands (`wb2 backup`, `wb2 backup --list`, `wb2 restore`). |
| Triggers & 24h post-sync debounce (`Q2`, `Q6`, `G3`) | Manual (`POST /api/backups/run`, `wb2 backup`) + automatic post-sync (`maybeRunPostSyncAutoBackup`) enabled by default, firing whenever at least one **Sync Source** succeeds in `POST /api/sync`, `POST /api/sync/fitbod`, `POST /api/sync/google-health`, OAuth callback `scheduleAutoSync`, or `wb2 sync` CLI and `lastBackupAt === null \|\| nowMs - Date.parse(lastBackupAt) >= 86_400_000`. Auto-backup skips `:memory:` DBs unless an explicit backup directory is configured, serializes per `Wb2DbHandle` via `createDbSingleFlight`, and catches/sanitizes errors into `backup_settings` without failing sync. |
| Crash-consistent online backup & secret scrubbing (`Q3`, `G1`) | `await sqlite.backup(tempPath)` to a `0o600` temp file in the target backup directory, then open `tempPath` and inside one transaction delete all rows from `oauth_tokens` and `oauth_refresh_locks`, set `llm_settings` `gemini_api_key`, `anthropic_api_key`, `openai_api_key`, and `openai_compatible_api_key` to `NULL`, and reset `sync_state` (`status = 'disconnected'`, `last_error_code = NULL`, `last_error_message = NULL`, keeping `sync_cursor` and `last_synced_at`). Switch `PRAGMA journal_mode = DELETE`, verify `PRAGMA integrity_check === 'ok'`, close handle, enforce `0o600`, and atomically `fs.renameSync` to `wb2-backup-YYYY-MM-DDTHH-MM-SS-mmmZ.sqlite` (cleaning up temp files in `finally` on failure). |
| Persistence, directory guardrails & `WB2_BACKUP_DIR` (`Q4`, `Q7`, `G2`, `G7`) | Singleton `backup_settings` table (`id = 1`, forward-only Drizzle migration `0004_*`) storing `auto_backup_enabled` (boolean default `true`), `backup_dir` (nullable text; `null` means default `<dbDir>/backups`), `retention_count` (integer `1`..`365`, default `14`), `last_backup_at`, `last_backup_filename`, `last_backup_size_bytes`, `last_backup_trigger` (`'manual' \| 'post-sync'`), `last_error_at`, `last_error_message`, and `updated_at`. Non-empty `WB2_BACKUP_DIR` overrides `backup_dir` (`isEnvOverride: true`, directory input read-only with override badge in UI). Validation rejects empty strings, null bytes, symlinks on any existing path component, filesystem root, repository root, and the live `wb2.sqlite` parent directory (`path.dirname(dbPath)`), creating missing directories with `0o700` on POSIX. |
| Rolling retention & UI snapshot deletion (`Q4`, `Q7`, `G2`, `G3`) | Rolling retention prunes oldest `wb2-backup-*.sqlite` files beyond `retentionCount` (sorted deterministically by UTC filename via `compareUtf16`), never deleting `wb2-pre-restore-*.sqlite` safety snapshots or non-WB2 files. `GET /api/backups` lists both `wb2-backup-*.sqlite` (`kind: 'backup'`) and `wb2-pre-restore-*.sqlite` (`kind: 'pre-restore'`) newest-first. Settings UI renders an accessible inline two-step `[Delete]` → `[Confirm delete]` / `[Cancel]` control per snapshot calling `DELETE /api/backups/snapshots/:filename`, which enforces `^wb2-(?:backup\|pre-restore)-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sqlite$`, rejects symlinks/traversal (`400`), returns `404` if missing, and clears `last_backup_filename` only if that exact file was deleted while keeping `last_backup_at` intact for 24h debounce honesty. |
| Verified offline restore & PID/lock guard (`Q5`, `Q8`, `G4`) | `apps/server/src/index.ts` writes `<dbPath>.server.pid` (`{ pid, startedAt, dbPath }`, `0o600`) for file-backed DBs on startup and removes it on shutdown. `wb2 restore <snapshot-path> [--db <path>] [--backup-dir <dir>] [--yes] [--format json\|markdown]` validates snapshot readability, non-symlink status, `PRAGMA integrity_check === 'ok'`, and required WB2 tables; checks `<targetDbPath>.server.pid` (`process.kill(pid, 0)`, treating `ESRCH` as stale and `EPERM` as live) plus `BEGIN EXCLUSIVE` on existing target DB; returns a read-only dry-run preview (`applied: false`, row counts, date span) when `--yes` is omitted; and with `--yes` writes an unpruned `wb2-pre-restore-<UTC-timestamp>.sqlite` safety snapshot first (if target DB exists), removes stale `-wal`/`-shm`, swaps atomically via temp file (`0o600`), and opens `createDb(targetDbPath)` + `close()` to apply forward Drizzle migrations. Settings UI renders `[Copy Restore Command]` per snapshot copying `pnpm wb2 restore "<fullPath>" --yes`. |
| Cross-layer boundaries & security contracts (`G5`, `G6`, `G7`) | Expo-portable `@wb2/core` additions in `packages/core/src/types/backup.ts`, `packages/core/src/api/backup-client.ts`, `packages/core/src/hooks/backup-mutations.ts`, and `packages/core/src/api/paths.ts`; `wb2Keys.backups()` included in `WB2_SYNCED_DATA_QUERY_KEYS`; CLI subcommands extracted to `apps/server/src/backup/cli.ts`; `PUT /api/backups/settings`, `POST /api/backups/run`, and `DELETE /api/backups/snapshots/:filename` added to `EXPECTED_MUTATING_ROUTES` in `apps/server/src/__tests__/security-contracts.test.ts`; Settings draft form keyed on server-authoritative fields. |
| Domain docs (`Q9`) | **Backup Snapshot** added to `GLOSSARY.md` (with its disallowed synonyms recorded there); rationale captured in `docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md`. |
| Out of scope | Zero changes to `gh-pages` or `oauth-client.json`, zero edits to existing Drizzle migrations `0000`–`0003`, zero new third-party npm dependencies (`package.json` and `pnpm-lock.yaml` untouched), and zero live in-server database hot-swap routes. |

## Grill

**Recorded:** Dec 30, 2026 04:59:55 AM PST

### Design tree

```text
Issue #46 (Scrubbed SQLite Backup Snapshots & Offline Restore)
├── Domain docs (Q9 — Wave 0, complete)
│   ├── GLOSSARY.md (Backup Snapshot)
│   └── docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md
├── Shared Expo-portable contracts (@wb2/core — Wave 1)
│   ├── packages/core/src/types/backup.ts (BackupSettings, BackupSnapshotInfo, BackupStatusResponse, UpdateBackupSettingsInput, RunBackupResponse, DeleteBackupSnapshotResponse)
│   ├── packages/core/src/api/paths.ts (BACKUPS_PATH, BACKUP_SETTINGS_PATH, BACKUP_RUN_PATH, buildBackupSnapshotPath)
│   ├── packages/core/src/api/backup-client.ts + api/index.ts (createBackupClientMethods)
│   └── packages/core/src/hooks/keys.ts + index.ts + backup-mutations.ts (wb2Keys.backups in WB2_SYNCED_DATA_QUERY_KEYS)
├── Persistence & migration (apps/server — Wave 1)
│   ├── apps/server/src/db/schema.ts (backupSettings singleton table)
│   └── apps/server/drizzle/0004_*.sql + meta/* (forward-only migration via drizzle-kit)
├── Backup & restore engine (apps/server/src/backup/ — Wave 1)
│   ├── settings.ts (backup_settings CRUD, WB2_BACKUP_DIR override, strict path validation, retention range 1..365)
│   ├── engine.ts (online .backup(), single-tx secret scrubbing, journal_mode=DELETE, integrity_check, 0o600, atomic rename, retention pruning, list/delete, single-flight post-sync debounce)
│   ├── restore.ts (server PID guard, BEGIN EXCLUSIVE check, snapshot schema/integrity preview, unpruned wb2-pre-restore-*.sqlite, -wal/-shm cleanup, atomic swap, createDb migration)
│   └── cli.ts (wb2 backup [--list] [--db] [--backup-dir] [--format], wb2 restore <path> [--db] [--backup-dir] [--yes] [--format])
├── Server wiring & HTTP routes (apps/server — Wave 1)
│   ├── apps/server/src/index.ts (<dbPath>.server.pid lifecycle)
│   ├── apps/server/src/routes/backup.ts (GET /api/backups, PUT /api/backups/settings, POST /api/backups/run, DELETE /api/backups/snapshots/:filename)
│   ├── apps/server/src/routes/auth-sync.ts + oauth-callback.ts + cli.ts (post-sync auto-backup hook)
│   ├── apps/server/src/app.ts (registerBackupRoutes)
│   └── .env.example (commented WB2_BACKUP_DIR example)
├── Settings UI (apps/web — Wave 2)
│   └── apps/web/src/features/settings/DatabaseBackupsPanel.tsx + SettingsView.tsx
│       ├── Last backup status + non-blocking error banner
│       ├── Auto-backup toggle, directory input (read-only + badge on WB2_BACKUP_DIR), keep count (1..365)
│       ├── [Backup Now] action
│       └── Snapshot list (backup + pre-restore badges, size, UTC/local timestamp, [Copy Restore Command], inline two-step [Delete])
└── Verification & tests
    ├── apps/server/src/__tests__/backup-engine.test.ts (settings bounds, scrubbing, sync_state reset, retention, delete allowlist, auto-backup debounce & failure isolation)
    ├── apps/server/src/__tests__/backup-restore.test.ts (PID guard, ESRCH/EPERM, BEGIN EXCLUSIVE, dry-run preview, --yes apply, pre-restore safety copy, WAL cleanup, older schema migration)
    ├── apps/server/src/__tests__/backup-routes.test.ts + security-contracts.test.ts (HTTP routes, CSRF 403, strict JSON 415)
    ├── apps/web/src/features/settings/__tests__/DatabaseBackupsPanel.test.tsx (RTL)
    └── apps/web/e2e/ (Playwright backup card flow)
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Single-tx credential scrub on temp copy + `PRAGMA journal_mode = DELETE` + `PRAGMA integrity_check === 'ok'` + `0o600` + atomic rename + `finally` cleanup | Decisions / Phase 1 & 2 |
| G2 | Critical | Strict path guardrails (no symlink, root, repo root, or live DB dir) + strict basename regex allowlist on `DELETE /api/backups/snapshots/:filename` | Decisions / Phase 1 & 2 |
| G3 | Critical | Per-handle single-flight auto-backup, skip `:memory:` without explicit dir, non-blocking sanitized error recording, keep `last_backup_at` on manual delete | Decisions / Phase 1 & 2 |
| G4 | Critical | `<dbPath>.server.pid` (`ESRCH` stale, `EPERM` live) + `BEGIN EXCLUSIVE` + read-only dry-run default + unpruned `wb2-pre-restore-*.sqlite` + `-wal`/`-shm` cleanup + `createDb` migration | Decisions / Phase 1 & 2 |
| G5 | Critical | Add all 3 mutating backup routes to `EXPECTED_MUTATING_ROUTES` in `security-contracts.test.ts` and keep `@wb2/core` Expo-portable | Decisions / Phase 1 & 2 |
| G6 | Low-risk | Split CLI handlers into `apps/server/src/backup/cli.ts` and add focused `@wb2/core` backup files to stay under ESLint `max-lines: 500` | Decisions / Phase 1 & 2 |
| G7 | Low-risk | Key `DatabaseBackupsPanel` draft state on server-authoritative fields, add `wb2Keys.backups()` to `WB2_SYNCED_DATA_QUERY_KEYS`, and use semantic `--wb2-*` tokens only | Decisions / Phase 3 |

### Remaining (Other → Open Questions)

_(None — zero `Other` recommendations or blocking Open Questions remain.)_

## Wave 0: Triage, Domain Docs & Plan <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 30, 2026 04:59:55 AM PST

### Phase 0: Issue Triage, Domain Docs & Grilled Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 30, 2026 04:59:55 AM PST

- [x] Create branch `feature/sqlite-backup-and-restore` off `main` (`9da96cd`)
- [x] Add **Backup Snapshot** canonical term to `GLOSSARY.md`
- [x] Create `docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md`
- [x] Claim issue `#46` (`@me`, `ready-for-agent`, `work-started`; removed `needs-triage`) and post Wave 0 kickoff / Agent Brief comment
- [x] Author and same-turn grill `plans/sqlite-backup-and-restore.md`, update `plans/README.md`

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` — **PASS** (exit `0`, `[PASS] Role 'planner' write-scope check passed.`).
- `node scripts/validate-repo.mjs` — **PASS** (exit `0`, 9/9 checks passed: `Plan Indexes`, `Archived Plans Hygiene` [32 archived], `Repo Skills & CLAUDE.md Import`, `DESIGN.md Token Parity`, `Debug Probe Scan`, `Relative Markdown Links` [56 files, 0 broken], `Workflow Expression Safety` [5 files], `Hooks & Glossary _Avoid_ Scan` [20 `_Avoid_` terms], `Dependabot Config Policy`).

#### Phase Summary

Created branch `feature/sqlite-backup-and-restore` off `main@9da96cd` (after cleaning up the untracked `.context-graph/index.sqlite` cache created during pre-flight query), added **Backup Snapshot** to `GLOSSARY.md`, recorded `docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md`, claimed issue `#46` (`@me`, `ready-for-agent`, `work-started`; removed `needs-triage`), posted Wave 0 kickoff comment ([`issuecomment-8221670722`](https://github.com/GCherry/win-by-two/issues/46#issuecomment-8221670722)), updated `plans/README.md`, and authored/grilled `plans/sqlite-backup-and-restore.md` (`0` blocking Open Questions). First `validate-repo.mjs` pass caught two `_Avoid_` terms quoted inside the `Domain docs (Q9)` row; removed them and verified 9/9 pass. Ready for user Wave 0 approval before Wave 1 begins.

## Wave 1: Core Contracts, Migration `0004`, Backup/Restore Engine, HTTP Routes & CLI <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 05:05:17 AM PST

### Phase 1: Dependencies, `@wb2/core` Contracts, Migration `0004` & Failing-Before Tests (Red)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 05:05:17 AM PST

- [x] Run `pnpm install --frozen-lockfile` in `/home/antigravity/GCherry/win-by-two` (do not modify `package.json` or `pnpm-lock.yaml`)
- [x] Add Expo-portable backup DTOs in `packages/core/src/types/backup.ts` (re-exported from `packages/core/src/types/index.ts`), route constants/builders in `packages/core/src/api/paths.ts`, client methods in `packages/core/src/api/backup-client.ts` (wired into `packages/core/src/api/index.ts`), and query/mutation options in `packages/core/src/hooks/keys.ts` (`wb2Keys.backups()` added to `WB2_SYNCED_DATA_QUERY_KEYS`), `packages/core/src/hooks/index.ts`, and `packages/core/src/hooks/backup-mutations.ts`
- [x] Add singleton `backupSettings` table definition to `apps/server/src/db/schema.ts` and generate forward-only Drizzle migration `apps/server/drizzle/0004_whole_red_ghost.sql` + `meta/0004_snapshot.json` + `_journal.json` via `pnpm --filter @wb2/server exec drizzle-kit generate` (leaving migrations `0000`–`0003` untouched)
- [x] Add failing-before tests in `apps/server/src/__tests__/backup-engine.test.ts`, `apps/server/src/__tests__/backup-restore.test.ts`, and `apps/server/src/__tests__/backup-routes.test.ts`, plus add `PUT /api/backups/settings`, `POST /api/backups/run`, and `DELETE /api/backups/snapshots/:filename` to `EXPECTED_MUTATING_ROUTES` in `apps/server/src/__tests__/security-contracts.test.ts`
- [x] Run targeted Vitest suites and confirm failing-before results against unimplemented engine/routes

#### Verification Plan

- `pnpm install --frozen-lockfile` — **PASS** (exit `0`, `+492` packages, `package.json` & `pnpm-lock.yaml` untouched).
- `pnpm --filter @wb2/server exec drizzle-kit generate` — **PASS** (exit `0`, generated `0004_whole_red_ghost.sql`; `0000`–`0003` untouched).
- Red run: `pnpm --filter @wb2/server exec vitest run src/__tests__/backup-engine.test.ts src/__tests__/backup-restore.test.ts src/__tests__/backup-routes.test.ts src/__tests__/security-contracts.test.ts` — **expected fail** (exit `1`, `4 failed (4)`: missing `../backup/engine.js` across 3 suites + missing `PUT /api/backups/settings` in `security-contracts.test.ts`).
- Adjustable settings covered at both ends and invalid edges in `backup-engine.test.ts`:
  - `retentionCount`: valid bounds `1`, default `14`, `365`; rejected `0`, `-1`, `366`, `14.5`, `NaN`, `'14'`.
  - `autoBackupEnabled`: `true` (runs post-sync when ≥24h stale) and `false` (skips auto-backup while manual runs succeed).
  - `backupDir`: `null` default (`<dbDir>/backups`), custom dir auto-created `0o700`, `WB2_BACKUP_DIR` override (`isEnvOverride: true`), rejected empty/whitespace/null-byte/symlink/symlink-ancestor/filesystem-root/repo-root/live-DB-parent/db-file paths.
- Secret scrubbing, single-file `journal_mode=delete`, `PRAGMA integrity_check='ok'`, `0o600`, retention pruning (`wb2-backup-*.sqlite` only), and allowlisted deletion (`200`/`400`/`404`, `lastBackupAt` preserved) verified.

#### Phase Summary

Installed workspace dependencies with frozen lockfile, shipped Expo-portable `@wb2/core` backup contracts/API/hooks (and updated `packages/core/src/__tests__/hooks.test.ts` for `8` synced roots including `wb2Keys.backups()`), generated forward-only migration `0004_whole_red_ghost.sql`, and confirmed failing-before Red tests before implementing Phase 2.

### Phase 2: Server Backup/Restore Engine, Post-Sync Hook, Routes & `wb2` CLI (Green)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 05:06:59 AM PST

- [x] Implement `apps/server/src/backup/settings.ts` (singleton read/init/update, `WB2_BACKUP_DIR` override, directory safety validator, POSIX `0o700` auto-create, retention validation `1`–`365`)
- [x] Implement `apps/server/src/backup/engine.ts` (`createBackupSnapshot`, `listBackupSnapshots`, `deleteBackupSnapshot`, `pruneBackupSnapshots`, `getBackupStatus`, `maybeRunPostSyncAutoBackup` with per-handle `createDbSingleFlight`, 24h debounce, `:memory:` skip unless explicit dir, non-blocking sanitized error capture)
- [x] Implement `apps/server/src/backup/restore.ts` (`writeServerPidFile` / `removeServerPidFile` / `assertServerNotRunning`, `inspectBackupSnapshot`, `restoreFromBackupSnapshot` with `BEGIN EXCLUSIVE`, symlink target rejection, corrupt-target recovery saving `wb2-pre-restore-corrupt-*.bak`, dry-run preview default, unpruned `wb2-pre-restore-<UTC-timestamp>.sqlite`, `-wal`/`-shm` cleanup, atomic temp-file swap with `0o600`, and `createDb` forward migration)
- [x] Implement `apps/server/src/backup/cli.ts` and wire `wb2 backup` (`--list`, `--db`, `--backup-dir`, `--format`, `--markdown`) and `wb2 restore <snapshot-path>` (`--db`, `--backup-dir`, `--yes`, `--format`, `--markdown`) plus post-sync hook in `apps/server/src/cli.ts`
- [x] Add `apps/server/src/routes/backup.ts` (`GET /api/backups`, `PUT /api/backups/settings`, `POST /api/backups/run`, `DELETE /api/backups/snapshots/:filename`), register it in `apps/server/src/app.ts`, wire PID file lifecycle in `apps/server/src/index.ts`, and wire post-sync `maybeRunPostSyncAutoBackup` in `apps/server/src/routes/auth-sync.ts` and `apps/server/src/routes/oauth-callback.ts` (`scheduleAutoSync`)
- [x] Document commented `# WB2_BACKUP_DIR=` in `.env.example`

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/backup-engine.test.ts src/__tests__/backup-restore.test.ts src/__tests__/backup-routes.test.ts src/__tests__/security-contracts.test.ts` — **PASS** (exit `0`, `4 passed (4)`, `18 passed (18)` initially; expanded to `6/6` in `backup-restore.test.ts` after corrupt-DB & symlink-target hardening).
- `pnpm --filter @wb2/core test && pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/server typecheck` — **PASS** (exit `0`, `@wb2/core` `4/4` files & `41/41` tests).
- `pnpm wb2 backup --help && pnpm wb2 restore --help` — **PASS** (exit `0`).
- `npx eslint apps/server/src/cli.ts apps/server/src/backup/engine.ts apps/server/src/backup/settings.ts apps/server/src/backup/restore.ts apps/server/src/backup/cli.ts apps/server/src/routes/backup.ts` — **PASS** (exit `0`, `0` errors / `0` warnings).
- `apps/server/src/__tests__/db.test.ts` updated to include `backup_settings` in the exact SQLite table list assertion.

#### Phase Summary

Implemented the backup/restore engine, HTTP routes, PID guard, CLI commands, and post-sync hooks across all sync paths. Fixed three issues found on the first Green run (`runSerialized` unhandled rejection on derived queue promise, chronological `createdAt`-first sorting in `listBackupSnapshots`, and removing a double DB open on pre-restore), plus aligned `backup-restore.test.ts` (`rowid` delete on `__drizzle_migrations`) and `backup-routes.test.ts` (`FitbodMcpClient` `listTools`/`callTool`/`close` shape). After planning review, hardened `restore.ts` to reject symlink target DB paths (`400`) and recover corrupted target DBs (`SQLITE_NOTADB`/`SQLITE_CORRUPT`) by preserving `wb2-pre-restore-corrupt-<UTC>.bak` (`0o600`) instead of failing on lock/open checks.

## Wave 2: Settings UI Card, E2E Verification & Quality Gates <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 05:08:57 AM PST

### Phase 3: `DatabaseBackupsPanel` UI, RTL Tests, Playwright E2E & Full `pnpm verify`

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 05:08:57 AM PST

- [x] Implement `apps/web/src/features/settings/DatabaseBackupsPanel.tsx` and `apps/web/src/features/settings/BackupSnapshotsList.tsx` using semantic `--wb2-*` Tailwind tokens (per `DESIGN.md`) and mount it inside `apps/web/src/features/settings/SettingsView.tsx`:
  - Status header showing last **Backup Snapshot** timestamp, trigger badge (`Manual` / `Post-sync`), and visible non-blocking warning banner when `lastErrorMessage` or `directoryError` is set
  - Settings form (`noValidate` for accessible inline validation banner) keyed on `${settings.updatedAt}:${settings.effectiveBackupDir}:${settings.isEnvOverride}` with auto-backup toggle, directory input (read-only with `Overridden by WB2_BACKUP_DIR` badge when overridden), retention count input (`1`–`365`), and inline validation feedback
  - Primary `[Backup Now]` button calling `POST /api/backups/run`
  - Snapshot list distinguishing `Backup` and `Pre-restore` badges, displaying timestamp and size, one-click `[Copy Restore Command]` (`pnpm wb2 restore "<fullPath>" --yes`), and accessible inline two-step `[Delete]` → `[Confirm delete]` / `[Cancel]` button per snapshot (with item-specific `aria-label` attributes)
- [x] Add RTL component tests in `apps/web/src/features/settings/__tests__/DatabaseBackupsPanel.test.tsx` covering status/error rendering, `WB2_BACKUP_DIR` read-only override, retention bounds (`1` and `365`), `[Backup Now]`, `[Copy Restore Command]`, and two-step `[Delete]` (`Cancel` keeps item, `Confirm delete` calls DELETE and refreshes list)
- [x] Add Playwright E2E test coverage in `apps/web/e2e/app-shell.spec.ts` verifying the Database Backups panel renders, creates a snapshot, copies the restore command, cancels delete, and confirms delete against the live local server
- [x] Check off verified acceptance checkboxes on GitHub issue `#46` and run full verification gates (`pnpm verify`, `pnpm test:e2e`, `guard.py --check-probes`)

#### Verification Plan

- `pnpm exec eslint . --max-warnings 0` — **PASS** (exit `0`, `0` errors, `0` warnings; `apps/server/src/backup/pid-guard.ts` extracted so `restore.ts` stays comfortably under `max-lines: 500`).
- `pnpm verify` — **PASS** (exit `0`): lint, typecheck, build, tests (`@wb2/core` `4/4` files & `41/41` tests; `@wb2/web` `7/7` files & `48/48` tests; `@wb2/server` `38 passed | 2 skipped` / `40` files & `256 passed | 2 skipped` / `258` tests — live Fitbod/Google tests skipped as expected), and `pnpm validate:repo` (`9/9` PASS).
- `pnpm test:e2e` (Playwright Chromium v1260) — **PASS** (exit `0`, `8 passed (12.4s)`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two --base main` — **PASS** (exit `0`, `[PASS] Zero [DEBUG-...] probes detected.`).
- `git diff --stat main` — zero edits to `gh-pages`, `oauth-client.json`, `package.json`, `pnpm-lock.yaml`, or migrations `0000`–`0003`.

#### Phase Summary

Implemented `DatabaseBackupsPanel` + `BackupSnapshotsList` (with `noValidate` on the settings form so out-of-range retention values render the themed inline error banner instead of native tooltip popups, and zero idle `role="status"` elements so `SettingsView.test.tsx` stays unique). Added RTL and live Playwright E2E coverage (scoped cancel/confirm delete locators to `backup-snapshot-row` to avoid strict-mode collision with the status toast).

**Reviewer Round 1 Remediation (completed before Round 2):**
- **Raw-byte secret scrubbing:** Enabled `PRAGMA foreign_keys = ON`, `PRAGMA secure_delete = ON`, and `VACUUM` after `PRAGMA journal_mode = DELETE` in `scrubBackupDatabase` (`apps/server/src/backup/engine.ts`), updated ADR-0006, and added raw-byte assertions covering both live and previously rotated deleted tokens in `backup-engine.test.ts`.
- **Local-only corrupt target preservation:** Moved `preserveCorruptTargetCopy` in `apps/server/src/backup/restore.ts` strictly beside `resolvedTarget` (never into `backupDir` / `WB2_BACKUP_DIR`), copied via `O_CREAT|O_EXCL|O_NOFOLLOW` `0o600` (`copyFileStrict0600`), and reused `copyFileStrict0600` for atomic restore temp files.
- **Directory & path guard hardening:** Moved `chmodSync(0o700)` strictly inside the missing-directory creation branch in `apps/server/src/backup/settings.ts` (wrapping mkdir/chmod failures as `400`), exported `assertNoUserSymlinkComponents` and enforced it + null-byte checks on `snapshotPath` and `targetDbPath` in `restore.ts`.
- **PID-file lifecycle & module split:** Moved `writeServerPidFile` into the `serve(...)` listening callback and delayed `removeServerPidFile` until after `server.close` + `dbHandle.close()` in `apps/server/src/index.ts`; extracted PID helpers into `apps/server/src/backup/pid-guard.ts` failing closed (`409`) on unreadable/malformed PID files.
- **Shared `@wb2/core` helpers & CLI/UI polish:** Exported `BACKUP_RETENTION_MIN`/`MAX` from `@wb2/core/types`, `formatBytes` from `@wb2/core/format`, reused `composeMutationCallbacks` across `backup-mutations.ts`, rejected unknown flags and rendered markdown directory warnings / workout date spans in `apps/server/src/backup/cli.ts`, added `role="alert"` on `backup-error-banner`, fixed custom directory helper copy, and only marked `Copied` when clipboard write resolves.
- **Test coverage:** Added pre-existing `0o755` dir retention, failure temp-file cleanup, non-latest/pre-restore delete metadata preservation, symlinked-ancestor/null-byte/malformed-PID/unknown-flag checks, fresh auto-backup coverage for `POST /api/sync`, `POST /api/sync/google-health`, and `/auth/google/callback` `scheduleAutoSync` (removing `process.env` mutation), plus RTL checks for bounds `0`/`1`/`365`/`366`, `role="alert"`, custom dir copy, and clipboard failure fallback.

## Final Recap

- **Delivered for `#46`:** Crash-consistent, secret-scrubbed SQLite **Backup Snapshots** via `better-sqlite3` `.backup()` with `PRAGMA foreign_keys = ON`, `PRAGMA secure_delete = ON`, `journal_mode = DELETE`, and `VACUUM`, automatic 24-hour debounced post-sync scheduling (enabled by default, non-blocking on error, wired across `/api/sync`, `/api/sync/fitbod`, `/api/sync/google-health`, OAuth callback `scheduleAutoSync`, and `wb2 sync`), dedicated singleton `backup_settings` table (Drizzle migration `0004_whole_red_ghost.sql`), `WB2_BACKUP_DIR` env override, strict directory safety guardrails (preserving pre-existing directory permissions), rolling retention pruning (`1`–`365`, default `14`, `wb2-backup-*.sqlite` only), Settings UI card with inline two-step `[Delete]` and one-click `[Copy Restore Command]`, and verified offline `wb2 restore` CLI with `apps/server/src/backup/pid-guard.ts` live-PID guard (failing closed on malformed PID files), `BEGIN EXCLUSIVE` check, dry-run preview default (`--yes` to apply), local-only `0o600` corrupt-DB `.bak` recovery, unpruned `wb2-pre-restore-*.sqlite` safety copy, `-wal`/`-shm` cleanup, `0o600` POSIX permissions, and forward `createDb` migrations.
- **Verification:** `pnpm exec eslint . --max-warnings 0` exit `0` (`0` warnings), `pnpm verify` exit `0` (`@wb2/core` 41/41, `@wb2/web` 48/48, `@wb2/server` 256 passed / 2 live skipped, `validate:repo` 9/9), `pnpm test:e2e` exit `0` (`8 passed (12.4s)`), `guard.py --check-probes` exit `0`.
- **Review & Acceptance:** Reviewer Round 2: Standards `PASS` + Spec `PASS` (`0` blocking at `0dd5c2c`); Planner Acceptance Check `T4`: `ALL MET` (20/20 checkboxes, 17/17 Verification Plan items).
- **Skipped / Deferred:** Opt-in live integration tests (`fitbod.live.test.ts`, `google.live.test.ts`) were skipped per `docs/agents/project-profile.md`.

## Deployment Plan

- Local-first change (two-way door via PR revert; forward-only migration `0004_whole_red_ghost.sql` creates `backup_settings` automatically on next `wb2-server` or `wb2` CLI startup via `createDb`).
- After merging to `main`, restart `wb2-server` so migration `0004_whole_red_ghost.sql` runs and `<dbPath>.server.pid` tracking activates. Optionally set `WB2_BACKUP_DIR` in `.env` (or configure the folder inside Settings → **Database Backups**).
- No changes to `gh-pages`, `oauth-client.json`, or external hosting.
