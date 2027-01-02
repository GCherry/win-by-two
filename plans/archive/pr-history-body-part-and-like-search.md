# PR History Body-Part Metadata, Summary Strip, and Live LIKE Search (#126, #127)

**Origin:** Jan 1, 2027 — User request via `/coordinator` on [#127](https://github.com/GCherry/win-by-two/issues/127) (blocked by [#126](https://github.com/GCherry/win-by-two/issues/126)); user locked planning both issues together, shipping `#126` in its own PR first, and holding `#127` until `#126` merges.

Expose resolved exercise body-part (`muscleGroup`) metadata, range-scoped `muscleGroups` and `exerciseDirectory` summaries, and case-insensitive `LIKE` + multi-token + plural-tolerant search (`q`) and `muscleGroup` filtering on `/api/personal-records` and `@wb2/core` (**Wave 1 / #126**), then upgrade `PersonalRecordsPanel` to the Option C Body-Part Summary Strip and Live `LIKE` Search + Autocomplete Combobox (**Wave 2 / #127**).

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md`, `CODING_STANDARDS.md`, `DESIGN.md`, and `docs/agents/project-profile.md` before building or testing.

**Branch:**
- **Wave 1 (`#126`):** `feature/pr-body-part-search-api` off `main` (ships as PR 1 closing `#126`; keep this plan in `plans/` because Wave 2 for `#127` remains `Not Started`).
- **Wave 2 (`#127`):** `feature/pr-history-option-c-ui` off `main` after PR 1 (`#126`) merges (ships as PR 2 closing `#127` and archives this plan to `plans/archive/`).

**Domain docs:** `GLOSSARY.md` (`Workout`, `Sync Source`), `docs/adr/0001-sqlite-si-and-expo-portable-core.md`, `docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`, `docs/architecture/react-expo-portable.md`, `DESIGN.md`.

**Related skills:** `tdd`, `code-review`, `wb2-react`, `real-work`, `coordinator`.

## Open Questions

_(None — all decidable scope locked in **Decisions (confirmed)** and **Grill**.)_

### Resolved

| # | Question | Resolution |
|---|---|---|
| 1 | How should open blocker `#126` and PR boundaries be handled for `#127`? | Resolved Jan 1, 2027 04:26:04 PM PST (user confirmed) — Plan both `#126` and `#127`, implement `#126` in its own PR first, and hold `#127` until `#126` merges. |
| 2 | Should Coordinator pause at Wave 0 for plan approval before Engineering? | Resolved Jan 1, 2027 04:26:04 PM PST (user confirmed) — Author `plans/pr-history-body-part-and-like-search.md` and proceed straight through Engineering, Reviewer, and PR prep for `#126`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| PR & wave split | Ship Wave 1 (`#126`: `@wb2/core` + `apps/server` + minimal mock fixture parity in web tests) in PR 1 (`Closes #126`). Keep this plan active in `plans/` with Wave 2 (`#127`: Option C UI) `Not Started` for a follow-up PR after `#126` merges. |
| SQLite schema & migrations | Zero SQLite migrations (`apps/server/drizzle/` and `apps/server/src/db/schema.ts` remain untouched). Resolve `muscleGroup` at read time from `personal_records.rawJson` first, then fall back to cached Fitbod `Workout` metadata (`workouts.rawJson` via `extractExerciseMuscleGroupsFromWorkoutRawJson`). |
| Parser ownership (`CODING_STANDARDS.md` §6) | Add `extractMuscleGroupFromPersonalRecordRawJson(rawJson: string): string \| null` inside `apps/server/src/fitbod/metrics-parsers.ts` (re-exported from `apps/server/src/fitbod/parsers.ts`) so zero ad-hoc `JSON.parse` of Fitbod `rawJson` enters `apps/server/src/workouts/`. |
| Bounded SQLite fallback lookup (`CODING_STANDARDS.md` §3) | Add a bounded helper on `CachedFitnessReader` (`readExerciseMuscleGroups` in `apps/server/src/db/fitness-reader/training-readers.ts`) that resolves unmapped exercises via: (1) explicit PR `workoutId`s (`WHERE id IN (...)`), (2) `workout_sets` lookup (`WHERE lower(trim(exercise_name)) IN (...)`) -> `workouts` (`WHERE id IN (...)`), and (3) targeted `WHERE lower(raw_json) LIKE ... ESCAPE '\'` fallback only for exercises still unresolved (e.g., cached Fitbod `Workout` rows without sets). Every SQL `SELECT` includes a `WHERE` clause and deterministic `ORDER BY started_at DESC, id DESC` so newest cached metadata wins. |
| Canonical shared search matcher (`CODING_STANDARDS.md` §6) | Implement pure, Expo-portable `LIKE` + multi-token + plural-tolerant matching and match classification (`'both' \| 'name' \| 'muscle-group' \| null`) in `packages/core/src/domain/personal-records-search.ts` (re-exported from `@wb2/core/domain`). Both `/api/personal-records?q=...` (Wave 1) and `PersonalRecordsPanel` autocomplete/live filtering (Wave 2) consume the same canonical implementation. |
| Plural tolerance & short-token safety | Check exact substring first (handles singular query against plural target, e.g., `bicep` -> `Biceps`, `hamstring` -> `Hamstrings`). Add plural/singular variants (`-ves` <-> `-f` for `calves`/`calf`, `-ies` <-> `-y` for `flies`/`fly`, `-(sh\|ch\|x\|z\|ss)es` -> strip `es` for `presses`/`crunches`, trailing `-s` -> strip `s` for stems length `>= 3`). For short 2-char stripped stems like `abs` -> `ab`, require non-alphanumeric word boundaries so `abs` matches `Abs` and `Ab Wheel` without falsely matching `Cable`. |
| Range-scoped summaries before filtering (`CODING_STANDARDS.md` §4) | Compute `exercises`, `muscleGroups`, and `exerciseDirectory` over the full `range`-scoped PR set **before** applying `muscleGroup`, `exercise`, `q`, or `limit`. Sort `muscleGroups` by `prCount` desc then UTF-16 case-insensitive name asc (`compareUtf16`); sort `exerciseDirectory` and `exercises` by UTF-16 case-insensitive name asc. |
| Validation & filter intersection | Extend `validatePersonalRecordsParams` to accept optional `muscleGroup` and `q` (trim whitespace, treat empty as unset, reject values exceeding 200 chars with HTTP 400 `WorkoutsQueryError`). Combine `range`, `muscleGroup` (case-insensitive exact match), `exercise` (case-insensitive exact match), and `q` (`matchesPersonalRecordQuery`) via intersection, and reflect `muscleGroup: string \| null` and `q: string \| null` on `PersonalRecordsResponse`. |
| `getWorkoutDetail` DTO parity | Populate `muscleGroup: string \| null` on `PersonalRecordItem` in `getWorkoutDetail()` using `extractMuscleGroupFromPersonalRecordRawJson(pr.rawJson) ?? muscleGroupsByExercise.get(key) ?? null` so every `PersonalRecordItem` producer satisfies the extended contract cleanly. |

## Grill

**Recorded:** Jan 1, 2027 04:29:00 PM PST

### Design tree

- **Scope & PR boundary** -> Wave 1 (`#126`, PR 1) vs. Wave 2 (`#127`, PR 2) — user-confirmed.
- **Muscle-group resolution seam** -> `personal_records.rawJson` -> explicit `workoutId` -> `workout_sets`-linked `Workout`s -> targeted `LIKE`-bounded `workouts.rawJson` fallback -> `null` (no schema migration, no unbounded `.all()` scan).
- **Search matcher ownership** -> Shared pure module in `@wb2/core/domain` vs. server-only helper -> shared module guarantees Wave 1 server `q` and Wave 2 client ranking/live-filter parity.
- **Plural edge cases** -> `bicep`/`biceps`, `hamstring`/`hamstrings`, `calf`/`calves`, `fly`/`flies`, `press`/`presses`, and preventing `abs` -> `ab` false match on `Cable`.
- **Cross-caller DTO impact** -> `getWorkoutDetail` (`apps/server/src/workouts/detail.ts`), `WorkoutsFeed.test.tsx` (`buildPrResponse`), `app-shell.spec.ts` route stub, and `core.test.ts` `personalRecordsQueryOptions` queryKey assertion.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Enforce zero unbounded SQLite table scans in `queryPersonalRecords` (`apps/server/src/__tests__/fitness-reader.test.ts` + `CODING_STANDARDS.md` §3) by putting bounded `WHERE`-filtered lookup on `CachedFitnessReader`. | Decisions / Phase 1B |
| G2 | Critical | Keep Fitbod `personal_records.rawJson` parsing inside `apps/server/src/fitbod/metrics-parsers.ts` (re-exported from `fitbod/parsers.ts`) rather than ad-hoc `JSON.parse` in `workouts/query.ts` (`CODING_STANDARDS.md` §6). | Decisions / Phase 1B |
| G3 | Critical | Compute `muscleGroups` and `exerciseDirectory` over full range-scoped PRs **before** applying `muscleGroup`, `exercise`, `q`, or `limit`, with UTF-16 tie-breaking (`compareUtf16`) per `CODING_STANDARDS.md` §4. | Decisions / Phase 1B |
| G4 | Low-risk | Host the pure `LIKE` / multi-token / plural-tolerant search matcher in `packages/core/src/domain/personal-records-search.ts` so Wave 1 server filtering and Wave 2 client autocomplete share one canonical implementation without DOM/Node dependencies (`docs/architecture/react-expo-portable.md`). | Decisions / Phase 1A |
| G5 | Low-risk | Update `getWorkoutDetail` (`apps/server/src/workouts/detail.ts`), `apps/web/src/__tests__/WorkoutsFeed.test.tsx`, `apps/web/e2e/app-shell.spec.ts`, and `packages/core/src/__tests__/core.test.ts` to satisfy the extended `PersonalRecordItem` / `PersonalRecordsResponse` / `wb2Keys.personalRecords` contracts in Wave 1 so `pnpm verify` stays green. | Decisions / Phase 1A & 1B |

### Remaining (Other → Open Questions)

_(None — all `Other` decisions were resolved by the user prior to plan authoring.)_

## Wave 0: Plan, Grill & Issue Claim (#126) <!-- serial -->

**Triggered by:** User — Jan 1, 2027 04:26:04 PM PST

### Phase 0: Plan & Claim #126

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 1, 2027 04:28:27 PM PST

- [x] Create feature branch `feature/pr-body-part-search-api` off `main`.
- [x] Write `plans/pr-history-body-part-and-like-search.md` covering Wave 1 (`#126`) and Wave 2 (`#127`) and register it in `plans/README.md`.
- [x] Run same-turn post-write `## Grill` pass (`G1`–`G5`).
- [x] Claim issue `#126` (`@me`, `work-started`, kickoff comment citing plan path, branch, and locked Wave 1 scope; leave `#127` unclaimed until `#126` merges).

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --role planner` — **Pre-existing profile drift (not introduced here):** exits `1` because `docs/agents/project-profile.md` on `main` (`ea5705a`) uses legacy section headings (`## Rule list`, `## Release and Merge Bar overrides`, `## Roster and model tiers`) outside `#126` scope; manually verified Phase 0 only modified `plans/pr-history-body-part-and-like-search.md` and `plans/README.md`.
- `gh issue view 126 --repo GCherry/win-by-two --json assignees,labels` — **Passed** (`GCherry` assigned, `work-started` applied, kickoff comment posted; `#127` left unclaimed).

#### Phase Summary

Authored the two-wave `real-work` plan for `#126` and `#127`, completed the post-write `## Grill` (`G1`–`G5`) locking bounded `CachedFitnessReader` fallback queries, Fitbod parser ownership, and a shared Expo-portable matcher in `@wb2/core/domain`. Branch `feature/pr-body-part-search-api` created and `#126` claimed per `docs/agents/issue-tracker.md`.

## Wave 1: Issue #126 — Core DTOs, Shared LIKE Search & `/api/personal-records` Backend (PR 1) <!-- serial -->

**Triggered by:** User — Jan 1, 2027 04:26:04 PM PST

### Phase 1A: `@wb2/core` DTOs, Shared LIKE Matcher, and Query-Key / Path Plumbing

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 1, 2027 04:28:27 PM PST

- [x] Extend `PersonalRecordItem` with `muscleGroup: string | null`, add `PersonalRecordMuscleGroupSummary` and `PersonalRecordExerciseDirectoryItem`, and extend `PersonalRecordsResponse` (`muscleGroup`, `q`, `muscleGroups`, `exerciseDirectory`) in `packages/core/src/types/feed.ts` (re-exported via `packages/core/src/types/index.ts`).
- [x] Add `packages/core/src/domain/personal-records-search.ts` (re-exported from `packages/core/src/domain/index.ts`) implementing pure Expo-portable `LIKE` substring, multi-token, and plural-tolerant matching (`matchesPersonalRecordQuery`, `classifyPersonalRecordQueryMatch`, `matchesPersonalRecordText`, `tokenizePersonalRecordQuery`) with short-stem boundary protection (`abs` vs. `Cable`).
- [x] Extend `PersonalRecordsParams` and `buildPersonalRecordsPath` in `packages/core/src/api/paths.ts` and `wb2Keys.personalRecords` in `packages/core/src/hooks/keys.ts` with optional `muscleGroup` and `q` params.
- [x] Add/update unit tests in `packages/core/src/__tests__/personal-records.test.ts` and `packages/core/src/__tests__/core.test.ts` covering URL serialization, query-key stability/differentiation (`muscleGroup`, `q`), and `LIKE`/multi-token/plural search edge cases.

#### Verification Plan

- `pnpm --filter @wb2/core test` — **Passed** (`exit 0`, `6 passed (6)` test files, `54 passed (54)` tests).
- `pnpm --filter @wb2/core typecheck` — **Passed** (`exit 0`, preserving `lib: ["ES2022"]`, zero DOM/Node imports).

#### Phase Summary

Extended `@wb2/core/types` (`PersonalRecordItem`, `PersonalRecordMuscleGroupSummary`, `PersonalRecordExerciseDirectoryItem`, `PersonalRecordsResponse`), added the pure Expo-portable `LIKE` + multi-token + plural-tolerant search & match-classification module in `packages/core/src/domain/personal-records-search.ts`, and wired trimmed `muscleGroup` and `q` params through `buildPersonalRecordsPath` and `wb2Keys.personalRecords`. Verified with TDD unit tests (`packages/core/src/__tests__/personal-records.test.ts`) and strict `tsc --noEmit`.

### Phase 1B: `apps/server` Muscle-Group Resolution, `/api/personal-records` Filtering & Web Mock Parity

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 1, 2027 04:28:27 PM PST

- [x] Add `extractMuscleGroupFromPersonalRecordRawJson(rawJson: string): string | null` in `apps/server/src/fitbod/metrics-parsers.ts` and re-export from `apps/server/src/fitbod/parsers.ts`.
- [x] Add bounded `readExerciseMuscleGroups` to `apps/server/src/db/fitness-reader/training-readers.ts` and expose it on `CachedFitnessReader` (`apps/server/src/db/fitness-reader/index.ts`) using explicit `workoutId`s -> `workout_sets` lookup -> targeted `LIKE`-bounded `workouts.rawJson` fallback (zero unbounded full-table `SELECT` scans).
- [x] Update `toPersonalRecordItem` and `getWorkoutDetail` in `apps/server/src/workouts/detail.ts` to populate `muscleGroup: string | null`.
- [x] Update `validatePersonalRecordsParams` and `queryPersonalRecords` in `apps/server/src/workouts/query.ts` and wire `muscleGroup` and `q` query params in `apps/server/src/routes/data.ts`:
  - Resolve `muscleGroup` per PR (`rawJson` first, then cached Fitbod `Workout` fallback, else `null`).
  - Compute range-scoped `exercises`, `muscleGroups` (sorted `prCount` desc, UTF-16 name asc), and `exerciseDirectory` (sorted UTF-16 name asc) **before** applying `muscleGroup` / `exercise` / `q` / `limit`.
  - Apply `muscleGroup` (case-insensitive exact), `exercise` (case-insensitive exact), and `q` (`matchesPersonalRecordQuery`) via intersection and reflect `muscleGroup` and `q` in the response payload.
- [x] Update `apps/web/src/__tests__/WorkoutsFeed.test.tsx` and `apps/web/e2e/app-shell.spec.ts` response stubs to include the new required `PersonalRecordItem` / `PersonalRecordsResponse` fields so workspace typecheck and tests stay green.
- [x] Add thorough unit and route tests in `apps/server/src/__tests__/personal-records.test.ts` (and verify `workouts.test.ts` & `fitness-reader.test.ts`) covering `rawJson` precedence, `Workout` fallback (both via `workout_sets` and workout-only `rawJson`), unmapped exercises (`null`), range-scoped summary counts before filtering, `muscleGroup` filtering, `q` `LIKE`/multi-token/plural matching (`bicep`, `biceps`, `ham`, `hamstring`, `curl`, `incline press`, `bicep curl`, `calf`/`calves`, `abs` vs. `Cable`), filter intersections, fail-closed `400` validation, and zero unbounded scans.

#### Verification Plan

- `pnpm verify` — **Passed** (`exit 0`, Jan 1, 2027 04:36:17 PM PST):
  - `pnpm lint` (`eslint .`): `exit 0`, 0 errors / 0 warnings.
  - `pnpm typecheck`: `exit 0` (`@wb2/core`, `@wb2/server`, `@wb2/web`).
  - `pnpm build`: `exit 0`.
  - `pnpm test`: `@wb2/core` `6 passed (6)` / `54 passed (54)`; `@wb2/web` `9 passed (9)` / `63 passed (63)`; `@wb2/server` `44 passed | 3 skipped (47)` / `285 passed | 3 skipped (288)` (3 skipped = opt-in `*.live.test.ts`).
  - `pnpm validate:repo` (`node scripts/validate-repo.mjs`): 9/9 checks `[PASS]`.
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --check-probes` — **Passed** (`exit 0`, zero `[DEBUG-...]` probes).
- Skipped / deferred scope: `pnpm test:live` (opt-in live provider smoke tests per `docs/agents/project-profile.md`) and `pnpm test:e2e` (Playwright UI tests; Wave 2 `#127` UI work is held until `#126` merges).

#### Phase Summary

Implemented `extractMuscleGroupFromPersonalRecordRawJson` in `apps/server/src/fitbod/metrics-parsers.ts`, bounded `readExerciseMuscleGroups` on `CachedFitnessReader` (`training-readers.ts`), `muscleGroup` resolution + pre-filter range-scoped `muscleGroups` / `exerciseDirectory` + `muscleGroup`/`q` filtering in `workouts/query.ts`, `getWorkoutDetail` DTO parity in `workouts/detail.ts`, and query parameter wiring in `routes/data.ts`. Updated web unit/E2E PR mock fixtures for strict TypeScript parity and verified full `pnpm verify` green. Ready for `Reviewer` (`L2`) and PR 1 (`Closes #126`). Wave 2 (`#127`) remains `Not Started` in `plans/` until PR 1 merges.

## Wave 2: Issue #127 — PR History Option C Body-Part Summary Strip & Live LIKE Combobox (PR 2, held until #126 merges) <!-- serial -->

**Triggered by:** User — Jan 1, 2027 05:06:07 PM PST

### Phase 2A: `PersonalRecordsPanel` Option C UI, Keyboard Combobox & Tests

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 1, 2027 05:07:40 PM PST

- [x] After PR 1 (`#126`) merges to `main`, create branch `feature/pr-history-option-c-ui` off updated `main` and claim `#127` (`@me`, `work-started`, kickoff comment).
- [x] Build the responsive **Body-Part Summary Strip** in `apps/web/src/features/workouts/components/PersonalRecordsPanel.tsx` rendering `PersonalRecordsResponse.muscleGroups` (`prCount`, `exerciseCount`), toggling active `muscleGroup` filter on click/re-click, and collapsing gracefully when `muscleGroups` is empty.
- [x] Replace the native `<select>` with an accessible **Live `LIKE` Search + Grouped Autocomplete Combobox** (`combobox`/`listbox` ARIA roles, `/` focus shortcut, clear `×` button, `ArrowDown`/`ArrowUp`/`Enter`/`Escape` navigation) using `@wb2/core/domain`'s `classifyPersonalRecordQueryMatch` to group **Filter by Body Part** and **Matching Exercises** ranked `Name + Body Part` > `Name` > `Body Part` with matched-substring highlights, badges, and PR counts.
- [x] Add the compact **Active Filter Bar** with one-click `Reset filters` / `Show all PRs`, clickable `muscleGroup` pills next to exercise names in the PR table, and filter-aware empty states using `DESIGN.md` semantic tokens (`--wb2-*`) across both palettes and themes.
- [x] Add/update unit tests in `apps/web/src/__tests__/WorkoutsFeed.test.tsx` and verify `apps/web/e2e/app-shell.spec.ts` covering body-part card toggle, live `LIKE` search (`"bicep"` matching both name and body part), keyboard autocomplete selection, and reset.

#### Verification Plan

- `pnpm verify` — **Passed** (`exit 0`, Jan 1, 2027 05:24:10 PM PST):
  - `pnpm lint` (`eslint .`): `exit 0`, 0 errors / 0 warnings.
  - `pnpm typecheck`: `exit 0` (`@wb2/core`, `@wb2/server`, `@wb2/web`).
  - `pnpm build`: `exit 0`.
  - `pnpm test`: `@wb2/core` `6 passed (6)` / `55 passed (55)`; `@wb2/web` `9 passed (9)` / `65 passed (65)`; `@wb2/server` `44 passed | 3 skipped (47)` / `285 passed | 3 skipped (288)` (3 skipped = opt-in `*.live.test.ts`).
  - `pnpm validate:repo` (`node scripts/validate-repo.mjs`): 9/9 checks `[PASS]`.
- `pnpm test:e2e` — **Passed** (`exit 0`, Jan 1, 2027 05:24:22 PM PST): Playwright `9 passed (11.7s)` including PR History Option C Body-Part Summary Strip, live `LIKE` search `"bicep"`, grouped autocomplete popover, and `Reset filters` assertions in `apps/web/e2e/app-shell.spec.ts`.
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --check-probes` — **Passed** (`exit 0`, zero `[DEBUG-...]` probes).
- Skipped / deferred scope: `pnpm test:live` (opt-in live provider smoke tests per `docs/agents/project-profile.md`).

#### Phase Summary

Implemented Option C PR History filtering and search across `@wb2/core/domain` (canonical `getPersonalRecordHighlightSegments` sharing the single `buildTokenVariants` / short-stem boundary implementation) and `apps/web/src/features/workouts/components/` (`personal-records-search-ui.ts` autocomplete ranking & empty-state copy, `PersonalRecordsCombobox.tsx` WAI-ARIA `combobox`/`listbox` with `/` shortcut guarded against open dialogs, clear button, keyboard navigation with `scrollIntoView`, outside-blur dismiss, and sibling `role="status"` empty-notice, and `PersonalRecordsPanel.tsx` responsive Body-Part Summary Strip, Active Filter Bar, clickable table `muscleGroup` pills, and superset-guarded `keepPreviousData` live refinement). Verified with TDD unit tests in `packages/core/src/__tests__/personal-records.test.ts` and `apps/web/src/__tests__/WorkoutsFeed.test.tsx`, Playwright E2E coverage in `apps/web/e2e/app-shell.spec.ts`, and before/after visual screenshots.

## Final Recap

- **Wave 1 (`#126`, PR `#130`, merged to `main` at `768808f`):** Exposed resolved `muscleGroup` metadata on `PersonalRecordItem`, range-scoped `muscleGroups` and `exerciseDirectory` summaries on `PersonalRecordsResponse`, bounded `CachedFitnessReader.readExerciseMuscleGroups` lookup without schema migrations, and the canonical Expo-portable `LIKE` + multi-token + plural-tolerant matcher in `@wb2/core/domain`.
- **Wave 2 (`#127`, PR 2 on `feature/pr-history-option-c-ui`):** Upgraded `PersonalRecordsPanel` to the Option C Body-Part Summary Strip, accessible Live `LIKE` Search + Grouped Autocomplete Combobox (`Name + Body Part` > `Name` > `Body Part` ranking, canonical `@wb2/core/domain` highlighted substrings, `/` shortcut, full keyboard navigation), compact Active Filter Bar, clickable table body-part pills, and filter-aware empty states across both palettes and themes.
- **Verification:** `pnpm verify` (`exit 0`, 0 lint errors/warnings, 405 unit tests passing across `@wb2/core`, `@wb2/web`, and `@wb2/server`, 9/9 `validate:repo` checks) and `pnpm test:e2e` (`exit 0`, 9/9 Playwright E2E tests passing).

## Deployment Plan

- **Zero migrations & zero runtime config changes:** All changes in Wave 1 and Wave 2 are backwards-compatible read-time SQLite queries and client UI enhancements; no SQLite migrations, environment variables, or `gh-pages` CIMD changes are required.
- **Release & rollback (two-way door):** Merge PR 2 to `main` (`Closes #127`, squash + `--delete-branch`, archiving this plan to `plans/archive/pr-history-body-part-and-like-search.md`). Reversing is a standard single-commit `git revert` on `main`.

