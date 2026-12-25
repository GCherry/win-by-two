# Fix Deduplication Transitive `keep-both` Bypass, Duration Guards, and UTF-16 Ordering

**Origin:** Dec 24, 2026 — GitHub Issue [#70](https://github.com/GCherry/win-by-two/issues/70) (Coordinator run)

Fix all three confirmed data-correctness bugs in `apps/server/src/dedup/engine.ts`: enforce permutation-invariant must-not-link semantics for `keep-both` overrides during component clustering, reject non-finite/negative `durationSec` in `isCrossSourceOverlap` (plus non-finite `durationSec` guard in `compareDefaultPrimary`), and replace locale-dependent `localeCompare` inside `computeDedupState` / `compareDefaultPrimary` with locale-independent UTF-16 code-unit ordering.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` and `CODING_STANDARDS.md` before building or testing.

**Branch:** `fix/dedup-keep-both-and-edge-guards` off `main@05f8419`.

**Issue:** [#70](https://github.com/GCherry/win-by-two/issues/70)

**Risk Tier:** `Medium` (isolated server dedup module and regression tests on feature branch; zero migrations, CI workflows, `AGENTS.md`, auth, or UI copy changes).

**Domain docs:** `docs/agents/domain.md`, `CODING_STANDARDS.md` (§4 Domain formulas, units, validation, and determinism; §6 testing invariants). No `GLOSSARY.md` or `docs/adr/` yet.

**Related skills:** `tdd`, `code-review`, `real-work`, `coordinator`.

## Open Questions

None.

### Resolved

_(None.)_

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Must-not-link `keep-both` clustering | Canonicalize `overrides` (UTF-16 `updatedAt` desc, then `id` asc; skip self-pairs; dedup by `pairId`), build `forbiddenPartners` map for `keep-both` pairs with both endpoints present, sort `CandidateEdge`s by strict total order (explicit `prefer-*` first by `updatedAt` desc, then `startDiffMs` asc, then `cross-source-overlap` before `in-source-cardio`, then canonical `(aId, bId)` UTF-16 order), and run constrained Union-Find (`canMergeComponents` checking smaller component against larger component's `forbiddenPartners`). Push only accepted edges to `acceptedEdges` so `edgesByRoot` reflects real grouped edges. Guarantees hard `keep-both` non-co-membership for any path length `N >= 3` and strict permutation invariance across record/override insertion orderings. |
| `isCrossSourceOverlap` numeric bounds | Reject `!Number.isFinite(durationSec)` or `durationSec < 0` on both `workout` and `activity` (return `false`), matching existing `startedAtMs` finiteness checks. |
| Locale-independent UTF-16 ordering | Add `compareUtf16(a, b)` helper (`a < b ? -1 : a > b ? 1 : 0`) and apply it in `compareDefaultPrimary` (with finite `durationSec` guard treating non-finite as `-Infinity`), `buildDedupOverrideId`, `buildDedupGroupId`, and `computeDedupState` sorting (`applicableOverrides`, `groups`, `overrides` canonicalization). |
| Scope exclusions | Leave `localeCompare` sites outside `computeDedupState` / `compareDefaultPrimary` (`matchPersonalRecordsForWorkout`, `keptBothLinks.sort`, `queryUnifiedFeed`, and `apps/server/src/workouts/query.ts`) untouched because they are tracked in `#79` (F14). Also exclude `#69`, `#71`, `#72`, `#73`, and `#63`–`#65`. |

## Grill

**Recorded:** Dec 24, 2026 06:18:45 PM PST

### Design tree

- Transitive `keep-both` clustering & permutation invariance
  - Current `UnionFind` skips only direct `keep-both` edges `(A, B)`, so `A — C — B` (or longer `A — C — D — B` chains) still merges `A` and `B` into a single component and marks one duplicate.
  - Simply checking `forbiddenPartners` in arbitrary record-loop iteration order would make group membership depend on SQLite row order! Sorting `CandidateEdge`s by a strict total order (explicit `prefer-*` → `startDiffMs` → match reason → canonical `(aId, bId)`) guarantees deterministic, permutation-invariant clustering.
  - `edgesByRoot` must be populated only from `acceptedEdges` (not rejected candidate edges), so `reason` reflects edges actually connecting the component.
- Explicit `prefer-*` edge priority when a pair also matches automatically
  - If `B` and `C` both auto-match AND carry an explicit `prefer-google-health(B, C)` override, `pushEdge` must still record `preferUpdatedAt` so the explicit edge is prioritized over an auto-match between `A` and `C` when `keep-both(A, B)` is active.
  - When a `keep-both(A, B)` override and a `prefer-*` override somehow coexist on the same pair (deduplicated by `pairId`), latest `updatedAt` (then `id` asc) wins deterministically.
- `isCrossSourceOverlap` invalid `durationSec` values
  - `Math.abs(Infinity - 1800)` or `maxDuration = Infinity` yields `durationDiff <= Infinity`, which is currently `true`! Checking `Number.isFinite` and `>= 0` on both durations closes `NaN`, `±Infinity`, and negative duration false positives while keeping `(0, 0)` valid.
- Locale-dependent `localeCompare` regression test
  - ICU `localeCompare` sorts `'fitbod:a'` before `'fitbod:B'`, whereas UTF-16 code-unit order sorts `'fitbod:B'` (66) before `'fitbod:a'` (97). Two identical zero-volume workouts with equal-length `rawJson` deterministically fail before and pass after without touching OS locale settings.
- ESLint clock determinism in tests
  - `eslint.config.mjs` bans unpinned `new Date()` / `Date.now()` in `*.test.ts`. All new tests must use pinned ISO strings and epoch ms constants.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Enforce must-not-link `keep-both` constraints in `computeDedupState` over canonically sorted `CandidateEdge`s with `acceptedEdges`-only `edgesByRoot`. | Decisions / Wave 2 |
| G2 | Critical | Look up `preferUpdatedAt` inside `pushEdge` so auto-matched pairs with an explicit `prefer-*` override retain priority. | Decisions / Wave 2 |
| G3 | Critical | Guard `isCrossSourceOverlap` against `!Number.isFinite(durationSec)` and `durationSec < 0` on both endpoints; guard `compareDefaultPrimary` against non-finite `durationSec`. | Decisions / Wave 2 |
| G4 | Low-risk | Use `compareUtf16` consistently across `compareDefaultPrimary`, `buildDedupOverrideId`, `buildDedupGroupId`, and `computeDedupState` sorting; leave `#79` F14 sites untouched. | Decisions / Wave 2 |
| G5 | Low-risk | Pin all timestamps in `dedup.test.ts` and test both 3-record `A—C—B`, 4-record `A—C—D—B`, permutation invariance, `prefer-*` precedence, invalid durations, and `'fitbod:B'` vs `'fitbod:a'` tie-breaking. | Wave 1 |

### Remaining (Other → Open Questions)

None.

## Wave 1: Failing-Before Red Verification <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 06:18:45 PM PST

### Phase 1: Add Red Regression Tests in `apps/server/src/__tests__/dedup.test.ts`

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 06:18:45 PM PST

- [x] Add 3-record transitive `keep-both(A, B)` regression test (`A — C — B`) verifying `A` and `B` never share a non-null `dedupGroupId`, both stay `isDuplicate: false`, and `C` groups with closer `A`.
- [x] Add 4-record transitive chain regression test (`A — C — D — B`) with `keep-both(A, B)` verifying `A` and `B` never share a non-null `dedupGroupId`.
- [x] Add permutation invariance test seeding `[A, B, C]`, `[B, A, C]`, and `[C, B, A]` across separate in-memory DBs with `keep-both(A, B)` and asserting identical `dedupGroupId` and `isDuplicate` assignments.
- [x] Add explicit `prefer-*` precedence test (`keep-both(A, B)` + `prefer-google-health(B, C)` when `C` is closer to `A`) asserting `{B, C}` groups with `C` primary and `A` stays ungrouped.
- [x] Add `isCrossSourceOverlap` numeric bounds unit tests (`NaN`, `Infinity`, `-Infinity`, negative `durationSec` return `false`; `(0, 0)` and valid durations still return `true`).
- [x] Add `compareDefaultPrimary` UTF-16 tie-breaker regression test (`'fitbod:B'` vs `'fitbod:a'` with identical metadata and equal-length `rawJson`, expecting `'fitbod:B'` primary).
- [x] Run `pnpm --filter @wb2/server exec vitest run src/__tests__/dedup.test.ts` against unmodified `engine.ts` and record exact failing-before output.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/dedup.test.ts` (before editing `engine.ts`) → **exit `1`** (**`1 failed` file, `6 failed | 8 passed (14)` tests**):
  - `rejects NaN, non-finite, and negative durationSec in isCrossSourceOverlap` → `(Infinity, 1800)` returned `true` instead of `false`.
  - `prevents transitive keep-both bypass across 3 overlapping records (A — C — B)` → `A` and `B` shared `dedup:57617acb13dedede`.
  - `prevents transitive keep-both bypass across a 4-record chain (A — C — D — B)` → `A` and `B` shared `dedup:48043857cb725ce0`.
  - `produces permutation-invariant keep-both clustering across insertion orders` → `fitbod:perm:B` had `isDuplicate: true`.
  - `prioritizes explicit prefer-* override edge when combined with keep-both(A, B)` → `fitbod:pref:A` had `dedup:73cf33c490fc9056` instead of `null`.
  - `breaks equal primary-selection ties by UTF-16 code-unit order instead of localeCompare` → `fitbod:B` had `isDuplicate: true` instead of `false`.

#### Phase Summary

Added all 6 failing-before regression tests with pinned timestamps in `apps/server/src/__tests__/dedup.test.ts` and confirmed Red failure (`6 failed | 8 passed (14)`, exit `1`) against unmodified `apps/server/src/dedup/engine.ts`.

## Wave 2: Implement Dedup Must-Not-Link Clustering, Duration Guards & UTF-16 Ordering <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 06:18:45 PM PST

### Phase 2: Implement Fixes in `apps/server/src/dedup/engine.ts` & Full Verification

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 24, 2026 06:18:45 PM PST

- [x] Add `compareUtf16` helper and pass it to `buildDedupOverrideId`, `buildDedupGroupId`, `compareDefaultPrimary`, and `computeDedupState` sorts (`overrides`, `applicableOverrides`, `groups`).
- [x] Guard `isCrossSourceOverlap` against `!Number.isFinite(durationSec)` and `durationSec < 0` on both endpoints.
- [x] Guard `compareDefaultPrimary` against non-finite `durationSec` (treating non-finite as `-Infinity`).
- [x] Replace unconstrained `UnionFind` unioning in `computeDedupState` with canonically sorted `CandidateEdge`s, `forbiddenPartners` must-not-link checks via `canMergeComponents`, and `acceptedEdges`-only `edgesByRoot`.
- [x] Run `pnpm --filter @wb2/server exec vitest run src/__tests__/dedup.test.ts`, full `pnpm verify`, and `[DEBUG-` probe scan; record exact exit codes and counts.
- [x] Confirm clean diff scoped strictly to `apps/server/src/dedup/engine.ts`, `apps/server/src/__tests__/dedup.test.ts`, and `plans/dedup-keep-both-and-edge-guards.md`.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/dedup.test.ts` → **exit `0`** (`1 passed (1)` file, `14 passed (14)` tests). Note: on the first Green run, 13/14 passed and the new 4-record chain test failed its over-strict `recB.isDuplicate === false` assertion because `{D, B}` correctly grouped separately from `{A, C}` with Fitbod workout `D` winning default primary over Google Health activity `B`; updated the assertion to verify the exact separated groups `{A, C}` and `{D, B}` and re-ran to `14/14`.
- `pnpm verify` (`pnpm lint && pnpm typecheck && pnpm build && pnpm test`) → **exit `0`**:
  - `eslint .`: `0 errors, 12 warnings` (all `max-lines` > 500 warnings).
  - `pnpm -r typecheck`: `packages/core`, `apps/server`, `apps/web` Done.
  - `pnpm build`: `@wb2/core`, `@wb2/server`, `@wb2/web` Done (Vite chunk-size warning pre-existing).
  - `pnpm test`: `@wb2/core` `1 passed (1)` file / `20 passed (20)` tests; `@wb2/web` `5 passed (5)` files / `36 passed (36)` tests; `@wb2/server` `23 passed | 2 skipped (25)` files / `125 passed | 2 skipped (127)` tests (total: **`181 passed | 2 skipped (183)`**; opt-in `fitbod.live.test.ts` and `google.live.test.ts` skipped as expected with no live OAuth tokens).
- `rg '\[DEBUG-' apps/server/src/dedup/ apps/server/src/__tests__/dedup.test.ts || echo "0 debug probes"` → **`0 debug probes`** (exit `0`).
- `git status --short` → `M apps/server/src/__tests__/dedup.test.ts`, `M apps/server/src/dedup/engine.ts`, `?? plans/dedup-keep-both-and-edge-guards.md`.

#### Phase Summary

Implemented `compareUtf16`, `durationSec` finiteness/non-negativity guards (`isCrossSourceOverlap` and `compareDefaultPrimary`), and permutation-invariant must-not-link `keep-both` clustering (`CandidateEdge` total order, `forbiddenPartners` + `canMergeComponents`, `acceptedEdges`-only `edgesByRoot`) in `apps/server/src/dedup/engine.ts`, verified Green across `dedup.test.ts` (`14/14`) and full `pnpm verify` (`181 passed | 2 skipped (183)`), with `0` debug probes and `0` ESLint errors.

## Final Recap

Resolved all three data-correctness defects tracked in Issue `#70` in `apps/server/src/dedup/engine.ts`:

1. **Transitive `keep-both` bypass:** `computeDedupState` now canonicalizes overrides (UTF-16 `updatedAt` desc, `id` asc, self-pairs skipped, deduplicated by `pairId`), records `forbiddenPartners` for `keep-both` pairs whose endpoints exist, sorts `CandidateEdge`s by strict total order (explicit `prefer-*` desc → `startDiffMs` asc → `cross-source-overlap` before `in-source-cardio` → canonical `(aId, bId)`), rejects any Union-Find merge violating `forbiddenPartners` via `canMergeComponents`, and builds `edgesByRoot` strictly from `acceptedEdges`.
2. **Invalid `durationSec` guards:** `isCrossSourceOverlap` now rejects `!Number.isFinite(durationSec)` and `durationSec < 0` on both endpoints; `compareDefaultPrimary` treats non-finite `durationSec` as `-Infinity`.
3. **Locale-independent tie-breaking:** Added `compareUtf16` and applied it in `compareDefaultPrimary`, `buildDedupOverrideId`, `buildDedupGroupId`, and `computeDedupState` sorts (`overrides`, `applicableOverrides`, `groups`).

Added 6 failing-before → passing-after tests in `apps/server/src/__tests__/dedup.test.ts` covering `A—C—B`, `A—C—D—B`, 3-order permutation invariance, explicit `prefer-*` precedence alongside `keep-both(A, B)`, invalid `durationSec` bounds, and `'fitbod:B'` vs `'fitbod:a'` UTF-16 primary tie-breaking.

## Deployment Plan

Local single-user app; no database migration, workflow edit, lockfile change, or manual deployment step required. Re-sync / recompute dedup runs automatically via `recomputeDeduplication` on existing SQLite caches after updating.
