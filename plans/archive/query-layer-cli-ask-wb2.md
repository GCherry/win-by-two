# Plan: Issue #19 — Cache-First Typed Read-Only Query Layer, `wb2` Local CLI, and `ask-wb2` Repo Skill

**Issue:** [#19](https://github.com/GCherry/win-by-two/issues/19)  
**Branch:** `feat/query-layer-cli-ask-wb2`  
**Status:** Complete  
**Triggered by:** User request (`/coordinator get latest code and complete this issue`)

## Scope

1. Shared typed query contracts and freshness metadata in `@wb2/core` (`packages/core/src/types/index.ts`).
2. Cache-first, strictly read-only query layer in `apps/server/src/query/` (7 typed query functions over SQLite answering all 6 locked benchmark Q&A questions + cache status, with per-source freshness metadata and partial-source provenance).
3. Thin local `wb2` CLI in `apps/server/src/cli.ts` (`wb2 query`, `wb2 sync`) with JSON and Markdown output, plus `wb2` package scripts/bin.
4. Repo-specific `.agents/skills/ask-wb2/SKILL.md` (and `.gitignore` exception `!.agents/skills/ask-wb2/`) for zero-cost Local IDE / Antigravity Q&A.
5. Automated unit/integration tests against seeded SQLite fixtures (`query.test.ts`, `cli.test.ts`), covering full, partial-source, and deduplicated scenarios.

## Phases

### Phase 1: Shared Types & Cache-First Read-Only Query Layer
- [x] Add `QueryName`, `SourceFreshness`, `QueryFreshnessMetadata`, `QueryEnvelope`, and 7 query data interfaces to `packages/core/src/types/index.ts`.
- [x] Implement `apps/server/src/query/freshness.ts`, `apps/server/src/query/queries.ts`, `apps/server/src/query/formatters.ts`, and `apps/server/src/query/index.ts`.

### Phase 2: `wb2` Local CLI & `ask-wb2` Repo Skill
- [x] Implement `apps/server/src/cli.ts` (`wb2 query`, `wb2 sync`, `--list`, `--format json|markdown`) and wire `bin`/`scripts` in `package.json` and `apps/server/package.json`.
- [x] Add `!.agents/skills/ask-wb2/` to `.gitignore` and create `.agents/skills/ask-wb2/SKILL.md`.

### Phase 3: Verification, Review & Pre-Merge Prep
- [x] Add `apps/server/src/__tests__/query.test.ts` and `apps/server/src/__tests__/cli.test.ts`.
- [x] Run `tsc` (core, server, web), `eslint .`, `vitest run` (all 3 packages), and CLI smoke checks.
- [x] Complete fresh read-only `Reviewer` pass and `Release` (`pre-merge`) PR creation. _(Completed historically via PR #56 / Issue #19.)_

#### Verification Plan

- `.\node_modules\.bin\tsc -p packages\core\tsconfig.json`: exit `0`
- `.\node_modules\.bin\tsc -p apps\server\tsconfig.json`: exit `0`
- `.\node_modules\.bin\tsc --noEmit -p apps\web\tsconfig.json`: exit `0`
- `.\node_modules\.bin\eslint .`: exit `0` (0 errors, 0 warnings)
- `corepack pnpm --filter @wb2/core test`: exit `0` (1 file, 13 tests passed)
- `corepack pnpm --filter @wb2/server test`: exit `0` (13 files passed, 1 skipped live test; 50 tests passed, 1 skipped)
- `corepack pnpm --filter @wb2/web test`: exit `0` (3 files, 20 tests passed)
- `node apps\server\dist\cli.js query --list`: exit `0` (listed all 7 queries)
- `node apps\server\dist\cli.js query status --format markdown --db :memory:`: exit `0` (returned Markdown with disconnected source warnings)

#### Phase Summary

Implemented the 7-function cache-first read-only query layer in `apps/server/src/query/` backed by shared types in `@wb2/core/types`, the thin `wb2` CLI (`wb2 query`, `wb2 sync`) in `apps/server/src/cli.ts`, the repo-specific `.agents/skills/ask-wb2/SKILL.md` skill, and automated test suites (`query.test.ts`, `cli.test.ts`) verifying seeded, deduplicated, and partial-source scenarios.

## Final Recap

- Added 7 typed read-only query functions (`recent-training`, `muscle-balance`, `recovery`, `activity-balance`, `body-trends`, `rollup`, `status`) with per-source freshness metadata and partial-source warnings.
- Added `wb2 query` (strictly cache-first, JSON/Markdown) and `wb2 sync` (invokes `runParallelSync` with explicit classified error reporting and non-zero exit codes on failure/reconnect-required).
- Added `.agents/skills/ask-wb2/SKILL.md` and `.gitignore` exception `!.agents/skills/ask-wb2/`.
- Verified full workspace build, typecheck, ESLint, and Vitest suites (`83` passing tests across core/server/web, `1` skipped live Fitbod test).

## Deployment Plan

- Reversible PR merge to `main` (two-way door; no DB schema migrations or production deploy changes).
- After merge, users can run `pnpm wb2 query --list` or ask fitness questions in Local IDE / Antigravity chat using `ask-wb2`.
