---
status: accepted
---

# Keep source records lossless and resolve duplicates with constrained Union-Find and persistent overrides

Synced Fitbod **Workouts** (`workouts`) and Google Health **Activities** (`activities`) are never deleted or overwritten during deduplication. Original rows and `raw_json` payloads remain intact, and soft-dedup state is projected onto `dedup_group_id` and `is_duplicate` columns inside a single SQLite transaction across the full cached dataset, before any range, source, or limit filters apply. This captures the engine shipped in PR `#45` (`2823185`, Issue `#16`) and hardened in PR `#81` (`0e2dc0b`, Issue `#70`).

Automatic match windows are defined in `packages/core/src/domain/index.ts` and evaluated in [`apps/server/src/dedup/engine.ts`](../../apps/server/src/dedup/engine.ts). A cross-source overlap matches a Fitbod **Workout** and a Google Health **Activity** when start times differ by at most 15 minutes (`DEDUP_CROSS_SOURCE_START_WINDOW_MS`) and both durations are finite, non-negative, and within 20% of the longer duration (`DEDUP_CROSS_SOURCE_DURATION_TOLERANCE`). In-source cardio matches two zero-volume Fitbod **Workouts** (`totalVolumeKg === 0`) starting within 5 minutes (`DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS`).

Persistent **Deduplication Overrides** (`dedup_overrides`, keyed by canonical pair hash `buildDedupOverrideId`) support `keep-both`, `prefer-primary`, `prefer-fitbod`, and `prefer-google-health`. Overrides canonicalize by `updatedAt` descending and then UTF-16 `id` ascending. Candidate edges sort in a strict total order (explicit `prefer-*` overrides first by `updatedAt` descending, then `startDiffMs` ascending, then `cross-source-overlap` before `in-source-cardio`, then sorted UTF-16 endpoint record IDs `aId` and `bId`) before constrained Union-Find merges components. Before each merge, `canMergeComponents` rejects any union that would place a `keep-both` pair in the same component, enforcing must-not-link semantics transitively across chains of any length and keeping output invariant to SQLite row order.

Within each connected component, `compareDefaultPrimary` selects the default primary record by preferring a Fitbod **Workout** over a Google Health **Activity** unless the Fitbod **Workout** has zero lifting volume and zero sets (`totalVolumeKg === 0 && setsCount === 0`), in which case the Google Health **Activity** wins default primary status so Health Connect cardio aggregates (calories, distance, heart rate) remain visible without requiring manual overrides. Explicit **Deduplication Overrides** (`prefer-fitbod`, `prefer-google-health`, `prefer-primary`, `keep-both`) continue to take absolute precedence, and non-zero-volume strength **Workouts** continue to beat overlapping **Activities**. Remaining ties break by longer finite duration, more sets, more muscle groups, larger `raw_json`, and locale-independent UTF-16 `id` order.

## Considered options

- **Destructive merging during sync.** Rejected because dropping a row loses Fitbod set detail or Google Health calories, prevents undo, and breaks re-sync idempotency.
- **Unconstrained Union-Find skipping only direct `keep-both` edges.** Rejected because a chain `A - C - B` bypassed a `keep-both(A, B)` override and made grouping depend on database row order (fixed in PR `#81`).

## Consequences

- Recomputing dedup state runs over all cached **Workouts** and **Activities** inside a single transaction so partial views never disagree on primary selection or `keep-both` boundaries.
- Read paths must explicitly filter `is_duplicate = false` when computing totals, rankings, or calendar attendance.

See [dedup-keep-both-and-edge-guards.md](../../plans/archive/dedup-keep-both-and-edge-guards.md) and [CODING_STANDARDS.md](../../CODING_STANDARDS.md).
