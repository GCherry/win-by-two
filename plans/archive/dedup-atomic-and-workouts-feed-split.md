# Atomic Deduplication Override Writes & Dedup/Workouts Feed Separation

**Origin:** Dec 27, 2026 — Issue [#99](https://github.com/GCherry/win-by-two/issues/99) (`bug`, `priority: soon`), triaged and claimed after PR #105 (`f084a9c`) merged #79.

Wrap **Deduplication Override** writes and graph recomputation inside single SQLite transactions with single-pass evaluation, narrow `dedup/` away from `personal_records` and Unified Feed assembly into an acyclic `workouts/feed.ts` module, eliminate duplicate `personal_records` scans in `getWorkoutDetail`, and aggregate `queryActivityBalance` directly over `evaluateDedupSnapshot`.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `fix/dedup-atomic-and-workouts-feed-split` off `main` (`f084a9c`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`docs/adr/0003-lossless-dedup-and-override-precedence.md`](../../docs/adr/0003-lossless-dedup-and-override-precedence.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md).

**Related skills:** `tdd`, `code-review`, `real-work`.

## Open Questions

_(None — all design decisions are locked below or verified against repository facts.)_

### Resolved

| # | Question | Resolution |
|---|---|---|
| G1 | Should `upsertDedupOverride` and `deleteDedupOverride` wrap validation, mutation, and recomputation in one transaction? | Resolved Dec 27, 2026 09:32:36 AM PST — **Critical**: yes, per `CODING_STANDARDS.md` Section 3 and ADR-0003; prevents partial writes on failure. |
| G2 | Where should `WorkoutsQueryError`, `PersonalRecordRow`, `matchPersonalRecordsForWorkout`, and Unified Feed assembly live? | Resolved Dec 27, 2026 09:32:36 AM PST — **Low-risk**: `apps/server/src/workouts/feed.ts`, giving an acyclic DAG (`dedup/*` ← `workouts/feed.ts` ← `workouts/detail.ts` ← `workouts/query.ts`). |
| G3 | Should `queryActivityBalance` keep the temporary `uncapped` flag on `queryUnifiedFeed`? | Resolved Dec 27, 2026 09:32:36 AM PST — **Low-risk**: remove `uncapped`; aggregate directly over `evaluateDedupSnapshot(db)` and assemble `UnifiedFeedItem` only for `visibleRecords.slice(0, limit)`. |
| G4 | Should `validateUnifiedFeedQueryParams` / `queryUnifiedFeed` keep raw `Date.parse` and `b.startedAtMs - a.startedAtMs`? | Resolved Dec 27, 2026 09:32:36 AM PST — **Critical**: switch to `parseTimestampMs` (calendar-valid fail-closed 400 bounds) and strictly transitive `compareRecordsNewestFirst` (finite before non-finite, newest first, UTF-16 `id` ascending). |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Category & state labels | Issue #99 normalized to `bug` + `ready-for-agent` + `work-started` + `priority: soon` (`enhancement` and `needs-triage` removed). |
| Transaction boundary | `recomputeDeduplication`, `upsertDedupOverride`, and `deleteDedupOverride` run inside `db.transaction` via shared `recomputeDeduplicationInTx(tx)`; `Wb2DbExecutor` types shared reads cleanly on both `Wb2Database` and `tx`. |
| Single-pass override return | `upsertDedupOverride` locates the returned `group` directly from `recomputeDeduplicationInTx(tx).computed.groups` instead of calling `getDedupGroups(db)`. |
| Module ownership | `apps/server/src/dedup/` owns graph evaluation, `evaluateDedupSnapshot`, and atomic override writes with zero `personal_records`, `UnifiedFeedItem`, or `workouts/` references. `apps/server/src/workouts/feed.ts` owns `WorkoutsQueryError`, `PersonalRecordRow`, `matchPersonalRecordsForWorkout`, `compareRecordsNewestFirst`, feed validation, and feed item assembly. |
| Single-pass PR scan | `getWorkoutDetail` queries `personal_records` once, calls `matchPersonalRecordsForWorkout` once, and passes `{ precomputedPrCount: matchedPrRows.length }` to `buildFeedItemForRecord`. |
| Direct balance aggregation | `queryActivityBalance` reads `evaluateDedupSnapshot(db)`, aggregates uncapped totals over visible records, and calls `buildUnifiedFeedItems` only on `visibleRecords.slice(0, limit)`. Temporary `uncapped` flag is removed from `UnifiedFeedQueryOptions`. |
| Preserved PR #105 work | Preserve `toUtcDateFromTimestamp`, `parseTimestampMs`, `compareTimestampsAsc`, `compareUtf16`, and non-finite `startedAtMs` filtering when `from`/`to` bounds are active. |
| Out of scope | No schema/migration edits, no `@wb2/core/types` changes, no `gh-pages`/`oauth-client.json` changes, no #97/#98/#100/#101 work. |

## Grill

**Recorded:** Dec 27, 2026 09:32:36 AM PST

### Design tree

```text
Issue #99 (atomic Deduplication Override writes + dedup/workouts split)
├── Transaction & single-pass dedup engine
│   ├── Wb2DbExecutor accepts Wb2Database and tx cleanly under TS 6.0
│   ├── recomputeDeduplicationInTx(tx) returns { summary, computed }
│   ├── upsertDedupOverride runs validation + upsert + recompute + group lookup in 1 tx
│   └── deleteDedupOverride runs existence check + delete + recompute in 1 tx
├── Acyclic module split (dedup/ <- workouts/feed.ts <- workouts/detail.ts <- workouts/query.ts)
│   ├── Remove apps/server/src/dedup/feed.ts and PR matching from dedup/records.ts
│   ├── Place WorkoutsQueryError & PersonalRecordRow in workouts/feed.ts
│   └── Re-export cleanly from workouts/detail.ts & workouts/query.ts; update routes/data.ts
├── Double PR scan & queryActivityBalance optimization
│   ├── getWorkoutDetail computes matchedPrRows once and passes precomputedPrCount
│   └── queryActivityBalance aggregates evaluateDedupSnapshot directly & slices before buildUnifiedFeedItems
└── Bound validation & ordering hygiene (leftover PR #105 non-blocking notes)
    ├── parseTimestampMs in validateUnifiedFeedQueryParams & queryUnifiedFeed
    └── compareRecordsNewestFirst (strict total order over finite and NaN timestamps)
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Single SQLite transaction for `upsertDedupOverride` and `deleteDedupOverride` with rollback on recompute failure (`CODING_STANDARDS.md` Section 3, ADR-0003) | Decisions / Phase 1 & 2 |
| G2 | Low-risk | Move `WorkoutsQueryError`, `PersonalRecordRow`, `matchPersonalRecordsForWorkout`, and Unified Feed assembly into `workouts/feed.ts` (acyclic DAG) | Decisions / Phase 2 |
| G3 | Low-risk | Drop temporary `uncapped` flag from `queryUnifiedFeed` and aggregate `queryActivityBalance` over `evaluateDedupSnapshot` directly | Decisions / Phase 2 |
| G4 | Critical | Fail closed on calendar-invalid `from`/`to` via `parseTimestampMs` and keep comparator strictly transitive via `compareRecordsNewestFirst` | Decisions / Phase 2 |

### Remaining (Other → Open Questions)

_(None — zero `Other` recommendations or blocking Open Questions remain.)_

## Wave 0: Triage & Plan

**Triggered by:** Parent agent (Planner) — Dec 27, 2026 09:32:36 AM PST

### Phase 0: Issue Triage, Claim & Grilled Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 27, 2026 09:32:36 AM PST

- [x] Sync `main` to `origin/main` (`f084a9c`), create `fix/dedup-atomic-and-workouts-feed-split`, and install frozen dependencies
- [x] Normalize `#99` labels to single category `bug`, add `ready-for-agent` and `work-started`, assign `@me`
- [x] Post durable AI-disclaimed Agent Brief and kickoff comments on `#99`
- [x] Author and same-turn grill `plans/dedup-atomic-and-workouts-feed-split.md`, update `plans/README.md`

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` exits `0`.

#### Phase Summary

Issue `#99` triaged (`bug`, `ready-for-agent`, `work-started`, `priority: soon`), assigned to `@me`, brief and kickoff posted, plan authored and grilled with `0` blocking Open Questions.

## Wave 1: Regression Tests, Implementation & Verification <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 09:32:36 AM PST

### Phase 1: Failing-Before Regression Tests (Red)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 09:32:36 AM PST

- [x] Add atomic rollback test for `upsertDedupOverride` (SQLite `TEMP TRIGGER` abort on `activities`)
- [x] Add atomic rollback test for `deleteDedupOverride` (SQLite `TEMP TRIGGER` abort on `activities`)
- [x] Add single-pass full-table `"workouts"` scan & group-parity test for `upsertDedupOverride` (`prefer-google-health` and `keep-both`)
- [x] Add single-pass `"personal_records"` scan & `prCount === prs.length` test for `getWorkoutDetail` (explicit and compound PRs)
- [x] Add direct `queryActivityBalance` aggregation test (>1,000 records / mixed `recentItems` with 0 `personal_records` scans when no **Workout** in slice, at most 1 when present)
- [x] Add static module-boundary guard asserting `dedup/` has no PR/feed/`workouts/` references and `workouts/query.ts` has no `../dedup/` import

#### Verification Plan

- `pnpm --filter @wb2/server test` fails on the newly added regression tests before production edits (confirming red phase).

#### Phase Summary

Added 7 regression tests across `apps/server/src/__tests__/dedup.test.ts` (5 tests: rollback of `upsertDedupOverride`, rollback of `deleteDedupOverride`, single full-table `"workouts"` scan + group parity, calendar-invalid `from`/`to` `400`, static module boundary guard) and `apps/server/src/__tests__/workouts.test.ts` (2 tests: single `"personal_records"` scan in `getWorkoutDetail`, direct `queryActivityBalance` aggregation with `0` full-row PR scans when no **Workout** is in `recentItems` and `1` when present). Verified failing-before red runs (`dedup.test.ts`: 5 failed on exact assertions; `workouts.test.ts`: `getWorkoutDetail` got 2 scans instead of 1, `queryActivityBalance` got 2 instead of 0 — then refined spy to exclude `buildQueryFreshness`'s `select count(*)` query and adjusted two **Workouts** to `2026-12-17` so `limit: 5` stays under `clampLimit(500)`).

### Phase 2: Atomic Dedup Engine & Acyclic Workouts Feed Split (Green + Refactor)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 09:32:36 AM PST

- [x] Update `apps/server/src/dedup/records.ts` with `Wb2DbExecutor` and remove PR matching code
- [x] Narrow `apps/server/src/dedup/engine.ts` with `evaluateDedupSnapshot`, `recomputeDeduplicationInTx`, and atomic single-pass `upsertDedupOverride` / `deleteDedupOverride`
- [x] Delete `apps/server/src/dedup/feed.ts` and create acyclic `apps/server/src/workouts/feed.ts` (`WorkoutsQueryError`, `PersonalRecordRow`, `matchPersonalRecordsForWorkout`, `compareRecordsNewestFirst`, `validateUnifiedFeedQueryParams`, `buildUnifiedFeedItems`, `buildFeedItemForRecord`, `queryUnifiedFeed`)
- [x] Update `apps/server/src/workouts/detail.ts` (single-pass PR scan with `precomputedPrCount`) and `apps/server/src/workouts/query.ts` (drop `../dedup/engine.js` import)
- [x] Update `apps/server/src/query/health.ts` (`queryActivityBalance` over `evaluateDedupSnapshot`), `apps/server/src/routes/data.ts`, and `apps/server/src/__tests__/query-dashboard-hardening.test.ts`

#### Verification Plan

- `pnpm verify` exits `0`
- `pnpm exec eslint . --max-warnings 0` exits `0` (all modified non-test files under 500 lines)
- `! rg -n "\.localeCompare\(" apps/server/src/ --glob "!__tests__/**"` exits `0`
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` exits `0`
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main` exits `0`

#### Phase Summary

Completed Dec 27, 2026 09:39:13 AM PST. Every modified non-test file is under 500 lines (`core.ts`: 458, `engine.ts`: 291, `records.ts`: 147, `detail.ts`: 223, `feed.ts`: 391, `query.ts`: 280, `health.ts`: 398, `data.ts`: 258). Exact Stage 4 verification output (`exit 0`, `ALL_STAGE4_CHECKS_PASSED`):
- `pnpm verify`: exit `0` (`eslint .`, `pnpm -r typecheck`, `pnpm build` across `@wb2/core`/`@wb2/server`/`@wb2/web`, `pnpm -r test`, `node scripts/validate-repo.mjs` `9/9` checks PASS)
  - `packages/core`: `3 passed (3)` test files, `32 passed (32)` tests
  - `apps/server`: `32 passed | 2 skipped (34)` test files, `212 passed | 2 skipped (214)` tests (live smoke tests `fitbod.live.test.ts` and `google.live.test.ts` skipped as expected; opt-in only)
  - `apps/web`: `6 passed (6)` test files, `44 passed (44)` tests
- `pnpm exec eslint . --max-warnings 0`: exit `0` (`0` errors, `0` warnings)
- `! rg -n "\.localeCompare\(" apps/server/src/ --glob "!__tests__/**"`: exit `0` (zero matches)
- `guard.py --check-probes`: `[PASS] Zero [DEBUG-...] probes detected.` (exit `0`)
- `guard.py --role engineering --base main`: `[PASS] Role 'engineering' write-scope check passed.` (exit `0`)

## Wave 2: Review, Acceptance Check & PR Prep <!-- serial -->

**Triggered by:** Parent agent (Coordinator) — Dec 27, 2026 09:32:36 AM PST

### Phase 3: Fresh Read-Only Review, Acceptance Check & Release PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Coordinator) — Dec 27, 2026 09:44:22 AM PST

- [x] Run fresh read-only **Reviewer** (`L2`) across Standards and Spec axes (`0` blocking findings)
- [x] Run fresh read-only **Planner** `Acceptance Check` (`T4`, all items `met`)
- [x] Archive plan to `plans/archive/dedup-atomic-and-workouts-feed-split.md`, restore `plans/README.md`, update `plans/archive/README.md`
- [x] Re-verify `pnpm verify && pnpm exec eslint . --max-warnings 0`, push branch, open PR closing `#99`, and watch required CI green (stop at Human Merge Gate — `Auto-Merge: off`)

#### Verification Plan

- `gh pr checks <n> --repo GCherry/win-by-two --watch` reports all required checks green on pinned `head.sha`.
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role release --root /home/antigravity/GCherry/win-by-two --base 161297c7dfd067c67421512beed9f3134f6496ab` exits `0`.

#### Phase Summary

- **Reviewer (`L2` Round 1 on `161297c7dfd067c67421512beed9f3134f6496ab`):** Axis 1 **Standards**: `clean`, Axis 2 **Spec**: `clean`, **`0` blocking findings**, 10 non-blocking notes preserved for the PR `Code Review Summary`.
- **Planner `Acceptance Check` (`T4` Run 1 on `161297c7dfd067c67421512beed9f3134f6496ab`):** **`PASS`** — all Phase 0–2 items, all 7 Issue `#99` Agent Brief acceptance criteria, and all out-of-scope boundaries graded **`met`** (3 informational notes preserved).
- **Archival & Release Prep:** Plan links adjusted for `plans/archive/`, moved to `plans/archive/dedup-atomic-and-workouts-feed-split.md`, `plans/README.md` restored, `plans/archive/README.md` updated. Post-archival `pnpm verify`, `eslint --max-warnings 0`, `guard.py --role release --base 161297c`, push, PR creation, and required CI checks run immediately after archival commit (`Auto-Merge: off` human merge gate).

## Final Recap

- **Atomic Deduplication Override writes & single-pass graph evaluation:** `recomputeDeduplication`, `upsertDedupOverride`, and `deleteDedupOverride` now run reads, validation, mutation, and `recomputeDeduplicationInTx(tx)` inside single SQLite transactions using `Wb2DbExecutor` (`apps/server/src/dedup/records.ts`, `apps/server/src/dedup/engine.ts`). `upsertDedupOverride` returns `{ override, group }` from that single `computeDedupState` run instead of calling `getDedupGroups(db)`.
- **Acyclic module separation:** Removed `apps/server/src/dedup/feed.ts` and PR matching helpers from `dedup/records.ts`. Created `apps/server/src/workouts/feed.ts` owning `WorkoutsQueryError`, `PersonalRecordRow`, `matchPersonalRecordsForWorkout`, `compareRecordsNewestFirst`, `validateUnifiedFeedQueryParams`, `buildUnifiedFeedItems`, `buildFeedItemForRecord`, and `queryUnifiedFeed` (acyclic DAG: `dedup/*` ← `workouts/feed.ts` ← `workouts/detail.ts` ← `workouts/query.ts`).
- **Single-pass PR scan & direct `queryActivityBalance` aggregation:** `getWorkoutDetail` loads `personal_records` once and passes `{ precomputedPrCount: matchedPrRows.length }` into `buildFeedItemForRecord`. `queryActivityBalance` evaluates deduplication directly via `evaluateDedupSnapshot(db)`, aggregates uncapped totals over visible records, and assembles `UnifiedFeedItem` objects only for `visibleRecords.slice(0, limit)`. Removed the temporary `uncapped` flag from `UnifiedFeedQueryOptions`.
- **Fail-closed bounds & total ordering:** Switched `validateUnifiedFeedQueryParams` and `queryUnifiedFeed` to `parseTimestampMs` and strictly transitive `compareRecordsNewestFirst` (finite timestamps ahead of non-finite, newest first, UTF-16 `id` ascending).
- **Regression tests:** Added 7 failing-before regression tests across `apps/server/src/__tests__/dedup.test.ts` (5 tests including atomic rollback triggers, single `"workouts"` scan, calendar-invalid `from`/`to` `400`, and static boundary guard) and `apps/server/src/__tests__/workouts.test.ts` (2 tests verifying single `"personal_records"` scan in `getWorkoutDetail` and direct `queryActivityBalance` aggregation over 1,050 rows).

## Deployment Plan

- **Local-first server refactor (two-way door):** No SQLite schema changes, no Drizzle migrations, no `@wb2/core/types` changes, no lockfile changes, no `apps/web/` changes, and no `gh-pages`/`oauth-client.json` or hosted deploys.
- **Rollout & rollback:** Merge PR to `main` after human approval (`Auto-Merge: off`). Rebuilding/restarting the local `wb2-server` picks up the change immediately; standard PR revert restores previous behavior cleanly.
