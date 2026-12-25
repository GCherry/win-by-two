# CI, Dependabot Hygiene, and Docs-Only PR Gating

**Origin:** Dec 25, 2026 — [Issue #64](https://github.com/GCherry/win-by-two/issues/64)

Group Dependabot major npm updates with explicit cooldown windows and a `validate:dependabot` validator gate, automate cleanup of closed unmerged `dependabot/*` branches and stale `work-started` issue labels (plus one-time cleanup of the 9 existing closed issues), cache Playwright Chromium and path-gate docs-only PRs in `ci.yml` and `security.yml`, add `.gitleaks.toml`, and enable GitHub Dependency Graph so `dependency-review` fails closed.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `ci/dependabot-hygiene-and-gating` off `main` (`ea5705a`).

**Domain docs:** No `GLOSSARY.md` or `docs/adr/` yet; governed by `AGENTS.md`, `docs/agents/project-profile.md`, `docs/agents/issue-tracker.md`, and `CODING_STANDARDS.md`.

**Related skills:** `coordinator`, `real-work`, `tdd`, `code-review`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| Q0 | Recreate `plans/ci-dependabot-hygiene-and-gating.md` fresh on a new `ci/dependabot-hygiene-and-gating` branch off `main@ea5705a` (ignoring the unpushed local draft from `b0ca3eb`)? | Resolved Dec 25, 2026 06:17:00 PM UTC — Approved by user ("aprove all and build the rest"). |
| Q1 | Authorize enabling GitHub Dependency Graph via `gh api -X PUT repos/GCherry/win-by-two/vulnerability-alerts`, adding `.gitleaks.toml`, and making `dependency-review` fail closed? | Resolved Dec 25, 2026 06:17:00 PM UTC — Approved by user. |
| Q2 | Set explicit `cooldown:` (`default-days: 7`, `semver-major-days: 14` on `npm`; `default-days: 7` on `github-actions`), lower `npm` `open-pull-requests-limit` to `5`, add dedicated `major-dependencies` group, and wire `pnpm validate:dependabot` into `scripts/validate-repo.mjs` + `package.json`? | Resolved Dec 25, 2026 06:17:00 PM UTC — Approved by user. |
| Q3 | Use job-level path detection (not `paths-ignore`) in `ci.yml` and `security.yml` so docs-only PRs run standalone `hygiene` (`validate-repo.mjs` + `actionlint`) and `secrets` (Gitleaks) while skipping `quality`, `test`, `e2e`, `audit`, `dependency-review`, and `codeql`, and cache `~/.cache/ms-playwright` by OS + Playwright version? | Resolved Dec 25, 2026 06:17:00 PM UTC — Approved by user. |
| Q4 | Authorize one-time cleanup of `work-started` from the 9 closed issues (`#12`, `#13`, `#14`, `#15`, `#16`, `#19`, `#20`, `#42`, `#60`) alongside `.github/workflows/issue-hygiene.yml` and removing `needs-triage` from `#64`? | Resolved Dec 25, 2026 06:17:00 PM UTC — Approved by user. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Branch & continuity (`Q0`) | Recreate plan and branch `ci/dependabot-hygiene-and-gating` fresh off `main@ea5705a`; PR targets `main` with `Closes #64` and `Auto-Merge: off`. |
| Dependency Graph & Gitleaks (`Q1`) | Enable via `gh api -X PUT repos/GCherry/win-by-two/vulnerability-alerts`, add `.gitleaks.toml` extending default rules with targeted WB2 rules, and remove the `403`/`404` soft-warning fallback in `security.yml`'s `dependency-review` job so it fails closed. |
| Dependabot & validator (`Q2`) | `npm`: `open-pull-requests-limit: 5`, `cooldown: { default-days: 7, semver-major-days: 14 }`, keep `production-dependencies` + `development-dependencies` for `["minor", "patch"]`, add `major-dependencies` (`patterns: ["*"]`, `update-types: ["major"]`). `github-actions`: `cooldown: { default-days: 7 }` only (GitHub does not support `semver-major-days` on `github-actions`). Add Check #9 (`dependabot-config`) in `scripts/validate-repo.mjs` with `--only <check-id>` and `"validate:dependabot"` script in `package.json` without changing `"verify"`. |
| Docs-only gating & Playwright cache (`Q3`) | Job-level `changes` job in `ci.yml` and `security.yml` using `gh api --paginate pulls/{number}/files` inspecting `.filename` and `.previous_filename`. Docs-only allowlist: `docs/*`, `plans/*`, `.agents/skills/*`, `*.md`. Standalone `hygiene` job in `ci.yml` runs `node scripts/validate-repo.mjs` and pinned `actionlint 1.7.12` on all PRs/pushes without `pnpm install`. `e2e` caches `~/.cache/ms-playwright` with `actions/cache@v6` keyed on OS + `@playwright/test` version, running `install --with-deps chromium` on miss and `install-deps chromium` on hit. `secrets` (Gitleaks) stays enabled on all PRs/pushes. |
| Issue & branch hygiene (`Q4`) | Add `.github/workflows/issue-hygiene.yml` (`issues: [closed]`) and `.github/workflows/cleanup-dependabot-branch.yml` (`pull_request: [closed]`). Strip `work-started` from `#12`, `#13`, `#14`, `#15`, `#16`, `#19`, `#20`, `#42`, `#60`. Remove `needs-triage` from `#64`. |

## Grill

**Recorded:** Dec 25, 2026 06:17:00 PM UTC

### Design tree

- Least-privilege GitHub Actions permissions on write workflows (`issue-hygiene.yml`, `cleanup-dependabot-branch.yml`)
- Expression injection prevention (`env:` indirection, zero `${{ }}` inside `run:` blocks)
- Fail-closed `changes` detection on non-PR events, empty diffs, `>3000` changed files, and code→doc renames
- Idempotent ref/label deletion handling (`404` and `422` `"Reference does not exist"` only; fail closed on unexpected HTTP codes)
- Playwright cache hit correctness (OS shared libraries still require `install-deps chromium` on cache hit)
- Existing contract test compatibility (`tooling-boundaries.test.ts` exact `"verify"` string, no `version: 12`, no `Build @wb2/core` in `test:` job)
- Dependabot `github-actions` schema compatibility (only `default-days` is valid under `cooldown`)

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Set top-level `permissions: {}` on `issue-hygiene.yml` and `cleanup-dependabot-branch.yml`, elevating strictly per job (`issues: write` / `contents: write`) with no `actions/checkout` step. | Decisions, Phase 1 |
| G2 | Critical | Pass all event values via `env:` and keep zero `${{ }}` interpolations inside `run:` blocks (enforced by `checkWorkflowExpressions` in `scripts/validate-repo.mjs`). | Phase 1 |
| G3 | Critical | Check both `.filename` and `.previous_filename` in `changes` and fail closed (`docs_only=false`) on non-`pull_request` events, `changed_files <= 0`, `changed_files > 3000`, or empty API results. | Decisions, Phase 1 |
| G4 | Critical | Validate `BRANCH_REF` begins with `dependabot/` and has no `..`, spaces, or CR/LF in `cleanup-dependabot-branch.yml`, segment-encode with `jq`, and treat HTTP `422` as idempotent only when the body contains `Reference does not exist`. | Phase 1 |
| G5 | Low-risk | Run `playwright install-deps chromium` on cache hits so restored Chromium binaries always have OS shared libraries installed. | Decisions, Phase 1 |
| G6 | Low-risk | Preserve `package.json`'s exact `"verify"` string and `ci.yml`'s `test:`-before-`e2e:` ordering without `Build @wb2/core` in `test:` or hardcoded `version: 12` so `tooling-boundaries.test.ts` remains green. | Decisions, Phase 1 |

### Remaining (Other → Open Questions)

_(None — all user decisions `Q0`–`Q4` were approved and recorded in **Resolved**.)_

## Wave 0: Plan, Branch & Issue Kickoff <!-- serial -->

**Triggered by:** Coordinator (Planner) — Dec 25, 2026 06:17:00 PM UTC

### Phase 0: Author Approved Plan, Branch & Sync Issue #64

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 25, 2026 06:17:00 PM UTC

- [x] Create branch `ci/dependabot-hygiene-and-gating` off `main@ea5705a`
- [x] Author `plans/ci-dependabot-hygiene-and-gating.md` with resolved `Q0`–`Q4` and `## Grill`
- [x] Index `ci-dependabot-hygiene-and-gating.md` in `plans/README.md`
- [x] Remove `needs-triage` from `#64` and post Wave 0 approval / Wave 1 kickoff comment

#### Verification Plan

- `git branch --show-current` outputs `ci/dependabot-hygiene-and-gating`.
- `gh issue view 64 --repo GCherry/win-by-two --json labels` omits `needs-triage` and retains `work-started`.
- `node scripts/validate-repo.mjs` runs cleanly on Wave 0 docs.

#### Phase Summary

Recreated the approved Wave 0 plan off `main@ea5705a` with zero blocking Open Questions and recorded `Q0`–`Q4` plus post-write `## Grill` invariants (`G1`–`G6`). Branch `ci/dependabot-hygiene-and-gating` created and `#64` labels/comment updated.

## Wave 1: Implementation, Live Settings & Verification <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 06:17:00 PM UTC

### Phase 1: Dependabot Policy, Hygiene Workflows, Gitleaks, CI Gating & Regression Tests

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 06:17:00 PM UTC

- [ ] Install dependencies (`pnpm install --frozen-lockfile`)
- [ ] Add `checkDependabotConfig` + `--only <check-id>` in `scripts/validate-repo.mjs` and `"validate:dependabot"` in `package.json`
- [ ] Capture RED failure running `pnpm validate:dependabot` before updating `.github/dependabot.yml`
- [ ] Update `.github/dependabot.yml` with explicit `cooldown` and `major-dependencies` grouping and confirm GREEN `pnpm validate:dependabot`
- [ ] Add `.github/workflows/issue-hygiene.yml`
- [ ] Add `.github/workflows/cleanup-dependabot-branch.yml`
- [ ] Add `.gitleaks.toml`
- [ ] Update `.github/workflows/ci.yml` (`changes`, standalone `hygiene`, Playwright cache) and `.github/workflows/security.yml` (`changes`, docs-only gating, fail-closed `dependency-review`)
- [ ] Update `README.md` (`## CI/CD & Quality Gates`)
- [ ] Update `apps/server/src/__tests__/repo-hygiene.test.ts` with regression tests for Dependabot policy, CLI `--only`, workflow/Gitleaks invariants, and docs-only path filter behavior
- [ ] Enable GitHub Dependency Graph (`gh api -X PUT repos/GCherry/win-by-two/vulnerability-alerts`) and verify `dependency-graph/sbom` returns HTTP `200`
- [ ] Strip `work-started` from the 9 closed issues (`#12`, `#13`, `#14`, `#15`, `#16`, `#19`, `#20`, `#42`, `#60`) and verify `0` closed issues retain `work-started`
- [ ] Run Stage 4 verification (`pnpm verify`, `pnpm validate:dependabot`, `node scripts/agent-guard.mjs --check-probes`, pinned `actionlint 1.7.12`) and record exact results below

#### Verification Plan

- RED: `pnpm validate:dependabot` exits `1` before editing `.github/dependabot.yml`.
- GREEN: `pnpm validate:dependabot` exits `0` after editing `.github/dependabot.yml`.
- `pnpm verify` exits `0` (lint, typecheck, build, test, validate:repo including Check #9).
- `node scripts/agent-guard.mjs --check-probes` exits `0`.
- Pinned `actionlint 1.7.12` (SHA256 verified) exits `0` across `.github/workflows/*.yml`.
- `gh api repos/GCherry/win-by-two/dependency-graph/sbom --silent` exits `0`.
- `gh issue list --repo GCherry/win-by-two --state closed --label work-started --json number` returns `[]`.

#### Phase Summary

_(write when phase completes)_

## Wave 2: Review, Acceptance Check, Archive & PR Gate <!-- serial -->

**Triggered by:** Coordinator (Release) — Dec 25, 2026 06:17:00 PM UTC

### Phase 2: Reviewer, Planner Acceptance Check, Plan Archival & PR CI Watch

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 25, 2026 06:17:00 PM UTC

- [ ] Run fresh read-only `Reviewer` 2-axis `code-review` on `git diff main...HEAD` (`0` blocking findings)
- [ ] Run fresh read-only `Planner` `Acceptance Check` grading all plan checkboxes and `#64` ACs (`met`)
- [ ] Archive `plans/ci-dependabot-hygiene-and-gating.md` to `plans/archive/ci-dependabot-hygiene-and-gating.md`, update `plans/README.md` and `plans/archive/README.md`, and run `pnpm validate:repo`
- [ ] Push `ci/dependabot-hygiene-and-gating`, verify remote SHA matches `HEAD`, and open PR with `Closes #64` and `## Code Review Summary`
- [ ] Watch live PR CI checks (`changes`, `hygiene`, `quality`, `test`, `e2e`, `audit`, `dependency-review`, `codeql`, `secrets`) until all pass green
- [ ] Sync all 5 `- [x]` checkboxes in `#64` and post PR milestone comment, stopping at the human merge gate (`Auto-Merge: off`)

#### Verification Plan

- `git ls-remote origin ci/dependabot-hygiene-and-gating` == `git rev-parse HEAD` == PR `head.sha`.
- `gh pr checks <pr>` shows all checks `pass` (`success`).
- `gh issue view 64` shows all 5 acceptance checkboxes ticked `- [x]` (issue remains open with `work-started` until merge, when `issue-hygiene.yml` strips it).

#### Phase Summary

_(write when phase completes)_

## Final Recap

_(write when all phases complete)_

## Deployment Plan

_(write when all phases complete)_
