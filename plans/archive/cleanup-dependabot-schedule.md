# Plan — Migrate Dependabot Branch Cleanup to `schedule` + `workflow_dispatch`

**Origin:** Dec 25, 2026 — Follow-up to failed Actions run [`51861750515`](https://github.com/GCherry/win-by-two/actions/runs/51861750515) on PR [#93](https://github.com/GCherry/win-by-two/pull/93) (workflow originally added in PR [#89](https://github.com/GCherry/win-by-two/pull/89) for [#64](https://github.com/GCherry/win-by-two/issues/64))

**Status:** Complete

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read [`AGENTS.md`](../../AGENTS.md) and [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md) before editing workflows.

**Branch:** `ci/cleanup-dependabot-schedule` off `main` (`f989d86`).

## Context & Decision

- Since December 2, 2026, GitHub enforces a default Actions event policy blocking `pull_request_target` on public repositories unless explicitly allowed via an Actions policy.
- `.github/workflows/cleanup-dependabot-branch.yml` failed with `startup_failure` (0 jobs) on all 5 closed PRs since landing (`#89`, `#88`, `#92`, `#91`, `#93`), leaving stale branch `dependabot/npm_and_yarn/major-dependencies-b7ceb5d816` (`5e28292c`) behind after PR `#91` closed.
- Maintainer approved Option 1 (`"take recommendation"`): migrate off `pull_request_target` to a daily `schedule` (`cron: '15 6 * * *'`) + manual `workflow_dispatch` sweep on `main` (`Risk: High` under `docs/agents/project-profile.md` since it edits `.github/workflows/`).
- Open Questions: **None** (0 blocking).

## Scope Boundaries

- Modify only `.github/workflows/cleanup-dependabot-branch.yml`, `apps/server/src/__tests__/repo-hygiene.test.ts`, `README.md`, and `plans/`.
- Do **not** touch `gh-pages`, `oauth-client.json`, SQLite schema/migrations, or `pnpm-lock.yaml`.
- Leave `dependabot/npm_and_yarn/major-dependencies-b7ceb5d816` untouched so the migrated workflow sweeps it cleanly after merge (via `workflow_dispatch` or the next daily `06:15 UTC` run).
- Zero `${{ }}` interpolations inside `run:` blocks (`scripts/validate-repo.mjs` Check #7) and full ShellCheck / `actionlint 1.7.12` compliance.
- `Auto-Merge: off` — stop at the Human Merge Gate after PR + green CI.

## Phase 1 — Workflow, Tests & Docs

- [x] Replace `.github/workflows/cleanup-dependabot-branch.yml` trigger with `schedule` (`cron: '15 6 * * *'`) and `workflow_dispatch`, job-scoped `contents: write` + `pull-requests: read`, top-level `permissions: {}`, `concurrency` guard, no `actions/checkout`, paginated `git/matching-refs/heads/dependabot/` lookup, `dependabot/*` + traversal/whitespace checks, paginated `pulls?state=all` verification (skip open PRs and branches without closed same-repo `dependabot[bot]` PRs), URL segment encoding, and idempotent `204`/`404`/`422 Reference does not exist` deletion handling.
- [x] Update `apps/server/src/__tests__/repo-hygiene.test.ts` assertions for the migrated workflow contract (no `pull_request_target`, requires `schedule`, `workflow_dispatch`, `permissions: {}`, `contents: write`, `pull-requests: read`, `dependabot[bot]`, `git/matching-refs/heads/dependabot/`, `Reference does not exist`, no `actions/checkout`).
- [x] Update `README.md` (`Automated Hygiene` bullet) to describe the daily scheduled + manual `workflow_dispatch` sweep.
- [x] Run `bash -n` on the workflow script, `pnpm verify` (exit `0`), two-axis `Reviewer` (`L2`), and `Acceptance Check` (`T4`).

## Verification Plan

- `bash -n` on the extracted `run:` script passes cleanly (`BASH_N=OK`, `shellcheck`/`actionlint` absent locally; `actionlint 1.7.12` runs in PR CI `Repo Hygiene & Workflow Lint`).
- `pnpm verify` exits `0` (`eslint .` 0/0, `typecheck`, `build`, `@wb2/core` 28/28, `@wb2/web` 41/41, `@wb2/server` 185/185 with 2 live tests skipped, `pnpm validate:repo` 9/9 `[PASS]`).
- Two-axis `Reviewer` (`Standards` + `Spec`) returns `clean` (`0` blocking findings on both axes at `d5b2351`).
- `Acceptance Check` (`T4`) confirms all checkboxes and scope boundaries met.
- PR CI passes all checks, including `Repo Hygiene & Workflow Lint` (`actionlint 1.7.12`).

## Final Recap

- Migrated `.github/workflows/cleanup-dependabot-branch.yml` off `pull_request_target` (comment also avoids the literal token) to daily `schedule` (`cron: '15 6 * * *'`) + `workflow_dispatch` with top-level `permissions: {}`, `concurrency` (`cancel-in-progress: false`), job-scoped `contents: write` + `pull-requests: read`, no `actions/checkout`, zero `${{ }}` inside `run:`, paginated `git/matching-refs/heads/dependabot/` and `pulls?state=all` checks (`dependabot/*`, traversal/whitespace, same-repo `head.repo.full_name`, open PR skip, `dependabot[bot]` closed PR gate), segment-wise `@uri` encoding, and idempotent `204`/`404`/`422 Reference does not exist` handling.
- Updated `apps/server/src/__tests__/repo-hygiene.test.ts` (`:1112-1125`) and `README.md` (`:141`).
- Verified `bash -n` (`OK`), `pnpm verify` (exit `0`, 9/9 `[PASS]`), and live read-only dry-run of the sweep query against `GCherry/win-by-two` (correctly selects `dependabot/npm_and_yarn/major-dependencies-b7ceb5d816` with `open: 0`, `closed_dep: 1`).
- Two-axis `Reviewer` (`L2`, Round 1 on `d5b2351`): `Standards` → `clean`; `Spec` → `clean` (non-blocking notes preserved for PR `## Code Review Summary`).
- Hard scope boundaries preserved: `gh-pages`, `oauth-client.json`, SQLite schema/migrations, `pnpm-lock.yaml`, and remote branch `dependabot/npm_and_yarn/major-dependencies-b7ceb5d816` untouched.

## Deployment Plan

1. Run read-only `Acceptance Check` (`T4`).
2. Archive `plans/cleanup-dependabot-schedule.md` → `plans/archive/cleanup-dependabot-schedule.md`, update `plans/README.md` & `plans/archive/README.md`, re-run `pnpm verify`, and commit.
3. Push `ci/cleanup-dependabot-schedule`, open Ready PR targeting `main` (stop at Human Merge Gate — `Auto-Merge: off`), and watch all PR CI checks including `actionlint 1.7.12`.
4. After human merge, run `gh workflow run cleanup-dependabot-branch.yml` (or wait for `06:15 UTC`) to live-verify cleanup of `dependabot/npm_and_yarn/major-dependencies-b7ceb5d816`.
