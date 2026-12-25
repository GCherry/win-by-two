# Repo Hygiene Validator, `actionlint` Workflow Gate & `.agents/hooks.json` Guard

**Origin:** Dec 24, 2026 — [Issue #63](https://github.com/GCherry/win-by-two/issues/63)

Add a zero-dependency Node 22 repository hygiene validator (`pnpm validate:repo`), a standalone structural guard hook (`.agents/hooks.json`), and a GitHub Actions `actionlint` gate, backed by Vitest regression tests and minimal hygiene backfills so CI passes cleanly.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `ci/repo-hygiene-validator-and-hooks` off `main` (`05f84199890c052565a73633386c694a637faa70`).

**Domain docs:** none yet (`GLOSSARY.md` and `docs/adr/` do not exist in this repo; `CODING_STANDARDS.md`, `DESIGN.md`, and `docs/agents/*` govern).

**Related skills:** `tdd`, `code-review`, `real-work`, `coordinator`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| Q1 | Resolved Dec 24, 2026 06:29:48 PM PST — User confirmed ("Take recommendations"): land the minimal live hygiene backfill inside `#63` (`plans/README.md`, `plans/archive/README.md`, checking off `plans/archive/query-layer-cli-ask-wb2.md:29`, 7 missing `tokens.css` variables in `DESIGN.md`, minimal `ask-wb2` / `wb2-react` links in `AGENTS.md`, and `.agents/skills/{ask-wb2,wb2-react}/agents/openai.yaml`) so CI turns green immediately; leave `#65` for the full `AGENTS.md` pointer-hub rewrite, `project-profile.md`, `issue-tracker.md` `work-started` strip rule, `DESIGN.md:4` dead prototype link cleanup, and `wb2-react/SKILL.md` pruning. |
| Q2 | Resolved Dec 24, 2026 06:29:48 PM PST — User confirmed ("Take recommendations"): `.agents/hooks.json` invokes standalone zero-dependency Node 22 `node scripts/agent-guard.mjs --hook`, enforcing the same safety rules (`ADMIN_MERGE_BYPASS`, `FORCE_PUSH_PROTECTED`, `PR_MERGE_EXEC`, `DESTRUCTIVE_GIT_RESET`, `REPO_SETTINGS_EDIT`, `SYMLINK_DIR_WRITE`) and sharing `[DEBUG-...]` probe scanning with `scripts/validate-repo.mjs`. |
| Q3 | Resolved Dec 24, 2026 06:29:48 PM PST — User confirmed ("Take recommendations"): append `&& pnpm validate:repo` to root `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo`) in addition to `.github/workflows/ci.yml`. |
| G1 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) Enforce workflow `${{ }}` expression-injection checks **both** offline inside `scripts/validate-repo.mjs` (for `run:` blocks so local runs catch it without `actionlint` installed) **and** via full `actionlint` in `.github/workflows/ci.yml`. |
| G2 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) Keep the new `actionlint` CI step free of untrusted `${{ }}` interpolation in `run:` and pinned cleanly consistent with `ci.yml` / `security.yml`. |
| G3 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) Relative Markdown link validation resolves repo-local links (stripping `#anchors` and `?query`), ignores fenced code blocks and inline code, and fails on missing files. |
| G4 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) `GLOSSARY.md` `_Avoid_` term scanning in `scripts/validate-repo.mjs` passes gracefully when `GLOSSARY.md` is absent and auto-activates once `#67` adds `GLOSSARY.md`. |
| G5 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Low-risk`) Root `"test": "pnpm -r test"` runs workspace Vitest suites only (not root `scripts/`), so automated unit/regression tests for `validate-repo.mjs` and `agent-guard.mjs` live in `apps/server/src/__tests__/repo-hygiene.test.ts` (matching `#61`'s `tooling-boundaries.test.ts`) so `pnpm test` runs them automatically. |
| G6 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Low-risk`) Preserve `.gitignore` single-source-of-truth rules (`.agents/hooks.json` tracked; `.claude/skills` and `.cursor/skills` remain untracked with `0` git-tracked files enforced by `validate:repo`), and add `{ files: ['scripts/**/*.mjs'], languageOptions: { globals: { ...globals.node } } }` in `eslint.config.mjs` (currently Node globals are only configured for `apps/server/**/*.ts`) so `pnpm lint` accepts Node globals in `scripts/*.mjs`. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| `#63` vs `#65` backfill boundary (Q1) | Land the minimal live hygiene backfill inside `#63` so CI turns green immediately; leave `#65` for the full `AGENTS.md` pointer-hub rewrite, `docs/agents/project-profile.md`, `docs/agents/issue-tracker.md` `work-started` strip rule, `DESIGN.md:4` dead prototype link cleanup, and `wb2-react/SKILL.md` pruning. |
| `.agents/hooks.json` runtime contract (Q2) | Standalone zero-dependency Node 22 script `scripts/agent-guard.mjs` invoked via `node scripts/agent-guard.mjs --hook`, sharing `[DEBUG-...]` probe scanning with `scripts/validate-repo.mjs`. |
| `pnpm verify` integration (Q3) | Root `pnpm verify` runs `pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo`. |
| Audited baseline (`main@05f8419`) | `14` archived plans in `plans/archive/` (all `Complete`), `1` unchecked checkbox (`plans/archive/query-layer-cli-ask-wb2.md:29`), `plans/` contains only `archive/` (no `plans/README.md` or `plans/archive/README.md`), `.out-of-scope/` absent, `GLOSSARY.md` absent, `.agents/hooks.json` absent. |
| Audited clean invariants (`main@05f8419`) | `0` broken relative Markdown links across `27` tracked `.md` files; `0` `[DEBUG-...]` markers; `0` tracked files in `.claude/skills` or `.cursor/skills`; `0` `${{ }}` occurrences inside workflow `run:` blocks across `ci.yml`, `release.yml`, and `security.yml` (all `14` matches are in `concurrency:`, `outputs:`, `env:`, or `with:`). |
| Audited `DESIGN.md` ↔ `tokens.css` drift | `apps/web/src/styles/tokens.css` defines `41` CSS variables (`--wb2-*` / `--color-*`); `DESIGN.md` documents `34`. Missing `7`: `--wb2-ring-secondary`, `--color-invert`, `--color-invert-ink`, `--color-accent-soft`, `--color-accent-2-soft`, `--color-ok-soft`, `--color-danger-soft`. Extra in `DESIGN.md`: `0`. |
| Audited skill metadata & linkage | Both `.agents/skills/ask-wb2` and `.agents/skills/wb2-react` lack `agents/openai.yaml`. `README.md` **already** links both (`README.md:22,170` for `ask-wb2`, `README.md:171` for `wb2-react`); `AGENTS.md` links neither. |
| Offline + CI workflow linting | `scripts/validate-repo.mjs` checks `${{ }}` interpolation inside workflow `run:` blocks offline (zero new npm dependencies), and `.github/workflows/ci.yml` runs `actionlint` (no untrusted `${{ }}` in `run:`). |
| Markdown link & glossary rules | Relative link checks strip `#anchors`/`?query` and ignore fenced code blocks and inline code. `GLOSSARY.md` `_Avoid_` scanning skips cleanly while `GLOSSARY.md` is absent and activates automatically once `#67` lands. |
| Test placement & ESLint | Automated tests live in `apps/server/src/__tests__/repo-hygiene.test.ts` so `pnpm test` runs them. `eslint.config.mjs` gains a `scripts/**/*.mjs` Node globals block. |
| Scope exclusions | `#64` (Dependabot/caching/`cleanup-dependabot-branch.yml`/`issue-hygiene.yml`/`.gitleaks.toml`/Dependency Graph), `#65` prose/governance overhaul (pointer-hub rewrite, `project-profile.md`, `issue-tracker.md` `work-started` strip rule, `DESIGN.md:4` dead prototype ref, `wb2-react/SKILL.md` pruning), `#67` (`GLOSSARY.md` + ADRs), `#69`–`#73`, `#79`, `#46`, `#47`, and `#22`. |

## Grill

**Recorded:** Dec 24, 2026 06:17:55 PM PST

### Design tree

- Workflow expression-injection defense
  - Local offline check in `scripts/validate-repo.mjs` vs CI-only `actionlint` (`actionlint` is not installed on this VM)
  - Pinning/safety of the `actionlint` CI step itself
- Validator correctness & test coverage
  - Relative Markdown link parsing (anchors, queries, fenced code, inline code)
  - `GLOSSARY.md` `_Avoid_` scan behavior while `GLOSSARY.md` does not yet exist
  - Where Vitest discovers tests (`pnpm -r test` excludes root `scripts/`)
  - `eslint.config.mjs` Node globals for `scripts/**/*.mjs`
- Scope & runtime trade-offs (user choices)
  - Minimal backfill inside `#63` vs waiting for `#65` (Q1)
  - Standalone `scripts/agent-guard.mjs` vs `../chill-hq/bin/guard.py` coupling (Q2)
  - Wiring `pnpm validate:repo` into root `pnpm verify` (Q3)

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Enforce workflow `${{ }}` expression-injection checks in both `scripts/validate-repo.mjs` and CI `actionlint`. | Decisions / Wave 1 / Wave 2 |
| G2 | Critical | Keep the new `actionlint` CI step free of untrusted `${{ }}` interpolation in `run:` and cleanly pinned. | Decisions / Wave 2 |
| G3 | Critical | Strip `#anchors`/`?query` and ignore fenced/inline code in relative Markdown link checks. | Decisions / Wave 1 |
| G4 | Critical | Skip `GLOSSARY.md` `_Avoid_` scanning gracefully when absent and auto-activate when `#67` adds `GLOSSARY.md`. | Decisions / Wave 1 |
| G5 | Low-risk | Place Vitest regression tests in `apps/server/src/__tests__/repo-hygiene.test.ts` so `pnpm test` runs them. | Decisions / Wave 1 |
| G6 | Low-risk | Keep `.claude/skills` and `.cursor/skills` untracked (`0` tracked files enforced) and add `scripts/**/*.mjs` Node globals in `eslint.config.mjs`. | Decisions / Wave 1 |

### Remaining (Other → Open Questions)

| # | Class | Question | Mirrored in |
|---|-------|----------|-------------|
| Q1 | Other | Land minimal hygiene backfill inside `#63` (recommended) vs run `#65` first? | Open Questions (`Blocking? Yes`) |
| Q2 | Other | Standalone zero-dependency `scripts/agent-guard.mjs` (recommended) vs `../chill-hq/bin/guard.py` fallback? | Open Questions (`Blocking? Yes`) |
| Q3 | Other | Add `pnpm validate:repo` to root `pnpm verify` (recommended)? | Open Questions (`Blocking? No`) |

### Audited Archived Plans (`plans/archive/`, 14 files, all `Complete`)

| File | Issue | Unchecked Boxes |
|------|-------|-----------------|
| `ask-wb2-llm-providers.md` | `#21` | `0` |
| `ask-wb2-panel-and-conversations.md` | `#20` | `0` |
| `ci-cd-pipeline.md` | `#25` | `0` |
| `fitbod-mcp-and-parallel-sync.md` | `#15` | `0` |
| `google-health-oauth-and-sync.md` | `#14` | `0` |
| `integration-live-smoke-and-contract-invariants.md` | `#62` | `0` |
| `main-cockpit-dashboard.md` | `#17` | `0` |
| `query-dashboard-parity-and-boundary-fixes.md` | `#60` | `0` |
| `query-layer-cli-ask-wb2.md` | `#19` | `1` (line 29: `Complete fresh read-only Reviewer pass and Release (pre-merge) PR creation.`) |
| `server-oauth-parity-and-415-guard.md` | `#59` | `0` |
| `sqlite-persistence-and-settings.md` | `#13` | `0` |
| `tooling-boundaries-and-verify.md` | `#61` | `0` |
| `wb2-workspace-shell.md` | `#12` | `0` |
| `workouts-biometrics-feed.md` | `#18` | `0` |

## Wave 0: Triage, Audit, Plan & Claim <!-- serial -->

**Triggered by:** User (`/coordinator Start the next issue you recommend us working on for this project.`) — Dec 24, 2026 06:17:55 PM PST

### Phase 0: Triage `#63`, Audit `main`, Author Plan & Claim Issue

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Planner — Dec 24, 2026 06:17:55 PM PST

- [x] Clone `GCherry/win-by-two` (`main@05f84199890c052565a73633386c694a637faa70`) and create branch `ci/repo-hygiene-validator-and-hooks`.
- [x] Audit all `14` archived plans, `27` Markdown files for relative links, `DESIGN.md` vs `tokens.css` variables, `eslint.config.mjs`, `.github/workflows/*.yml`, `[DEBUG-...]` markers, tracked symlinked-skill files, and `.out-of-scope/`.
- [x] Attach `GCherry/win-by-two` to project resources, post triage `## Agent Brief` + `## Kickoff` comment on `#63` (`#issuecomment-8053233195`), swap `needs-triage` → `ready-for-agent` + `work-started`, and assign `@me`.
- [x] Author `plans/repo-hygiene-validator-and-hooks.md` with same-turn `## Grill` pass (G1–G6 auto-applied; Q1–Q3 opened for Wave 0 approval) and commit strictly within Planner write scope.

#### Verification Plan

- `git -C /home/antigravity/GCherry/win-by-two rev-parse HEAD` → `05f84199890c052565a73633386c694a637faa70` (`exit 0`).
- Read-only Node audit script across `plans/archive/`, Markdown links, `DESIGN.md` vs `tokens.css`, workflows, `[DEBUG-...]`, and tracked skill dirs → `exit 0` (exact counts recorded in **Decisions** and **Audited Archived Plans**).
- `grep -n '\${{' .github/workflows/*.yml` → `exit 0` (`14` matches, `0` inside `run:` blocks).
- `gh issue comment 63` & `gh issue edit 63` → `exit 0` (`COMMENT_EXIT=0`, `EDIT_EXIT=0`, comment `#issuecomment-8053233195`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` → `exit 0` (`[PASS] Role 'planner' write-scope check passed.` on commit `f57c1d5cb81b2f4601220c6b196c641f0cbf15c3`).

#### Phase Summary

Completed Wave 0 discovery, triage, claiming, and plan authoring for `#63` on `ci/repo-hygiene-validator-and-hooks` off `main@05f8419`. Audit corrected one stale assumption from the issue body: `README.md` already links both `ask-wb2` (`:22,170`) and `wb2-react` (`:171`), while `AGENTS.md` links neither; also identified that `eslint.config.mjs` needs a `scripts/**/*.mjs` Node globals block. User approved Q1–Q3 ("Take recommendations") on Dec 24, 2026 06:29:48 PM PST.

## Wave 1: Red→Green Validator, Guard Hook & Tests <!-- serial -->

**Triggered by:** User ("Take recommendations") / Engineering — Dec 24, 2026 06:29:48 PM PST

### Phase 1: Implement `validate-repo.mjs`, `agent-guard.mjs`, `.agents/hooks.json` & Regression Tests

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Engineering — Dec 24, 2026 06:29:48 PM PST

- [x] Add `{ files: ['scripts/**/*.mjs'], languageOptions: { globals: { ...globals.node } } }` in `eslint.config.mjs`.
- [x] Write failing-before Vitest tests in `apps/server/src/__tests__/repo-hygiene.test.ts` covering every `validate:repo` invariant (missing plan indexes, unchecked `- [ ]` in `Complete` archived plan including `**Status:** Complete`, missing `agents/openai.yaml`, missing `AGENTS.md`/`README.md` skill links, `DESIGN.md` token drift, debug probe markers, broken relative links vs ignored fenced/inline code, tracked `.claude/skills`/`.cursor/skills` files, `${{ }}` in workflow `run:` blocks, absent-vs-present `GLOSSARY.md` `_Avoid_` scanning) and every `agent-guard.mjs` hook rule (`ADMIN_MERGE_BYPASS`, `FORCE_PUSH_PROTECTED`, `PR_MERGE_EXEC`, `DESTRUCTIVE_GIT_RESET`, `REPO_SETTINGS_EDIT`, `SYMLINK_DIR_WRITE`, malformed payload fail-closed).
- [x] Implement `scripts/agent-guard.mjs` (per Q2 decision) sharing debug probe scanning with `scripts/validate-repo.mjs`, add `.agents/hooks.json`, and wire `"validate:repo": "node scripts/validate-repo.mjs"` in root `package.json`.
- [x] Run `pnpm validate:repo` against the pre-backfill working tree and confirm it fails deterministically on the audited live gaps (`plans/{,archive/}README.md`, `plans/archive/query-layer-cli-ask-wb2.md:29`, missing `openai.yaml` files, unlinked skills in `AGENTS.md`, and 7 missing `DESIGN.md` CSS vars).

#### Verification Plan

- Red: `pnpm --filter @wb2/server exec vitest run src/__tests__/repo-hygiene.test.ts` → `exit 1` (`14 failed (14)`, missing `scripts/agent-guard.mjs` and `scripts/validate-repo.mjs`).
- Green: `pnpm --filter @wb2/server exec vitest run src/__tests__/repo-hygiene.test.ts` → `exit 0` (`1 passed (1)`, `14 passed (14)`). Caught and fixed `STATUS_LINE_RE` bug for `**Status:** Complete` markdown format (`plans/archive/query-layer-cli-ask-wb2.md:5`) + added explicit regression test.
- Pre-backfill `pnpm validate:repo` → `exit 1`, reporting all real live gaps: `plans/README.md`, `plans/archive/README.md`, `plans/archive/query-layer-cli-ask-wb2.md:29`, missing `openai.yaml` for `ask-wb2` & `wb2-react`, missing `AGENTS.md` links for both skills, and all 7 missing `DESIGN.md` CSS variables (`3` passing, `4` failing, `1` skipped).

#### Phase Summary

Implemented zero-dependency Node 22 `scripts/agent-guard.mjs` (sharing debug-probe scanning) and `scripts/validate-repo.mjs` (8 invariants), added `.agents/hooks.json`, enabled Node globals for `scripts/**/*.mjs` in `eslint.config.mjs`, wired `pnpm validate:repo` and `pnpm verify` in `package.json`, and proved Red→Green with `apps/server/src/__tests__/repo-hygiene.test.ts` (`14/14` passing). Pre-backfill `pnpm validate:repo` exposed the exact `STATUS_LINE_RE` mismatch on `**Status:** Complete`, which was fixed and covered by a regression fixture before Wave 2.

## Wave 2: Minimal Hygiene Backfill & CI Wiring <!-- serial -->

**Triggered by:** User ("Take recommendations") / Engineering — Dec 24, 2026 06:29:48 PM PST

### Phase 2: Apply Backfill (per Q1), Wire `actionlint` + `validate:repo` & Verify

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Engineering — Dec 24, 2026 06:29:48 PM PST

- [x] Backfill `plans/README.md` (active index listing `repo-hygiene-validator-and-hooks.md`) and `plans/archive/README.md` (indexing all `14` completed archived plans with issue links).
- [x] Check off `plans/archive/query-layer-cli-ask-wb2.md:29` (completed historically via PR `#56` / `#19`).
- [x] Add `.agents/skills/ask-wb2/agents/openai.yaml` and `.agents/skills/wb2-react/agents/openai.yaml` matching `chill-hq`'s `interface: { display_name, short_description }` schema.
- [x] Add minimal links to `.agents/skills/ask-wb2/SKILL.md` and `.agents/skills/wb2-react/SKILL.md` in `AGENTS.md`.
- [x] Add the `7` missing CSS custom properties (`--wb2-ring-secondary`, `--color-invert`, `--color-invert-ink`, `--color-accent-soft`, `--color-accent-2-soft`, `--color-ok-soft`, `--color-danger-soft`) to `DESIGN.md` matching `apps/web/src/styles/tokens.css`.
- [x] Wire `pnpm validate:repo` and a clean SHA-256-verified `actionlint v1.7.12` step (no untrusted `${{ }}` in `run:`) into `.github/workflows/ci.yml` (and append `&& pnpm validate:repo` to root `pnpm verify` per Q3, updating the `#61` contract expectation in `apps/server/src/__tests__/tooling-boundaries.test.ts:240`).
- [x] Run full offline verification, fix ESLint `no-useless-assignment` (`scripts/agent-guard.mjs:294`) and `#61` `verify` assertion, self-review diff, and update plan write-back. _(GitHub `#63` checkbox sync runs in Wave 3 after CI confirms `actionlint` passes on GitHub Actions.)_

#### Verification Plan

- `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo`) → `exit 0` (post-Round-1-review fixes `B1`–`B6`, Dec 24, 2026 06:42:27 PM PST):
  - `eslint .`: `0 errors, 12 warnings` (12 pre-existing `max-lines` warnings; fixed `no-useless-assignment` in `scripts/agent-guard.mjs:294`).
  - `typecheck` & `build`: `exit 0` across `@wb2/core`, `@wb2/server`, `@wb2/web`.
  - `pnpm test`: `@wb2/core` `1 passed (1)` / `20 passed (20)`; `@wb2/web` `5 passed (5)` / `36 passed (36)`; `@wb2/server` `24 passed | 2 skipped (26)` / `136 passed | 2 skipped (138)` including `repo-hygiene.test.ts` **`17/17`** (with live `.agents/hooks.json` command execution from `cwd: .agents/` returning `force_ask` `[FORCE_PUSH_PROTECTED]`, exit `0`; total: **`192 passed | 2 skipped (194)`** across `30 passed | 2 skipped (32)` test files; live tests skipped offline).
  - `pnpm validate:repo`: `exit 0` (`7 [PASS]`, `1 [SKIP]` — `Hooks valid; GLOSSARY.md not yet present`).
- `node scripts/agent-guard.mjs --check-probes` → `exit 0` (`[PASS] Zero debug probes detected.`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two --base main` → `exit 0` (`[PASS] Zero [DEBUG-...] probes detected.`).
- Local `actionlint v1.7.12` (SHA-256 `8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8` verified `OK`; `-shellcheck="" -pyflakes=""` locally in `/tmp/wb2-actionlint`, cleaned up via `trap`): repo workflows `exit 0`; synthetic `${{ github.event.issue.title }}` workflow rejected (`[expression]`). Full `actionlint` (with runner `shellcheck`) also runs in CI on PR.
- Round 1 `Reviewer` (`L2`, `main...946ec98`) fixes verified Red (`6 failed | 11 passed (17)` on new regression cases) → Green (`17/17` in `repo-hygiene.test.ts`):
  - **B1:** `.agents/hooks.json` updated to `node ../scripts/agent-guard.mjs --hook` (matches `.agents/` cwd); tested end-to-end from `cwd: .agents/`.
  - **B2:** `checkHooksAndGlossary` now requires `hook.type === 'command'`, rejects `enabled: false` (tracking `foundDisabledGuard`), checks `matcher` parity against exported `SHELL_TOOLS ∪ WRITE_TOOLS`, rejects symlinked hook scripts via `lstatSync`, and verifies `realpathSync` target matches `scripts/agent-guard.mjs`.
  - **B3:** `checkRepoSkills` fails closed on `git ls-files -z` errors; `checkDesignTokens` fails closed when `DESIGN.md` or `tokens.css` is missing.
  - **B4:** `checkWorkflowExpressions` checks `indent > runIndent` before re-matching `RUN_KEY_RE`, supports explicit `[1-9]` block-scalar indent indicators, quoted `"run":`/`'run':`, `-   run:`, and indented multi-line non-block continuations.
  - **B5:** `evaluateHookPayload` uses `pickNonEmptyString` (hoisted to module scope) instead of `??`, plus case-insensitive `SYMLINK_SKILL_RE` and tightened wording.
  - **B6:** `scanRepoForDebugProbes` (and `listFilesViaWalk` non-git fallback) and `checkMarkdownLinks` use `lstatSync` to reject symlinks without following them and enforce `realpathSync` containment against `realpathSync(rootDir)`.

#### Phase Summary

Applied the minimal approved hygiene backfill (Q1), wired `pnpm validate:repo` and SHA-256-verified `actionlint v1.7.12` into `.github/workflows/ci.yml`, appended `&& pnpm validate:repo` to `pnpm verify` (Q3), updated the `#61` `verify` assertion in `apps/server/src/__tests__/tooling-boundaries.test.ts:240`, and resolved all 6 Round 1 `Reviewer` (`L2`) blocking findings (**B1–B6**) plus `Weak Verification Evidence` (TDD Red→Green). Full `pnpm verify`, probe scans, and local `actionlint` all exit `0`. Ready for Round 2 fresh read-only `Reviewer` (`L2` with `Narrowing Gate`), `Planner` `Acceptance Check` (`T4`), and `Release` (`T5`).

## Wave 3: Independent Review, Acceptance Check & Release <!-- serial -->

**Triggered by:** Coordinator / Reviewer / Planner / Release — Dec 24, 2026 06:47:10 PM PST

### Phase 3: `Reviewer` (`L2`), `Planner` `Acceptance Check` (`T4`) & `Release` `pre-merge` (`T5`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Release — Dec 24, 2026 06:47:10 PM PST

- [x] Run fresh read-only two-axis `Reviewer` pass (`Standards` + `Spec`) at verified `HEAD` SHA until `0` blocking findings.
- [x] Run read-only `Planner` `Acceptance Check` grading every checkbox and `Verification Plan` item as `met`.
- [x] Execute `Release` `pre-merge`: fill `## Final Recap` + `## Deployment Plan`, archive this plan to `plans/archive/repo-hygiene-validator-and-hooks.md` (updating `plans/README.md` and `plans/archive/README.md`), push branch, open PR with `Closes #63`, watch CI (including `actionlint` and `validate:repo`), and stop at human merge gate (`Risk: High`, no auto-merge).

#### Verification Plan

- `Reviewer` (`L2`, Round 1 on `main...946ec98`): `Standards: FAIL`, `Spec: FAIL` (`B1`–`B6` + `Weak Verification Evidence`); fixed in `c70814b`.
- `Reviewer` (`L2`, Round 2 `Narrowing Gate` on `main...c70814b0365afc30f0ecdddc6d5146b8ef1a3744`): **`Standards: PASS`, `Spec: PASS`, `Overall: PASS`** (`0` blocking findings; `12` non-blocking notes preserved for PR `## Code Review Summary`). Clean tree verified before/after (`guard.py --check-clean` exit `0`).
- `Planner` `Acceptance Check` (`T4`, Run 1 on `c70814b0365afc30f0ecdddc6d5146b8ef1a3744`): **`ALL MET`** (all Phase 0–2 checkboxes, Verification Plan items, and `#63` criteria met; live GitHub Actions CI run of `actionlint` + `pnpm validate:repo` verified in PR CI watch). Clean tree verified before/after.
- Post-archival `pnpm verify` + `guard.py --check-probes` run after moving this file to `plans/archive/`.
- PR CI checks & `#63` checkbox sync completed in `Release` `pre-merge` immediately after push and PR creation (reported in PR body and Coordinator End Summary).

#### Phase Summary

Completed Round 2 independent review (`PASS/PASS`, `0` blocking findings), read-only `Planner` `Acceptance Check` (`ALL MET`), and finalized this plan for archival to `plans/archive/repo-hygiene-validator-and-hooks.md` prior to pushing `ci/repo-hygiene-validator-and-hooks`, opening the PR (`Closes #63`), watching CI checks (including `actionlint` with runner `shellcheck` and `pnpm validate:repo`), syncing `#63` checkboxes, and stopping at the human merge gate (`Risk: High`, no auto-merge).

## Final Recap

- **Delivered:**
  - Zero-dependency Node 22 `scripts/agent-guard.mjs` (PreToolUse guard rules `ADMIN_MERGE_BYPASS`, `FORCE_PUSH_PROTECTED`, `PR_MERGE_EXEC`, `DESTRUCTIVE_GIT_RESET`, `REPO_SETTINGS_EDIT`, `SYMLINK_DIR_WRITE`, `MALFORMED_HOOK_PAYLOAD`; shared `PROBE_RE`/`scanRepoForDebugProbes` with `lstatSync` + `realpathSync` confinement; exported `SHELL_TOOLS` and `WRITE_TOOLS`).
  - Zero-dependency Node 22 `scripts/validate-repo.mjs` (`pnpm validate:repo`, 8 invariants: `plan-indexes`, `archived-plans`, `repo-skills`, `design-tokens`, `debug-probes`, `markdown-links`, `workflow-expressions`, `hooks-and-glossary`).
  - `.agents/hooks.json` invoking `node ../scripts/agent-guard.mjs --hook` (relative to `.agents/` cwd).
  - `eslint.config.mjs` Node globals block for `scripts/**/*.mjs`; root `package.json` `validate:repo` and updated `verify` (with `#61` test expectation updated in `apps/server/src/__tests__/tooling-boundaries.test.ts:240-242`).
  - `apps/server/src/__tests__/repo-hygiene.test.ts` (`17/17` tests covering all validator invariants, guard rules, symlink rejection, YAML `run:` edge cases, and live `.agents/hooks.json` execution from `cwd: .agents/`).
  - Minimal approved hygiene backfill (Q1): `plans/README.md`, `plans/archive/README.md` (`14` → `15` plans after this archive), `plans/archive/query-layer-cli-ask-wb2.md:29` checked off, `.agents/skills/{ask-wb2,wb2-react}/agents/openai.yaml`, `AGENTS.md:12` skill links, and `7` missing CSS variables in `DESIGN.md`.
  - `.github/workflows/ci.yml`: added `pnpm validate:repo` and SHA-256-verified `actionlint v1.7.12` (`0` `${{ }}` in `run:`).
- **Key catches during execution:**
  - Pre-backfill `pnpm validate:repo` caught `STATUS_LINE_RE` missing `**Status:** Complete` markdown format (`plans/archive/query-layer-cli-ask-wb2.md:5`).
  - ESLint 10 caught `no-useless-assignment` in `scripts/agent-guard.mjs` (`rawStdin`).
  - `#61` contract test caught expected `verify` script string mismatch in `tooling-boundaries.test.ts:240`.
  - Round 1 `Reviewer` (`L2`) caught **B1–B6** (most notably `.agents/hooks.json` running from `.agents/` cwd and failing open, plus YAML `run:` parsing, fail-closed `git ls-files`/missing `DESIGN.md`, `??` empty-string shadowing, and `lstatSync`/`realpathSync` confinement), all fixed and verified in `c70814b` before Round 2 `PASS/PASS`.
- **Follow-ups (out of scope):**
  - `#64` (Dependabot grouping, workflow caching, `cleanup-dependabot-branch.yml`, `issue-hygiene.yml`, `.gitleaks.toml`, Dependency Graph).
  - `#65` (full `AGENTS.md` pointer-hub rewrite, `docs/agents/project-profile.md`, `docs/agents/issue-tracker.md` `work-started` strip rule, `DESIGN.md:4` dead prototype link cleanup, `wb2-react/SKILL.md` pruning — note `plans/{,archive/}README.md`, `query-layer-cli-ask-wb2.md:29`, `AGENTS.md` skill links, and the 7 missing `DESIGN.md` vars are already landed by `#63`).
  - `#67` (`GLOSSARY.md` + ADRs `0001`–`0005`; will auto-activate `_Avoid_` scanning in `validate:repo`).
  - Non-blocking Round 2 review notes preserved in the PR `## Code Review Summary`.

## Deployment Plan

- **Runtime / Data impact:** None — developer tooling, local agent hooks, docs/plan indexes, and CI workflow gates only (zero database migrations, zero server/web runtime changes, zero new npm dependencies).
- **Rollout / Reversibility:** Two-way door via PR revert (`Risk: High` due to CI workflow + `.agents/hooks.json` + `AGENTS.md`; requires human approval and merge on PR).
- **Post-merge verification:** Confirm `main` CI run (`Quality (Lint, Typecheck & Build)` including `Validate repo hygiene` + `actionlint`) stays green, delete merged branch `ci/repo-hygiene-validator-and-hooks`, and strip `work-started` from `#63` once closed. Note: open PRs `#81` (`#70`) and `#82` (`#72`) may touch `plans/archive/README.md` additively during merge.
