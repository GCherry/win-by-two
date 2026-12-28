# Reclaim Parser Ownership, Split Google Parsers & Decouple Biometric Baseline

**Origin:** Dec 27, 2026 — Issue [#100](https://github.com/GCherry/win-by-two/issues/100) (`enhancement`, `priority: soon`), triaged and claimed after PR #105 (`f084a9c`, #79), PR #106 (`cea7f28`, #99), and PR #107 (`a43409b`, #101) merged.

Complete the remaining parser-ownership and seam-isolation work after #79 (PR #105): split `apps/server/src/google/parsers.ts` cleanly by domain (mirroring `apps/server/src/fitbod/`), make `computeBiometricBaseline` completely provider-agnostic with pre-extracted `explicitRange`, move canonical `computeSetVolumeKg` into `@wb2/core/domain` with finite overflow guards so Fitbod workout parsers reuse it acyclically, drop the unused `extractActivitySessionMetrics` re-export from `workouts/detail.ts`, and add static parser-ownership + property-based tests.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `refactor/parser-ownership-and-google-split` off `main` (`a43409b`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`](../../docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md).

**Related skills:** `tdd`, `code-review`, `real-work`.

## Open Questions

_(None — all design decisions are locked below or verified against repository facts.)_

### Resolved

| # | Question | Resolution |
|---|---|---|
| G1 | How should `computeBiometricBaseline` receive an explicit **Personal Baseline Range** without coupling `domain/biometric-baseline.ts` to Google JSON shapes? | Resolved Dec 27, 2026 05:52:01 PM PST — **Critical**: replace `latestRawJson` + `rawKey` with `explicitRange?: ExplicitPersonalRange \| null` (`{ min: number; max: number }`), validate finite, non-negative, `min <= max` inside `sanitizeExplicitRange`, and remove the `../google/parsers.js` import/re-export plus Google field mentions from comments. |
| G2 | Where should canonical `computeSetVolumeKg` live so `apps/server/src/fitbod/workout-parsers.ts` can reuse it without creating a `fitbod/ <-> domain/` import cycle? | Resolved Dec 27, 2026 05:52:01 PM PST — **Critical**: move `computeSetVolumeKg` into `@wb2/core/domain` (`packages/core/src/domain/index.ts`) with a `Number.isFinite(volume)` overflow guard, re-export it from `apps/server/src/domain/muscle-load.ts`, and call it with finite-sum guards in both `parseFitbodWorkoutDetails` and `extractMuscleLoadFromWorkoutRawJson`. |
| G3 | How should `apps/server/src/google/parsers.ts` (499 non-blank lines, 1 below ESLint's 500-line warning limit) be structured? | Resolved Dec 27, 2026 05:52:01 PM PST — **Low-risk**: split cleanly by domain mirroring `apps/server/src/fitbod/` into `parser-utils.ts`, `metrics-parsers.ts`, `session-parsers.ts`, and a thin `parsers.ts` barrel (< 60 non-blank lines) preserving all 5 types and 7 function exports. |
| G4 | What automated guards prevent Google payload parsing and Fitbod formula drift from regressing? | Resolved Dec 27, 2026 05:52:01 PM PST — **Critical**: add a static parser-ownership suite in `google-parsers.test.ts` (forbidding Google field literals outside `google/`, `JSON.parse` on `rawJson`/`raw_json` outside `google/` and `fitbod/`, enforcing provider-agnostic `biometric-baseline.ts`, enforcing `computeSetVolumeKg` reuse with zero `fitbod/` -> `domain/` imports, and verifying the `google/` split), update `query-dashboard-hardening.test.ts`, and extend `parsers.pbt.test.ts` to fuzz `extractGooglePersonalRange` and `extractActivitySessionMetrics`. |
| G5 | Should `apps/server/src/workouts/detail.ts` keep re-exporting `extractActivitySessionMetrics`? | Resolved Dec 27, 2026 05:52:01 PM PST — **Low-risk**: remove the unused pass-through re-export while continuing to import and call `extractActivitySessionMetrics(row.rawJson)` inside `getActivityDetail`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Audit vs. #79 (PR #105) | PR #105 (`f084a9c`) already moved `extractGooglePersonalRange` and `extractActivitySessionMetrics` into `apps/server/src/google/parsers.ts` and removed duplicate coercion helpers. #100 completes only the remaining seam-deepening and guard work. |
| Issue labels & state | Keep category `enhancement` and `priority: soon`; replace `needs-triage` with `ready-for-agent` + `work-started`; assign `@me`; post AI-disclaimed Agent Brief and kickoff comment. |
| Google parser modular split | Mirror `apps/server/src/fitbod/` with `google/parser-utils.ts` (shared types + coercion/date/JSON helpers), `google/metrics-parsers.ts` (daily rollup, daily biometric, body measurement, `extractGooglePersonalRange`), `google/session-parsers.ts` (sleep, exercise, `extractActivitySessionMetrics`), and a thin `google/parsers.ts` barrel re-exporting all 5 types and 7 functions. |
| Provider-agnostic baseline | `apps/server/src/domain/biometric-baseline.ts` exports `ExplicitPersonalRange`, removes all Google imports/literals/comments, validates `explicitRange` via `sanitizeExplicitRange` (finite, non-negative, `min <= max`), and all 3 callers (`dashboard/query.ts`, `query/health.ts`, `export/data-loader.ts`) call `extractGooglePersonalRange` directly. |
| Acyclic set volume formula | `computeSetVolumeKg` moves to `packages/core/src/domain/index.ts` with `Number.isFinite(volume)` overflow guard; `apps/server/src/domain/muscle-load.ts` imports and re-exports it; `apps/server/src/fitbod/workout-parsers.ts` imports it from `@wb2/core/domain` in both `parseFitbodWorkoutDetails` and `extractMuscleLoadFromWorkoutRawJson` with finite-sum guards. |
| Workout detail cleanup | Drop unused `extractActivitySessionMetrics` re-export from `apps/server/src/workouts/detail.ts`. |
| Static & PBT guards | Enforce parser ownership and acyclic DAG via static tests in `google-parsers.test.ts` (updating `query-dashboard-hardening.test.ts`), add overflow/edge unit tests in `fitbod-parsers.test.ts` and `core.test.ts`, and extend `parsers.pbt.test.ts` to cover all 7 Google Health exported parsers/extractors. |
| Out of scope | Zero SQLite schema or Drizzle migration changes, zero `@wb2/core/types` wire contract changes, zero OAuth/CSRF/SSRF guard changes, zero CI workflow changes, zero UI changes, and zero `gh-pages`/`oauth-client.json` changes. |

## Grill

**Recorded:** Dec 27, 2026 05:52:01 PM PST

### Design tree

```text
Issue #100 (reclaim raw_json parsing & SI conversion inside integration parsers)
├── Audit against #79 (PR #105, f084a9c)
│   └── F8 parser moves already merged; remaining work is decoupling, split, volume reuse & guards
├── Google parser modular split (mirroring fitbod/)
│   ├── google/parser-utils.ts (types + coercion/date/duration/JSON helpers)
│   ├── google/metrics-parsers.ts (rollup, biometric, body, extractGooglePersonalRange)
│   ├── google/session-parsers.ts (sleep, exercise, extractActivitySessionMetrics)
│   └── google/parsers.ts (thin re-export barrel < 60 non-blank lines)
├── Provider-agnostic biometric baseline
│   ├── ExplicitPersonalRange + sanitizeExplicitRange (finite, >= 0, min <= max)
│   ├── Zero google/ imports, rawJson, rawKey, or Google field names in comments
│   └── Migrate dashboard/query.ts, query/health.ts, export/data-loader.ts & tests
├── Acyclic canonical set volume
│   ├── computeSetVolumeKg in @wb2/core/domain (with finite overflow guard)
│   ├── Re-export from domain/muscle-load.ts (preserves existing server callers & parity test)
│   └── Use in parseFitbodWorkoutDetails + extractMuscleLoadFromWorkoutRawJson (finite-sum guards)
└── Cleanup & regression guards
    ├── Drop unused extractActivitySessionMetrics re-export from workouts/detail.ts
    ├── Static parser-ownership guard suite in google-parsers.test.ts
    ├── Update query-dashboard-hardening.test.ts expectation for decoupled baseline
    └── Overflow unit tests + PBT coverage for both Google read-time extractors
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Make `computeBiometricBaseline` provider-agnostic with `explicitRange?: ExplicitPersonalRange \| null` and finite/non-negative/ordered validation (`ADR-0001`, `ADR-0004`) | Decisions / Phase 1 & 2 |
| G2 | Critical | Move `computeSetVolumeKg` into `@wb2/core/domain` with finite overflow guard so `fitbod/` reuses it without introducing a `fitbod/ <-> domain/` cycle (`ADR-0004`, `CODING_STANDARDS.md` Section 6) | Decisions / Phase 1 & 2 |
| G3 | Low-risk | Split `google/parsers.ts` (499 non-blank lines) into `parser-utils.ts`, `metrics-parsers.ts`, `session-parsers.ts`, and a thin `parsers.ts` barrel mirroring `fitbod/` | Decisions / Phase 2 |
| G4 | Critical | Enforce static parser-ownership guards (no Google fields outside `google/`, no `rawJson` `JSON.parse` outside parsers, zero `fitbod/ -> domain/` cycles) and extend PBT fuzzing to both Google read-time extractors | Decisions / Phase 1 & 2 |
| G5 | Low-risk | Remove unused pass-through re-export of `extractActivitySessionMetrics` from `workouts/detail.ts` | Decisions / Phase 1 & 2 |

### Remaining (Other → Open Questions)

_(None — zero `Other` recommendations or blocking Open Questions remain.)_

## Wave 0: Triage & Plan <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 27, 2026 05:52:01 PM PST

### Phase 0: Issue Triage, Claim & Grilled Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 27, 2026 05:52:01 PM PST

- [x] Create branch `refactor/parser-ownership-and-google-split` off `main` (`a43409b`)
- [x] Update `#100` labels (`ready-for-agent`, `work-started`; remove `needs-triage`) and assign `@me`
- [x] Post durable AI-disclaimed Agent Brief and kickoff comments on `#100`
- [x] Author and same-turn grill `plans/parser-ownership-and-google-split.md`, update `plans/README.md`

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` exits `0`.
  - **Result (`exit 0`):** `[PASS] Role 'planner' write-scope check passed.`

#### Phase Summary

Issue `#100` triaged (`enhancement`, `ready-for-agent`, `work-started`, `priority: soon`), assigned to `@me`, AI-disclaimed Agent Brief and kickoff comments posted, plan authored and grilled with `0` blocking Open Questions.

## Wave 1: Regression Tests, Implementation & Verification <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 05:52:01 PM PST

### Phase 1: Failing-Before Regression Tests & Ownership Guards (Red)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 05:52:01 PM PST

- [x] Add static parser-ownership & seam-isolation guard suite in `apps/server/src/__tests__/google-parsers.test.ts`
- [x] Add finite-sum overflow and edge-case unit test for `extractMuscleLoadFromWorkoutRawJson` in `apps/server/src/__tests__/fitbod-parsers.test.ts`
- [x] Extend Google Health property-based test in `apps/server/src/__tests__/parsers.pbt.test.ts` to fuzz `extractGooglePersonalRange` and `extractActivitySessionMetrics`
- [x] Run targeted server tests and confirm failing-before red phase prior to production edits

#### Verification Plan

- `pnpm --filter @wb2/server test -- src/__tests__/google-parsers.test.ts src/__tests__/fitbod-parsers.test.ts` exits `1` on the newly added `#100` guards and overflow regression test.
  - **Result (`exit 1`):** `2 failed | 30 passed | 2 skipped (34)` test files, `5 failed | 212 passed | 2 skipped (219)` tests (note: pnpm forwarded the filter across the full server suite; all 5 new tests failed cleanly: `fitbod-parsers.test.ts` `Number.isFinite(chest!.volumeKg)` got `false`; `google-parsers.test.ts` `fieldLeaks` got `['domain/biometric-baseline.ts']`, `baselineSrc` imported `../google/`, `workoutParsersSrc` did not import `computeSetVolumeKg`, and `google/parser-utils.ts` did not exist). `parsers.pbt.test.ts` passed with both new Google extractors fuzzed.

#### Phase Summary

Added 4 static parser-ownership & seam-isolation guard tests in `apps/server/src/__tests__/google-parsers.test.ts`, 1 overflow/edge-case test in `apps/server/src/__tests__/fitbod-parsers.test.ts`, and extended `apps/server/src/__tests__/parsers.pbt.test.ts` to fuzz all 7 Google Health exported parsers/extractors. Confirmed failing-before red phase (`exit 1`, 5 expected failures) prior to editing production code.

### Phase 2: Google Parser Split, Baseline Decoupling & Set Volume Consolidation (Green + Refactor)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 05:52:01 PM PST

- [x] Move `computeSetVolumeKg` (with finite overflow guard) into `packages/core/src/domain/index.ts` and add unit tests in `packages/core/src/__tests__/core.test.ts`
- [x] Re-export `computeSetVolumeKg` from `apps/server/src/domain/muscle-load.ts` and remove duplicate local implementation
- [x] Adopt `computeSetVolumeKg` from `@wb2/core/domain` with finite-sum guards in both `parseFitbodWorkoutDetails` and `extractMuscleLoadFromWorkoutRawJson` in `apps/server/src/fitbod/workout-parsers.ts`
- [x] Split `apps/server/src/google/parsers.ts` into `parser-utils.ts`, `metrics-parsers.ts`, `session-parsers.ts`, and thin `parsers.ts` barrel
- [x] Decouple `apps/server/src/domain/biometric-baseline.ts` (`ExplicitPersonalRange` + `sanitizeExplicitRange`, zero Google imports/literals/comments)
- [x] Migrate `dashboard/query.ts`, `query/health.ts`, and `export/data-loader.ts` to extract Google **Personal Baseline Range** at the seam, and drop unused `extractActivitySessionMetrics` re-export from `workouts/detail.ts`
- [x] Update `query-dashboard-parity.test.ts` and `query-dashboard-hardening.test.ts` for the decoupled `computeBiometricBaseline` interface
- [x] Run full verification suite (`pnpm verify`, `pnpm exec eslint . --max-warnings 0`, `guard.py --check-probes`, `guard.py --role engineering`) and check non-blank line counts

#### Verification Plan

- `pnpm verify && pnpm exec eslint . --max-warnings 0` exits `0`
  - **Result (`exit 0`):**
    - `packages/core`: `4 passed (4)` test files, `41 passed (41)` tests (`core.test.ts`: 21, `core.pbt.test.ts`: 8, `hooks.test.ts`: 8, `export.test.ts`: 4)
    - `apps/server`: `32 passed | 2 skipped (34)` test files, `217 passed | 2 skipped (219)` tests (opt-in live smoke tests `fitbod.live.test.ts` and `google.live.test.ts` skipped as expected)
    - `apps/web`: `6 passed (6)` test files, `46 passed (46)` tests
    - `pnpm validate:repo`: `9/9` checks PASS (`plan-indexes`, `archived-plans`: 28 checked, `repo-skills`: 2 checked, `design-tokens`, `debug-probes`, `markdown-links`: 51 files / 0 broken, `workflow-expressions`: 5 checked, `hooks-and-glossary`: 18 `_Avoid_` terms, `dependabot-config`: 2 ecosystems)
    - `pnpm exec eslint . --max-warnings 0`: exit `0` (`0` errors, `0` warnings)
    - Skipped: opt-in `*.live.test.ts` smoke tests and Playwright `pnpm test:e2e` (not required for internal server/core parser refactor; CI runs repo gates)
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` exits `0`
  - **Result (`exit 0`):** `[PASS] Zero [DEBUG-...] probes detected.`
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main` exits `0`
  - **Result (`exit 0`):** `[PASS] Role 'engineering' write-scope check passed.`
- Non-blank line counts (all below ESLint 500-line `max-lines` limit): `packages/core/src/domain/index.ts` `369`, `apps/server/src/domain/muscle-load.ts` `256`, `apps/server/src/domain/biometric-baseline.ts` `92`, `apps/server/src/fitbod/workout-parsers.ts` `304`, `apps/server/src/google/parser-utils.ts` `152`, `apps/server/src/google/metrics-parsers.ts` `188`, `apps/server/src/google/session-parsers.ts` `182`, `apps/server/src/google/parsers.ts` `18`, `apps/server/src/dashboard/query.ts` `433`, `apps/server/src/query/health.ts` `372`, `apps/server/src/export/data-loader.ts` `467`, `apps/server/src/workouts/detail.ts` `203`.

#### Phase Summary

Completed Dec 27, 2026 05:56:09 PM PST. Moved `computeSetVolumeKg` (with finite overflow guard) into `@wb2/core/domain` and re-exported it from `apps/server/src/domain/muscle-load.ts`; updated both `parseFitbodWorkoutDetails` and `extractMuscleLoadFromWorkoutRawJson` to reuse `computeSetVolumeKg` with finite-sum guards; split `apps/server/src/google/parsers.ts` into `parser-utils.ts`, `metrics-parsers.ts`, `session-parsers.ts`, and a thin 18-line barrel preserving all 16 original functions (verified identical function sets via Node script) and types; decoupled `apps/server/src/domain/biometric-baseline.ts` to accept `explicitRange?: ExplicitPersonalRange | null` with `sanitizeExplicitRange`; migrated `dashboard/query.ts`, `query/health.ts`, and `export/data-loader.ts`; dropped the unused `extractActivitySessionMetrics` re-export from `workouts/detail.ts`; updated parity and hardening tests; and passed full `pnpm verify`, `eslint --max-warnings 0`, and `guard.py` checks.

## Final Recap

- **Google parsers modular split:** `apps/server/src/google/parsers.ts` (previously 499 non-blank lines) is now an 18-line barrel re-exporting all 5 types and 7 functions from cohesive `parser-utils.ts`, `metrics-parsers.ts`, and `session-parsers.ts` modules mirroring `apps/server/src/fitbod/`.
- **Provider-agnostic baseline domain:** `apps/server/src/domain/biometric-baseline.ts` accepts `explicitRange?: ExplicitPersonalRange | null` (validated finite, non-negative, `min <= max`), with zero Google imports, `rawJson`/`rawKey` references, or Google field literals in comments. `dashboard/query.ts`, `query/health.ts`, and `export/data-loader.ts` extract explicit ranges via `extractGooglePersonalRange`.
- **Acyclic canonical set volume:** `computeSetVolumeKg` lives in `@wb2/core/domain` (returning `null` on overflow), is re-exported by `apps/server/src/domain/muscle-load.ts`, and is reused with finite-sum guards by both `parseFitbodWorkoutDetails` and `extractMuscleLoadFromWorkoutRawJson` with zero `fitbod/` -> `domain/` import cycles.
- **Cleanup & guards:** Dropped unused `extractActivitySessionMetrics` re-export from `workouts/detail.ts`, added static parser-ownership guards in `google-parsers.test.ts`, updated `query-dashboard-hardening.test.ts`, added overflow/edge-case tests in `fitbod-parsers.test.ts` and `core.test.ts`, and extended `parsers.pbt.test.ts` to fuzz all 7 Google Health exported parsers/extractors.
- **Scope respected:** Zero changes to SQLite schema, Drizzle migrations, `@wb2/core/types`, OAuth/CSRF/SSRF guards, CI workflows, UI components, or `gh-pages`/`oauth-client.json`.

## Deployment Plan

- **Release path:** PR from `refactor/parser-ownership-and-google-split` into `main` referencing `Closes #100`.
- **Reversibility:** Two-way door — reverting the PR restores the prior parser layout and signatures with zero database, schema, or persisted-data impact.
- **Human merge gate:** `Auto-Merge: off` per `docs/agents/project-profile.md`; stop for human approval and merge after Reviewer, Acceptance Check, and PR CI pass.
- **Post-merge:** Confirm CI green on `main`, verify `#100` closes and remove `work-started`, delete remote/local branch.
