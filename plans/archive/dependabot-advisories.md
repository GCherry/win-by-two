# Resolve 3 Moderate Dependabot Advisories via Targeted `pnpm` Overrides

**Origin:** Dec 30, 2026 — User request following PR [#122](https://github.com/GCherry/win-by-two/pull/122) (`main` at `2d62d0a520f3bf1663a096f588cf095f30163a60`), resolving the 3 moderate npm advisories reported by `pnpm audit` (`gh api /repos/GCherry/win-by-two/dependabot/alerts` returned `403` for the integration token).

Add three minimal, scoped `overrides` in `pnpm-workspace.yaml` (preserving the existing `"exceljs>unzipper": ">=0.12.5"` override) and refresh `pnpm-lock.yaml` so `pnpm audit` reports `0` vulnerabilities across both production and development dependencies without upgrading `exceljs` or `drizzle-kit` to prerelease versions.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `fix/dependabot-advisories` off `main` (`2d62d0a520f3bf1663a096f588cf095f30163a60`).

**Domain docs:** [`AGENTS.md`](../../AGENTS.md), [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md).

**Related skills:** `real-work`, `code-review`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|
| _(none)_ | — | — | — | — |

### Resolved

| # | Question | Resolution |
|---|---|---|
| Q1 | Which of the 3 moderate advisories should be patched? | Resolved Dec 30, 2026 04:08:21 PM PST — User explicitly chose **all 3** (`exceljs>uuid`, `@esbuild-kit/core-utils>esbuild`, and `minimatch@^11`) alongside merging PR `#122`. |
| Q2 | Separate PR off `main` straight through to ready PR (stopping at human merge gate)? | Resolved Dec 30, 2026 04:06:01 PM PST — User approved running `fix/dependabot-advisories` off `main` straight through verification, L2 review, archival, and ready PR, halting at the human merge gate (`Auto-Merge: off`). |
| G1 | How do we patch `exceljs>uuid` without breaking `exceljs`'s CommonJS `require('uuid')`? | Resolved Dec 30, 2026 04:09:27 PM PST — **Critical**: pin `"exceljs>uuid": "^11.1.1"` (NOT `uuid@14`, which dropped CJS); `uuid@11.1.1` is the patched `first_patched_version` and still exports `./dist/cjs/index.js` under `require`. Verify directly via an `exceljs` conditional-formatting `writeBuffer()` smoke test. |
| G2 | How do we patch `@esbuild-kit/core-utils>esbuild` without upgrading `drizzle-kit` to prerelease `1.0.0-rc.*`? | Resolved Dec 30, 2026 04:09:27 PM PST — **Critical**: pin `"@esbuild-kit/core-utils>esbuild": "^0.25.12"`, reusing the exact patched `esbuild@0.25.12` already declared by `drizzle-kit@0.31.11`. Verify via `drizzle-kit check` loading `drizzle.config.ts` and `schema.ts`. |
| G3 | How do we patch `minimatch@11.0.13` without disturbing legacy `minimatch@3.1.5` or `5.1.9`? | Resolved Dec 30, 2026 04:09:27 PM PST — **Low-risk**: scope override to `"minimatch@^11": ">=11.0.25"` (or exact `^11.0.1`/`^11.0.5` selectors if pnpm requires) and verify legacy `3.1.5` and `5.1.9` stay untouched in `pnpm-lock.yaml`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Override set (`Q1`, `G1`–`G3`) | Keep `"exceljs>unzipper": ">=0.12.5"` and add `"exceljs>uuid": "^11.1.1"` (`GHSA-w5hq-g745-h8pq`, prod), `"@esbuild-kit/core-utils>esbuild": "^0.25.12"` (`GHSA-67mh-4wv8-2f99`, dev), and `"minimatch@^11": ">=11.0.25"` (`GHSA-p9q2-3w37-w9wr`, dev) in `pnpm-workspace.yaml`. |
| Workflow (`Q2`) | Separate branch `fix/dependabot-advisories` off updated `main` (`2d62d0a`); run through `pnpm install --frozen-lockfile`, `pnpm audit`, targeted runtime smoke tests, `pnpm verify`, `pnpm test:e2e`, probe guards, L2 `Reviewer`, `T4` `Acceptance Check`, plan archival, push, ready PR, and CI watch, halting at the human merge gate (`Auto-Merge: off`). |
| Out of scope | Upgrading `drizzle-kit` to `1.0.0-rc.*`, upgrading `exceljs` to `4.4.1-prerelease.0`, modifying `gh-pages`/`oauth-client.json`, changing application source code, or modifying `docs/agents/project-profile.md`. |

## Grill

**Recorded:** Dec 30, 2026 04:10:00 PM PST

### Design tree

```text
fix/dependabot-advisories (off main 2d62d0a)
├── Wave 0: Plan & index registration (Phase 0 — Complete)
│   ├── plans/dependabot-advisories.md
│   └── plans/README.md
└── Wave 1: Scoped overrides, lockfile refresh & verification (Phase 1)
    ├── pnpm-workspace.yaml (3 targeted overrides alongside unzipper)
    ├── pnpm-lock.yaml (refreshed via pnpm install, verified --frozen-lockfile)
    ├── Advisory proof: pnpm audit --json (0 vulns) + --prod --audit-level=low
    ├── Runtime smoke: drizzle-kit check + exceljs addConditionalFormatting writeBuffer()
    └── Full gates: pnpm verify + pnpm test:e2e + probe scans
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Override `exceljs>uuid` to `^11.1.1` (CJS-compatible patched branch, not ESM-only `uuid@14`) and smoke-test `cf-rule-ext-xform.js` path | Decisions / Phase 1 |
| G2 | Critical | Override `@esbuild-kit/core-utils>esbuild` to `^0.25.12` (reuses `drizzle-kit@0.31.11`'s own `esbuild`) and smoke-test `drizzle-kit check` | Decisions / Phase 1 |
| G3 | Low-risk | Scope `minimatch` override to `^11` (`>=11.0.25`) so legacy `3.1.5` and `5.1.9` remain untouched | Decisions / Phase 1 |

### Remaining (Other → Open Questions)

_(None — all product and workflow choices were confirmed with the user before edits.)_

## Wave 0: Plan & Scope Lock <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 30, 2026 04:10:00 PM PST

### Phase 0: Branch & Grilled Plan (`Risk: High` Lockfile Gate)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 30, 2026 04:10:00 PM PST

- [x] Confirm `pnpm audit --json` baseline (`3` moderate advisories: `GHSA-67mh-4wv8-2f99`, `GHSA-w5hq-g745-h8pq`, `GHSA-p9q2-3w37-w9wr`)
- [x] Create branch `fix/dependabot-advisories` off updated `main` (`2d62d0a`)
- [x] Author and same-turn grill `plans/dependabot-advisories.md` and register in `plans/README.md`
- [x] Verify `node scripts/validate-repo.mjs` exits `0` and commit Wave 0

#### Verification Plan

- Baseline `pnpm audit --json` (pre-override) showed `vulnerabilities: { info: 0, low: 0, moderate: 3, high: 0, critical: 0 }`:
  - `esbuild@0.18.20` (`GHSA-67mh-4wv8-2f99`, dev via `drizzle-kit>@esbuild-kit/esm-loader>@esbuild-kit/core-utils>esbuild`, patched `>=0.25.0`)
  - `uuid@8.3.2` (`GHSA-w5hq-g745-h8pq`, prod via `exceljs>uuid`, patched `>=11.1.1`)
  - `minimatch@11.0.13` (`GHSA-p9q2-3w37-w9wr`, dev via `eslint` / `typescript-eslint`, patched `>=11.0.25`)
- `node scripts/validate-repo.mjs` passes (`exit 0`, zero `_Avoid_` hits, plan indexes in sync) before committing Wave 0.

#### Phase Summary

Locked all three targeted override strategies (`exceljs>uuid`, `@esbuild-kit/core-utils>esbuild`, `minimatch@^11`) on `fix/dependabot-advisories` off `main` (`2d62d0a`) with zero blocking Open Questions. Proceeding to Wave 1 (`Engineering`).

## Wave 1: Overrides, Lockfile Refresh & Verification <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 04:10:30 PM PST

### Phase 1: Apply `pnpm-workspace.yaml` Overrides, Refresh `pnpm-lock.yaml`, & Run Gates

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 30, 2026 04:10:30 PM PST

- [x] Add the 3 scoped overrides to `pnpm-workspace.yaml` preserving `"exceljs>unzipper": ">=0.12.5"`
- [x] Run `pnpm install` and `pnpm install --frozen-lockfile` (`exit 0`)
- [x] Confirm `pnpm audit --json` exits `0` (`0` vulnerabilities across all severities) and `pnpm audit --prod --audit-level=low` exits `0`
- [x] Verify lockfile resolution (`uuid@8.3.2`, `esbuild@0.18.20`, and `minimatch@11.0.13` gone; `uuid@11.1.1`, `minimatch@>=11.0.25`, and legacy `minimatch@3.1.5`/`5.1.9` present)
- [x] Run targeted runtime smoke checks: `drizzle-kit check` and `exceljs` `addConditionalFormatting` + `writeBuffer()`
- [x] Run `pnpm verify`, `pnpm test:e2e`, `node scripts/agent-guard.mjs --check-probes`, and `guard.py --check-probes` (`exit 0`), write back results, and commit

#### Verification Plan

- `pnpm --dir /home/antigravity/GCherry/win-by-two install` — **PASS** (`+9 -27` packages, `4.1s`); `pnpm install --frozen-lockfile` — **PASS** (`exit 0`, `37ms`).
- `pnpm --dir /home/antigravity/GCherry/win-by-two audit --json` — **PASS** (`exit 0`, `vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 }`, `totalDependencies: 612`).
- `pnpm --dir /home/antigravity/GCherry/win-by-two audit --prod --audit-level=low` — **PASS** (`exit 0`, `No known vulnerabilities found`).
- Lockfile diff (`pnpm-lock.yaml`): removed `esbuild@0.18.20` + 22 `@esbuild/*@0.18.20` binaries, `minimatch@11.0.13`, `uuid@8.3.2`, `@isaacs/nonrecursive-glob-match@1.1.0`, `brace-expansion@5.1.4`; added `uuid@11.1.1`, `minimatch@11.0.31`, `@isaacs/nonrecursive-glob-match@1.1.14`, `brace-expansion@5.1.6`; preserved `esbuild@0.25.12`, `esbuild@0.28.2`, `minimatch@3.1.5`, and `minimatch@5.1.9`.
- `pnpm --filter @wb2/server exec drizzle-kit check` — **PASS** (`exit 0`, `Everything's fine`).
- `exceljs` smoke tests — **PASS** (`exit 0`): `cellIs` `writeBuffer()` (`6131` bytes) and `dataBar` `x14` `writeBuffer()` (`6347` bytes, exercises `cf-rule-ext-xform.js` `require('uuid').v4`).
- `pnpm --dir /home/antigravity/GCherry/win-by-two verify` — **PASS** (`exit 0`): `eslint .` (`0` errors/warnings), `pnpm -r typecheck`, `pnpm build` (Vite `4.43s`), `@wb2/core` `4/4` (`41/41`), `@wb2/web` `9/9` (`54/54`), `@wb2/server` `43/43` non-live (`277/277`, `3` live skipped), `validate-repo.mjs` `9/9` (`60` Markdown files, `0` broken links, `22` `_Avoid_` terms).
- `pnpm --dir /home/antigravity/GCherry/win-by-two test:e2e` — **PASS** (`exit 0`, `9 passed (13.9s)` across `app-shell.spec.ts` and `peloton.spec.ts`).
- `node scripts/agent-guard.mjs --check-probes` & `chill-hq/bin/guard.py --check-probes` — **PASS** (`exit 0`).

#### Phase Summary

Applied the 3 scoped overrides in `pnpm-workspace.yaml` (`exceljs>uuid: "^11.1.1"`, `@esbuild-kit/core-utils>esbuild: "^0.25.12"`, `minimatch@^11: ">=11.0.25"`), refreshed `pnpm-lock.yaml` (net `-18` packages), proved zero vulnerabilities via `pnpm audit`, verified CJS `exceljs` `uuid@11.1.1` and `drizzle-kit` `esbuild@0.25.12` runtime compatibility, and passed all unit, E2E, lint, typecheck, build, hygiene, and probe gates (`exit 0`).

## Final Recap

- Resolved all 3 moderate npm Dependabot advisories (`GHSA-w5hq-g745-h8pq` `uuid`, `GHSA-67mh-4wv8-2f99` `esbuild`, `GHSA-p9q2-3w37-w9wr` `minimatch`) via targeted `pnpm-workspace.yaml` overrides with zero application code changes, zero prerelease upgrades, and net `-18` lockfile packages (`+9 -27`).
- Confirmed CJS compatibility for `exceljs>uuid@11.1.1`, `drizzle-kit` schema/config loading on `esbuild@0.25.12`, legacy `minimatch@3.1.5`/`5.1.9` preservation, `pnpm audit` `0` vulnerabilities across all severities, `pnpm verify` (`exit 0`, `56` files / `372` passed tests / `3` live skipped), `pnpm test:e2e` (`exit 0`, `9/9`), and both probe scans (`exit 0`).

## Deployment Plan

- **Local-first & CI:** Purely a lockfile/override update (`pnpm-workspace.yaml` + `pnpm-lock.yaml`); no database migrations, env vars, or runtime config changes. Run `pnpm install --frozen-lockfile` on pull/checkout.
- **Rollback (two-way door):** Revert the PR commit and run `pnpm install --frozen-lockfile` to restore previous transitive versions cleanly.
- **Post-merge verification:** Confirm GitHub's `Security` workflow (`Dependency Audit`) and Dependabot alerts count drop to `0` on `main`.
