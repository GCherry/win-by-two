# AGENTS.md — win-by-two

Win By Two (`WB2`) is a local-first fitness tracker and query UI combining Fitbod MCP and the Google Health API over SQLite (`./data/wb2.sqlite`). `CLAUDE.md` imports this file; edit this one only.

## Stack and workspace

- Runtime: Node `>=22.22.2`, `pnpm@12.21.0`, strict TypeScript monorepo.
- `packages/core` (`@wb2/core`): Expo-portable DTOs, SI/display formatters, domain math, injectable-`fetch` API client, and TanStack Query v5 hooks.
- `apps/server` (`@wb2/server`): Hono local server, Drizzle/SQLite persistence, Fitbod MCP and Google Health API `v4` integrations, and `wb2` CLI.
- `apps/web` (`@wb2/web`): React 19, Vite 8, Tailwind CSS v4, and Recharts v3 UI.

## Commands

- `pnpm dev`: start server (`http://127.0.0.1:8765`) and web UI (`http://127.0.0.1:5173`).
- `pnpm verify`: run `pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo`.
- `pnpm validate:repo`: run `node scripts/validate-repo.mjs` (zero-dependency hygiene checks).
- `pnpm test:e2e`: run Playwright E2E tests against the local dev server.
- `pnpm test:live`: run opt-in live Fitbod and Google Health smoke tests (`*.live.test.ts`).
- `pnpm wb2 query --list` / `pnpm wb2 sync`: query local SQLite cache or explicitly sync sources.

## Context pointers

- Load [docs/agents/project-profile.md](docs/agents/project-profile.md) first under Coordinator (`gh-pages` CIMD guard, Release base-sync and Auto-Merge rules, role write-scope overrides).
- Load [CODING_STANDARDS.md](CODING_STANDARDS.md) before writing or reviewing `apps/server/`, cross-layer seams, OAuth/SSRF/CSRF guards, SQLite code, or optimistic UI/form state.
- Load [DESIGN.md](DESIGN.md) before editing palettes, themes, or CSS custom properties (`apps/web/src/styles/tokens.css` parity is checked by `pnpm validate:repo`).
- Load [docs/architecture/react-expo-portable.md](docs/architecture/react-expo-portable.md) before changing monorepo exports, `@wb2/core` subpaths, or Vite/pnpm config.
- Load [docs/integrations/fitbod-mcp.md](docs/integrations/fitbod-mcp.md) or [docs/integrations/google-health-api.md](docs/integrations/google-health-api.md) before changing Fitbod MCP OAuth/sync or Google Health API `v4` scopes and endpoints.

## Agent skills

Repo-owned skills live in `.agents/skills/` (`ask-wb2`, `wb2-react`, git-tracked). Shared workflow skills live in `chill-hq/.agents/skills/` and link locally into `.claude/skills` and `.cursor/skills` via `chill-hq/bin/sync-skills.py` (git-ignored, never copied or committed).

- Repo skills: [.agents/skills/ask-wb2/SKILL.md](.agents/skills/ask-wb2/SKILL.md), [.agents/skills/wb2-react/SKILL.md](.agents/skills/wb2-react/SKILL.md)
- Project profile: [docs/agents/project-profile.md](docs/agents/project-profile.md)
- Issue tracker: [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)
- Triage labels: [docs/agents/triage-labels.md](docs/agents/triage-labels.md)
- Domain docs: [docs/agents/domain.md](docs/agents/domain.md)
- Plans: [plans/README.md](plans/README.md) (active), [plans/archive/README.md](plans/archive/README.md) (completed)
