# Reports Hub, Sync Gate, Local `wb2 mcp` Parity, and SQLite Diagnostic Logs (#135–#140)

**Origin:** Jan 01, 2027 — User request via `/coordinator` to design a dedicated home for repeatable, historically stored **Reports** across the Web App and Antigravity/CLI (`wb2 mcp`), prototype the UX, and sequence vertical-slice GitHub issues ([#135](https://github.com/GCherry/win-by-two/issues/135), [#136](https://github.com/GCherry/win-by-two/issues/136), [#137](https://github.com/GCherry/win-by-two/issues/137), [#138](https://github.com/GCherry/win-by-two/issues/138), [#139](https://github.com/GCherry/win-by-two/issues/139), [#140](https://github.com/GCherry/win-by-two/issues/140)).

Deliver a local SQLite **Diagnostic Log** (`#135`), a top-level **Reports** section with bounded 30-run retention, pinning, and a 48-hour / current-day Sync Freshness Gate (`#136`), three zero-cost deterministic **Reports** (`#137` Top 3 Neglected Muscles 7D, `#138` Cardio 7D & WTD with Bike vs. On-Foot split and WTD/14D trend deltas, `#139` Exercise Progression & PR Deltas across `7D | 14D | 30D | 60D`), and **Tomorrow's Workout Brief** with daily auto-run on open plus a local stdio `wb2 mcp` server (`#140`).

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its [`AGENTS.md`](../AGENTS.md), [`CODING_STANDARDS.md`](../CODING_STANDARDS.md), [`DESIGN.md`](../DESIGN.md), and [`docs/agents/project-profile.md`](../docs/agents/project-profile.md) before building or testing.

**Branch:** One feature branch per vertical-slice issue off `main` (use `.worktrees/<branch>` whenever parallel work is active; keep this plan in `plans/` across intermediate PRs `#135`–`#139` and archive to `plans/archive/` in the final PR closing `#140`):
- Wave 1 (`#135`): `feature/issue-135-diagnostic-logs`
- Wave 2 (`#136`): `feature/issue-136-reports-core-shell`
- Wave 3A (`#137`): `feature/issue-137-neglected-muscles-report`
- Wave 3B (`#138`): `feature/issue-138-cardio-wtd-report`
- Wave 3C (`#139`): `feature/issue-139-exercise-progression-report`
- Wave 4 (`#140`): `feature/issue-140-tomorrow-workout-wb2-mcp`

**Domain docs:** [`GLOSSARY.md`](../GLOSSARY.md) (`Workout`, `Activity`, `Health Metric`, `Personal Baseline Range`, `Conversation`, `Report`, `Sync Source`, `Enrichment Sidecar`, `Backup Snapshot`, `Diagnostic Log`), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0003-lossless-dedup-and-override-precedence.md`](../docs/adr/0003-lossless-dedup-and-override-precedence.md), [`docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`](../docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md), [`docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md`](../docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md), [`docs/adr/0007-peloton-enrichment-sidecar.md`](../docs/adr/0007-peloton-enrichment-sidecar.md), [`docs/adr/0008-reports-hub-sync-gate-and-mcp-parity.md`](../docs/adr/0008-reports-hub-sync-gate-and-mcp-parity.md).

**Related skills:** `tdd`, `code-review`, `wb2-react`, `ask-wb2`, `real-work`, `coordinator`.

## Open Questions

_(None — all decidable scope was locked across two grilling rounds and interactive HTML prototype review.)_

### Resolved

| # | Question | Resolution |
|---|---|---|
| 1 | Where should repeatable reports live, and how should CLI/IDE runs stay compatible with the Web App? | Resolved Jan 01, 2027 06:07:41 PM PST (user confirmed Q1–Q2, Q7) — Add a dedicated `Reports` top-level rail section backed by SQLite, and enforce one shared `@wb2/core` schema across Web API, `pnpm wb2 report`, and a local stdio `pnpm wb2 mcp` server (`@modelcontextprotocol/sdk`). |
| 2 | What sync freshness threshold gates report execution? | Resolved Jan 01, 2027 06:07:41 PM PST (user confirmed Q3) — Hard floor of `<= 48 hours` (if `> 2 days`, disconnected, or needs-reconnect, block and emit a `> [!IMPORTANT]` checklist for OAuth re-auth, `pnpm wb2 sync`, and Fitbod/WB2 MCP process restart); recommend current-day sync and prompt/stamp `within-48h-not-today` if last synced yesterday. |
| 3 | How should SQLite growth and critical operational errors be managed? | Resolved Jan 01, 2027 06:07:41 PM PST (user confirmed Q4–Q5, Q8) — Keep up to `30` unpinned runs per report by default with Pin/Keep protection and one-click Delete, and add a secret-redacted `diagnostic_logs` SQLite table (`#135`, default `500` rows) for sync, OAuth, MCP, and daily auto-run errors. |
| 4 | How should Cardio, Neglected Muscles, and Exercise Progression reports handle modalities, counts, and windows? | Resolved Jan 01, 2027 07:12:34 PM PST (user confirmed Q9–Q13 + prototype review) — Cardio (`#138`): separate Weekly Bike and Weekly On-Foot targets, split Bike vs. On-Foot (`Direct Run/Walk` vs. `Court/Sport` like basketball), and compare both WTD-vs-Previous-WTD (same weekday cutoff) and Last-7D-vs-Days-8–14; Neglected Muscles (`#137`): spotlight Top 3 neglected muscles (including `0`-set roster groups) while keeping the Dashboard card's single-muscle count unchanged and deep-linking to the report; Exercise Progression (`#139`): support `7D | 14D | 30D | 60D`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Vertical-slice issue sequence | Deliver as 6 tracer-bullet GitHub issues (`#135` → `#136` → `#137`, `#138`, `#139` → `#140`), each landing green with `pnpm verify` in its own PR. |
| Drizzle migration serialization | Serialize schema-migrating slices (`#135` `diagnostic_logs` → `#136` `report_configs` + `report_runs` → `#138` `app_settings` weekly bike/on-foot target columns) or rebase cleanly on `drizzle/meta/_journal.json` before PR merge (`CODING_STANDARDS.md` §3). |
| `wb2 restore` snapshot compatibility | Update `apps/server/src/backup/restore.ts` optional/post-baseline table counting (matching `peloton_workouts` precedent) whenever new tables (`diagnostic_logs`, `report_configs`, `report_runs`) are added so pre-migration **Backup Snapshots** validate and upgrade cleanly via `createDb` ([ADR-0006](../docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md)). |
| Write-time secret redaction in `diagnostic_logs` | Reuse and extend centralized secret redaction (`redactSecrets`, stripping tokens, `Authorization` headers, API keys, and credential JSON fields) before inserting into `diagnostic_logs` (`CODING_STANDARDS.md` §2) so scrubbed **Backup Snapshots** retain operational error logs safely. |
| Shared Expo-portable `@wb2/core` report contracts | Place all `Report` DTOs, modality enums, and pure payload validators in `packages/core/src/` (zero Node/DOM imports per [`docs/architecture/react-expo-portable.md`](../docs/architecture/react-expo-portable.md)), consumed identically by Hono routes, `wb2 report`, `wb2 mcp`, and `apps/web`. |
| Bounded SQLite reads (`CODING_STANDARDS.md` §3) | All report queries (`neglected-muscles` last-trained lookup, `cardio-wtd` 14D/2-week WTD window, `exercise-progression` 60D + trailing 5 sessions) must use parameterized SQL `WHERE` filters on `CachedFitnessReader` with injected `now?: () => Date` and UTF-16 tie-breaking (`compareUtf16`) — zero unbounded `.all()` table scans. |
| Cardio modality & comparison math (`#138`) | Classify deduplicated cardio **Activities** + Peloton **Enrichment Sidecar** sessions into `bike`, `on-foot-run-walk`, `on-foot-sport`, and `other-cardio`; store `target_weekly_bike_distance_m` and `target_weekly_on_foot_distance_m` in canonical SI meters (`<= 0` normalized to `null`); compare Monday→Today WTD against Prior Monday→same weekday offset last week, and `today - 6..today` against `today - 13..today - 7`. |
| Zero synthetic recovery scores (`ADR-0004`) | `Tomorrow's Workout Brief` (`#140`) grounds recovery reasoning strictly in raw sleep duration/efficiency, HRV, and RHR compared against **Personal Baseline Ranges** — never inventing composite readiness or sleep scores. |

## Grill

**Recorded:** Jan 01, 2027 07:19:00 PM PST

### Design tree

- **Information architecture & persistence** → Top-level `Reports` nav destination + SQLite `report_configs` / `report_runs` (`30` unpinned cap + `pinned` protection) vs. `conversations` reuse or flat `.md` files → dedicated tables + ADR-0008.
- **Cross-surface Web / CLI / IDE parity** → Freeform CLI text vs. shared `@wb2/core` validator + local stdio `pnpm wb2 mcp` (`@modelcontextprotocol/sdk` already in `@wb2/server`) → shared validator + `wb2 mcp`.
- **Sync Freshness Gate** → `> 48h` / `disconnected` / `needs-reconnect` hard block (`> [!IMPORTANT]` OAuth + `pnpm wb2 sync` + MCP restart checklist) vs. `< 48h` not-today warning (`within-48h-not-today` stamp) vs. current-day green.
- **Operational observability** → `diagnostic_logs` SQLite table (`500`-row cap, write-time secret redaction, Settings viewer + `pnpm wb2 logs`).
- **Per-report domain rules**:
  - `neglected-muscles` (`#137`): 7D **Workouts** unioned with tracked Fitbod roster (`0`-set surfacing), Top 3 spotlight + days-since-hit + go-to exercises, unchanged 1-muscle Dashboard card count deep-linking to report.
  - `cardio-wtd` (`#138`): `bike` vs. `on-foot-run-walk` vs. `on-foot-sport` (basketball) vs. `other-cardio`, separate SI weekly Bike & On-Foot targets, WTD-vs-Prior-WTD (same weekday offset) + 7D-vs-Days-8–14 deltas, 5-zone HR aggregation.
  - `exercise-progression` (`#139`): `7D | 14D | 30D | 60D` windows, weighted/1RM vs. bodyweight/reps vs. timed/distance `%` deltas, 5-session trend, PR callouts.
  - `tomorrow-workout` (`#140`): Standing notes + tomorrow note, fixed 3-section payload, ADR-0004 raw baseline compliance, once-per-day startup auto-run.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Preserve `wb2 restore` compatibility for pre-migration **Backup Snapshots** ([ADR-0006](../docs/adr/0006-scrubbed-sqlite-backup-snapshots-and-offline-restore.md)) by treating `diagnostic_logs`, `report_configs`, and `report_runs` as forward-migrated tables in `apps/server/src/backup/restore.ts` (matching `peloton_workouts`) rather than rejecting older valid snapshots before `createDb` runs migrations. | Decisions / Phases 1 & 2 |
| G2 | Critical | Enforce write-time secret redaction (`CODING_STANDARDS.md` §2) on every `diagnostic_logs` field (`summary`, `verbose_explanation`, `context_json`) so **Backup Snapshots** remain credential-free without wiping operational logs during backup scrubbing. | Decisions / Phase 1 |
| G3 | Critical | Route all mutating HTTP endpoints (`/api/diagnostics/logs`, `/api/reports/*`) through `apps/server/src/app.ts` same-origin CSRF + `Content-Type: application/json` guards and `readOptionalJsonObject`, failing closed with HTTP `400` on malformed inputs (`CODING_STANDARDS.md` §§2, 4). | Phases 1, 2, 6 |
| G4 | Critical | Prohibit unbounded SQLite `.all()` scans in report builders (`CODING_STANDARDS.md` §3): resolve `daysSinceLastTrained` (`#137`) and trailing 5 exercise sessions (`#139`) via parameterized `WHERE`-bounded `CachedFitnessReader` queries with injected `now` and `compareUtf16` tie-breaking. | Decisions / Phases 3, 4, 5 |
| G5 | Critical | Normalize `target_weekly_bike_distance_m` and `target_weekly_on_foot_distance_m` `<= 0` to `null` (`normalizePositiveTarget`), guard `0` prior-period baselines in WTD/14D `%` delta math against `NaN`/`Infinity`, and convert `mi`/`km` strictly at the `@wb2/core/format` seam (`CODING_STANDARDS.md` §4). | Decisions / Phase 4 |
| G6 | Low-risk | Keep `@wb2/core` report schemas, modality classifiers, and validators 100% pure ES2022 TypeScript without Node or DOM imports (`docs/architecture/react-expo-portable.md`) and verify `DESIGN.md` / `tokens.css` parity via `pnpm validate:repo`. | Decisions / Phases 2–6 |
| G7 | Low-risk | Latch startup `auto_run_daily` execution once per settled health/sync lifecycle (`CODING_STANDARDS.md` §5) and serialize cross-process `last_auto_run_date` updates inside a SQLite transaction so React re-renders or concurrent tabs never double-fire daily report runs. | Phase 6 |

### Remaining (Other → Open Questions)

_(None — all product and UX decisions resolved by user in Rounds 1–2 and prototype sign-off.)_

## Parallel Execution

| Wave | Phases | Parallel? | Agent count | Gate |
|------|--------|-----------|-------------|------|
| **0** | 0 | No | 1 | User approves Wave 0 plan & ticket sequence |
| **1** | 1 (`#135`) | No | 1 | After Wave 0 (`diagnostic_logs` foundation) |
| **2** | 2 (`#136`) | No | 1 | After Wave 1 (`report_configs` + `report_runs` + Sync Gate + UI shell) |
| **3** | 3A (`#137`), 3B (`#138`), 3C (`#139`) | **Yes** (isolated `.worktrees/`) | Up to 3 | After Wave 2 (`#136` merged to `main`; note only 3B adds `app_settings` columns) |
| **4** | 4 (`#140`) | No | 1 | After Wave 2 + Phases 3A (`#137`) & 3B (`#138`) merge |

## Wave 0: Discovery, Interactive Prototype, Domain Docs & Issue Graph <!-- serial -->

**Triggered by:** User — Jan 01, 2027 05:54:02 PM PST

### Phase 0: Grill, Prototype, Domain Docs & Tracer-Bullet Tickets

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 07:12:34 PM PST

- [x] Complete Round 1 & Round 2 `grill-with-docs` discovery and build interactive HTML prototype (`wb2_reports_prototype.html`) including Cardio WTD-vs-Prior-WTD and 7D-vs-Days-8–14 comparisons plus separate Weekly Bike & On-Foot targets.
- [x] Publish tracer-bullet GitHub issues [#135](https://github.com/GCherry/win-by-two/issues/135)–[#140](https://github.com/GCherry/win-by-two/issues/140) on `GCherry/win-by-two` with `ready-for-agent` labels and explicit `#<n>` blocking edges.
- [x] Update [`GLOSSARY.md`](../GLOSSARY.md) (`Report`, `Diagnostic Log`) and record [`docs/adr/0008-reports-hub-sync-gate-and-mcp-parity.md`](../docs/adr/0008-reports-hub-sync-gate-and-mcp-parity.md).
- [x] Author `plans/reports-hub-and-diagnostics.md`, register in [`plans/README.md`](README.md), and run same-turn post-write `## Grill` (`G1`–`G7`).

#### Verification Plan

- `node scripts/validate-repo.mjs` exits `0` (plan indexes, relative Markdown links, `GLOSSARY.md` `_Avoid_` scan, `DESIGN.md` parity, debug probe scan).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two/.worktrees/docs-reports-hub-plan --role planner` exits `0`.
- `gh issue list --repo GCherry/win-by-two --state open` confirms `#135`–`#140` exist with `ready-for-agent` and valid blocking edges.

#### Phase Summary

Completed two-round `grill-with-docs` interview and interactive prototype review (adding separate Weekly Bike and Weekly On-Foot targets plus WTD-vs-Prior-WTD and 7D-vs-Days-8–14 cardio comparisons). Published vertical-slice issues `#135`–`#140` on `GCherry/win-by-two`, added `Report` and `Diagnostic Log` to `GLOSSARY.md`, authored `docs/adr/0008-reports-hub-sync-gate-and-mcp-parity.md`, and validated repo hygiene (`validate-repo.mjs` + `guard.py --role planner`). Halting at Wave 0 for user approval before starting Wave 1 (`#135`).

## Wave 1: SQLite Diagnostic & Error Log Foundation (#135) <!-- serial -->

**Triggered by:** User — Jan 01, 2027 07:19:00 PM PST

### Phase 1: `diagnostic_logs` Schema, Redacted Logger, Settings Viewer & `wb2 logs` (#135)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 07:19:00 PM PST

- [ ] Claim `#135` per [`docs/agents/issue-tracker.md`](../docs/agents/issue-tracker.md) (`@me`, `work-started`, kickoff comment).
- [ ] Add `DiagnosticLogEntry`, `DiagnosticSeverity`, and `DiagnosticSubsystem` types/validators in `@wb2/core` and TanStack Query hooks (`diagnosticLogsQueryOptions`, `clearDiagnosticLogsMutationOptions`).
- [ ] Add forward-only Drizzle migration for `diagnostic_logs` (`apps/server/src/db/schema.ts`), write-time secret redaction, atomic `500`-row retention pruning, and `apps/server/src/backup/restore.ts` pre-migration snapshot compatibility (`G1`, `G2`).
- [ ] Wire classified OAuth `401`/`invalid_grant`, Fitbod MCP, Google Health, Peloton sync, and backup errors into `recordDiagnosticLog`, add `GET`/`DELETE /api/diagnostics/logs` (`G3`), build **Settings → Diagnostics & Error Log** panel, and add `pnpm wb2 logs`.

#### Verification Plan

- `pnpm verify` exits `0`.
- Adjustable retention cap (`DEFAULT_DIAGNOSTIC_LOG_RETENTION = 500`, bounded `1..5000` in store helper) tested at lower/upper bounds and secret-redaction edge cases (Bearer tokens, refresh tokens, API keys).

#### Phase Summary

_(write when phase completes)_

## Wave 2: Reports SQLite Store, 48h Sync Gate & Hub Shell (#136) <!-- serial -->

**Triggered by:** User — Jan 01, 2027 07:19:00 PM PST

### Phase 2: `report_configs` + `report_runs`, Sync Gate & `Reports` Navigation (#136)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 07:19:00 PM PST

- [ ] Claim `#136` per [`docs/agents/issue-tracker.md`](../docs/agents/issue-tracker.md).
- [ ] Add `@wb2/core` report contracts, strict payload validator registry, `NavDestination = ... | 'reports'`, `Wb2Client` endpoints, and TanStack Query hooks/optimistic mutations (`onMutate` rollback per `CODING_STANDARDS.md` §5).
- [ ] Add forward-only Drizzle migration for `report_configs` and `report_runs`, transactional unpinned pruning (`retention_cap` default `30`, bounded `1..200`, `pinned = true` exempt), `wb2 restore` compatibility (`G1`), and two-tier Sync Freshness Gate (`<= 48h` hard floor + `> [!IMPORTANT]` recovery runbook + current-day warning / `within-48h-not-today` stamp).
- [ ] Add `Reports` rail destination in `AppShell.tsx`, master-detail Reports Hub UI (`DESIGN.md` tokens across palettes/themes), and `pnpm wb2 report list|show|pin|delete`.

#### Verification Plan

- `pnpm verify` and `pnpm test:e2e` exit `0`.
- Adjustable `retention_cap` (`1..200`, default `30`) tested at `1`, `30`, and `200` with pinned-run preservation, plus 48h boundary tests (`47.9h` warn vs. `48.1h` block with injected `now`).

#### Phase Summary

_(write when phase completes)_

## Wave 3: Deterministic Standard Reports (#137, #138, #139) <!-- parallel: up to 3 tracks -->

**Triggered by:** User — Jan 01, 2027 07:19:00 PM PST

### Phase 3A: Top 3 Neglected Muscles (7D) & Dashboard Deep-Link (#137)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 07:19:00 PM PST

- [ ] Claim `#137` per [`docs/agents/issue-tracker.md`](../docs/agents/issue-tracker.md).
- [ ] Implement full-roster 7D muscle ranking (unioning 7D deduplicated **Workouts** with tracked Fitbod muscle groups so `0`-set muscles surface), bounded `daysSinceLastTrained`, and top 3 historical exercises per neglected muscle (`G4`).
- [ ] Render the `neglected-muscles` structured view in `Reports`, wire `pnpm wb2 report run neglected-muscles`, and update `FocusHighlightCards` (preserving its existing 1-muscle display count) + `MuscleLoadCard` to deep-link into `Reports` (`neglected-muscles`).

#### Verification Plan

- `pnpm verify` exits `0` with unit/UI tests for `0`-set roster union, UTF-16 tie-breaking, and Dashboard deep-linking.

#### Phase Summary

_(write when phase completes)_

### Phase 3B: Cardio 7D & Week-to-Date Report (#138)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 07:19:00 PM PST

- [ ] Claim `#138` per [`docs/agents/issue-tracker.md`](../docs/agents/issue-tracker.md).
- [ ] Add forward-only Drizzle migration for `app_settings.target_weekly_bike_distance_m` and `app_settings.target_weekly_on_foot_distance_m`, Settings `TargetsForm` inputs (`mi`/`km` conversion at `@wb2/core/format`, `<= 0` normalized to `null` per `G5`), and `@wb2/core` cardio modality classifier (`bike`, `on-foot-run-walk`, `on-foot-sport`, `other-cardio`).
- [ ] Compute Rolling 7D + Monday–Sunday WTD totals, WTD-vs-Previous-WTD (same weekday cutoff) deltas, Last-7D-vs-Days-8–14 cycle deltas, 5-zone HR distribution across deduplicated **Activities** + Peloton **Enrichment Sidecar**, and rest-of-week WTD pacing; wire Web renderer and `pnpm wb2 report run cardio-wtd`.

#### Verification Plan

- `pnpm verify` exits `0`; test both target fields at `null`/`0`/min/max bounds in `US Imperial` and `Metric`, zero-baseline delta guards (`G5`), and weekday-offset WTD math (Monday through Sunday).

#### Phase Summary

_(write when phase completes)_

### Phase 3C: Exercise Progression & PR Deltas Report (#139)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 07:19:00 PM PST

- [ ] Claim `#139` per [`docs/agents/issue-tracker.md`](../docs/agents/issue-tracker.md).
- [ ] Implement bounded multi-exercise progression query (`7D | 14D | 30D | 60D`, default `7D`) on `CachedFitnessReader` (`G4`), computing modality-aware `%` deltas (weighted max weight/volume/Epley 1RM, bodyweight total/max reps, timed/distance duration/distance), 5-session trend series, and PR callouts / `%` of all-time best.
- [ ] Add interactive `7D | 14D | 30D | 60D` and modality filter controls in the `Reports` viewer and support `pnpm wb2 report run exercise-progression --window <7D|14D|30D|60D>`.

#### Verification Plan

- `pnpm verify` exits `0`; verify all four window settings (`7D`, `14D`, `30D`, `60D`) and all three exercise modalities (weighted, rep-only, timed/distance) plus first-session baseline handling.

#### Phase Summary

_(write when phase completes)_

## Wave 4: Tomorrow's Workout AI Brief, Auto-Run & Local `wb2 mcp` Server (#140) <!-- serial -->

**Triggered by:** User — Jan 01, 2027 07:19:00 PM PST

### Phase 4: AI Brief, Startup Daily Auto-Run & `pnpm wb2 mcp` (#140)

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 07:19:00 PM PST

- [ ] Claim `#140` per [`docs/agents/issue-tracker.md`](../docs/agents/issue-tracker.md).
- [ ] Implement `tomorrow-workout` grounded context builder (7D **Workouts**/PRs, `#137` Top 3 neglected muscles, `#138` Bike/On-Foot cardio load, and `ADR-0004` raw sleep/HRV/RHR vs. **Personal Baseline Ranges** + standing/per-run schedule notes) and strict 3-section `@wb2/core` validator (`whyThisFitsLast7Days`, `suggestedWorkoutBlocks`, `fatiguePivotPlan`).
- [ ] Wire in-app Web LLM generation, `pnpm wb2 report context|save tomorrow-workout`, local stdio `pnpm wb2 mcp` server (`wb2_check_report_sync`, `wb2_get_report_context`, `wb2_run_report`, `wb2_save_ai_report`), `.agents/skills/ask-wb2/SKILL.md` report guidance, and once-per-day startup `auto_run_daily` execution with `diagnostic_logs` failure auditing (`G7`).

#### Verification Plan

- `pnpm verify` and `pnpm test:e2e` exit `0`.
- Hermetic stdio `wb2 mcp` tests verify tool discovery, 48h sync-gate block (`> [!IMPORTANT]` output), malformed payload rejection (`diagnostic_logs` entry written), valid AI brief save visible in Web API, and single-fire `auto_run_daily` latching.

#### Phase Summary

_(write when phase completes)_

## Final Recap

_(write when all phases complete)_

## Deployment Plan

_(write when all phases complete)_
