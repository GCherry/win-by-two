# Project profile for win-by-two

Repo-specific Coordinator overrides for `GCherry/win-by-two`. Generic role rules live in `chill-hq/.agents/skills/coordinator/`.

## Rule list

| Condition | Target Role | Basis / Notes |
|---|---|---|
| Changes to `gh-pages` branch or `oauth-client.json` | `Undecided (asking)` | `Risk: Critical`; serves the live Fitbod OAuth CIMD at `https://gcherry.github.io/win-by-two/oauth-client.json`. |
| Running live integration tests (`pnpm test:live`, `*.live.test.ts`) | `Engineering` | Run only on explicit user opt-in; default verification stays hermetic via `pnpm verify`. |
| Edits to `AGENTS.md`, `docs/agents/*`, `CODING_STANDARDS.md`, `DESIGN.md`, or `.agents/skills/*` | `Docs` | Route to `Planner` (Wave 0) first when editing `AGENTS.md` or `docs/agents/project-profile.md` without an approved plan. |
| Local cached fitness Q&A (`ask-wb2`) | `Coordinator answers` | Query SQLite read-only with `pnpm wb2 query ...`; run `pnpm wb2 sync` only when explicitly requested. |

## Ask first

- **`gh-pages` and `oauth-client.json` (`Risk: Critical`).** Require explicit confirmation before any edit, push, force-push, or deletion affecting `gh-pages` or `oauth-client.json`.
- **Local credentials and data (`Risk: Critical`).** Keep `client_secret.json`, `.env`, `data/wb2.sqlite`, OAuth tokens, and health data exports uncommitted and unmodified unless the user explicitly asks.
- **Governance and high-risk changes (`Risk: High`).** Require an approved `plans/<slug>.md` with zero blocking Open Questions before editing `AGENTS.md`, `docs/agents/project-profile.md`, `.agents/hooks.json`, `.github/workflows/`, lockfiles, SQLite migrations (`apps/server/drizzle/`, `apps/server/src/db/schema.ts`), or OAuth/CSRF/SSRF guards.
- **Merging to `main`.** Require explicit human approval for every PR (`Auto-Merge: off`).

## Release and Merge Bar overrides

- **Default branch `main`.** `Auto-Merge` stays off; every PR stops at the human merge gate.
- **Docs path-exempt base-sync rule (`Merge Bar` condition #3).** Commits on `main` touching only `docs/**`, `plans/**`, `README.md`, or `CHANGELOG.md` do not force base-sync CI re-runs on unrelated open PRs whose CI already passed on their pinned `expectedHeadSha`.
- **Local verification gate.** Run `pnpm verify` (defined in `package.json`). When `node_modules/` is absent on docs-only changes, run `node scripts/validate-repo.mjs` locally and defer lint, typecheck, build, and test to PR CI.

## Roster and model tiers

- Uses the standard `chill-hq` Coordinator roster (`Planner`, `Engineering`, `Reviewer`, `Docs`, `Release`, `Retro`) and default semantic model tiers from `chill-hq/docs/agents/model-tiers.md` (no repo-level tier overrides).
- Local PreToolUse guard: `.agents/hooks.json` invokes `node ../scripts/agent-guard.mjs --hook` (relative to `.agents/`).

## Role Write-Scope Overrides

Parsed fail-closed by `chill-hq/bin/_policy.py` for `guard.py --role <role>` checks.

- docs: `CODING_STANDARDS.md`, `DESIGN.md`
