---
status: accepted
---

# Always scrub credentials from SQLite Backup Snapshots and keep restore CLI-offline

Win By Two creates each **Backup Snapshot** using `better-sqlite3`'s online `.backup()` API into a temporary `0o600` file, scrubs credentials on that temporary copy, converts the copy to `journal_mode = DELETE` (a single self-contained file without `-wal`/`-shm` sidecars), and verifies `PRAGMA integrity_check` before atomically renaming it into the configured backup directory. Before rename, a single transaction on the temporary copy deletes `oauth_tokens` and `oauth_refresh_locks`, nulls the four API key columns in `llm_settings` (`gemini_api_key`, `anthropic_api_key`, `openai_api_key`, and `openai_compatible_api_key`), and resets `sync_state.status` to `'disconnected'` while clearing `last_error_code` and `last_error_message` and preserving `sync_cursor` and `last_synced_at`. Keeping `sync_cursor` and `last_synced_at` while marking `sync_state.status = 'disconnected'` ensures [`getSyncSourceStatuses`](../../apps/server/src/db/settings.ts) reports an honest disconnected state after restore while reconnecting resumes incremental sync instead of triggering full history backfills.

Database restore runs exclusively offline through the `wb2 restore` CLI rather than an in-app HTTP route. `wb2 restore` verifies snapshot readability, non-symlink status, `PRAGMA integrity_check === 'ok'`, and required tables from [`apps/server/src/db/schema.ts`](../../apps/server/src/db/schema.ts), checks both a `<dbPath>.server.pid` live-process guard and SQLite `BEGIN EXCLUSIVE` locking against the target database, defaults to a read-only dry-run preview unless `--yes` is passed, writes an unpruned `wb2-pre-restore-<UTC-timestamp>.sqlite` safety snapshot before swapping, removes stale `-wal`/`-shm` sidecars, enforces POSIX `0o600`, and calls [`createDb`](../../apps/server/src/db/client.ts) to apply any newer forward-only Drizzle migrations. The Settings UI handles configuration, manual snapshot creation, snapshot deletion (strictly allowlisted to managed basenames), and one-click copyable `wb2 restore` commands.

## Considered options

- **Unredacted token backups or opt-in `--include-secrets` snapshots.** Rejected because cloud-synced folders (OneDrive, Dropbox, iCloud, Google Drive) are a primary destination for **Backup Snapshots**, leaking live OAuth tokens and BYO LLM API keys there is an unacceptable exposure risk, and Fitbod's single-use rotating refresh tokens ([ADR-0005](./0005-local-bff-oauth-security-and-cache-first-cli.md)) become invalid and trigger replay revocation as soon as the live database rotates.
- **In-app live server restore button.** Rejected because routes hold direct references to the open WAL-mode `better-sqlite3` handle from [`createDb`](../../apps/server/src/db/client.ts); hot-swapping an active database file introduces live-inode divergence on POSIX, file-lock errors on Windows, and unnecessary server complexity for a rare recovery path that must also work when the web UI cannot boot.
- **Storing backups in WAL mode alongside `-wal` / `-shm` sidecars.** Rejected because cloud-sync clients syncing multi-file SQLite WAL sidecars risk mid-write file-lock corruption.

## Consequences

- Every **Backup Snapshot** is safe by construction for local or cloud-synced folders and preserves all **Workouts**, **Activities**, **Health Metrics**, **Deduplication Overrides**, **Conversations**, settings, and sync cursors.
- After restoring a **Backup Snapshot**, users reconnect Fitbod, Google Health, and (if needed) Google Drive once, and re-enter any SQLite-saved BYO LLM API keys not supplied via `.env`; incremental sync resumes from the preserved cursors.
- All schema evolution remains forward-only under [ADR-0001](./0001-sqlite-si-and-expo-portable-core.md), allowing older **Backup Snapshots** to upgrade automatically when opened by [`createDb`](../../apps/server/src/db/client.ts).
