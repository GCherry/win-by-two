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
| Q1 | `#63` vs `#65` backfill boundary: `#63` Criterion 2 requires `pnpm validate:repo` to exit `0` in CI after backfilling live gaps (`plans/README.md`, `plans/archive/README.md`, checking off `plans/archive/query-layer-cli-ask-wb2.md:29`, adding the 7 missing `tokens.css` variables to `DESIGN.md`, adding minimal `ask-wb2` / `wb2-react` links to `AGENTS.md`, and adding `.agents/skills/{ask-wb2,wb2-react}/agents/openai.yaml`). Should we land this minimal hygiene backfill inside `#63` (leaving `#65` for the full `AGENTS.md` pointer-hub rewrite, `docs/agents/project-profile.md`, `docs/agents/issue-tracker.md` `work-started` strip rule, `DESIGN.md:4` dead prototype link cleanup, and `wb2-react/SKILL.md` pruning), or run `#65` ahead of `#63`? | User | Wave 0 | Yes |
| Q2 | `.agents/hooks.json` runtime contract: `win-by-two` must run standalone on Windows, macOS, and Linux without assuming a fixed sibling `chill-hq/bin/guard.py` path. Should `.agents/hooks.json` run a zero-dependency Node 22 script (`node scripts/agent-guard.mjs --hook`) enforcing the same safety rules (`ADMIN_MERGE_BYPASS`, `FORCE_PUSH_PROTECTED`, `PR_MERGE_EXEC`, `DESTRUCTIVE_GIT_RESET`, `REPO_SETTINGS_EDIT`, `SYMLINK_DIR_WRITE` on `.claude/skills`/`.cursor/skills`) and sharing `[DEBUG-...]` probe scanning with `scripts/validate-repo.mjs`, or invoke `../chill-hq/bin/guard.py` when present with a Node fallback? | User | Wave 0 | Yes |
| Q3 | Wire `pnpm validate:repo` into root `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo`) in addition to `.github/workflows/ci.yml`'s `quality` job? | User | Wave 0 | No |

### Resolved

| # | Resolution |
|---|------------|
| G1 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) Enforce workflow `${{ }}` expression-injection checks **both** offline inside `scripts/validate-repo.mjs` (for `run:` blocks so local runs catch it without `actionlint` installed) **and** via full `actionlint` in `.github/workflows/ci.yml`. |
| G2 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) Keep the new `actionlint` CI step free of untrusted `${{ }}` interpolation in `run:` and pinned cleanly consistent with `ci.yml` / `security.yml`. |
| G3 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) Relative Markdown link validation resolves repo-local links (stripping `#anchors` and `?query`), ignores fenced code blocks and inline code, and fails on missing files. |
| G4 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Critical`) `GLOSSARY.md` `_Avoid_` term scanning in `scripts/validate-repo.mjs` passes gracefully when `GLOSSARY.md` is absent and auto-activates once `#67` adds `GLOSSARY.md`. |
| G5 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Low-risk`) Root `"test": "pnpm -r test"` runs workspace Vitest suites only (not root `scripts/`), so automated unit/regression tests for `validate-repo.mjs` and `agent-guard.mjs` live in `apps/server/src/__tests__/repo-hygiene.test.ts` (matching `#61`'s `tooling-boundaries.test.ts`) so `pnpm test` runs them automatically. |
| G6 | Resolved Dec 24, 2026 06:17:55 PM PST — (`Low-risk`) Preserve `.gitignore` single-source-of-truth rules (`.agents/hooks.json` tracked; `.claude/skills` and `.cursor/skills` remain untracked with `0` git-tracked files enforced by `validate:repo`), and add `{ files: ['scripts/**/*.mjs'], languageOptions: { globals: { ...globals.node } } }` in `eslint.config.mjs` (currently Node globals are only configured for `apps/server/**/*.ts`) so `pnpm lint` accepts Node globals in `scripts/*.mjs`. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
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
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` → verify after commit (`exit 0`).

#### Phase Summary

Completed Wave 0 discovery, triage, claiming, and plan authoring for `#63` on `ci/repo-hygiene-validator-and-hooks` off `main@05f8419`. Audit corrected one stale assumption from the issue body: `README.md` already links both `ask-wb2` (`:22,170`) and `wb2-react` (`:171`), while `AGENTS.md` links neither; also identified that `eslint.config.mjs` needs a `scripts/**/*.mjs` Node globals block. Halted at Wave 0 / Ask-First Gate (`Risk: High`) pending user approval of Open Questions Q1–Q3 before Engineering begins Wave 1.

## Wave 1: Red→Green Validator, Guard Hook & Tests <!-- serial -->

**Triggered by:** Planner (pending Wave 0 approval) — Dec 24, 2026 06:17:55 PM PST

### Phase 1: Implement `validate-repo.mjs`, `agent-guard.mjs`, `.agents/hooks.json` & Regression Tests

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Planner (pending Wave 0 approval) — Dec 24, 2026 06:17:55 PM PST

- [ ] Add `{ files: ['scripts/**/*.mjs'], languageOptions: { globals: { ...globals.node } } }` in `eslint.config.mjs`.
- [ ] Write failing-before Vitest tests in `apps/server/src/__tests__/repo-hygiene.test.ts` covering every `validate:repo` invariant (missing plan indexes, unchecked `- [ ]` in `Complete` archived plan, missing `agents/openai.yaml`, missing `AGENTS.md`/`README.md` skill links, `DESIGN.md` token drift, `[DEBUG-...]` probe markers, broken relative links vs ignored fenced/inline code, tracked `.claude/skills`/`.cursor/skills` files, `${{ }}` in workflow `run:` blocks, absent-vs-present `GLOSSARY.md` `_Avoid_` scanning) and every `agent-guard.mjs` hook rule (`ADMIN_MERGE_BYPASS`, `FORCE_PUSH_PROTECTED`, `PR_MERGE_EXEC`, `DESTRUCTIVE_GIT_RESET`, `REPO_SETTINGS_EDIT`, `SYMLINK_DIR_WRITE`, malformed payload fail-closed).
- [ ] Implement `scripts/agent-guard.mjs` (per Q2 decision) sharing `[DEBUG-...]` probe scanning with `scripts/validate-repo.mjs`, add `.agents/hooks.json`, and wire `"validate:repo": "node scripts/validate-repo.mjs"` in root `package.json`.
- [ ] Run `pnpm validate:repo` against the pre-backfill working tree and confirm it fails deterministically on the audited live gaps (`plans/{,archive/}README.md`, `plans/archive/query-layer-cli-ask-wb2.md:29`, missing `openai.yaml` files, unlinked skills in `AGENTS.md`, and 7 missing `DESIGN.md` CSS vars).

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/repo-hygiene.test.ts` → exits `0` after green implementation (failed before).
- Pre-backfill `pnpm validate:repo` → exits non-zero listing every real live gap on `main@05f8419`.

#### Phase Summary

_(write when phase completes)_

## Wave 2: Minimal Hygiene Backfill & CI Wiring <!-- serial -->

**Triggered by:** Planner (pending Wave 0 approval) — Dec 24, 2026 06:17:55 PM PST

### Phase 2: Apply Backfill (per Q1), Wire `actionlint` + `validate:repo` & Verify

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Planner (pending Wave 0 approval) — Dec 24, 2026 06:17:55 PM PST

- [ ] Backfill `plans/README.md` (active index listing `repo-hygiene-validator-and-hooks.md`) and `plans/archive/README.md` (indexing all `14` completed archived plans with issue links).
- [ ] Check off `plans/archive/query-layer-cli-ask-wb2.md:29` (completed historically via PR `#56` / `#19`).
- [ ] Add `.agents/skills/ask-wb2/agents/openai.yaml` and `.agents/skills/wb2-react/agents/openai.yaml` matching `chill-hq`'s `interface: { display_name, short_description }` schema.
- [ ] Add minimal links to `.agents/skills/ask-wb2/SKILL.md` and `.agents/skills/wb2-react/SKILL.md` in `AGENTS.md`.
- [ ] Add the `7` missing CSS custom properties (`--wb2-ring-secondary`, `--color-invert`, `--color-invert-ink`, `--color-accent-soft`, `--color-accent-2-soft`, `--color-ok-soft`, `--color-danger-soft`) to `DESIGN.md` matching `apps/web/src/styles/tokens.css`.
- [ ] Wire `pnpm validate:repo` and a clean `actionlint` step (no untrusted `${{ }}` in `run:`) into `.github/workflows/ci.yml` (and append `&& pnpm validate:repo` to root `pnpm verify` per Q3).
- [ ] Run full offline verification, self-review diff, update plan write-back, and check off completed `#63` acceptance criteria on GitHub.

#### Verification Plan

- `pnpm verify` (or `pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo`) → exit `0`.
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two --base main` → exit `0`.
- `actionlint` verified in CI on PR branch (note explicitly if `actionlint` binary is absent locally).

#### Phase Summary

_(write when phase completes)_

## Wave 3: Independent Review, Acceptance Check & Release <!-- serial -->

**Triggered by:** Planner (pending Wave 0 approval) — Dec 24, 2026 06:17:55 PM PST

### Phase 3: `Reviewer` (`L2`), `Planner` `Acceptance Check` (`T4`) & `Release` `pre-merge` (`T5`)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Planner (pending Wave 0 approval) — Dec 24, 2026 06:17:55 PM PST

- [ ] Run fresh read-only two-axis `Reviewer` pass (`Standards` + `Spec`) at verified `HEAD` SHA until `0` blocking findings.
- [ ] Run read-only `Planner` `Acceptance Check` grading every checkbox and `Verification Plan` item as `met`.
- [ ] Execute `Release` `pre-merge`: fill `## Final Recap` + `## Deployment Plan`, archive this plan to `plans/archive/repo-hygiene-validator-and-hooks.md` (updating `plans/README.md` and `plans/archive/README.md`), push branch, open PR with `Closes #63`, watch CI (including `actionlint` and `validate:repo`), and stop at human merge gate (`Risk: High`, no auto-merge).

#### Verification Plan

- `Reviewer` verdict: `Standards: PASS`, `Spec: PASS`, `0` blocking findings.
- `Acceptance Check`: `ALL MET`.
- PR CI checks: all required checks (including `actionlint` and `pnpm validate:repo`) green on pinned `head.sha`.

#### Phase Summary

_(write when phase completes)_

## Final Recap

_(write when all phases complete)_

## Deployment Plan

_(write when all phases complete)_
