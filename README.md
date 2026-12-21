# Win By Two (WB2)

Local fitness tracker and query UI combining **Fitbod MCP** and the **Google Health API**.

## Overview

- **Fitbod MCP (`fitbod`):** Natural-language Q&A over workout history, exercise progress, personal records, muscle balance, and training reviews.
- **Google Health API:** Local access to Fitbit and Google Health metrics (successor to the retired legacy Fitbit Web API and deprecated Google Fit REST API).

## Local Setup

> **Never commit** `client_secret.json`, `.env`, OAuth token caches, or downloaded health data exports. Each local checkout supplies its own Google Cloud OAuth credentials.

### Prerequisites & Quick Start

1. Install **Node.js 22+** and **pnpm**.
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

Optional `.env` overrides (see `.env.example`):

- `FITBOD_MCP_URL` (default: `https://fitbod-mcp.fitbod.me/mcp`)
- `FITBOD_CLIENT_ID` (default: `https://gcherry.github.io/win-by-two/oauth-client.json`)
- `FITBOD_REDIRECT_URI` (default: `http://127.0.0.1:8765/auth/fitbod/callback`)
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
- `WB2_WEB_URL` (default: `http://127.0.0.1:5173`)

## CI/CD & Quality Gates

GitHub Actions workflows live in `.github/workflows/` and run on Node.js `22` with `pnpm` (`--frozen-lockfile`):

- **CI (`.github/workflows/ci.yml`):** Runs on pull requests and pushes to `main`.
  - `Quality (Lint, Typecheck & Build)` — `pnpm lint`, `pnpm typecheck`, and `pnpm build`
  - `Unit & Integration Tests` — `pnpm test` (Vitest across `@wb2/core`, `@wb2/server`, `@wb2/web`)
  - `E2E Tests (Playwright)` — `pnpm test:e2e` against the local dev server in headless Chromium (uploads Playwright reports/traces on failure)
- **Security (`.github/workflows/security.yml`):** Runs on pull requests, pushes to `main`, and every Monday at `08:00 UTC`.
  - `Dependency Audit` — `pnpm audit --prod --audit-level=high` (blocking) plus full workspace advisory summary
  - `PR Dependency Review` — `actions/dependency-review-action` (`fail-on-severity: high`) on pull requests (automatically enforced once **Dependency graph** is enabled in GitHub **Settings → Code security and analysis**)
  - `CodeQL SAST (JavaScript / TypeScript)` — static security analysis (`security-extended`)
  - `Secret Scan (Gitleaks)` — full-history secret detection to guard `.env`, `client_secret.json`, OAuth tokens, and personal health exports
- **Dependabot (`.github/dependabot.yml`):** Weekly grouped updates for workspace `npm` packages and `github-actions`.
- **Release (`.github/workflows/release.yml`):** On `v*` tags (or manual `workflow_dispatch`), re-runs full verification, packages compiled `@wb2/core`, `@wb2/server`, and `@wb2/web` bundles into `wb2-<version>.tar.gz` with a `.sha256` checksum, and publishes a GitHub Release on tags.

### Run CI Checks Locally

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm audit --prod --audit-level=high
pnpm test:e2e
```

### Recommended `main` Branch Protection Checks

Once the first green workflow run registers check names on `main`, enable branch protection requiring pull requests and these status checks before merge:

- `Quality (Lint, Typecheck & Build)`
- `Unit & Integration Tests`
- `E2E Tests (Playwright)`
- `Dependency Audit`
- `PR Dependency Review`
- `CodeQL SAST (JavaScript / TypeScript)`
- `Secret Scan (Gitleaks)`

## Documentation

- [DESIGN.md](DESIGN.md) — Locked `mint-gold-black` and `gold-black-white` palettes (Dark & Light modes) and layout tokens
- [docs/integrations/fitbod-mcp.md](docs/integrations/fitbod-mcp.md) — Fitbod MCP transport, OAuth 2.1 CIMD flow, live tools, sync resilience, and beta constraints
- [docs/integrations/google-health-api.md](docs/integrations/google-health-api.md) — Google Health API `v4` scopes, scope separation, endpoints, filters, quotas, and personal-use OAuth caveats
- [docs/architecture/react-expo-portable.md](docs/architecture/react-expo-portable.md) — `pnpm` monorepo boundaries, `@wb2/core` exports, API/hooks pattern, and Expo portability notes
- [.agents/skills/wb2-react/SKILL.md](.agents/skills/wb2-react/SKILL.md) — Repo-specific frontend conventions for `packages/core/` and `apps/web/`
