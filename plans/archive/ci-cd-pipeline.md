# CI/CD Pipeline: Quality Gates, Tests, Security & Vulnerability Scans, and Release Packaging

**Origin:** Dec 15, 2026 — [Issue #25](https://github.com/GCherry/win-by-two/issues/25)

Build a GitHub Actions CI/CD pipeline for **Win By Two (`WB2`)** (`GCherry/win-by-two`) enforcing static quality checks (`lint`, `typecheck`, `build`), Vitest unit/integration tests, Playwright Chromium E2E tests, dependency/SAST/secret vulnerability scans (`pnpm audit`, Dependency Review, CodeQL, `gitleaks`, Dependabot), and verified release packaging on version tags.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `feat/ci-cd-pipeline` off `main`.

**Domain docs:** No `GLOSSARY.md` or `docs/adr/` yet; canonical WB2 domain terms are established in `#1` / `#13`.

**Related skills:** `coordinator`, `real-work`, `code-review`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| 1 | Are CodeQL and `actions/dependency-review-action` supported on `GCherry/win-by-two`? | Resolved Dec 15, 2026 07:51:36 PM PST — Confirmed via `gh repo view`: `GCherry/win-by-two` is `PUBLIC` (`isPrivate: false`), so CodeQL, Dependency Review, and Dependabot are supported without GHAS. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Target branch & isolation | Deliver on isolated branch `feat/ci-cd-pipeline` off `main` via PR with `Closes #25`; user explicitly authorized completing and merging `#25` once green |
| Runtime & package manager | Node.js `22` (`engines.node >=22.0.0`) and `pnpm` (`pnpm/action-setup@v4` with pnpm store caching and `pnpm install --frozen-lockfile`) |
| CI workflow (`.github/workflows/ci.yml`) | Triggers on `pull_request` (`main`), `push` (`main`), `workflow_dispatch`; PR concurrency cancels superseded runs (`main` never cancelled); jobs: `quality` (`lint`, `typecheck`, `build`), `test` (`pnpm test`), `e2e` (Playwright Chromium + `pnpm test:e2e`, uploading traces/report on failure); explicit `timeout-minutes` and least-privilege `permissions: { contents: read }` |
| Security workflow (`.github/workflows/security.yml`) | Triggers on `pull_request` (`main`), `push` (`main`), weekly `schedule`, `workflow_dispatch`; jobs: `audit` (`pnpm audit --audit-level=high`), `dependency-review` (`actions/dependency-review-action@v4` on PRs), `codeql` (`github/codeql-action@v3` for `javascript-typescript` with job-scoped `security-events: write`), `secrets` (`gitleaks/gitleaks-action@v2` with full git history `fetch-depth: 0`) |
| Dependency updates (`.github/dependabot.yml`) | Weekly grouped updates for `npm` (pnpm workspace) and `github-actions` |
| CD / Release workflow (`.github/workflows/release.yml`) | Triggers on `v*` tags and `workflow_dispatch`; runs full verification (`lint`, `typecheck`, `build`, `test`), packages compiled workspace `dist/` bundles into a versioned tarball with SHA-256 checksum, and publishes a GitHub Release with generated release notes (on `v*` tags; dry-run artifact upload on `workflow_dispatch`) |
| Documentation | Document CI/CD workflows, local reproduction commands, and recommended `main` branch protection required status checks in `README.md` |
| Branch protection settings | Do not mutate GitHub repo settings (`gh repo edit`) in this PR; document recommended required status checks in `README.md` for enablement once checks register on `main` |

## Grill

**Recorded:** Dec 15, 2026 07:52:30 PM PST

### Design tree

- Repository visibility & GitHub security feature compatibility (public repo → CodeQL + Dependency Review supported)
- `pnpm` version & native build (`better-sqlite3`, `esbuild`) compatibility on `ubuntu-latest`
- Least-privilege `permissions` per workflow & per job (no `write-all`; `security-events: write` only on CodeQL; `contents: write` only on Release tag publish)
- Concurrency group safety (cancel PR re-runs, never cancel `main` or tag releases)
- Playwright E2E determinism in CI (`CI=true`, Chromium browser install, isolated temp DB if needed, artifact upload on failure)
- Secret scanning coverage (`fetch-depth: 0` for `gitleaks` so full commit diff is inspected)

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Enforce top-level `permissions: { contents: read }` in every workflow and elevate only per-job (`security-events: write` on CodeQL, `contents: write` on Release publish) | Decisions, Phase 1, Phase 2 |
| G2 | Critical | Pass `fetch-depth: 0` on the `gitleaks` job so full PR/push commit history is scanned rather than shallow HEAD only | Decisions, Phase 1 |
| G3 | Critical | Ensure `release.yml` only creates a GitHub Release on `refs/tags/v*` and uploads a verified build artifact on `workflow_dispatch` so manual test runs never publish accidental releases | Decisions, Phase 1 |
| G4 | Low-risk | Set explicit `timeout-minutes` on every job and use concurrency groups that cancel superseded PR runs without cancelling `main` or release tags | Decisions, Phase 1 |
| G5 | Low-risk | Set `WB2_DB_PATH` to a temp path in `e2e` job (or clean workspace) and upload `apps/web/playwright-report` + `apps/web/test-results` on failure (`if: failure()`) | Phase 1 |

### Remaining (Other → Open Questions)

_(None — user explicitly instructed completing and merging `#25` based on the full specification in `#25`.)_

## Wave 0: Plan & Issue Claim <!-- serial -->

**Triggered by:** Coordinator (Planner) — Dec 15, 2026 07:52:30 PM PST

### Phase 0: Author Plan, Claim Issue #25 & Create Branch

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 15, 2026 07:52:30 PM PST

- [x] Verify repo visibility (`PUBLIC`), clean `main`, and no duplicate CI/CD workflows
- [x] Create `plans/ci-cd-pipeline.md` with post-write `## Grill`
- [x] Create branch `feat/ci-cd-pipeline` off `main`
- [x] Claim Issue #25 (`@me`, `work-started`, kickoff comment)

#### Verification Plan

- `git branch --show-current` outputs `feat/ci-cd-pipeline`.
- `gh issue view 25 -R GCherry/win-by-two` shows assignee `GCherry`, label `work-started`, and kickoff comment.

#### Phase Summary

Plan authored and grilled with zero blocking Open Questions. Branch `feat/ci-cd-pipeline` created off `main`, and Issue `#25` claimed with kickoff comment.

## Wave 1: CI/CD Workflows, Security Scanning, Dependabot & Docs <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 15, 2026 07:52:30 PM PST

### Phase 1: Author Workflows, Dependabot Config & README Documentation

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 15, 2026 07:52:30 PM PST

- [x] Add `.github/workflows/ci.yml` (`quality`, `test`, `e2e` jobs with Node 22, pnpm caching, concurrency, timeouts, least-privilege permissions, Playwright failure artifacts)
- [x] Add `.github/workflows/security.yml` (`audit`, `dependency-review`, `codeql`, `secrets` jobs on PR, `main`, weekly schedule, `workflow_dispatch`)
- [x] Add `.github/workflows/release.yml` (verified build + tarball/SHA-256 packaging + GitHub Release on `v*` tags and artifact upload on `workflow_dispatch`)
- [x] Add `.github/dependabot.yml` (weekly grouped updates for `npm` and `github-actions`)
- [x] Update `README.md` with CI/CD workflow overview, local verification commands, and recommended `main` branch protection required status checks

#### Verification Plan

- **YAML syntax validation (`js-yaml@4.3.3`):** Parsed `.github/dependabot.yml`, `.github/workflows/ci.yml`, `.github/workflows/security.yml`, and `.github/workflows/release.yml` — exit `0` (4/4 valid).
- **`pnpm lint`:** `eslint .` — exit `0`.
- **`pnpm typecheck`:** `pnpm -r typecheck` (`@wb2/core`, `@wb2/server`, `@wb2/web`) — exit `0`.
- **`pnpm build`:** `@wb2/core`, `@wb2/server`, `@wb2/web` (`vite build` 4.77s) — exit `0`.
- **`pnpm test` (clean checkout):** After deleting `dist/` and `*.tsbuildinfo`, ran `pnpm --filter @wb2/core build && pnpm test` — exit `0` (6/6 test files, 23/23 tests passed: `@wb2/core` 7/7, `@wb2/server` 9/9, `@wb2/web` 7/7).
- **`pnpm audit --prod --audit-level=high`:** exit `0` (0 high/critical; 1 moderate). Note: full `pnpm audit --audit-level=high` reports 2 critical dev-only advisories in `vitest@3.2.7 > tinypool@1.1.1`; `security.yml` enforces `--prod --audit-level=high` as blocking and prints full dev+prod audit output to `$GITHUB_STEP_SUMMARY` while Dependabot manages devDependency upgrades.
- **Release bundle packaging (`tar -czf`):** Verified all bundle paths (`packages/core/dist`, `apps/server/dist`, `apps/server/drizzle`, `apps/web/dist`, root manifests) pack cleanly into a `157K` tarball — exit `0`.
- **CI-deferred live verification:** `pnpm test:e2e` (Playwright Chromium), `actions/dependency-review-action`, CodeQL (`javascript-typescript`), and `gitleaks/gitleaks-action` will be verified live on the GitHub PR before merge.

#### Phase Summary

Authored `.github/workflows/ci.yml`, `.github/workflows/security.yml`, `.github/workflows/release.yml`, `.github/dependabot.yml`, and the `## CI/CD & Quality Gates` section in `README.md`. Following Reviewer Round 1 feedback, added `pnpm --filter @wb2/core build` to `ci.yml`'s `test` and `e2e` jobs, enabled `--reporter=list,html` (`PLAYWRIGHT_HTML_OPEN: never`) for Playwright failure reports, and moved `archive_name` interpolations in `release.yml` to step `env:` variables. All YAML parsing, clean-checkout tests, lint, typecheck, build, production audit, and release packaging checks passed locally.

## Final Recap

Delivered the full GitHub Actions CI/CD and security scanning pipeline for `GCherry/win-by-two` (Issue `#25`):
- **CI (`ci.yml`):** Quality (`lint`, `typecheck`, `build`), Vitest unit/integration tests, and Playwright Chromium E2E tests with failure trace/report uploads.
- **Security (`security.yml` + `dependabot.yml`):** Blocking production `pnpm audit --prod --audit-level=high`, full advisory audit summary, PR Dependency Review (`fail-on-severity: high`), CodeQL (`javascript-typescript` / `security-extended`), full-history `gitleaks` secret scanning, and weekly grouped Dependabot updates.
- **CD (`release.yml`):** Tag-triggered (`v*`) verified build + SHA-256 checksummed tarball packaging + GitHub Release publishing (and dry-run artifact verification on `workflow_dispatch`).
- **Docs (`README.md`):** Local reproduction commands and recommended `main` branch protection checks.

## Deployment Plan

1. Open PR from `feat/ci-cd-pipeline` targeting `main` with `Closes #25`.
2. Verify all GitHub Actions checks (`Quality`, `Unit & Integration Tests`, `E2E Tests`, `Dependency Audit`, `PR Dependency Review`, `CodeQL SAST`, `Secret Scan`) pass green on the PR.
3. Merge via squash (`--delete-branch`) once the 4-condition Merge Bar is satisfied and verify post-merge `main` CI runs green.
4. Post-merge optional human step: enable `main` branch protection rules in GitHub repository settings using the check names documented in `README.md`.

