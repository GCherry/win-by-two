# Tooling Boundaries, `@wb2/source` Resolution & Compound `verify`

**Origin:** Dec 24, 2026 — [Issue #61](https://github.com/GCherry/win-by-two/issues/61)

Migrate `eslint.config.mjs` to `defineConfig` (`eslint/config`) with enforced architectural boundaries, hex-literal bans, `max-lines` warnings, and pinned test clocks; resolve `@wb2/source` without pre-built `packages/core/dist`; align `packageManager`, `engines.node`, and `recharts` versions; add compound `pnpm verify`; and clean up GitHub Actions workflows.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md` before building or testing.

**Branch:** `chore/tooling-boundaries-and-verify` off `main` (`e787949`).

**Domain docs:** none yet (`GLOSSARY.md` and `docs/adr/` do not exist in this repo; `CODING_STANDARDS.md` and `.agents/skills/wb2-react/SKILL.md` govern tooling boundaries).

**Related skills:** `tdd`, `code-review`, `real-work`, `coordinator`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| G1 | Resolved Dec 24, 2026 12:30:13 PM PST — Compose ESLint `no-restricted-imports` and `no-restricted-syntax` arrays explicitly across overlapping globs (`apps/web/src/**/*.test.tsx`, non-component `apps/web/src/**`) so flat config never silently shadows earlier rules. |
| G2 | Resolved Dec 24, 2026 12:30:13 PM PST — Pin only `Date` (`vi.useFakeTimers({ toFake: ['Date'], now: new Date(DEFAULT_TEST_NOW_ISO) })`) in `apps/web/src/test/setup.ts` to avoid jsdom/Testing Library timer deadlocks; replace unpinned `new Date()`/`Date.now()` in `AppShell.test.tsx`, `SettingsView.test.tsx`, `AskWb2.test.tsx`, and `apps/server/src/__tests__/db.test.ts`; exempt `**/*.live.test.ts`. |
| G3 | Resolved Dec 24, 2026 12:30:13 PM PST — Configure `max-lines` as `'warn'` (`{ max: 500, skipBlankLines: true, skipComments: true }`) on non-test production source files only (`12` production files exceed 500 code lines after skipping blanks/comments, out of `13` exceeding 500 total lines); refactoring them is outside `#61`. |
| G4 | Resolved Dec 24, 2026 12:30:13 PM PST — Sync `pnpm-lock.yaml` after bumping `apps/web/package.json` `recharts` (`^3.0.0` → `^3.11.3`) so `pnpm install --frozen-lockfile` passes (retaining pnpm 12's generated `packageManagerDependencies` document), and remove `with: version: 12` from all 5 `pnpm/action-setup@v6` steps across `ci.yml`, `security.yml`, and `release.yml`. |
| G5 | Resolved Dec 24, 2026 12:30:13 PM PST — Keep `pnpm verify` 100% offline/hermetic (`pnpm lint && pnpm typecheck && pnpm build && pnpm test`), invoke it in `release.yml` followed by `pnpm audit --prod --audit-level=high`, and drop `Build @wb2/core` from `ci.yml`'s `test` job so CI guards `@wb2/source` resolution continuously. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| ESLint flat-config migration | Use `defineConfig` from `eslint/config`, ignore `.worktrees/**`, `**/playwright-report/**`, and `**/test-results/**`, and compose shared arrays (`NODE_BUILTINS`, `WEB_SERVER_BOUNDARY_PATTERNS`, `HEX_LITERAL_SELECTORS`, `UNPINNED_CLOCK_SELECTORS`) so overlapping globs never shadow earlier rules. |
| `@wb2/core` Expo purity | Ban Node built-ins (bare + `node:*`), `react-dom`, `recharts`, `lucide-react`, `hono`, `drizzle-orm`, `better-sqlite3`, `@hono/node-server`, `@modelcontextprotocol/sdk`, `@wb2/server`, `@wb2/web`, and DOM/Node globals in `packages/core/**/*.ts`. |
| Cross-module & Recharts boundaries | Forbid `fitbod ↔ google` cross-imports; forbid `@wb2/server` in all `apps/web/src/**`; allow `recharts` only under `apps/web/src/features/**/components/**`. |
| Hex-literal & unpinned-clock bans | Ban CSS/Tailwind hex literals (`#RGB`/`#RGBA`/`#RRGGBB`/`#RRGGBBAA`) in TSX `Literal` and `TemplateElement` nodes without matching anchors (`#main-content`), IDs (`#root`), headings (`# Bench`), or issue refs (`#60`); ban `new Date()`, `Date.now()`, and `Date()` in non-live `*.test.{ts,tsx}`. |
| `max-lines` cap | `'warn'` at 500 code lines (`skipBlankLines: true`, `skipComments: true`) on non-test production source files only (`packages/core/src/**/*.ts`, `apps/server/src/**/*.ts`, `apps/web/src/**/*.{ts,tsx}`, excluding tests and e2e). |
| Pinned test clocks | Export `DEFAULT_TEST_NOW_ISO = '2026-12-20T12:30:00.000Z'` and `DEFAULT_TEST_NOW_MS` from `apps/web/src/test/setup.ts` and fake only `Date` in `beforeEach`; replace unpinned calls in `AppShell.test.tsx`, `SettingsView.test.tsx`, `AskWb2.test.tsx`, and `apps/server/src/__tests__/db.test.ts`. |
| `@wb2/source` runtime resolution | Add `apps/server/vitest.config.ts` with `resolve.conditions: ['@wb2/source']`, `ssr.resolve.conditions: ['@wb2/source', 'module', 'node', 'development|production']` (Vite 8 / Vitest 5 Node env), and `test.server.deps.inline: [/^@wb2\/core(?:\/|$)/]`; pass `--conditions=@wb2/source` to `tsx` in root `wb2` and server `dev`/`wb2` scripts; add `pretest:e2e` building `@wb2/core` in root and `apps/web/package.json`. |
| Version & lockfile alignment | Pin `"packageManager": "pnpm@12.21.0"`, bump `"engines": { "node": ">=22.22.2" }`, align `recharts` to `"^3.11.3"` and sync `pnpm-lock.yaml` (preserving pnpm 12's `packageManagerDependencies` document), remove hardcoded `version: 12` from all 5 `pnpm/action-setup@v6` steps. |
| Compound `verify` & CI guard | Add offline `"verify": "pnpm lint && pnpm typecheck && pnpm build && pnpm test"`; reuse it in `release.yml` before `pnpm audit --prod --audit-level=high`; drop `Build @wb2/core` from `ci.yml`'s `test` job (keep in `e2e`). |
| Scope exclusions | `#62`–`#65`, `#69`–`#73`, and splitting existing `>500` LOC production files are out of scope. |

## Grill

**Recorded:** Dec 24, 2026 12:30:13 PM PST

### Design tree

- ESLint flat-config rule composition
  - Overlapping globs (`apps/web/src/**/*.test.tsx` and non-component `apps/web/src/**`) silently replace same-named rules unless composed explicitly.
  - Hex-literal selector false positives vs anchors (`#main-content`), error messages (`#root`), markdown headings (`# Bench`), and issue tags (`#60`).
  - `max-lines` severity (`error` vs `warn`) against existing production files over 500 LOC.
- Test clock determinism
  - `vi.useFakeTimers()` vs `{ toFake: ['Date'] }` deadlock risk with `waitFor` / React / TanStack Query.
  - Scope of live unpinned `Date` calls (`AppShell`, `SettingsView`, `AskWb2`, `db.test.ts`; exempt `*.live.test.ts`).
- Runtime `@wb2/source` resolution & CI workflows
  - Vite 8 / Vitest 5 `ssr.resolve.conditions` + `server.deps.inline` vs `tsx --conditions=@wb2/source` vs Playwright e2e `pretest:e2e`.
  - `packageManager` conflict with hardcoded `with: version: 12` in `pnpm/action-setup@v6`.
  - `pnpm-lock.yaml` sync after `packageManager` + `recharts` specifier bump (`^3.0.0` → `^3.11.3`).
  - Keeping `pnpm verify` hermetic/offline while `release.yml` runs `pnpm audit` right after.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Compose ESLint `no-restricted-imports` and `no-restricted-syntax` arrays explicitly for overlapping globs so flat config never shadows earlier rules. | Decisions / Wave 2 |
| G2 | Critical | Pin only `Date` via `toFake: ['Date']` in `apps/web/src/test/setup.ts` and also replace unpinned `Date` calls in `AskWb2.test.tsx` and `db.test.ts`, exempting `*.live.test.ts`. | Decisions / Wave 2 |
| G3 | Critical | Set `max-lines` to `'warn'` (`max: 500`, skip blanks/comments) scoped to non-test production files. | Decisions / Wave 2 |
| G4 | Critical | Sync `pnpm-lock.yaml` for `recharts: ^3.11.3` (and pnpm 12 `packageManagerDependencies`) and remove `with: version: 12` from all 5 `pnpm/action-setup@v6` steps. | Decisions / Wave 3 |
| G5 | Low-risk | Keep `pnpm verify` offline (`lint && typecheck && build && test`), reuse in `release.yml` before `pnpm audit`, and drop `Build @wb2/core` from `ci.yml`'s `test` job. | Decisions / Wave 3 |

### Remaining (Other → Open Questions)

None.

## Wave 1: Failing-Before Red Verification <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 12:30:13 PM PST

### Phase 1: Reproduce Clean-Checkout Failure & Add Red Contract Suite

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 12:30:13 PM PST

- [x] Reproduce clean-checkout `@wb2/source` failure via `rm -rf packages/core/dist && pnpm wb2 query --list` (and check `pnpm --filter @wb2/server test`).
- [x] Create `apps/server/src/__tests__/tooling-boundaries.test.ts` (resolving root `eslint` via `createRequire`) covering `@wb2/core` purity, `fitbod ↔ google` isolation, Recharts + `@wb2/server` isolation, TSX hex-literal bans (including `.test.tsx` non-shadowing), unpinned test clock bans (exempting `*.live.test.ts`), `max-lines` warnings on non-test source only, `defineConfig` + ignore patterns, `package.json` contracts, and workflow contracts.
- [x] Run `pnpm --filter @wb2/core build && pnpm --filter @wb2/server exec vitest run src/__tests__/tooling-boundaries.test.ts` against unmodified `main` and record exact failing-before output.

#### Verification Plan

- `rm -rf packages/core/dist && pnpm wb2 query --list` → **exit `1`** (`ERR_MODULE_NOT_FOUND: Cannot find module '.../apps/server/node_modules/@wb2/core/dist/domain/index.js' imported from .../apps/server/src/cli.ts`).
- `pnpm --filter @wb2/server test` (without `packages/core/dist`) → **exit `1`** (**`20 failed | 2 passed (22)`** files; `8 failed | 8 passed (16)` tests executed — 19 suites failed module load + `tooling-boundaries.test.ts` failed).
- `pnpm --filter @wb2/core build && pnpm --filter @wb2/server exec vitest run src/__tests__/tooling-boundaries.test.ts` → **exit `1`** (**`1 failed` file, `8 failed / 0 passed (8)` tests**, 0 import/syntax errors).

#### Phase Summary

Reproduced the clean-checkout `@wb2/source` failure (`wb2` CLI and 19 server test suites failed without `packages/core/dist`) and added the 8-test contract suite in `apps/server/src/__tests__/tooling-boundaries.test.ts`, which failed `8/8` against unmodified `main@e787949`.

## Wave 2: ESLint Boundaries & Pinned Test Clocks <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 12:30:13 PM PST

### Phase 2: Migrate `eslint.config.mjs` & Pin Unit Test Clocks

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 12:30:13 PM PST

- [x] Rewrite `eslint.config.mjs` with `defineConfig` (`eslint/config`), updated ignores, and composed boundary, hex-literal, unpinned-clock, and `max-lines` rules.
- [x] Update `apps/web/src/test/setup.ts` to export `DEFAULT_TEST_NOW_ISO` / `DEFAULT_TEST_NOW_MS` and pin only `Date` via `vi.useFakeTimers({ toFake: ['Date'], ... })`.
- [x] Replace unpinned `new Date()` / `Date.now()` calls in `AppShell.test.tsx`, `SettingsView.test.tsx`, `AskWb2.test.tsx`, and `apps/server/src/__tests__/db.test.ts` (and verify `DashboardView.test.tsx` / `WorkoutsFeed.test.tsx` compatibility).
- [x] Verify `pnpm lint` and `pnpm --filter @wb2/web test` exit `0`.

#### Verification Plan

- `pnpm lint` → **exit `0`** (**`✖ 12 problems (0 errors, 12 warnings)`** — all 12 are `max-lines` warnings on pre-existing >500-code-line production files).
- `pnpm --filter @wb2/web test` → **exit `0`** (**`5 passed (5)` files, `35 passed (35)` tests**).

#### Phase Summary

Migrated `eslint.config.mjs` to `defineConfig`, added composed Expo/cross-module/Recharts/hex-literal/clock/`max-lines` rules without flat-config shadowing, pinned `Date` globally in `apps/web/src/test/setup.ts`, and eliminated all unpinned `Date` calls from unit tests (`fitbod.live.test.ts` remains exempt).

## Wave 3: `@wb2/source` Resolution, Alignment & Workflows <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 12:30:13 PM PST

### Phase 3: Configure `@wb2/source`, Align Versions, Add `verify` & Clean Workflows

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 12:30:13 PM PST

- [x] Create `apps/server/vitest.config.ts` with `resolve.conditions: ['@wb2/source']`, `ssr.resolve.conditions: ['@wb2/source', 'module', 'node', 'development|production']`, and `test.server.deps.inline: [/^@wb2\/core(?:\/|$)/]` (Vite 8 / Vitest 5 decouples SSR conditions from root `resolve.conditions`).
- [x] Update root `package.json` (`packageManager`, `engines.node`, `wb2`, `pretest:e2e`, `verify`), `apps/server/package.json` (`dev`, `wb2`), and `apps/web/package.json` (`recharts: ^3.11.3`, `pretest:e2e`).
- [x] Sync `pnpm-lock.yaml` (`recharts` specifier `^3.0.0` → `^3.11.3` + pnpm 12's generated `packageManagerDependencies` document for `pnpm@12.21.0`; zero app/dev dependency version churn) and verify `pnpm install --frozen-lockfile` exits `0`.
- [x] Update `.github/workflows/{ci,security,release}.yml` (remove 5 hardcoded `version: 12` lines, drop `Build @wb2/core` from `ci.yml` `test` job, call `pnpm verify` in `release.yml`).

#### Verification Plan

- `pnpm install --lockfile-only` → **exit `0`** (`recharts` specifier updated `^3.0.0` → `^3.11.3`; pnpm 12 added `packageManagerDependencies` document for `pnpm@12.21.0`).
- `pnpm install --frozen-lockfile` → **exit `0`** (`Lockfile is up to date, resolution step is skipped`).

#### Phase Summary

Added `apps/server/vitest.config.ts` with Vite 8 SSR conditions + `@wb2/core` inlining after reproducing that root `resolve.conditions` alone does not configure Vitest 5's Node/SSR environment. Updated root/server/web `package.json` scripts & versions, synced `pnpm-lock.yaml`, and cleaned up all 3 GitHub Actions workflows.

## Wave 4: Full Verification, Review, Archival & PR Prep <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 12:30:13 PM PST

### Phase 4: Verify, Review, Acceptance Check, Archive Plan & Open Ready PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 24, 2026 12:41:44 PM PST

- [x] Verify `rm -rf packages/core/dist && pnpm wb2 query --list && pnpm test` exits `0`.
- [x] Verify `pnpm verify`, `pnpm install --frozen-lockfile`, `pnpm audit --prod --audit-level=high`, and `0` `[DEBUG-` probes.
- [x] Run self-review, commit cleanly on `chore/tooling-boundaries-and-verify` (`9375cef`), and pass independent read-only two-axis review (`L2`).
- [x] Pass read-only Planner `Acceptance Check` (`T4`) against every plan checkbox and Issue `#61` acceptance criterion.
- [x] Fill **Final Recap** and **Deployment Plan**, archive plan to `plans/archive/tooling-boundaries-and-verify.md`, push, open PR (`Closes #61`), sync Issue `#61` checkboxes, watch CI, and stop at human merge gate.

#### Verification Plan

- `rm -rf packages/core/dist && pnpm wb2 query --list && pnpm test` → **exit `0`** (`WB2_OK`; `@wb2/core`: `1 passed (1)` / `20 passed (20)`; `@wb2/web`: `5 passed (5)` / `35 passed (35)`; `@wb2/server`: `21 passed | 1 skipped (22)` / `98 passed | 1 skipped (99)`; total **`153 passed | 1 skipped (154)`**).
- `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test`) → **exit `0`** (`eslint`: `✖ 12 problems (0 errors, 12 warnings)`; `@wb2/core`: `20 passed (20)`; `@wb2/web`: `35 passed (35)`; `@wb2/server`: `98 passed | 1 skipped (99)` including `tooling-boundaries.test.ts` `8/8`; total **`153 passed | 1 skipped (154)`**).
- `pnpm install --frozen-lockfile` → **exit `0`** (`Already up to date` / `Lockfile is up to date`, `58ms`).
- `pnpm audit --prod --audit-level=high` → **exit `0`** (`No known vulnerabilities found`).
- `rg -n "\[DEBUG-" packages apps` → **0 matches** (`DEBUG_PROBES=0`).
- Independent read-only review (`40da81fdff32b37d454a166ca9b6d327`, Round 1 on `main...9375cef`) → **Standards: `PASS`**, **Spec: `PASS`**, **Overall: `PASS`** (`0` blocking findings, 9 non-blocking notes preserved for PR `## Code Review Summary`).
- Read-only Planner `Acceptance Check` (`70cba90df09a52c3861308f38fa3e13a`, `T4` Run 1 on `9375cef`) → **`ALL MET`** (`0` blocking gaps).
- _(Playwright E2E and full GitHub Actions CI run on the PR after push.)_

#### Phase Summary

Completed full verification (both clean no-`dist` and `pnpm verify`), passed Round 1 independent two-axis review (`PASS`/`PASS`, `0` blocking) and Planner `Acceptance Check` (`ALL MET`), filled **Final Recap** and **Deployment Plan**, and archived this plan to `plans/archive/tooling-boundaries-and-verify.md` ahead of PR creation (`Risk: High` — stops at human merge gate).

## Final Recap

- **Delivered:**
  - Migrated `eslint.config.mjs` to `defineConfig` (`eslint/config`), ignored `.worktrees/**`, `**/playwright-report/**`, and `**/test-results/**`, and composed non-shadowing rules for `@wb2/core` Expo purity, `fitbod ↔ google` isolation, Recharts isolation (`apps/web/src/features/**/components/**`), `@wb2/server` ban in `apps/web/src/**`, TSX hex-literal bans (avoiding anchors/IDs/headings/issue refs), unpinned test clock bans (exempting `*.live.test.ts`), and `max-lines` warnings at `500` code lines on non-test production source (`0 errors, 12 warnings`).
  - Pinned `Date` globally in `apps/web/src/test/setup.ts` (`vi.useFakeTimers({ toFake: ['Date'], now: new Date(DEFAULT_TEST_NOW_ISO) })`) and replaced unpinned `new Date()`/`Date.now()` calls in `AppShell.test.tsx`, `SettingsView.test.tsx`, `AskWb2.test.tsx`, and `apps/server/src/__tests__/db.test.ts`.
  - Fixed clean-checkout `@wb2/source` resolution via `apps/server/vitest.config.ts` (`resolve.conditions`, Vite 8 `ssr.resolve.conditions`, and `test.server.deps.inline: [/^@wb2\/core(?:\/|$)/]`), `--conditions=@wb2/source` on `tsx` scripts, and `pretest:e2e` building `@wb2/core`.
  - Aligned `"packageManager": "pnpm@12.21.0"`, `"engines": { "node": ">=22.22.2" }`, `recharts: "^3.11.3"` (synced in `pnpm-lock.yaml` alongside pnpm 12's `packageManagerDependencies` document), added offline `pnpm verify`, removed all 5 hardcoded `version: 12` blocks from `pnpm/action-setup@v6` across `ci.yml`/`security.yml`/`release.yml`, dropped `Build @wb2/core` from `ci.yml`'s `test` job, and reused `pnpm verify` in `release.yml`.
  - Added 8-test contract suite `apps/server/src/__tests__/tooling-boundaries.test.ts` proving Red → Green enforcement.
- **Red → Green Proof:**
  - Red (`main@e787949`): `rm -rf packages/core/dist && pnpm wb2 query --list` exited `1` (`ERR_MODULE_NOT_FOUND`), `pnpm --filter @wb2/server test` failed `20/22` files without `dist`, and `tooling-boundaries.test.ts` failed `8/8`.
  - Green (`9375cef`): `rm -rf packages/core/dist && pnpm wb2 query --list && pnpm test` exited `0` (`153 passed | 1 skipped (154)`); `pnpm verify` exited `0` (`0 errors, 12 warnings`, `153 passed | 1 skipped (154)`).
- **Commits:** `9375cef` (implementation + tests + Phases 1–4 write-back), archival commit on `chore/tooling-boundaries-and-verify`.
- **Out of Scope (tracked separately):** `#62`–`#65`, `#69`–`#73`, and splitting the 12 existing `>500`-code-line production files.

## Deployment Plan

- **Tooling & CI change (two-way door / revertable PR):** No DB migrations, no runtime app logic changes, and zero dependency version upgrades (`recharts` already resolved to `3.11.3`).
- **CI behavior:** First PR run confirms `pnpm/action-setup@v6` reading `packageManager: "pnpm@12.21.0"`, pnpm 12's multi-document `pnpm-lock.yaml` on `--frozen-lockfile`, `ci.yml` `test` job running without pre-built `@wb2/core`, and Playwright E2E passing.
- **Rollback:** Revert the PR merge commit on `main`.
- **Release Gate:** `Risk: High` targeting `main` — awaits human review of CI and manual PR merge.
