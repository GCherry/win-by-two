# Win By Two (WB2)

Local-first fitness tracker and query UI combining **Fitbod MCP** and the **Google Health API**, backed by an embedded SQLite cache (`./data/wb2.sqlite`, WAL mode).

## Overview

- **Fitbod MCP (`fitbod`):** Workouts, sets/reps/weight, personal records (PRs), muscle balance snapshots, and Strength Score over Streamable HTTP.
- **Google Health API (`google-health`):** Fitbit and Google Health biometrics (steps, active zone minutes, calories, sleep stages, HRV, resting heart rate, weight, body fat) and non-Fitbod Activities (successor to the retired legacy Fitbit Web API and deprecated Google Fit REST API).
- **Local-only storage & security:** Rotating OAuth tokens, synced records (with lossless `raw_json` snapshots), settings, targets, deduplication overrides, Conversations, and optional write-only BYO LLM API keys stay in your local SQLite database (`0o700` dir / `0o600` DB permissions on POSIX, with SQLite-backed cross-process refresh-token locking between `wb2-server` and `wb2 sync`). Mutating localhost routes enforce same-origin CSRF checks (`Sec-Fetch-Site` / allowlisted loopback `Origin`) and strict `Content-Type: application/json` (`415` on non-JSON bodies).

## Features

- **Main Cockpit Dashboard:**
  - Persistent Left Icon Rail and top bar with `7D` | `30D` | `90D` | `YTD` | `All` windows, **US Imperial / Metric** toggle, and 2 palettes (`Mint · Gold · Black`, `Gold · Black · White`) × **Dark / Light** mode.
  - Overview rings, Daily Targets (raw sleep, HRV, RHR, body composition, and calories compared against your personal 30-day baselines — no fabricated readiness or sleep scores), Dual-Wave Volume × HRV chart, Recent PRs, Muscle Load `< 60%` under-hit callouts, Attendance Calendar, and a docked **Ask WB2** Right-Rail widget.
- **Workouts & Biometrics Feed:**
  - Unified timeline combining Fitbod Workouts and Google Health Activities with lazy set-by-set drill-down and PR badges, filterable **PR History** tab, and **Daily Biometrics** table.
- **Lossless Deduplication Engine:**
  - Automatically flags overlapping Fitbod ↔ Google Health sessions (`±15m` start / `±20%` duration) and duplicate in-source cardio (`±5m`) without deleting source rows. Users can inspect duplicate groups, switch the preferred primary record, or persist transitive **Keep both** overrides (`dedup_overrides`).
- **Ask WB2 (No-LLM, Local CLI, Ollama & BYO API Keys):**
  - **No-LLM mode (default):** Displays per-source freshness, a **Refresh / Sync** button, 6 one-click copy benchmark question chips, and full local SQLite **Conversation** history (auto-titles, 10-message rolling context window, Markdown copy, single delete, confirmed clear-all).
  - **Local IDE / Antigravity Chat:** Use `pnpm wb2 query ...` and [`.agents/skills/ask-wb2/SKILL.md`](.agents/skills/ask-wb2/SKILL.md) to answer questions directly from SQLite with zero extra API keys.
  - **In-app LLM providers (optional):** Connect local **Ollama** (with `/api/tags` model auto-discovery and automatic structured snapshot fallback when a model lacks tool calling) or a **BYO API Key** provider (**Gemini**, **Anthropic**, **OpenAI**, or **OpenAI-compatible**). Responses stream live via SSE (`POST /api/ask/stream`) over 8 typed read-only SQLite query tools, render a collapsible **"Data used"** provenance block on each assistant reply (queried tools, date window, per-source freshness, provider/model, and fallback mode), and handle partial-source states gracefully when one integration is disconnected or expired.
- **Resilient Sync:**
  - Parallel per-source sync with stale-only auto-sync on app open (`> 60m`), resumable checkpointed Fitbod backfill with cache skipping and `Retry-After` pacing, Google Health `dailyRollUp` / `reconcile` sync, proactive `≤ 24h` expiry badges, and non-blocking reconnect banners for 7-day OAuth expiry.
- **Excel (`.xlsx`) & Google Sheets Export:**
  - Accessible **Export** modal (from both the Top Bar and Left Icon Rail) powered by a shared server-side `exceljs` 6-tab workbook builder (`Summary Report`, `Daily Rollup`, `Workouts`, `Workout Sets`, `Activities`, `PRs`) with `Full Workbook` and `Shareable Report` presets, custom tab selection, active/custom date ranges, active Settings units, native Excel numeric/date types, AutoFilter, frozen headers, formula-injection neutralization, and per-Sync Source freshness metadata (100% **No-LLM** native).
  - Always-available offline `.xlsx` downloads from the local SQLite cache plus optional one-click **Export to Google Sheets** via an isolated `google-drive` OAuth flow (`drive.file` scope, strictly separated from Google Health API `v4`).
- **Database Backups & Offline Restore:**
  - Automatic post-sync **Backup Snapshots** run at most once every 24 hours whenever a sync succeeds (enabled by default, non-blocking on error), alongside manual **Backup Now** runs in **Settings -> Database Backups** and `pnpm wb2 backup`.
  - Every snapshot uses SQLite's online `.backup()` API, scrubs `oauth_tokens`, `oauth_refresh_locks`, and SQLite-saved LLM API keys (`PRAGMA secure_delete = ON` + `VACUUM`), resets `sync_state` to disconnected while preserving sync cursors, converts to single-file `DELETE` journal mode, verifies `PRAGMA integrity_check`, and writes with POSIX `0o600` permissions so snapshots are safe for OneDrive, Dropbox, iCloud, or external folders.
  - Configurable destination (`./data/backups` default, `WB2_BACKUP_DIR` env override), rolling retention (`1`-`365`, default `14`, never pruning `wb2-pre-restore-*.sqlite` safety copies), inline two-step snapshot deletion, one-click copyable restore commands, and an offline `wb2 restore` CLI guarded by live-server PID (`<dbPath>.server.pid`) and `BEGIN EXCLUSIVE` lock checks.

## Local Setup

> **Never commit** `client_secret.json`, `.env`, OAuth token caches, SQLite databases, or downloaded health data exports. Each local checkout supplies its own credentials.

### Prerequisites & Quick Start

1. Install **Node.js 22+** (`>=22.22.2`) and **pnpm** (pinned in `package.json`).
2. Install dependencies and start the local server (`http://127.0.0.1:8765`) and web UI (`http://127.0.0.1:5173`):

```bash
pnpm install --frozen-lockfile
pnpm dev
```

3. Open `http://127.0.0.1:5173` and go to **Settings -> Data Sources & Connections** to connect Fitbod MCP and Google Health independently.

### Fitbod MCP

Fitbod MCP connects to `https://fitbod-mcp.fitbod.me/mcp` over Streamable HTTP using OAuth 2.1, PKCE (`S256`), RFC 8707 `resource`, and a public Client ID Metadata Document (CIMD) hosted on GitHub Pages (`https://gcherry.github.io/win-by-two/oauth-client.json`). No local client secret is required.

1. Run `pnpm dev` and open `http://127.0.0.1:5173`.
2. Open **Settings -> Data Sources & Connections** and select **Connect Fitbod MCP**.
3. Sign in with your Fitbod account and approve the `workouts:read` scope.
4. Fitbod redirects to `http://127.0.0.1:8765/auth/fitbod/callback` and saves rotating OAuth tokens in the local SQLite database. Access tokens expire after 5 minutes and refresh automatically; reconnect if you leave the app unused for 7 days.
5. Use **Full Backfill** in Settings to run a resumable full-history backfill if you want workouts older than the default 365-day initial sync.

Optional `.env` overrides (see `.env.example`):

- `FITBOD_MCP_URL` (default: `https://fitbod-mcp.fitbod.me/mcp`)
- `FITBOD_CLIENT_ID` (default: `https://gcherry.github.io/win-by-two/oauth-client.json`)
- `FITBOD_REDIRECT_URI` (default: `http://127.0.0.1:8765/auth/fitbod/callback`, follows `PORT`)
- `FITBOD_OAUTH_SCOPE` (default: `workouts:read`)
- `FITBOD_OAUTH_RESOURCE` (defaults to `FITBOD_MCP_URL`)
- `WB2_WEB_URL` (default: `http://127.0.0.1:5173`)
- `WB2_LIVE_FITBOD_TEST=1` to opt into the live Fitbod integration test

If you run a fork or change the callback port, host your own HTTPS `oauth-client.json` whose `client_id` matches its URL and lists your `redirect_uris`, then set `FITBOD_CLIENT_ID` and `FITBOD_REDIRECT_URI` in `.env`.

### Google Health API

1. Create a Google Cloud project and enable **Google Health API** in **APIs & Services -> Library**.
2. Configure the **OAuth consent screen** as **External** in **Testing** mode. Personal use under 100 test users requires no app verification or CASA assessment, and refresh tokens expire every 7 days.
3. Add your Google or Fitbit-linked email under **Test users**.
4. Create an **OAuth client ID** as a **Desktop app**, or as a **Web application** with authorized redirect URI `http://127.0.0.1:8765/auth/google/callback`.
5. Provide your credentials locally using either method:
   - Download the client JSON as `client_secret.json` at the repo root (git-ignored), or set `GOOGLE_CLIENT_SECRET_PATH` in `.env`.
   - Copy `.env.example` to `.env` (git-ignored) and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. Restart `pnpm dev`, open **Settings -> Data Sources & Connections** at `http://127.0.0.1:5173`, and select **Connect Google Health**.

WB2 requests read-only Google Health scopes (`googlehealth.activity_and_fitness.readonly`, `googlehealth.health_metrics_and_measurements.readonly`, `googlehealth.sleep.readonly`, `googlehealth.profile.readonly`, `googlehealth.settings.readonly`). Do not bundle non-Health scopes (such as `drive.file`) into this token — Google Health API `v4` rejects them with `403 DISALLOWED_OAUTH_SCOPES`.

Optional `.env` overrides (see `.env.example`):

- `GOOGLE_CLIENT_SECRET_PATH` (default: `./client_secret.json`)
- `GOOGLE_REDIRECT_URI` (default: `http://127.0.0.1:8765/auth/google/callback`, follows `PORT`)
- `GOOGLE_DRIVE_REDIRECT_URI` (optional; defaults to `GOOGLE_REDIRECT_URI`, dispatching strictly on server OAuth state for Google Sheets export)
- `WB2_WEB_URL` (default: `http://127.0.0.1:5173`)
- `WB2_LIVE_GOOGLE_TEST=1` to opt into the live Google Health integration test

To use one-click **Export to Google Sheets**, also enable **Google Drive API** in **APIs & Services -> Library** in your Google Cloud project and connect Google Drive inside the **Export** modal or **Settings -> Export Integrations** (uses a separate `drive.file` token). Offline `.xlsx` download requires no Google API or OAuth connection.

### Ask WB2 In-App LLM Setup (Optional)

In **Settings -> Ask WB2 AI Provider**, you can stay on **No LLM (Default)** or enable a streaming provider using zero-dependency server-side `fetch` adapters:

- **Ollama (Local):**
  1. Start Ollama locally (default `http://localhost:11434`) and pull a model (for example `ollama pull qwen2.5:7b` or `ollama pull llama3.2`).
  2. Select **Ollama (Local)** in Settings, click **Refresh Models** to auto-discover installed tags, pick a model, and click **Save AI Settings**.
  3. If your selected model does not support tool calling, WB2 automatically falls back to a structured read-only snapshot for the active range and labels the message's **"Data used"** block with `Snapshot fallback`.
- **BYO API Key (`Gemini`, `Anthropic`, `OpenAI`, `OpenAI-Compatible`):**
  - Provide keys via `.env` (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENAI_COMPATIBLE_API_KEY`) **or** enter them in Settings (write-only, persisted in local SQLite).
  - `.env` always takes precedence when set. Raw API keys are never returned to the browser, stored in `localStorage`, or placed in `VITE_*` variables; Gemini sends keys via the `x-goog-api-key` header only.
  - Only scoped read-only query tool results (never OAuth tokens or unrequested tables) are sent to the configured provider.
- **Base URL policy:** Configurable Ollama and OpenAI-compatible URLs allow `https://` and loopback `http://` (`localhost`, `127.0.0.1`, `[::1]`) by default. To allow private LAN `http://` hosts (`10.x`, `172.16–31.x`, `192.168.x`, `fc00::/7`, `*.local`), set `WB2_ALLOW_LAN_LLM_URLS=1` in `.env`. Embedded credentials, link-local metadata hosts (`169.254.0.0/16`), and public plain `http://` URLs are always rejected.

### Database Backups & Restore

WB2 saves secret-scrubbed SQLite **Backup Snapshots** to `./data/backups` by default and runs an automatic post-sync snapshot at most once every 24 hours.

- Configure automatic backups, the destination folder (such as a OneDrive, Dropbox, or external directory), and rolling retention (`1`-`365`, default `14`) in **Settings -> Database Backups**.
- Optional `.env` override: set `WB2_BACKUP_DIR` to pin the backup directory from your environment (makes the directory field read-only in Settings).
- To restore a snapshot, stop `wb2-server`, run `pnpm wb2 restore <snapshot-path> --markdown` for a read-only verification preview, then re-run with `--yes`. Restoring creates an unpruned `wb2-pre-restore-<UTC-timestamp>.sqlite` safety copy first (or a local `0o600` `.bak` copy beside `wb2.sqlite` if the live database is corrupted), swaps the file atomically, applies forward Drizzle migrations, and requires reconnecting Fitbod and Google Health (plus re-entering any SQLite-saved BYO LLM API keys not set in `.env`).

## Local `wb2` CLI

Query your local SQLite cache from a terminal or IDE agent without making network calls or paying extra API costs:

```bash
pnpm wb2 query --list
pnpm wb2 query recent-training --range 7D --markdown
pnpm wb2 query muscle-balance --range 30D --window-key 4w
pnpm wb2 query exercise-progress --exercise "Barbell Bench Press" --range 90D
pnpm wb2 query recovery --range 7D --baseline-days 90
pnpm wb2 query activity-balance --range 30D
pnpm wb2 query body-trends --range 90D --units metric
pnpm wb2 query rollup --period weekly --range 90D
pnpm wb2 query status
```

All query commands support `--format json|markdown` (`--markdown`), `--units imperial|metric`, and `--db <path>`. Time-windowed and list queries also support `--range 7D|30D|90D|YTD|All`, `--from YYYY-MM-DD`, `--to YYYY-MM-DD`, `--limit N`, and `--include-duplicates` where applicable.

Trigger an explicit sync when you want to refresh cached data:

```bash
pnpm wb2 sync --format markdown
pnpm wb2 sync --source fitbod --only-stale
```

Create, list, or restore secret-scrubbed SQLite **Backup Snapshots** from the CLI:

```bash
pnpm wb2 backup --markdown
pnpm wb2 backup --list --markdown
pnpm wb2 restore ./data/backups/wb2-backup-2026-12-30T12-00-00-000Z.sqlite --markdown
pnpm wb2 restore ./data/backups/wb2-backup-2026-12-30T12-00-00-000Z.sqlite --yes
```

`wb2 backup` and `wb2 restore` support `--backup-dir <dir>`, `--db <path>`, and `--format json|markdown` (`--markdown`). `wb2 restore` runs a read-only verification preview by default and requires stopping `wb2-server` and passing `--yes` to replace the target database.

Export a deterministic offline `.xlsx` workbook directly from the local SQLite cache (zero network calls or Google Drive uploads):

```bash
pnpm wb2 export --markdown
pnpm wb2 export --preset shareable --range 30D --units metric --out ./exports/report.xlsx
pnpm wb2 export --tabs summary,workouts,prs --from 2026-12-01 --to 2026-12-31
```

`wb2 export` supports `--preset full|shareable|custom`, `--tabs <a,b,...>`, `--range 7D|30D|90D|YTD|All`, `--from YYYY-MM-DD`, `--to YYYY-MM-DD`, `--units imperial|metric`, `--out <file-or-dir>` (defaults to `./data/exports/<filename>`), `--db <path>`, and `--format json|markdown` (`--markdown`).

## CI/CD & Quality Gates

GitHub Actions workflows live in `.github/workflows/` and run on Node.js `22` with `pnpm` (`--frozen-lockfile`):

- **CI (`.github/workflows/ci.yml`):** Runs on pull requests and pushes to `main`.
  - `Detect Changed Paths` — classifies PR diffs (including `previous_filename` on renames); docs-only PRs (`docs/**`, `plans/**`, `.agents/skills/**`, `*.md`) skip install-heavy jobs (`quality`, `test`, `e2e`)
  - `Repo Hygiene & Workflow Lint` — standalone check (`node scripts/validate-repo.mjs` + SHA-verified `actionlint 1.7.12`) running on all PRs and pushes without `pnpm install`
  - `Quality (Lint, Typecheck & Build)` — `pnpm lint`, `pnpm typecheck`, and `pnpm build` (skipped on docs-only PRs)
  - `Unit & Integration Tests` — `pnpm test` (Vitest across `@wb2/core`, `@wb2/server`, `@wb2/web`; skipped on docs-only PRs)
  - `E2E Tests (Playwright)` — `pnpm test:e2e` against the local dev server in headless Chromium with `~/.cache/ms-playwright` cached by OS and `@playwright/test` version (`install-deps chromium` on cache hits; skipped on docs-only PRs; uploads reports/traces on failure)
- **Security (`.github/workflows/security.yml`):** Runs on pull requests, pushes to `main`, and every Monday at `08:00 UTC`.
  - `Detect Changed Paths` — skips `audit`, `dependency-review`, and `codeql` on docs-only PRs while keeping secret scanning active
  - `Dependency Audit` — `pnpm audit --prod --audit-level=high` (blocking) plus full workspace advisory summary
  - `PR Dependency Review` — fail-closed `actions/dependency-review-action` (`fail-on-severity: high`) on non-docs pull requests (requires GitHub **Dependency graph** enabled)
  - `CodeQL SAST (JavaScript / TypeScript)` — static security analysis (`security-extended`; skipped on docs-only PRs)
  - `Secret Scan (Gitleaks)` — full-history secret detection using `.gitleaks.toml` (extends default rules with WB2 guards for `client_secret*.json` and `.env` secrets; runs on all PRs and pushes)
- **Dependabot (`.github/dependabot.yml`):** Weekly grouped updates for workspace `npm` packages (separate `production-dependencies`, `development-dependencies`, and `major-dependencies` groups; `open-pull-requests-limit: 5`; `cooldown: 7d` default / `14d` major) and `github-actions` (`cooldown: 7d`). Enforced by `pnpm validate:dependabot` and `pnpm validate:repo`.
- **Automated Hygiene (`.github/workflows/cleanup-dependabot-branch.yml` & `.github/workflows/issue-hygiene.yml`):** Daily `schedule` (`06:15 UTC`) + manual `workflow_dispatch` sweep deletes closed `dependabot/*` branches with no open PR (avoiding `pull_request_target` on public repos), and `issue-hygiene.yml` strips `work-started` from closed issues.
- **Release (`.github/workflows/release.yml`):** On `v*` tags (or manual `workflow_dispatch`), re-runs full verification, packages compiled `@wb2/core`, `@wb2/server`, and `@wb2/web` bundles into `wb2-<version>.tar.gz` with a `.sha256` checksum, and publishes a GitHub Release on tags.

### Run CI Checks Locally

```bash
pnpm install --frozen-lockfile
pnpm verify
pnpm validate:dependabot
pnpm audit --prod --audit-level=high
pnpm test:e2e
```

`pnpm verify` runs `pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo` (which includes the `dependabot-config` policy check).
Run opt-in live Fitbod and Google Health smoke tests locally with `pnpm test:live` (requires connected local OAuth tokens in SQLite).

### Recommended `main` Branch Protection Checks

Configure branch protection or a ruleset on `main` requiring pull requests and these status checks before merge (note that path-gated jobs skip cleanly on docs-only PRs, so only mark ungated checks as always-required unless configuring merge-group/conditional rules):

- `Repo Hygiene & Workflow Lint`
- `Secret Scan (Gitleaks)`
- `Quality (Lint, Typecheck & Build)`
- `Unit & Integration Tests`
- `E2E Tests (Playwright)`
- `Dependency Audit`
- `PR Dependency Review`
- `CodeQL SAST (JavaScript / TypeScript)`

## Documentation

- [AGENTS.md](AGENTS.md) & [docs/agents/project-profile.md](docs/agents/project-profile.md) — Agent workspace pointer hub, commands, and Coordinator governance overrides
- [CODING_STANDARDS.md](CODING_STANDARDS.md) — Judgement-only invariants for `apps/server/`, cross-layer seams, OAuth/SSRF/CSRF hygiene, SQLite discipline, and testing
- [DESIGN.md](DESIGN.md) — Locked `mint-gold-black` and `gold-black-white` palettes (Dark & Light modes) and layout tokens
- [docs/integrations/fitbod-mcp.md](docs/integrations/fitbod-mcp.md) — Fitbod MCP transport, OAuth 2.1 CIMD flow, live tools, sync resilience, and beta constraints
- [docs/integrations/google-health-api.md](docs/integrations/google-health-api.md) — Google Health API `v4` scopes, scope separation, endpoints, filters, quotas, and personal-use OAuth caveats
- [docs/architecture/react-expo-portable.md](docs/architecture/react-expo-portable.md) — `pnpm` monorepo boundaries, `@wb2/core` exports, API/hooks pattern, and Expo portability notes
- [.agents/skills/ask-wb2/SKILL.md](.agents/skills/ask-wb2/SKILL.md) — Local cache-first fitness Q&A routing skill over the `wb2` CLI
- [.agents/skills/wb2-react/SKILL.md](.agents/skills/wb2-react/SKILL.md) — Repo-specific frontend conventions for `packages/core/` and `apps/web/`
- [GLOSSARY.md](GLOSSARY.md) & [docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md](docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md): Canonical domain vocabulary and architectural rationale for scrubbed SQLite **Backup Snapshots** and offline CLI restore
