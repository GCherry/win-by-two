# Win By Two (WB2)

Local fitness tracker and query UI combining **Fitbod MCP** and the **Google Health API**.

## Overview

- **Fitbod MCP (`fitbod`):** Natural-language Q&A over workout history, exercise progress, personal records, muscle balance, and training reviews.
- **Google Health API:** Local access to Fitbit and Google Health metrics (successor to the retired legacy Fitbit Web API and deprecated Google Fit REST API).

## Local Setup (Google Health API)

> **Never commit** `client_secret.json`, `.env`, OAuth token caches, or downloaded health data exports. Each local checkout supplies its own Google Cloud OAuth credentials.

1. Create a Google Cloud project and enable **Google Health API** in **APIs & Services -> Library**.
2. Configure the **OAuth consent screen** as **External** in **Testing** mode (no verification or CASA assessment required for personal use under 100 test users; refresh tokens expire every 7 days).
3. Add your Google/Fitbit-linked email under **Test users**.
4. Create an **OAuth client ID** (**Desktop app** or local **Web application**), download the JSON as `client_secret.json` (git-ignored), or place `CLIENT_ID` / `CLIENT_SECRET` in `.env` (git-ignored).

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

