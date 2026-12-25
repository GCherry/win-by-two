# Adopt Tier 2 Property-Based Testing (`fast-check`) Across Pure Modules

**Origin:** Dec 25, 2026 — GitHub Issue [#69](https://github.com/GCherry/win-by-two/issues/69) (Coordinator run; optional Wave 1 pairing with [#73](https://github.com/GCherry/win-by-two/issues/73) pending Q1)

Adopt Tier 2 property-based testing with `fast-check` inside the existing Vitest suite (`pnpm test`) across all 5 pure-logic clusters (dedup core, `@wb2/core` domain math, unit conversion & formatting, external payload parsers, and security guards/validators), while isolating the active `#71` OAuth IPv6 loopback fix and resolving Wave 0 open questions on `#73` bundling, lockfile placement, and test-seam extraction.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read [`AGENTS.md`](../../AGENTS.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), and [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md) before building or testing.

**Branch:** `test/pbt-fast-check` off `main@ea5705a` (synced with `origin/main@59e8ff7` before PR).

**Issue:** [#69](https://github.com/GCherry/win-by-two/issues/69) (paired candidate: [#73](https://github.com/GCherry/win-by-two/issues/73)).

**Risk Tier:** `High` (Wave 1+ adds `fast-check` and updates `pnpm-lock.yaml` per [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md); Wave 0 planning is `Low`).

**Domain docs:** [`docs/agents/domain.md`](../../docs/agents/domain.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md) (§4 Domain formulas, units, validation, and determinism; §6 testing invariants). No `GLOSSARY.md` or `docs/adr/` yet (tracked by `#67`).

**Related skills:** `real-work`, `triage`, `tdd`, `code-review`, `coordinator`.

## Open Questions

None.

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| Q1 | Bundle `#73`'s 6 confirmed pure-module bugs + `extractIsoTimestamp` `NaN` duration and `formatPace` overflow guards in Wave 1 vs. defer to separate PR. | **Resolved Dec 25, 2026 10:20:00 AM PST** — User approved bundling `#73` (plus `extractIsoTimestamp` `NaN` duration, `formatPace` overflow, and Fitbod `Date`/rounding overflow guards) in Wave 1 (`Closes #69`, `Closes #73`). |
| Q2 | Approve adding `fast-check` (`pnpm-lock.yaml` `Risk: High`) and per-workspace vs. root placement. | **Resolved Dec 25, 2026 10:20:00 AM PST** — User approved adding `fast-check` as a `devDependency` in both `packages/core/package.json` and `apps/server/package.json` (matching `nodeLinker: isolated`). |
| Q3 | Approve `apps/server/src/dedup/core.ts` pure-kernel extraction and exporting `isAllowedLoopbackOrigin` from `apps/server/src/app.ts`. | **Resolved Dec 25, 2026 10:20:00 AM PST** — User approved extracting the pure dedup kernel to `apps/server/src/dedup/core.ts` (re-exported by `engine.ts`) and exporting `isAllowedLoopbackOrigin` from `apps/server/src/app.ts`. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Q1 — Bundle `#73` + parser/pace guards | Fix all 6 `#73` bugs (`scaleWeeklyTarget`, `computePercentileRange`, `shiftMonthIso`, `extractCivilDateString`, `parseSleepDataPoint`, `parseFitbodWorkoutDetails`) plus `extractIsoTimestamp` `NaN` duration, `formatPace` overflow, and Fitbod `Date`/rounding overflow guards in Wave 1 via Red → Green (`Closes #69`, `Closes #73`). |
| Q2 — `fast-check` lockfile & placement | Add `fast-check` to `devDependencies` in both `packages/core/package.json` and `apps/server/package.json` (updating `pnpm-lock.yaml`, honoring `nodeLinker: isolated`). |
| Q3 — Pure test seams | Extract pure dedup kernel (`computeDedupState`, `DedupInputRecord`, `ComputedDedupState`, `isCrossSourceOverlap`, `isInSourceCardioDuplicate`, `buildDedupOverrideId`, `buildDedupGroupId`, `compareUtf16`, `compareDefaultPrimary`, `UnionFind`) into `apps/server/src/dedup/core.ts` (zero Drizzle/SQLite imports, re-exported by `engine.ts`) and export `isAllowedLoopbackOrigin` from `apps/server/src/app.ts`. |
| G1 — `#71` collision avoidance (`Critical`) | Do not modify `apps/server/src/shared/oauth-common.ts` and exclude bracketed IPv6 `'[::1]'` assertions from `#69`'s `assertSafeOAuthEndpoint` properties while `#71` (`fix/oauth-ipv6-loopback`) is `work-started`. Test HTTPS acceptance, embedded-credential rejection, non-HTTP(S) scheme rejection, remote `http://` rejection, and `127.0.0.1`/`localhost` opt-in gating only. |
| G2 — ESLint & Expo boundaries (`Critical`) | Pin all clocks explicitly (pass `nowMs` into `parseRetryAfterMs` and pinned ISO timestamps into parsers/dedup; never call `new Date()`/`Date.now()` in `*.test.ts` per `eslint.config.mjs:122-135`). Keep `fast-check` strictly in test files (`__tests__/*.pbt.test.ts`), never in `@wb2/core` runtime source so Expo-portability ESLint rules (`eslint.config.mjs:34-97`) stay green. Do not use `process.env` inside `packages/core/src/__tests__/core.pbt.test.ts`. |
| G3 — Parser `NaN` duration discovery (`Critical`) | Live audit of `apps/server/src/google/parsers.ts:110-123` confirmed `extractIsoTimestamp` returns raw unparseable `direct` strings when `!Number.isFinite(ms)`, causing `parseSleepDataPoint:245-248` and `parseExerciseDataPoint:338-340` to emit `durationSec: NaN`. Fixed in Wave 1 under Q1. |
| G4 — Deterministic seeds & `< 2s` CI budget (`Low-risk`) | Standardize pinned `fast-check` runs via constants/inline helpers (default pinned `seed: 20261225`, `numRuns: 100` for math/format/guards and `numRuns: 50` for dedup graph & `fc.jsonValue()` parser fuzzing; optional `FC_SEED`/`FC_NUM_RUNS` overrides in server test files only) to keep total PBT overhead `< 2s`. |
| G5 — Dedicated `*.pbt.test.ts` layout (`Low-risk`) | Place property suites in 4 co-located test files (`packages/core/src/__tests__/core.pbt.test.ts`, `apps/server/src/__tests__/dedup.pbt.test.ts`, `apps/server/src/__tests__/parsers.pbt.test.ts`, `apps/server/src/__tests__/security-guards.pbt.test.ts`) picked up automatically by `pnpm test`. |

## Grill

**Recorded:** Dec 25, 2026 10:12:00 AM PST

### Design tree

- Backlog & prerequisite alignment (`main@ea5705a`)
  - `#60` (PR #77 unified query-engine formulas), `#62` (PR #80 offline API contract invariants), and `#70` (PR #81 dedup `keep-both` & edge guards) are merged.
  - `#71` (`fix/oauth-ipv6-loopback`) and `#64` (`ci/dependabot-hygiene-and-gating`) are active `work-started` issues halted at Wave 0 Gate in separate sessions — leave both untouched.
  - All 6 bugs in `#73` are confirmed live on `main@ea5705a` (with updated line positions noted in Phase 0) and directly overlap `#69` Clusters 2 and 4.
- Cluster 1 — Deduplication pure core (`apps/server/src/dedup/engine.ts`)
  - `computeDedupState` (`:395-663`) is currently module-private alongside Drizzle/SQLite I/O; splitting pure kernel into `apps/server/src/dedup/core.ts` vs. exporting from `engine.ts` directly is an architecture/seam trade-off → **Q3 (`Other`)**.
- Cluster 2 — Core domain math (`packages/core/src/domain/index.ts`)
  - `scaleWeeklyTarget` (`:169-183`), `computePercentileRange` (`:200-213`), and `shiftMonthIso` (`:298-307`) still lack the `#73` bounds guards (`!Number.isFinite`, inverted percentiles, non-finite `deltaMonths`).
  - Whether to fix `#73` inside Wave 1 or defer in a separate PR → **Q1 (`Other`)**.
- Cluster 3 — Unit conversion & formatting (`packages/core/src/format/index.ts`)
  - `formatWeightDelta` (`:104-110`) already normalizes `-0` via `Object.is(rounded, -0)`.
  - `formatPace` (`:177-193`) can compute `totalSec = Infinity` for tiny `distanceInUnits` or extreme `durationSec` (`Infinity:NaN`); fix alongside Q1 if bundled, otherwise document/bound.
- Cluster 4 — External payload parsers (`apps/server/src/fitbod/parsers.ts`, `apps/server/src/google/parsers.ts`)
  - `extractCivilDateString` (`google/parsers.ts:87-108`) omits integer/calendar bounds validation on `{ year, month, day }`.
  - `parseSleepDataPoint` (`google/parsers.ts:303-310`) omits `[0, 100]` clamping on computed efficiency.
  - `parseFitbodWorkoutDetails` (`fitbod/parsers.ts:359-361`) omits `weightKg > 0` check when accumulating `computedVolumeKg`.
  - Additional live finding: `extractIsoTimestamp` (`google/parsers.ts:110-123`) returns unparseable raw strings when `!Number.isFinite(ms)`, propagating `NaN` into `durationSec` in `parseSleepDataPoint:245-248` and `parseExerciseDataPoint:338-340` → **G3 (`Critical`)**.
  - All 10 Fitbod and 5 Google exported parsers confirmed present and ready for `fc.jsonValue()` fuzzing.
- Cluster 5 — Security guards & validators
  - `sanitizeReturnPath` (`oauth-common.ts:49-56`), `assertSafeOAuthEndpoint` (`oauth-common.ts:74-114`, re-wrapped in `fitbod/config.ts:44`), `isAllowedLoopbackOrigin` (`app.ts:128-142`, currently module-private), `parseRetryAfterMs` (`fitbod/errors.ts:6-31`), `validateUpdateAppSettingsInput` (`db/settings.ts:95-192`).
  - Exclude `[::1]` assertions on `assertSafeOAuthEndpoint` and avoid editing `oauth-common.ts` to prevent conflict with `#71` → **G1 (`Critical`)**.
  - Exporting `isAllowedLoopbackOrigin` from `app.ts` bundled into **Q3 (`Other`)**.
- Dependency, lockfile, ESLint & environment constraints
  - Clean VM has no `node_modules/` yet; Wave 0 relies strictly on zero-dependency `node scripts/validate-repo.mjs`, and Wave 1 runs `pnpm install`.
  - Adding `fast-check` modifies `pnpm-lock.yaml` (`Risk: High` per `docs/agents/project-profile.md:18`) → **Q2 (`Other`)**.
  - ESLint bans unpinned `new Date()`/`Date.now()`/`Date()` in `*.test.ts` and Node/DOM globals in `@wb2/core` → **G2 (`Critical`)**.
  - Deterministic pinned seeds + bounded runs keep CI `< 2s` → **G4 (`Low-risk`)**, dedicated `*.pbt.test.ts` files → **G5 (`Low-risk`)**.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Avoid modifying `apps/server/src/shared/oauth-common.ts` and exclude bracketed IPv6 `'[::1]'` assertions while `#71` is `work-started`. | Decisions / Wave 2 |
| G2 | Critical | Pin all test clocks (`nowMs`, ISO strings) per `eslint.config.mjs:122-135` and keep `fast-check` strictly in test files to preserve Expo-portability rules (`eslint.config.mjs:34-97`). | Decisions / Wave 2 |
| G3 | Critical | Record live `extractIsoTimestamp` `NaN` duration bug (`google/parsers.ts:110-123` → `parseSleepDataPoint:245-248`, `parseExerciseDataPoint:338-340`) and pair disposition with Q1. | Decisions / Wave 1 & Wave 2 |
| G4 | Low-risk | Use pinned `seed` + bounded `numRuns` (`100` math/format/guards, `50` dedup/`fc.jsonValue()` parsers) overridable via `FC_SEED`/`FC_NUM_RUNS` for `< 2s` CI overhead. | Decisions / Wave 2 |
| G5 | Low-risk | Place tests in 4 dedicated `*.pbt.test.ts` files co-located under `__tests__/` so `pnpm test` picks them up automatically. | Decisions / Wave 2 |

### Remaining (Other → Open Questions)

| # | Topic | Mirrored in |
|---|-------|-------------|
| Q1 | Bundle `#73` (6 confirmed bugs + `extractIsoTimestamp` `NaN` duration + `formatPace` overflow) in Wave 1 vs. defer to separate PR. | Open Questions `Q1` |
| Q2 | Approve `fast-check` `pnpm-lock.yaml` addition (`Risk: High`) and per-workspace vs. root `devDependencies` placement. | Open Questions `Q2` |
| Q3 | Approve `apps/server/src/dedup/core.ts` pure-kernel extraction + exporting `isAllowedLoopbackOrigin` from `apps/server/src/app.ts` vs. exporting `computeDedupState` directly from `engine.ts`. | Open Questions `Q3` |

## Wave 0: Triage, Codebase Audit & Plan Authoring <!-- serial -->

**Triggered by:** Coordinator (Planner) — Dec 25, 2026 10:12:00 AM PST

### Phase 0: Backlog Selection, Live Audit & Wave 0 Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Planner) — Dec 25, 2026 10:12:00 AM PST

- [x] Verify open backlog (`#71`, `#64`, `#69`, `#47`, `#79`, `#73`, `#67`, `#46`, `#22`), skipping `#71` and `#64` (active `work-started` Wave 0 gates).
- [x] Confirm `#69` prerequisites merged on `main@ea5705a` (`#60` PR #77, `#62` PR #80, `#70` PR #81) and confirm `node_modules/` absent in clean VM.
- [x] Audit target symbols and line positions across all 5 clusters, confirming all 6 `#73` bugs live plus `extractIsoTimestamp` `NaN` duration propagation (`google/parsers.ts:110-123`) and `formatPace` overflow risk (`packages/core/src/format/index.ts:177-193`):
  - `packages/core/src/domain/index.ts`: `scaleWeeklyTarget` (`:169-183`), `computePercentileRange` (`:200-213`), `shiftMonthIso` (`:298-307`).
  - `apps/server/src/google/parsers.ts`: `extractCivilDateString` (`:87-108`), `extractIsoTimestamp` (`:110-123`), `parseSleepDataPoint` (`:234-325`), `parseExerciseDataPoint` (`:327-340+`).
  - `apps/server/src/fitbod/parsers.ts`: `parseFitbodWorkoutDetails` (`:359-361`).
  - `apps/server/src/dedup/engine.ts`: `compareUtf16` (`:120-122`), `buildDedupOverrideId` (`:128-131`), `buildDedupGroupId` (`:133-136`), `isCrossSourceOverlap` (`:138-164`), `isInSourceCardioDuplicate` (`:166-177`), `compareDefaultPrimary` (`:311-335`), `UnionFind` (`:358-385`), `ComputedDedupState` (`:387-393`), `computeDedupState` (`:395-663`).
  - `apps/server/src/shared/oauth-common.ts`: `sanitizeReturnPath` (`:49-56`), `assertSafeOAuthEndpoint` (`:74-114`).
  - `apps/server/src/app.ts`: `isAllowedLoopbackOrigin` (`:128-142`).
  - `apps/server/src/fitbod/errors.ts`: `parseRetryAfterMs` (`:6-31`).
  - `apps/server/src/db/settings.ts`: `validateUpdateAppSettingsInput` (`:95-192`).
  - Exported parsers verified: 10 Fitbod (`normalizeWeightToKg`, `normalizeDistanceToMeters`, `extractMcpToolPayload`, `parseFitbodWorkoutList`, `parseFitbodWorkoutDetails`, `parseFitbodPersonalRecords`, `parseFitbodMuscleBalance`, `parseFitbodStrengthScore`, `extractMuscleLoadFromWorkoutRawJson`, `extractExerciseMuscleGroupsFromWorkoutRawJson`) and 5 Google (`parseDailyRollUpPoint`, `parseDailyBiometricPoint`, `parseSleepDataPoint`, `parseExerciseDataPoint`, `parseBodyMeasurementDataPoint`).
- [x] Author `plans/pbt-fast-check.md` with same-turn `## Grill` (`G1`–`G5`, `Q1`–`Q3`) and register row in `plans/README.md`.
- [x] Verify Wave 0 locally with zero-dependency `node scripts/validate-repo.mjs` and `chill-hq/bin/guard.py --role planner`.

#### Verification Plan

- Baseline `node scripts/validate-repo.mjs` (prior to edits) → exit `0` (7 `[PASS]`, 1 `[SKIP]` for absent `GLOSSARY.md`).
- Post-edit `node /home/antigravity/GCherry/win-by-two/scripts/validate-repo.mjs` → **exit `0`** (7 `[PASS]`, 1 `[SKIP]` — `GLOSSARY.md` absent; 35 Markdown files checked, 0 broken relative links; 0 debug probes; Plan Indexes in sync).
- Post-edit `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --role planner` → **exit `0`** (`[PASS] Role 'planner' write-scope check passed.`).

#### Phase Summary

Selected `#69` as the highest-priority unclaimed engineering issue on `main@ea5705a`, confirmed all 6 `#73` bugs live alongside `extractIsoTimestamp` `NaN` duration propagation and `formatPace` overflow risk, isolated `#71` (`oauth-common.ts`) and `#64` from scope, and authored the Wave 0 plan with `Q1`–`Q3` queued for user confirmation.

## Wave 1: Dependency Setup, Pure Seams & `#73` Bug Fixes (Conditional on Q1–Q3) <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 10:20:00 AM PST

### Phase 1: Install `fast-check`, Expose Pure Test Seams & Fix Approved Bugs

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 10:20:00 AM PST

- [x] Install workspace dependencies (`pnpm install`) in clean VM (`node_modules/` currently absent).
- [x] Add `fast-check` (`^5.0.1`) as a `devDependency` per **Q2** decision (updating `packages/core/package.json`, `apps/server/package.json`, and `pnpm-lock.yaml`).
- [x] Expose pure test seams per **Q3** decision (extract pure dedup kernel to `apps/server/src/dedup/core.ts` re-exported by `engine.ts`, and export `isAllowedLoopbackOrigin` from `apps/server/src/app.ts`).
- [x] Per **Q1** decision (bundling `#73`), write failing-before unit/regression tests then minimal fixes for:
  - `scaleWeeklyTarget` (`packages/core/src/domain/index.ts`): guard non-finite or `<= 0` `windowDays` and scaling overflow.
  - `computePercentileRange` (`packages/core/src/domain/index.ts`): guard non-finite percentiles, normalize inverted bounds, blend weights safely in `interpolateSorted`, and guard rounding overflow so `min <= max` and outputs stay finite.
  - `shiftMonthIso` (`packages/core/src/domain/index.ts`): return `monthIso` unchanged when `deltaMonths` is non-finite or out of `[0000, 9999]` range, using pure integer arithmetic.
  - `extractCivilDateString` (`apps/server/src/google/parsers.ts`): reject non-integer or out-of-range `{ year, month, day }` and ISO calendar dates via `isValidCalendarDate`.
  - `parseSleepDataPoint` (`apps/server/src/google/parsers.ts`): clamp computed and explicit sleep efficiency to `[0, 100]` and guard `durationSec` finiteness.
  - `parseFitbodWorkoutDetails` (`apps/server/src/fitbod/parsers.ts`): ignore negative `weightKg` and guard finite accumulation when summing `computedVolumeKg`; add `safeAddSecondsIso` and overflow-safe `roundTo` / `extractDurationSec`.
  - `extractIsoTimestamp` (`apps/server/src/google/parsers.ts`): reject unparseable direct strings instead of returning raw input (eliminating `durationSec: NaN` in `parseSleepDataPoint` and `parseExerciseDataPoint`).
  - `formatPace` (`packages/core/src/format/index.ts`): guard non-finite `totalSec` overflow (`return null`).

#### Verification Plan

- Baseline `pnpm test` (after `pnpm install` + `fast-check`, before code edits) → **exit `0`** (`@wb2/core` `20 passed (20)`, `@wb2/web` `36 passed (36)`, `@wb2/server` `154 passed | 2 skipped (156)`, total `210 passed | 2 skipped (212)`).
- Targeted **RED** Vitest runs (before production fixes):
  - `pnpm --filter @wb2/core exec vitest run src/__tests__/core.test.ts` → **exit `1`** (`2 failed | 18 passed (20)`: `expected NaN to be null`, `expected 'Infinity:NaN /km' to be null`).
  - `pnpm --filter @wb2/server exec vitest run src/__tests__/fitbod-parsers.test.ts src/__tests__/google-parsers.test.ts` → **exit `1`** (`5 failed | 4 passed (9)`: `expected 100 to be 600`, `RangeError: Invalid time value` at `parseFitbodWorkoutList:235`, `expected { date: '2026-13-01', ... } to be null`, `expected 125 to be 100`, `expected { durationSec: NaN, ... } to be null`).
  - `pnpm --filter @wb2/server exec vitest run src/__tests__/dedup.test.ts` → **exit `0`** (`14 passed (14)`, verifying `dedup/core.ts` seam extraction preserves behavior).
- Targeted **GREEN** Vitest runs + `typecheck` + `lint`:
  - `core.test.ts` → **exit `0`** (`20 passed (20)`).
  - `google-parsers.test.ts` (`3 passed (3)`), `fitbod-parsers.test.ts` (`6 passed (6)`), `dedup.test.ts` (`14 passed (14)`) → **exit `0`** (`23 passed (23)`).
  - `pnpm -r typecheck` → **exit `0`**.
  - `pnpm lint` → **exit `0`** (`0 errors, 12 warnings` — all pre-existing `max-lines` > 500 warnings).

#### Phase Summary

Installed workspace dependencies and `fast-check` `^5.0.1` in `@wb2/core` and `@wb2/server`, extracted the pure DB-free dedup kernel into `apps/server/src/dedup/core.ts` (re-exported by `engine.ts`), exported `isAllowedLoopbackOrigin` from `apps/server/src/app.ts`, and fixed all 6 `#73` bugs plus `extractIsoTimestamp` `NaN` duration, `formatPace` overflow, and Fitbod `Date`/rounding overflow bugs via Red → Green (`dedup/core.ts` seam verified `14/14`; `oauth-common.ts` untouched).

## Wave 2: Tier 2 Property-Based Test Suites (5 Clusters) <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 10:20:00 AM PST

### Phase 2: Implement `*.pbt.test.ts` Suites Across All 5 Pure-Logic Clusters

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 10:20:00 AM PST

- [x] **Cluster 1 — Dedup pure core (`apps/server/src/__tests__/dedup.pbt.test.ts`):**
  - `isCrossSourceOverlap` and `isInSourceCardioDuplicate`: symmetry and invalid-input (`NaN`, `±Infinity`, negative duration) rejection.
  - `computeDedupState`: lossless conservation (every input record assigned exactly once), groups of size `>= 2` have exactly 1 primary and `n - 1` duplicates, singletons have `dedupGroupId: null` and `isDuplicate: false`, permutation invariance across shuffled records and overrides, idempotence, and `keep-both` non-co-membership for `N >= 3` records.
- [x] **Cluster 2 — Core domain math (`packages/core/src/__tests__/core.pbt.test.ts`):**
  - `computePercentileRange`: `min <= max`, finite bounds, ordering/permutation invariance.
  - `scaleWeeklyTarget`: monotonicity, `null`/`0`/non-finite handling.
  - `evaluateBaselineStatus`: total valid classification over finite/`null` inputs.
  - `shiftMonthIso`: round-trip `shift(shift(m, k), -k) === m` and valid `YYYY-MM` output.
- [x] **Cluster 3 — Unit conversion & formatting (`packages/core/src/__tests__/core.pbt.test.ts`):**
  - Round-trip tolerances for `kgToLb`/`lbToKg`, `metersToMiles`/`milesToMeters`, and `sleepSecToHours`/`hoursToSleepSec` (`0.1h` / `180s` rounding tolerance).
  - `formatWeightDelta`: zero `-0.0` output.
  - `formatPace`: zero `XX:60` rollover, `null` on invalid/overflow inputs.
- [x] **Cluster 4 — External payload parsers (`apps/server/src/__tests__/parsers.pbt.test.ts`):**
  - Fuzz with `fc.jsonValue()` and structured adversarial shapes across all 10 Fitbod and 5 Google exported parsers to verify total crash-freedom, finite numbers (no `NaN`/`Infinity`), sleep efficiency in `[0, 100]`, valid civil date strings, and non-negative computed volume.
- [x] **Cluster 5 — Security guards & validators (`apps/server/src/__tests__/security-guards.pbt.test.ts`):**
  - `sanitizeReturnPath`: always starts with `/`, never `//`, never `\`.
  - `assertSafeOAuthEndpoint`: accepts valid `https://` and opted-in `127.0.0.1`/`localhost` `http://`; rejects embedded credentials, non-HTTP(S) schemes, remote `http://`, and unopted loopback (excluding `[::1]` per **G1**).
  - `isAllowedLoopbackOrigin`: strict `http:` + `127.0.0.1`/`localhost` + port `5173`/`8765` or explicit allowlist match.
  - `parseRetryAfterMs` (with pinned `nowMs`): always `undefined` or finite in `[0, maxMs]`.
  - `validateUpdateAppSettingsInput`: `fc.anything()` / `fc.jsonValue()` returns valid typed output or throws `SettingsValidationError` only.
- [x] Use pinned deterministic seeds (`seed: 20261225`; `FC_SEED` / `FC_NUM_RUNS` override in server suites only, pure ES2022 constants in `@wb2/core`) with bounded `numRuns` (`100` math/format/guards, `50` dedup/`fc.jsonValue()` parsers) and strictly pinned clocks per **G2** and **G4**.

#### Verification Plan

- `pnpm test` exits `0` with all 4 new `*.pbt.test.ts` suites passing (`21` property tests total; note `fast-check` v5 requires `import * as fc from 'fast-check'` namespace import).
- Measured PBT test execution overhead: `core.pbt.test.ts` `90ms` + `dedup.pbt.test.ts` `112ms` + `parsers.pbt.test.ts` `90ms` + `security-guards.pbt.test.ts` `101ms` = **`393ms`** (`< 2s` budget met).
- Zero unpinned clock / Expo-boundary ESLint errors (`0 errors, 12 warnings` pre-existing `max-lines`).

#### Phase Summary

Implemented all 4 `*.pbt.test.ts` suites (`21` deterministic property tests across all 5 clusters) using `fast-check` v5 namespace imports, pinned seeds, and pinned clocks. Fixed no extra defects beyond Wave 1 — all invariants held on the first full run once namespace imports were used, completing in `393ms` total execution time.

## Wave 3: Full Verification, Two-Axis Review, Acceptance Check & PR Prep <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 25, 2026 10:25:18 AM PST

### Phase 3: Full Gate, Review, Acceptance Check & Draft/Ready PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Release) — Dec 25, 2026 10:31:26 AM PST

- [x] Run full `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo`) and record exact exit codes, test counts, and measured PBT overhead (`393ms`, `< 2s`).
- [x] Run `guard.py --check-probes` and confirm `0` debug probes and clean diff scoped strictly to approved files (`git diff main -- apps/server/src/shared/oauth-common.ts` empty).
- [x] Complete read-only two-axis `Reviewer` pass (`L2`, Standards + Spec) and resolve any blocking findings.
- [x] Complete read-only `Planner` `Acceptance Check` (`T4`) grading every phase checkbox and verification item.
- [x] Fill `## Final Recap` and `## Deployment Plan`, archive `plans/pbt-fast-check.md` → `plans/archive/pbt-fast-check.md` in `Release` (`pre-merge`), update `plans/README.md` + `plans/archive/README.md`, and open PR (`Closes #69`, `Closes #73`) stopping at human merge gate (`Auto-Merge: off`).

#### Verification Plan

- `pnpm verify` on `df76114` → **exit `0`**:
  - `eslint .`: `0 errors, 12 warnings` (all pre-existing `max-lines` > 500 warnings).
  - `pnpm -r typecheck`: exit `0`.
  - `pnpm build`: exit `0`.
  - `pnpm test`: `@wb2/core` `2 passed (2)` files / `28 passed (28)` tests (`core.pbt.test.ts` `90ms`); `@wb2/web` `5 passed (5)` files / `36 passed (36)` tests; `@wb2/server` `29 passed | 2 skipped (31)` files / `172 passed | 2 skipped (174)` tests (`dedup.pbt.test.ts` `112ms`, `parsers.pbt.test.ts` `90ms`, `security-guards.pbt.test.ts` `101ms`); total **`236 passed | 2 skipped (238)`** (`google.live.test.ts` and `fitbod.live.test.ts` skipped as opt-in).
  - `pnpm validate:repo`: exit `0` (7 `[PASS]`, 1 `[SKIP]` — `GLOSSARY.md` absent; 35 Markdown files checked, 0 broken relative links).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --check-probes` → **exit `0`** (`[PASS] Zero [DEBUG-...] probes detected.`).
- `git diff ea5705a..df76114 -- apps/server/src/shared/oauth-common.ts | wc -l` → **`0`**.
- `Reviewer` (`L2`, Round 1, `df76114`): **Standards `clean`**, **Spec `clean`**, `0` blocking findings.
- `Planner` `Acceptance Check` (`T4`, Run 1, `df76114`): **`all met`** (`0` gaps across Waves 0–2, Wave 3 Engineering items, `#69`, and `#73`).
- Base sync: merged `origin/main@59e8ff7` (`#71` PR `#86` and README sync PR `#87`) cleanly with zero conflicts; post-archival `pnpm verify` + `guard.py --role release` + PR CI verified in Release `pre-merge`.

#### Phase Summary

Completed `pnpm verify`, debug-probe scan, read-only two-axis `Reviewer` (`clean`/`clean`, Round 1), read-only `Planner` `Acceptance Check` (`all met`, Run 1), clean base sync with `origin/main@59e8ff7`, plan archival to `plans/archive/pbt-fast-check.md`, and PR preparation (`Closes #69`, `Closes #73`; stopped at human merge gate with `Auto-Merge: off`).

## Final Recap

Adopted Tier 2 property-based testing with `fast-check` (`^5.0.1`) across all 5 pure-logic clusters (`#69`) and resolved all 6 numeric/date/volume bugs tracked in `#73` plus adjacent parser/pace overflow guards discovered during Wave 0 audit:

1. **Dependencies & Lockfile (`Q2`):** Added `fast-check: ^5.0.1` to `devDependencies` in both `packages/core/package.json` and `apps/server/package.json` (`pnpm-lock.yaml` updated; zero runtime imports in `@wb2/core`).
2. **Pure Test Seams (`Q3`):** Extracted the DB-free deduplication kernel into `apps/server/src/dedup/core.ts` (zero Drizzle/SQLite imports; re-exported the 7 public/test symbols from `apps/server/src/dedup/engine.ts`, while internal helpers `compareUtf16`, `compareDefaultPrimary`, and `UnionFind` export from `core.ts`) and exported `isAllowedLoopbackOrigin` from `apps/server/src/app.ts`. Kept `apps/server/src/shared/oauth-common.ts` untouched during Engineering (`G1`), merging `#71` (`bc84430`) cleanly at Release base sync.
3. **Bug Fixes (`Q1`, `#73`, `G3` — Red → Green):**
   - `packages/core/src/domain/index.ts`: guarded `scaleWeeklyTarget` (non-finite / `<= 0` `windowDays` and scaling overflow), `computePercentileRange` / `interpolateSorted` (non-finite rejection, `[0, 1]` clamping, inverted-bound ordering, overflow-safe blending & rounding), and `shiftMonthIso` (non-finite `deltaMonths`, pure integer arithmetic bounded to `0000..9999`).
   - `packages/core/src/format/index.ts`: guarded `formatPace` against non-finite `rawSec`/`totalSec` overflow.
   - `apps/server/src/google/parsers.ts`: added `isValidCalendarDate` + `roundFinite`, fixed `extractIsoTimestamp` to return `null` on unparseable strings (eliminating `durationSec: NaN`), rejected negative/non-finite durations in `parseDurationSec`, and clamped computed & explicit sleep efficiency to `[0, 100]`.
   - `apps/server/src/fitbod/parsers.ts`: ignored negative `weightKg` and guarded finite accumulation in `parseFitbodWorkoutDetails`, guarded `roundTo` and `extractDurationSec` against overflow, and added `safeAddSecondsIso` to avoid `RangeError: Invalid time value`.
4. **Tier 2 Property-Based Test Suites (`G2`, `G4`, `G5` — `21` tests in `393ms`):**
   - `packages/core/src/__tests__/core.pbt.test.ts` (8 tests, pure ES2022 constants, Clusters 2 & 3; sleep round-trip tolerance `<= 180s` / `0.05h`, stricter than `0.1h`).
   - `apps/server/src/__tests__/dedup.pbt.test.ts` (3 tests, Cluster 1).
   - `apps/server/src/__tests__/parsers.pbt.test.ts` (5 tests, Cluster 4 across all 10 Fitbod and 5 Google exported parsers plus structured adversarial shapes).
   - `apps/server/src/__tests__/security-guards.pbt.test.ts` (5 tests, Cluster 5; excludes `[::1]` per `G1`).

## Deployment Plan

Local single-user app; dev-only `fast-check` dependency (`pnpm install --frozen-lockfile` in CI), zero database migrations, zero workflow changes, and zero manual deployment steps required. Merging via PR (`Auto-Merge: off`) closes `#69` and `#73` cleanly.
