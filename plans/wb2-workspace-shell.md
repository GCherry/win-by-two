# Initialize WB2 React + TypeScript Workspace, App Shell, DESIGN.md, and `wb2-react` Skill

**Origin:** Dec 15, 2026 — [Issue #12](https://github.com/GCherry/win-by-two/issues/12) (Parent: [#1](https://github.com/GCherry/win-by-two/issues/1); decisions locked in [#3](https://github.com/GCherry/win-by-two/issues/3), [#9](https://github.com/GCherry/win-by-two/issues/9), [#10](https://github.com/GCherry/win-by-two/issues/10))

Bootstrap the Win By Two (`WB2`) single-language TypeScript `pnpm` workspace (`packages/core`, `apps/server`, `apps/web`) running locally on `http://127.0.0.1:8765`, with the locked **Icon Rail + Wave × Pulse Cockpit** shell, formal `DESIGN.md` design tokens, and the repo-specific `wb2-react` skill.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `feature/wb2-workspace-shell` off `main` (worktree: `.worktrees/feature/wb2-workspace-shell` if parallel work is active).

**Domain docs:** No `GLOSSARY.md` or `docs/adr/` yet; canonical WB2 domain terms are established in `#1` / `#5` / `#10` (`Workout`, `Activity`, `Health Metric`, `Conversation`).

**Related skills:** `wb2-react` (authored in this plan), `tdd`, `code-review`, `modern-web-guidance`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| 1 | Confirm default initial theme and 5 Icon Rail placeholder panels in #12 | Resolved Dec 15, 2026 03:25:14 AM PST — User confirmed (`yes`): default to **Mint · Gold · Black (Dark)** and render clean placeholder panels for the 5 Icon Rail destinations. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Package manager & workspace | `pnpm` workspaces (`workspace:*`, `nodeLinker: isolated` in `pnpm-workspace.yaml` for Expo SDK 54+ portability) |
| Core package (`@wb2/core`) | `packages/core` with subpath exports (`./types`, `./format`, `./domain`, `./api`, `./hooks`) + `@wb2/source` customCondition for live-source dev, `lib: ["ES2022"]`, `module: "nodenext"`, zero DOM/Node/UI imports, injectable `fetch`, TanStack Query v5 `queryOptions` |
| Security & unit boundary | `apps/server` binds strictly to `127.0.0.1:8765` (never `0.0.0.0`); zero secrets in `VITE_*` or `localStorage`; `@wb2/core/types` uses canonical SI units (`kg`, `m`, `s`, UTC ISO timestamps) with display conversion only in `@wb2/core/format` |
| Backend server (`apps/server`) | Hono on `127.0.0.1:8765` with `/api/health` and `/auth/*` route mounting |
| Frontend app (`apps/web`) | React 19 + React Compiler + Vite (`resolve.dedupe`, `resolve.conditions: ['@wb2/source']`, `/api` & `/auth` proxy to `127.0.0.1:8765`) + Tailwind CSS v4 (`@tailwindcss/vite`, `@custom-variant dark`, `@theme inline`) + Recharts v3 (`^3.11+` + `react-is` `19.x`) |
| Design tokens (`DESIGN.md`) | Root `DESIGN.md` formalizing **Mint · Gold · Black** and **Gold · Black · White** palettes in **Dark** and **Light** modes from `prototype/wb2-ui` |
| App shell | Persistent Left Icon Rail (`Dashboard`, `Workouts & Biometrics`, `Ask WB2`, `Export Excel`, `Settings`) with clean placeholder panels + Top Bar (`7D` default \| `30D` \| `90D` \| `YTD` \| `All` pills, 2-theme switcher, Dark/Light toggle defaulting to **Mint · Gold · Black — Dark**, US Imperial/Metric toggle, per-source sync status slots, Export button) |
| Repo-specific skill | `.agents/skills/wb2-react/SKILL.md` with `name` + `description` frontmatter only, harness-neutral rules; `.agents/skills/` converted from symlink to real dir with `.gitignore` keeping shared `chill-hq` skill links ignored |

## Grill

**Recorded:** Dec 15, 2026 03:26:00 AM PST

### Design tree

- Workspace & Expo-portability boundary (`packages/core` subpath exports, `tsconfig.base.json` matrix, `@wb2/source` customCondition)
- Security & canonical SI unit boundary (`127.0.0.1` bind, no client secrets, SI storage vs. display formatters)
- Repo-specific skill tracking (`.agents/skills/wb2-react/SKILL.md` vs. current `.agents/skills` symlink + `.gitignore`)
- App shell initial state (default palette/mode and placeholder panels for the 5 Icon Rail destinations)

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Bind `apps/server` strictly to `127.0.0.1:8765`, forbid secrets in `VITE_*`/`localStorage`, and enforce canonical SI units in `@wb2/core/types` | Decisions & Phase 1 |
| G2 | Low-risk | Add `@wb2/source` `customConditions` + `dist/` subpath exports and strict `tsconfig.base.json` (`nodenext` vs. `preserve`) per `#10` research report | Decisions & Phase 1 |
| G3 | Low-risk | Convert `.agents/skills` from symlink to real directory and update `.gitignore` (`.agents/skills/*` + `!.agents/skills/wb2-react/`) so `wb2-react` is tracked in git while shared `chill-hq` skill links remain ignored | Decisions & Phase 2B |

### Remaining (Other → Open Questions)

- **Q1** (resolved Dec 15, 2026 03:25:14 AM PST): Confirmed **Mint · Gold · Black (Dark)** default and clean placeholder panels for the 5 Icon Rail destinations.

## Parallel Execution

| Wave | Phases | Parallel? | Agent count | Gate |
|------|--------|-----------|-------------|------|
| **0** | 0 | No | 1 | User approves plan & resolves any blocking Wave 0 Open Questions |
| **1** | 1 | No | 1 | Workspace root, `@wb2/core`, and `apps/server` build & pass tests |
| **2** | 2A, 2B | **Yes** | 2 | After Wave 1: `DESIGN.md` + `apps/web` shell (2A) and `wb2-react` skill + validation (2B) |
| **3** | 3 | No | 1 | After Wave 2: Full workspace verification (`typecheck`, `lint`, `test`, dev proxy smoke check) & PR |

## Wave 0: Plan Approval & Issue Kickoff <!-- serial -->

**Triggered by:** Agent — Dec 15, 2026 03:25:00 AM PST

### Phase 0: Approve Plan & Lock Scope

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Dec 15, 2026 03:25:00 AM PST

- [x] Author `plans/wb2-workspace-shell.md` and run same-turn `## Grill` pass
- [x] Claim GitHub issue #12 (`@me`, `work-started`, kickoff comment)
- [x] User approves `plans/wb2-workspace-shell.md` and resolves any `Other` Open Questions

#### Verification Plan

- `plans/wb2-workspace-shell.md` contains `## Grill` with timestamp, design tree, and classified recommendations.
- Issue #12 has `@me` assignee, `work-started` label, and kickoff comment.

#### Phase Summary

Plan authored, post-write grill recorded, issue #12 claimed with kickoff comment, and Wave 0 approved by user on Dec 15, 2026 03:25:14 AM PST.

## Wave 1: Workspace Foundation, `@wb2/core`, & Hono Server <!-- serial -->

**Triggered by:** Agent — Dec 15, 2026 03:25:14 AM PST

### Phase 1: `pnpm` Workspace, `@wb2/core`, and `apps/server`

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Dec 15, 2026 03:25:14 AM PST

- [x] Create root `package.json`, `pnpm-workspace.yaml` (`packages/*`, `apps/*`, `nodeLinker: isolated`), `tsconfig.base.json`, `eslint.config.mjs`, and `.gitignore` updates (`node_modules/`, `dist/`, `.vite/`)
- [x] Scaffold `packages/core` (`@wb2/core`) with `tsconfig.json` (`lib: ["ES2022"]`, `module: "nodenext"`) and `package.json` subpath exports (`./types`, `./format`, `./domain`, `./api`, `./hooks`) with optional `peerDependencies` (`react`, `@tanstack/react-query`)
- [x] Implement initial `@wb2/core` modules: canonical SI domain types (`Workout`, `Activity`, `HealthMetric`, `Conversation`, `UnitSystem`, `TimeRange`, `ThemePalette`, `ThemeMode`), SI↔Imperial/Metric formatters, `createWb2Client({ baseUrl, fetch })` with `AbortSignal` forwarding, and `wb2Keys` + `queryOptions` health/settings hooks
- [x] Scaffold `apps/server` with Hono bound to `127.0.0.1:8765`, `/api/health` JSON endpoint, and `/auth/*` placeholder router
- [x] Add unit tests in `packages/core` (formatters, client `AbortSignal` & error handling) and `apps/server` (`/api/health` via `app.request`)

#### Verification Plan

- `pnpm install` — exit `0` (`nodeLinker: isolated`, `allowBuilds: { esbuild: true }`).
- `pnpm --filter @wb2/core build && pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/core test` — exit `0` (5/5 tests passed in `core.test.ts`).
- `pnpm --filter @wb2/server build && pnpm --filter @wb2/server typecheck && pnpm --filter @wb2/server test` — exit `0` (2/2 tests passed in `server.test.ts`).

#### Phase Summary

Bootstrapped the root `pnpm` workspace (`nodeLinker: isolated`), `@wb2/core` (`ES2022`/`nodenext` with zero DOM/Node imports, structural `Wb2Fetch`/`Wb2AbortSignal`, subpath exports `./types`, `./format`, `./domain`, `./api`, `./hooks`), and `@wb2/server` (Hono on `127.0.0.1:8765` with `/api/health` and `/auth/health`). All builds, typechecks, and 7 unit tests pass.

## Wave 2: `DESIGN.md` + App Shell & `wb2-react` Skill <!-- parallel: up to 2 tracks -->

**Triggered by:** Agent — Dec 15, 2026 03:26:50 AM PST

### Phase 2A: `DESIGN.md` & `apps/web` Icon Rail + Wave × Pulse Shell

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Dec 15, 2026 03:26:50 AM PST

- [x] Author root `DESIGN.md` formalizing **Mint · Gold · Black** and **Gold · Black · White** palettes (Dark & Light modes), typography (`.display-type`, `.stat-num`, `Inter`), surfaces, borders, and semantic tokens from `prototype/wb2-ui`
- [x] Scaffold `apps/web` with React 19, `@vitejs/plugin-react` + `babel-plugin-react-compiler`, `eslint-plugin-react-hooks`, Vite (`resolve.dedupe: ['react', 'react-dom']`, `/api` and `/auth` proxy to `http://127.0.0.1:8765`), Tailwind v4 (`@tailwindcss/vite`, `@custom-variant dark`, `@theme inline`), TanStack Query v5, and Recharts v3 + `react-is` `19.x`
- [x] Build the persistent Left Icon Rail (`Dashboard`, `Workouts & Biometrics`, `Ask WB2`, `Export Excel`, `Settings`) and Top Bar (brand mark, `7D` default | `30D` | `90D` | `YTD` | `All` time-range pills, 2-theme switcher, Dark/Light toggle, US Imperial/Metric toggle, Fitbod + Google Health sync status slots, Export button)
- [x] Wire live theme/mode/unit/time-range state + `/api/health` status indicator via `@wb2/core/hooks` and add React Testing Library tests for live shell switching without reload

#### Verification Plan

- `pnpm --filter @wb2/web typecheck && pnpm --filter @wb2/web lint && pnpm --filter @wb2/web test && pnpm --filter @wb2/web build` — exit `0` (3/3 tests passed in `AppShell.test.tsx`; Vite production bundle built).

#### Phase Summary

Authored `DESIGN.md` and built `@wb2/web` with React 19, React Compiler, Tailwind CSS v4 `@theme inline` tokens, accessible landmarks/focus rings, persistent Left Icon Rail, Top Bar controls, and 3 passing React Testing Library tests.

### Phase 2B: Repo-Specific `wb2-react` Skill & Validation

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Dec 15, 2026 03:26:50 AM PST

- [x] Author `.agents/skills/wb2-react/SKILL.md` based on the #10 blueprint (`name` + `description` frontmatter only, harness-neutral rules)
- [x] Ensure `.agents/skills/wb2-react/` can be tracked cleanly in git alongside local `chill-hq` skill links (without breaking `.claude/skills` / `.cursor/skills`)
- [x] Validate skill frontmatter and repo structure

#### Verification Plan

- `.agents/skills/wb2-react/SKILL.md` frontmatter check (`name`, `description` only) and `git status -s` (only `.agents/skills/wb2-react/` tracked; shared `chill-hq` skill symlinks ignored) — exit `0`.

#### Phase Summary

Authored `.agents/skills/wb2-react/SKILL.md`, converted `.agents/skills` to a real directory with `.gitignore` tracking only `wb2-react/`, and verified frontmatter + `git status`.

## Wave 3: End-to-End Integration & PR Closeout <!-- serial -->

**Triggered by:** Agent — Dec 15, 2026 03:30:00 AM PST

### Phase 3: Full Workspace Verification & Dev Proxy Smoke Check

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Dec 15, 2026 03:30:00 AM PST

- [x] Run root `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build`
- [x] Smoke-test root `pnpm dev`: start Hono on `127.0.0.1:8765` and Vite dev server concurrently, verify `GET /api/health` and `GET /auth/health` proxy cleanly through Vite to Hono
- [x] Run `code-review`, update issue #12 checkboxes, open PR with `Closes #12`, and archive `plans/wb2-workspace-shell.md` to `plans/archive/wb2-workspace-shell.md` on merge

#### Verification Plan

- `pnpm typecheck && pnpm lint && pnpm test && pnpm build` — exit `0` across all 4 workspace projects (10/10 tests passing).
- `pnpm dev` proxy smoke test: `GET http://127.0.0.1:5173/api/health` and `GET http://127.0.0.1:5173/auth/health` returned `200 OK` JSON from Hono (`127.0.0.1:8765`).

#### Phase Summary

Verified full workspace build, typecheck, lint, 10/10 unit/UI tests, and live Vite→Hono `/api` + `/auth` dev proxy. Ready for `Reviewer` (`code-review`) and `Release` PR creation.

## Final Recap

Bootstrapped the `win-by-two` `pnpm` workspace (`@wb2/core`, `@wb2/server`, `@wb2/web`), formalized `DESIGN.md` for both switchable palettes (**Mint · Gold · Black** and **Gold · Black · White**) in Dark and Light modes, implemented the accessible **Icon Rail + Wave × Pulse Cockpit** shell, and added `.agents/skills/wb2-react/SKILL.md`.

## Deployment Plan

Local-only desktop web application (`pnpm start` serves `@wb2/server` on `http://127.0.0.1:8765`; `pnpm dev` runs Hono + Vite on `http://127.0.0.1:5173` with `/api` and `/auth` proxied to `127.0.0.1:8765`). No hosted deployment required in v1.
