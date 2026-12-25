# Agent Context Pointer Hub, Project Profile & Skill Pruning

**Origin:** Dec 25, 2026 — [Issue #65](https://github.com/GCherry/win-by-two/issues/65)

Convert `AGENTS.md` into a concise context pointer hub, add `docs/agents/project-profile.md` with human-authorized Coordinator overrides, document `work-started` removal in `docs/agents/issue-tracker.md`, finish the remaining `DESIGN.md` and `README.md` cleanups left after PRs `#76`, `#83`, and `#84`, and prune `.agents/skills/wb2-react/SKILL.md` for a strict net line reduction.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md` and `CODING_STANDARDS.md` before editing or verifying.

**Branch:** `docs/agent-hub-and-project-profile` off `main` (`6f6de31`) (worktree: `.worktrees/docs-agent-hub-and-project-profile`).

**Domain docs:** `docs/agents/domain.md`, `CODING_STANDARDS.md`, `DESIGN.md` (`GLOSSARY.md` and `docs/adr/` do not exist yet — tracked in `#67`).

**Related skills:** `writing-for-agents`, `real-work`, `triage`, `code-review`, `coordinator`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| Q1 | Resolved Dec 25, 2026 05:00:23 AM PST — User confirmed ("take recommendations and approve"): mark any modification, push, force-push, or deletion of `gh-pages` or `oauth-client.json` (`https://gcherry.github.io/win-by-two/oauth-client.json`, live Fitbod OAuth CIMD) as `Risk: Critical` with mandatory `Ask first: yes` in `docs/agents/project-profile.md`. |
| Q2 | Resolved Dec 25, 2026 05:00:23 AM PST — User confirmed ("take recommendations and approve"): **Option A** — mark pure docs/plan commits (`docs/**`, `plans/**`, `README.md`, `CHANGELOG.md`) as path-exempt from forcing unrelated base-sync CI re-runs under Release `Merge Bar` condition #3, and keep `Auto-Merge: off` on `main` for all PRs. |
| Q3 | Resolved Dec 25, 2026 05:00:23 AM PST — User confirmed ("take recommendations and approve"): **Option A** — add `- docs: \`CODING_STANDARDS.md\`, \`DESIGN.md\`` under `## Role Write-Scope Overrides` in `docs/agents/project-profile.md` (matching `chill-hq/bin/_policy.py:229-295`) and keep default Coordinator semantic model tiers. |
| Q4 | Resolved Dec 25, 2026 05:00:23 AM PST — User confirmed ("take recommendations and approve"): **Option A** — append a concise `## Historical PRs without a plan file` footnote table in `plans/archive/README.md` citing PR `#43` (Issue `#42`) and PR `#45` (Issue `#16`) using GitHub URLs. |
| G1 | Resolved Dec 25, 2026 04:27:26 AM PST — (`Critical`) Preserve `AGENTS.md` links to `.agents/skills/ask-wb2/SKILL.md` and `.agents/skills/wb2-react/SKILL.md`, keep `CLAUDE.md` `@AGENTS.md`, keep skill YAML frontmatter strictly `name` + `description`, preserve all `41` `tokens.css` variables in `DESIGN.md`, and pass `pnpm validate:repo` (`exit 0`). |
| G2 | Resolved Dec 25, 2026 04:27:26 AM PST — (`Critical`) Format `## Role Write-Scope Overrides` in `docs/agents/project-profile.md` strictly to `chill-hq/bin/_policy.py:229-295`'s fail-closed parser contract (valid non-read-only roles, relative paths, no `..`/absolute paths/linked skill dirs) and verify with `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role docs --root .worktrees/docs-agent-hub-and-project-profile`. |
| G3 | Resolved Dec 25, 2026 04:27:26 AM PST — (`Critical`) Replace `AGENTS.md:5`'s inaccurate symlink wording with accurate dual-use wording matching `.gitignore:33-37` and `chill-hq/docs/agents/repo-onboarding.md:65` (`.agents/skills/{ask-wb2,wb2-react}/` are committed repo-owned skills; shared `chill-hq` skills link locally into `.claude/skills` and `.cursor/skills` via `chill-hq/bin/sync-skills.py` and are never git-tracked). |
| G4 | Resolved Dec 25, 2026 04:27:26 AM PST — (`Critical`) Document removing `work-started` on PR merge / direct closure in `docs/agents/issue-tracker.md` (`gh issue edit <number> --remove-label work-started`), complementing `#64`'s planned `issue-hygiene.yml`. |
| G5 | Resolved Dec 25, 2026 04:27:26 AM PST — (`Low-risk`) Preserve already-complete `README.md` `Ask WB2` and `Local wb2 CLI` sections from PR `#76`; only add `pnpm verify` to "Run CI Checks Locally" (`README.md:139-149`). |
| G6 | Resolved Dec 25, 2026 04:27:26 AM PST — (`Low-risk`) Replace dead `DESIGN.md:4` `prototypes/wb2-ui-prototype.html` path with `apps/web/src/styles/tokens.css` as the live source of truth (noting the historical prototype lives only on branch `prototype/wb2-ui`). |
| G7 | Resolved Dec 25, 2026 04:27:26 AM PST — (`Low-risk`) Prune `.agents/skills/wb2-react/SKILL.md` from `56` lines (`wc -l`) to a strict net line reduction (`≤ 45` lines) per `writing-for-agents`: remove stale `features/export` subdirectory cache, drop brittle `^3.11+` version pin (`apps/web/package.json:22` is `^3.11.3`), point to `docs/agents/domain.md` instead of duplicating glossary, drop mechanical bans already enforced by `eslint.config.mjs:34-120,226-266`, and rewrite remaining negative bullets positively while retaining judgement-only React 19 / Tailwind v4 / TanStack Query / Recharts a11y / secret-hygiene rules. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| `gh-pages` CIMD guard (`Q1`) | Mark any modification, push, force-push, or deletion of `gh-pages` or `oauth-client.json` as `Risk: Critical` with mandatory `Ask first: yes` in `docs/agents/project-profile.md`. |
| Base-sync & `Auto-Merge` (`Q2`) | Pure docs/plan commits (`docs/**`, `plans/**`, `README.md`, `CHANGELOG.md`) are path-exempt from forcing unrelated base-sync CI re-runs under Release `Merge Bar` condition #3; `Auto-Merge: off` for all PRs on `main`. |
| Role overrides & model tiers (`Q3`) | Add `- docs: \`CODING_STANDARDS.md\`, \`DESIGN.md\`` under `## Role Write-Scope Overrides` in `docs/agents/project-profile.md`; keep default Coordinator semantic model tiers. |
| Plan-less PR footnote (`Q4`) | Add `## Historical PRs without a plan file` footnote table in `plans/archive/README.md` citing PR `#43` (`#42`) and PR `#45` (`#16`) via GitHub URLs. |
| Audited live baseline (`main@6f6de31`) — already done | `README.md` `Ask WB2` & `Local wb2 CLI` sections (PR `#76`); `plans/README.md`, `plans/archive/README.md` (`17` archived plans across PR `#83` & `#84`), `plans/archive/query-layer-cli-ask-wb2.md:29` checked `- [x]`, and all `41` `tokens.css` CSS variables in `DESIGN.md` (PR `#83`). |
| Audited live baseline (`main@6f6de31`) — still open for `#65` | `AGENTS.md` (`13` lines, `0` commands, inaccurate `:5` symlink claim); `docs/agents/project-profile.md` (absent); `docs/agents/issue-tracker.md` (omits stripping `work-started` on closure); `DESIGN.md:4` (cites `prototypes/wb2-ui-prototype.html`, which exists only on branch `prototype/wb2-ui`); `.agents/skills/wb2-react/SKILL.md` (`56` lines via `wc -l` — duplicates glossary at `:20-21`, lists unbuilt `features/export` and omits `features/workouts` at `:26`, pins `recharts ^3.11+` at `:49` vs `^3.11.3` in `apps/web/package.json:22`, repeats ESLint-enforced bans at `:13,15,45,50`, uses negative bullets); `README.md:139-149` (omits compound `pnpm verify`). |
| Validator invariants (`G1`) | Keep `AGENTS.md` links to `.agents/skills/ask-wb2/SKILL.md` and `.agents/skills/wb2-react/SKILL.md`, keep `CLAUDE.md` `@AGENTS.md`, keep skill YAML frontmatter strictly `name` + `description`, preserve all `41` `tokens.css` variables in `DESIGN.md`, and pass `pnpm validate:repo` (`exit 0`). |
| `project-profile.md` parser contract (`G2`) | Format `## Role Write-Scope Overrides` strictly per `chill-hq/bin/_policy.py:229-295` (valid non-read-only roles, relative paths, no `..`/absolute paths/linked skill dirs) and verify with `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role docs --root <worktree>`. |
| Dual-use skill linkage wording (`G3`) | Fix `AGENTS.md:5` to match `.gitignore:33-37` and `chill-hq/docs/agents/repo-onboarding.md:65`: `.agents/skills/{ask-wb2,wb2-react}/` are committed repo-owned skills; shared `chill-hq` skills link locally into `.claude/skills` and `.cursor/skills` via `chill-hq/bin/sync-skills.py` and are never git-tracked. |
| Issue closure hygiene (`G4`) | Document removing `work-started` on PR merge / direct closure in `docs/agents/issue-tracker.md` (`gh issue edit <number> --remove-label work-started`), complementing `#64`'s planned `issue-hygiene.yml`. |
| `README.md` scope (`G5`) | Keep existing `Ask WB2` and `Local wb2 CLI` sections from PR `#76`; only add `pnpm verify` to "Run CI Checks Locally" (`README.md:139-149`). |
| `DESIGN.md:4` source link (`G6`) | Point live source of truth to `apps/web/src/styles/tokens.css`, noting the historical prototype lives only on branch `prototype/wb2-ui`. |
| `wb2-react` pruning target (`G7`) | Prune `.agents/skills/wb2-react/SKILL.md` from `56` lines (`wc -l`) to `≤ 45` lines (`writing-for-agents`), removing stale directory caches, brittle version pins, glossary duplication, and ESLint-enforced mechanical bans while keeping judgement-only rules. |
| Non-Automatable Justification (AC #1) | Curating always-loaded context pointers (`AGENTS.md`, `wb2-react/SKILL.md`) and human-authorized Coordinator governance overrides (`docs/agents/project-profile.md`) is an information-hierarchy judgement call (`writing-for-agents`), while mechanical parity stays enforced by ESLint (`#61`) and `pnpm validate:repo` (`#63`). |
| Scope exclusions | `#64` (Dependabot/CI workflows/caching/`.gitleaks.toml`/Dependency Graph), `#67` (`GLOSSARY.md` + ADRs `0001`–`0005`), `#69` (`fast-check` PBT), `#71`/`#73`/`#79` (code bugfixes), `#46`/`#47`/`#22` (SQLite backup, OAuth UX strategy, Excel/Sheets export). |

## Grill

**Recorded:** Dec 25, 2026 04:27:26 AM PST

### Design tree

- Validator & parser invariants
  - `AGENTS.md` required links (`ask-wb2`, `wb2-react`), `CLAUDE.md` `@AGENTS.md`, skill frontmatter (`name` + `description`), `DESIGN.md` `41`-var parity (`G1`).
  - `docs/agents/project-profile.md` `## Role Write-Scope Overrides` fail-closed syntax per `chill-hq/bin/_policy.py:229-295` (`G2`).
- Accuracy vs. current repo state (`main@6f6de31`)
  - `AGENTS.md:5` symlink claim vs. `.gitignore:33-37` repo-owned overrides (`G3`).
  - `docs/agents/issue-tracker.md` closure hygiene vs. `#64` automated `issue-hygiene.yml` (`G4`).
  - `README.md` already covers `Ask WB2` & `wb2` CLI (`PR #76`); only `pnpm verify` is missing (`G5`).
  - `DESIGN.md:4` dead `prototypes/wb2-ui-prototype.html` path vs. live `apps/web/src/styles/tokens.css` (`G6`).
  - `.agents/skills/wb2-react/SKILL.md` pruning against `eslint.config.mjs` & `apps/web/package.json` (`G7`).
- Human-authorized governance & editorial choices (`Other` → resolved at Wave 0 Gate)
  - `gh-pages` CIMD Ask-First guard (`Q1` — Yes).
  - Docs path-exempt base-sync rule & `main` `Auto-Merge` policy (`Q2` — Option A).
  - `## Role Write-Scope Overrides` (`CODING_STANDARDS.md`, `DESIGN.md`) & model-tier overrides (`Q3` — Option A).
  - Historical plan-less PR footnote (`#43`/`#42`, `#45`/`#16`) in `plans/archive/README.md` (`Q4` — Option A).

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Preserve `validate:repo` invariants (`AGENTS.md` skill links, `CLAUDE.md` `@AGENTS.md`, `name`/`description` frontmatter, `41` `tokens.css` vars) | Decisions / Wave 1 |
| G2 | Critical | Match `chill-hq/bin/_policy.py:229-295` parser contract and verify with `guard.py --role docs` | Decisions / Wave 1 |
| G3 | Critical | Fix inaccurate `AGENTS.md:5` symlink claim to match `.gitignore:33-37` and `repo-onboarding.md:65` | Decisions / Wave 1 |
| G4 | Critical | Document `work-started` removal on closure in `docs/agents/issue-tracker.md` | Decisions / Wave 1 |
| G5 | Low-risk | Preserve PR `#76` `README.md` sections; add only `pnpm verify` to "Run CI Checks Locally" | Decisions / Wave 1 |
| G6 | Low-risk | Point `DESIGN.md:4` to `apps/web/src/styles/tokens.css` and note `prototype/wb2-ui` branch | Decisions / Wave 1 |
| G7 | Low-risk | Prune `.agents/skills/wb2-react/SKILL.md` from `56` lines (`wc -l`) to `≤ 45` lines (`writing-for-agents`) | Decisions / Wave 1 |

### Remaining (Other → Open Questions)

All `Q1`–`Q4` items resolved at the Wave 0 Gate on Dec 25, 2026 05:00:23 AM PST (`"take recommendations and approve"`).

## Wave 0: Triage, Audit & Plan Lock <!-- serial -->

**Triggered by:** User / Coordinator (`Planner`) — Dec 25, 2026 04:27:26 AM PST

### Phase 0: Triage, Baseline Audit & Wave 0 Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** User / Coordinator (`Planner`) — Dec 25, 2026 04:27:26 AM PST

- [x] Fast-forward `main` to `origin/main` (`6f6de31`) and confirm clean `node scripts/validate-repo.mjs` baseline (`7 [PASS] / 1 [SKIP]`).
- [x] Audit live baseline across `AGENTS.md`, `README.md`, `DESIGN.md`, `docs/agents/`, `plans/`, `.gitignore`, `eslint.config.mjs`, `apps/web/package.json`, and `.agents/skills/wb2-react/SKILL.md`.
- [x] Create isolated worktree `.worktrees/docs-agent-hub-and-project-profile` on branch `docs/agent-hub-and-project-profile` off `main` (`6f6de31`).
- [x] Author `plans/agent-docs-and-project-profile.md` with same-turn `## Grill` (`G1`–`G7` auto-applied, `Q1`–`Q4` surfaced) and register it in `plans/README.md`.
- [x] Verify Wave 0 changes with `node scripts/validate-repo.mjs` and `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root .worktrees/docs-agent-hub-and-project-profile`, then commit cleanly on `docs/agent-hub-and-project-profile`.
- [x] Claim `#65` (`@me`, `work-started`) and post triage Agent Brief + Wave 0 Kickoff comment on GitHub (`issuecomment-8066110792`).
- [x] User approves Wave 0 Open Questions `Q1`–`Q4` (unblocking Wave 1 `Docs`).

#### Verification Plan

- `node scripts/validate-repo.mjs` inside `.worktrees/docs-agent-hub-and-project-profile`: exit `0` (`7 [PASS] / 1 [SKIP]`, `33` Markdown files, `0` broken relative links).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --base main --root /home/antigravity/GCherry/win-by-two/.worktrees/docs-agent-hub-and-project-profile`: exit `0` (`[PASS] Role 'planner' write-scope check passed.`).
- `gh issue view 65 --repo GCherry/win-by-two --json assignees,labels,comments`: `assignees=["GCherry"]`, `labels=["documentation","needs-triage","work-started","priority: soon"]`, `comments=1` (`issuecomment-8066110792`).

#### Phase Summary

Fast-forwarded `main` to `6f6de31`, audited the live `#65` baseline, created isolated branch/worktree `docs/agent-hub-and-project-profile`, authored and verified this plan (`3c94cef`), claimed `#65`, and posted the triage kickoff comment. User approved all recommendations (`Q1=Yes`, `Q2=Option A`, `Q3=Option A`, `Q4=Option A`) on Dec 25, 2026 05:00:23 AM PST, clearing the Wave 0 Gate for Wave 1 (`Docs`).

## Wave 1: Agent Context Hub, Project Profile & Skill Pruning <!-- serial -->

**Triggered by:** User / Coordinator (`Docs`) — Dec 25, 2026 05:00:23 AM PST

### Phase 1: Docs Role Implementation

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** User / Coordinator (`Docs`) — Dec 25, 2026 05:00:23 AM PST

- [x] Rewrite `AGENTS.md` as a concise pointer hub with stack/verify commands (`pnpm dev`, `pnpm verify`, `pnpm test:e2e`, `pnpm wb2`), accurate dual-use skill linkage wording (`G3`), skill/standards/domain links, and required links to `.agents/skills/ask-wb2/SKILL.md` and `.agents/skills/wb2-react/SKILL.md` (`G1`).
- [x] Create `docs/agents/project-profile.md` incorporating approved `Q1` (`gh-pages` CIMD Ask-First guard), `Q2` (docs path-exempt base-sync & `Auto-Merge` policy), and `Q3` (`## Role Write-Scope Overrides` formatted per `chill-hq/bin/_policy.py:229-295`).
- [x] Update `docs/agents/issue-tracker.md` to document removing `work-started` on PR merge / direct closure (`G4`).
- [x] Update `README.md:139-149` ("Run CI Checks Locally") to include `pnpm verify` while preserving PR `#76` `Ask WB2` and `Local wb2 CLI` sections (`G5`).
- [x] Update `DESIGN.md:4` to reference `apps/web/src/styles/tokens.css` as the live source of truth (noting historical prototype on `prototype/wb2-ui`) while preserving all `41` CSS variables (`G1`, `G6`).
- [x] Prune `.agents/skills/wb2-react/SKILL.md` from `56` lines (`wc -l`) to `≤ 45` lines per `writing-for-agents` and `G7` (remove stale `features/export` subdirectory cache, drop `^3.11+` pin, link `docs/agents/domain.md` instead of duplicating glossary, drop ESLint-enforced mechanical bans, rewrite negative bullets positively).
- [x] If `Q4 = Option A`, add a concise "Historical PRs without a plan file" footnote table to `plans/archive/README.md` citing PR `#43` (`#42`) and PR `#45` (`#16`) via GitHub URLs.

#### Verification Plan

- `node scripts/validate-repo.mjs`: exit `0` (`7 [PASS] / 1 [SKIP]`, `34` Markdown files checked, `0` broken relative links, `17` archived plans clean, `DESIGN.md` `41`-var parity intact, `2` repo skills verified, `0` debug probes).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role docs --base main --root /home/antigravity/GCherry/win-by-two/.worktrees/docs-agent-hub-and-project-profile`: exit `0` (`[PASS] Role 'docs' write-scope check passed.`, verifying `docs/agents/project-profile.md` `## Role Write-Scope Overrides` parses cleanly with zero errors).
- `wc -l .agents/skills/wb2-react/SKILL.md AGENTS.md docs/agents/project-profile.md`: `38` lines (`wb2-react/SKILL.md`, down from `56` via `wc -l` — net `-18` lines), `37` lines (`AGENTS.md`), `36` lines (`docs/agents/project-profile.md`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two/.worktrees/docs-agent-hub-and-project-profile`: exit `0` (`[PASS] Zero [DEBUG-...] probes detected.`).
- `pnpm verify`: skipped locally (`node_modules/` is absent in this VM); ESLint, typecheck, build, and test are deferred to PR CI while docs-only hygiene is verified locally via zero-dependency `node scripts/validate-repo.mjs`.

#### Phase Summary

Completed all 7 Wave 1 `Docs` edits on branch `docs/agent-hub-and-project-profile`: rewrote `AGENTS.md` into a `37`-line pointer hub with accurate dual-use skill linkage wording, created `docs/agents/project-profile.md` (`36` lines) with approved `Q1`–`Q3` overrides, updated `docs/agents/issue-tracker.md` closure hygiene (`work-started` removal), added `pnpm verify` to `README.md`, updated `DESIGN.md:4` to point to `apps/web/src/styles/tokens.css`, pruned `.agents/skills/wb2-react/SKILL.md` from `56` → `38` lines (`wc -l`, net `-18`), and added the `Q4` historical plan-less PR footnote table (`#43`/`#42`, `#45`/`#16`) to `plans/archive/README.md`. Reviewer Round 1 (`2b527c2`) passed `Spec` and flagged 1 blocking path bug in `docs/agents/project-profile.md:18` (`apps/server/drizzle/` vs `apps/server/src/db/`) plus non-blocking nits (`.agents/hooks.json:9` relative path, duplicate `AGENTS.md` link, `package.json` caches, `unslop` sentence-case/em-dash/colon nits, `plans/README.md` status, `wc -l` basis), all fixed before Round 2. All local validators and role/probe guards exit `0`; `pnpm verify` lint/typecheck/build/test is deferred to PR CI because `node_modules/` is not installed on this VM.

## Wave 2: Review, Acceptance Check & PR Release <!-- serial -->

**Triggered by:** Coordinator (`Reviewer`, `Planner`, `Release`) — Dec 25, 2026 05:06:16 AM PST

### Phase 2: Independent Review, Acceptance Check & Release

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (`Reviewer`, `Planner`, `Release`) — Dec 25, 2026 05:06:16 AM PST

- [x] Complete fresh read-only `Reviewer` pass (`L2`, Standards + Spec) on `main...HEAD` with `0` blocking findings (`Round 2` `Narrowing Gate` at `642c4e9`).
- [x] Complete read-only `Planner` `Acceptance Check` (`T4`, Run 1 at `642c4e9`) grading all plan checkboxes and verification items `met`.
- [x] Run `Release` (`pre-merge`): fill `## Final Recap` and `## Deployment Plan`, archive `plans/agent-docs-and-project-profile.md` → `plans/archive/agent-docs-and-project-profile.md`, update `plans/README.md` and `plans/archive/README.md`, and prepare branch for PR creation with `Closes #65`, issue checkbox sync, and CI watch.
- [x] Prepare PR for human merge gate on `main` (`Risk: High` — `AGENTS.md` + `docs/agents/project-profile.md` governance overrides; no auto-merge).

#### Verification Plan

- `Reviewer` `L2` verdict (`Round 1` on `2b527c2`): `Spec: PASS`, `Standards: FAIL` (`1` blocking path bug in `docs/agents/project-profile.md:18`: `apps/server/src/db/` → `apps/server/drizzle/`, `apps/server/src/db/schema.ts`, plus non-blocking nits). Fixed in `642c4e9`.
- `Reviewer` `L2` verdict (`Round 2` `Narrowing Gate` on `642c4e9`): `Standards: PASS`, `Spec: PASS`, `0` blocking findings (`0` `carried (same)`, `0` `carried (narrowed)`, `0` `new`).
- `Planner` `T4` `Acceptance Check` (`Run 1` on `642c4e9`): **`ALL MET`** (all Wave 0/1 checkboxes, verification items, and Issue `#65` ACs 1–3 graded `met`).
- `node scripts/validate-repo.mjs`: run after moving to `plans/archive/` (`exit 0` expected across `18` archived plans).
- PR push, `git ls-remote` SHA check, issue `#65` checkbox sync, and CI check watch executed immediately after archival commit (`Release` `Mode 1 — pre-merge`).

#### Phase Summary

Completed two-axis independent review (`L2` Round 1 caught 1 blocking migration path bug; Round 2 `Narrowing Gate` passed both `Standards` and `Spec` at `642c4e9` with `0` blocking findings), passed read-only `Planner` `Acceptance Check` (`T4` Run 1: `ALL MET`), fixed the two residual wording/count nits (`Q4` heading capitalization and `G7` `wc -l` `56` lines) during archival, and prepared this plan for archival and PR creation targeting `main` (`Auto-Merge: off`, human merge gate).

## Final Recap

- Rewrote `AGENTS.md` (`37` lines via `wc -l`) into a concise context pointer hub with accurate commands, condition-triggered links, and accurate dual-use skill linkage wording matching `.gitignore:33-37`.
- Created `docs/agents/project-profile.md` (`36` lines via `wc -l`) locking human-approved overrides: `gh-pages` / `oauth-client.json` CIMD Ask-First guard (`Risk: Critical`), docs path-exempt base-sync rule (`Merge Bar` #3), `Auto-Merge: off` on `main`, and fail-closed `## Role Write-Scope Overrides` (`- docs: \`CODING_STANDARDS.md\`, \`DESIGN.md\``) verified by `chill-hq/bin/guard.py --role docs`.
- Updated `docs/agents/issue-tracker.md` (`:9`) to document stripping `work-started` on PR merge or direct closure.
- Updated `README.md` (`:143,148`) to use compound `pnpm verify` while preserving existing `Ask WB2` and `Local wb2 CLI` sections (PR `#76`).
- Updated `DESIGN.md` (`:4`) to reference `apps/web/src/styles/tokens.css` as the live source of truth (noting historical prototype on `prototype/wb2-ui`) while preserving all `41` CSS variables.
- Pruned `.agents/skills/wb2-react/SKILL.md` from `56` → `38` lines (`wc -l`, net `-18` lines) per `writing-for-agents`, removing stale directory caches, brittle version pins, glossary duplication, ESLint-enforced mechanical bans, and negative bullets.
- Appended `## Historical PRs without a plan file` footnote table to `plans/archive/README.md` citing PR `#43` (`#42`) and PR `#45` (`#16`) via GitHub URLs, and indexed this archived plan.

## Deployment Plan

- Reversible documentation/governance PR to `main` (two-way door via PR revert; zero application code, build, or DB schema migration changes).
- **`Risk: High` — human merge gate:** Do not auto-merge; `main` stays `Auto-Merge: off` per `docs/agents/project-profile.md`. After PR CI checks pass green and the maintainer merges (`Closes #65`), delete branch `docs/agent-hub-and-project-profile`, remove `.worktrees/docs-agent-hub-and-project-profile`, and verify `work-started` is removed from Issue `#65`.
- Note: `node_modules/` was absent in the cloud VM, so full `pnpm verify` (`lint`, `typecheck`, `build`, `test`) runs in PR CI alongside `validate:repo` and security checks.

