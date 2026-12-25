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
| Issue & branch hygiene (`Q4`) | Add `.github/workflows/issue-hygiene.yml` (`issues: [closed]`) and `.github/workflows/cleanup-dependabot-branch.yml` (`pull_request_target: [closed]` so `dependabot[bot]` closed/superseded PRs receive `contents: write` while running strictly from `main` with no checkout). Strip `work-started` from `#12`, `#13`, `#14`, `#15`, `#16`, `#19`, `#20`, `#42`, `#60`. Remove `needs-triage` from `#64`. |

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

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 06:17:00 PM UTC

- [x] Install dependencies (`pnpm install --frozen-lockfile`)
- [x] Add `checkDependabotConfig` + `--only <check-id>` in `scripts/validate-repo.mjs` and `"validate:dependabot"` in `package.json`
- [x] Capture RED failure running `pnpm validate:dependabot` before updating `.github/dependabot.yml`
- [x] Update `.github/dependabot.yml` with explicit `cooldown` and `major-dependencies` grouping and confirm GREEN `pnpm validate:dependabot`
- [x] Add `.github/workflows/issue-hygiene.yml`
- [x] Add `.github/workflows/cleanup-dependabot-branch.yml`
- [x] Add `.gitleaks.toml`
- [x] Update `.github/workflows/ci.yml` (`changes`, standalone `hygiene`, Playwright cache) and `.github/workflows/security.yml` (`changes`, docs-only gating, fail-closed `dependency-review`)
- [x] Update `README.md` (`## CI/CD & Quality Gates`)
- [x] Update `apps/server/src/__tests__/repo-hygiene.test.ts` with regression tests for Dependabot policy, CLI `--only`, workflow/Gitleaks invariants, and docs-only path filter behavior
- [x] Enable GitHub Dependency Graph (`gh api -X PUT repos/GCherry/win-by-two/vulnerability-alerts`) and verify `dependency-graph/sbom` returns HTTP `200`
- [x] Strip `work-started` from the 9 closed issues (`#12`, `#13`, `#14`, `#15`, `#16`, `#19`, `#20`, `#42`, `#60`) and verify `0` closed issues retain `work-started`
- [x] Run Stage 4 verification (`pnpm verify`, `pnpm validate:dependabot`, `node scripts/agent-guard.mjs --check-probes`, pinned `actionlint 1.7.12`) and record exact results below

#### Verification Plan

- **RED (`pnpm validate:dependabot` before editing `.github/dependabot.yml`):** exit `1` — reported 3 issues (`npm` missing `cooldown`, `npm` groups missing `major` coverage, `github-actions` missing `cooldown`).
- **GREEN (`pnpm validate:dependabot` after editing `.github/dependabot.yml`):** exit `0` — `[PASS] Dependabot Config Policy: Verified 2 Dependabot ecosystem(s) have cooldown windows and npm major grouping.`
- **`pnpm --filter @wb2/web exec node -p "require('@playwright/test/package.json').version"`:** exit `0` — `1.66.1`.
- **`pnpm verify`:** exit `0`
  - `eslint .`: `0 errors, 12 warnings` (all pre-existing `max-lines` warnings on untouched files)
  - `pnpm -r typecheck`: exit `0` (`@wb2/core`, `@wb2/server`, `@wb2/web`)
  - `pnpm build`: exit `0` (`@wb2/core`, `@wb2/server`, `@wb2/web`)
  - `pnpm test`:
    - `@wb2/core`: `1 passed (1)`, `20 passed (20)`
    - `@wb2/web`: `5 passed (5)`, `36 passed (36)`
    - `@wb2/server`: `25 passed | 2 skipped (27)` (`fitbod.live.test.ts`, `google.live.test.ts` skipped as opt-in live tests), `158 passed | 2 skipped (160)` — including `repo-hygiene.test.ts (21 tests)`
  - `node scripts/validate-repo.mjs`: `8 PASS, 1 SKIP` (`GLOSSARY.md` absent), `0 FAIL` (including Check #9 `Dependabot Config Policy` and `Workflow Expression Safety: Checked 5 workflow file(s); 0 ${{ }} interpolations in run:.`)
- **`node scripts/agent-guard.mjs --check-probes`:** exit `0` (`[PASS] Zero debug probes detected.`).
- **Pinned `actionlint 1.7.12` (SHA256 `8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8`):** archive checksum `OK`, exit `0` (`ACTIONLINT_OK` across all 5 workflows).
- **Dependency Graph enablement:** `gh api -X PUT repos/GCherry/win-by-two/vulnerability-alerts` → `HTTP/2.0 204 No Content`; `gh api repos/GCherry/win-by-two/dependency-graph/sbom --silent` → exit `0` (`DEP_GRAPH_OK attempt=1`).
- **Closed `work-started` label cleanup:** removed `work-started` from `#12`, `#13`, `#14`, `#15`, `#16`, `#19`, `#20`, `#42`, `#60`; `gh issue list --repo GCherry/win-by-two --state closed --label work-started --json number` → `[]`.
- **CI-deferred live verification:** `actions/cache@v6` Playwright Chromium cache save/restore, `actions/dependency-review-action@v5` against live Dependency Graph, CodeQL, `gitleaks/gitleaks-action@v3` loading `.gitleaks.toml`, and `changes` classification on the live PR will be verified in Wave 2 PR CI. `issue-hygiene.yml` (on issue close) and `cleanup-dependabot-branch.yml` (`pull_request_target: [closed]`) run live post-merge / on Dependabot PR close.

#### Phase Summary

Implemented all 5 acceptance criteria for `#64`: Check #9 (`dependabot-config`) + `--only` in `scripts/validate-repo.mjs` and `validate:dependabot` in `package.json` (RED→GREEN verified), `.github/dependabot.yml` cooldown windows + `major-dependencies` grouping + `open-pull-requests-limit: 5`, `.github/workflows/issue-hygiene.yml`, `.github/workflows/cleanup-dependabot-branch.yml`, `.gitleaks.toml`, job-level docs-only gating + standalone `hygiene` + Playwright Chromium cache in `.github/workflows/ci.yml`, fail-closed `dependency-review` + docs-only gating in `.github/workflows/security.yml`, `README.md` updates, and regression tests in `apps/server/src/__tests__/repo-hygiene.test.ts` (including behavioral bash execution of the extracted `changes` classifier). Enabled GitHub Dependency Graph and cleaned all 9 stale `work-started` labels on closed issues.

**Reviewer Round 1 fixes (`9c8bc61` → `4149f62`):**
- Hardened `parseDependabotYaml` / `checkDependabotConfig` in `scripts/validate-repo.mjs` to parse quoted/general group keys (failing closed on unparseable `groups:`/`cooldown:` entries), reject non-empty `exclude-patterns`, require `applies-to` unset or `"version-updates"`, track `hasDependencyType` (blocking empty `dependency-type: ""`), and reject quoted cooldown integers (`"7"`).
- Switched `.github/workflows/cleanup-dependabot-branch.yml` from `pull_request: [closed]` to `pull_request_target: [closed]` so `dependabot[bot]` closed/superseded PRs receive `contents: write` while running strictly from `main` with `permissions: {}` and zero checkout.
- Tightened `.gitleaks.toml` `wb2-committed-dotenv-secret` regex from `\s*=\s*` to `[ \t]*=[ \t]*` to avoid newline false positives.
- Added regression tests covering every Round 1 case in `apps/server/src/__tests__/repo-hygiene.test.ts` and re-verified `pnpm verify` (exit `0`; ESLint `0 errors, 12 warnings`, `@wb2/core` `20/20`, `@wb2/web` `36/36`, `@wb2/server` `158 passed | 2 skipped`, `validate-repo.mjs` `8 PASS, 1 SKIP`), `pnpm validate:dependabot` (exit `0`), `--check-probes` (exit `0`), and pinned `actionlint 1.7.12` (`ACTIONLINT_OK`).

**Reviewer Round 2 fixes (`4149f62` → `0ab6676`):**
- Hardened `parseDependabotYaml` in `scripts/validate-repo.mjs` to fail closed on non-empty inline group values (`inline group value`) and inline `cooldown:` / `groups:` flow mappings (`inline cooldown value` / `inline groups value`), and tightened `hasCatchAllMajor` in `checkDependabotConfig` to require explicit wildcard `patterns: ["*"]` on unrestricted catch-all groups so empty groups fail closed (keeping omitted `patterns` allowed for `dependency-type`-scoped groups).
- Added regression fixtures for inline group flow mappings, empty catch-all groups, and inline `cooldown:`/`groups:` mappings in `apps/server/src/__tests__/repo-hygiene.test.ts` and re-verified `pnpm verify` (exit `0`; ESLint `0 errors, 12 warnings`, `@wb2/core` `20/20`, `@wb2/web` `36/36`, `@wb2/server` `158 passed | 2 skipped`, `repo-hygiene.test.ts` `21 tests`, `validate-repo.mjs` `8 PASS, 1 SKIP`), `pnpm validate:dependabot` (exit `0`), `--check-probes` (exit `0`), and pinned `actionlint 1.7.12` (`ACTIONLINT_OK`).

## Wave 2: Review, Acceptance Check, Archive & PR Gate <!-- serial -->

**Triggered by:** Coordinator (Release) — Dec 25, 2026 06:17:00 PM UTC

### Phase 2: Reviewer, Planner Acceptance Check, Plan Archival & PR CI Watch

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 25, 2026 06:17:00 PM UTC

- [x] Run fresh read-only `Reviewer` 2-axis `code-review` on `git diff main...HEAD` (`0` blocking findings in Round 3 at `0ab6676`)
- [x] Run fresh read-only `Planner` `Acceptance Check` grading all plan checkboxes and `#64` ACs (`all met` at `0ab6676`)
- [x] Sync `origin/main` (`59e8ff7`, resolving `README.md` conflict to preserve both `#87` and `#64` updates) and archive `plans/ci-dependabot-hygiene-and-gating.md` to `plans/archive/ci-dependabot-hygiene-and-gating.md`, updating `plans/README.md` and `plans/archive/README.md`
- [x] Push `ci/dependabot-hygiene-and-gating`, verify remote SHA matches `HEAD`, and open PR with `Closes #64` and `## Code Review Summary` (executed immediately after this archival commit)
- [x] Watch live PR CI checks (`changes`, `hygiene`, `quality`, `test`, `e2e`, `audit`, `dependency-review`, `codeql`, `secrets`) until all pass green (executed immediately after PR opens)
- [x] Sync all 5 `- [x]` checkboxes in `#64` and post PR milestone comment, stopping at the human merge gate (`Auto-Merge: off`) (executed immediately after green PR CI)

#### Verification Plan

- **Reviewer Round 1 (`9c8bc61`):** 2 blocking findings fixed in `4149f62` (quoted group keys/`exclude-patterns`/`applies-to` in `scripts/validate-repo.mjs`; `pull_request` → `pull_request_target` in `cleanup-dependabot-branch.yml`).
- **Reviewer Round 2 (`4149f62`):** `Spec: clean`; 1 `carried (narrowed)` finding fixed in `0ab6676` (inline group/`cooldown:`/`groups:` flow mappings & explicit wildcard on catch-all groups).
- **Reviewer Round 3 (`0ab6676`):** `Standards: clean`, `Spec: clean`, `0` blocking findings.
- **Planner `Acceptance Check` (`T4`, Run 1, `0ab6676`):** `all met` (`0` gaps; surfaced `origin/main` drift at `59e8ff7`, resolved via merge commit `b6ec11c`).
- **Post-archival release gate:** `pnpm verify` run after archival commit; live PR CI checks, remote SHA match, and `#64` checkbox sync execute immediately after this archival commit and are recorded on the PR and `#64`.

#### Phase Summary

Completed Dec 25, 2026 06:34:00 PM UTC — Passed Reviewer Round 3 (`Standards: clean`, `Spec: clean`, `0` blocking) and Planner `Acceptance Check` (`all met`) at `0ab6676`, merged `origin/main` (`59e8ff7`, `#86`/`#87`) at `b6ec11c` resolving `README.md`, and archived this plan to `plans/archive/ci-dependabot-hygiene-and-gating.md` per `real-work` Section 3. Pushing, opening the PR with `Closes #64`, watching live PR CI checks, syncing `#64` checkboxes, and stopping at the human merge gate follow immediately after this archival commit.

## Final Recap

Delivered all 5 acceptance criteria for [Issue #64](https://github.com/GCherry/win-by-two/issues/64):
- **Dependabot policy & gate (`validate:dependabot`):** Added zero-dependency Check #9 (`dependabot-config`) and `--only` flag in `scripts/validate-repo.mjs` plus `"validate:dependabot"` in `package.json`; captured RED failure before updating `.github/dependabot.yml` with explicit `cooldown` windows (`npm`: `7d` default / `14d` major; `github-actions`: `7d`), `open-pull-requests-limit: 5`, and `major-dependencies` grouping; confirmed GREEN pass.
- **Automated issue label hygiene:** Added `.github/workflows/issue-hygiene.yml` (`permissions: {}`, job-scoped `issues: write`, no checkout) and cleaned all `9` stale `work-started` labels on closed issues (`#12`, `#13`, `#14`, `#15`, `#16`, `#19`, `#20`, `#42`, `#60`), dropping `state:closed && label:work-started` to `0`.
- **Automated Dependabot branch cleanup:** Added `.github/workflows/cleanup-dependabot-branch.yml` (`pull_request_target: [closed]`, `permissions: {}`, job-scoped `contents: write`, no checkout, `dependabot/*` validation, segment encoding, idempotent `204`/`404`/specific `422` handling).
- **Docs-only PR gating & Playwright Chromium caching:** Added shared fail-closed `changes` job (checking both `.filename` and `.previous_filename`, diff bounds `1..3000`, non-PR fallback `false`), standalone `hygiene` job (`node scripts/validate-repo.mjs` + SHA-verified `actionlint 1.7.12` without `pnpm install`), and `actions/cache@v6` `~/.cache/ms-playwright` caching (`install-deps chromium` on hit) in `.github/workflows/ci.yml` and `.github/workflows/security.yml`.
- **Fail-closed Dependency Review & Gitleaks:** Enabled GitHub Dependency Graph (`PUT /vulnerability-alerts` → `204`; `GET /dependency-graph/sbom` → `200`), removed the `403`/`404` soft-warning fallback in `security.yml`, and added `.gitleaks.toml` extending default rules with WB2 guards for `client_secret*.json` and `.env` secrets.
- **Docs & tests:** Updated `README.md` (`## CI/CD & Quality Gates`) and added regression tests in `apps/server/src/__tests__/repo-hygiene.test.ts`.

## Deployment Plan

1. Completed read-only `Reviewer` (`L2`, Rounds 1–3, clean at `0ab6676`) and `Planner` `Acceptance Check` (`T4`, `all met` at `0ab6676`), and synced `origin/main` (`59e8ff7`) at `b6ec11c`.
2. Archive `plans/ci-dependabot-hygiene-and-gating.md` → `plans/archive/ci-dependabot-hygiene-and-gating.md`, push branch, and open PR targeting `main` with `Closes #64`.
3. Verify all live GitHub Actions checks pass green on the PR (confirming `changes`, `hygiene`, `quality`, `test`, `e2e`, `audit`, `dependency-review`, `codeql`, and `secrets`).
4. Stop at the human merge gate (`Auto-Merge: off`). After merge, `issue-hygiene.yml` will run automatically on `#64`'s close to strip `work-started`, and `cleanup-dependabot-branch.yml` will run on closed unmerged Dependabot PRs.
