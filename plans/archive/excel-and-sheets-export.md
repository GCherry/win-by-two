# Excel (.xlsx) & Google Sheets Export Modal and 6-Tab Workbook Builder

**Origin:** Dec 25, 2026 — [Issue #22](https://github.com/GCherry/win-by-two/issues/22) (parent [#1](https://github.com/GCherry/win-by-two/issues/1), unblocked by [#47](https://github.com/GCherry/win-by-two/issues/47) / PR [#93](https://github.com/GCherry/win-by-two/pull/93))

Build the single **Export** overlay modal and shared server-side `exceljs` 6-tab workbook builder delivering always-available offline `.xlsx` downloads and one-click **Export to Google Sheets** directly from the local SQLite cache. Uses the isolated `OAuthTokenSource = 'google-drive'` boundary (`drive.file` scope, omitting `include_granted_scopes`) per [ADR-0002](../../docs/adr/0002-google-health-v4-strict-scope-separation.md) while staying 100% **No-LLM** native and non-blocking.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read [`AGENTS.md`](../../AGENTS.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), [`DESIGN.md`](../../DESIGN.md), and [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md) before building or testing.

**Branch:** `feature/excel-and-sheets-export` off `main` (`f989d86`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0002-google-health-v4-strict-scope-separation.md`](../../docs/adr/0002-google-health-v4-strict-scope-separation.md), [`docs/adr/0003-lossless-dedup-and-override-precedence.md`](../../docs/adr/0003-lossless-dedup-and-override-precedence.md), [`docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`](../../docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md), [`docs/integrations/google-health-api.md`](../../docs/integrations/google-health-api.md).

**Related skills:** `tdd`, `wb2-react`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| Q1 | Resolved Dec 25, 2026 03:27:39 PM PST (maintainer confirmed) — Start `#22` now. Build **Export** as an accessible overlay modal (`role="dialog"`, Escape/backdrop dismiss, focus management) opened from both the Top Bar **Export** button and the Left Icon Rail **Export Excel** button without leaving the active view (`dashboard`, `workouts-biometrics`, `ask-wb2`, `settings`). Preserve `?nav=<activeNav>&export=open` across the Google Drive OAuth `returnTo` round-trip so returning from consent automatically reopens the Export modal over the user's view. Update `apps/web/e2e/app-shell.spec.ts` accordingly. |
| Q2 | Resolved Dec 25, 2026 03:27:39 PM PST (maintainer confirmed) — Reuse `/auth/google/callback` for `google-drive` by dispatching on a `tokenSource?: 'google-health' \| 'google-drive'` field stored in the single-use `PendingOAuthStateStore` entry (supporting both `installed` Desktop and `web` OAuth clients with zero extra GCP redirect URI setup), while providing dedicated `GET /auth/google-drive/start`, `POST /auth/google-drive/disconnect`, optional `GOOGLE_DRIVE_REDIRECT_URI` override (and `GET /auth/google-drive/callback` route alias sharing the same handler), and `GET /api/export/google-drive/status`. Create native Google Sheets by uploading the exact `.xlsx` buffer from the shared `exceljs` builder via Google Drive API v3 multipart upload (`POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink`) with metadata `mimeType: 'application/vnd.google-apps.spreadsheet'` using strictly `GOOGLE_DRIVE_SCOPES` (`drive.file`), omitting `include_granted_scopes` unconditionally. Surface `Google Drive` connection controls (`Connect` / `Reconnect` / `Disconnect`, status badge, expiry warning) inline inside the Export modal and in a separate "Export Integrations" card below **Sync Sources** in Settings — strictly separate from `DataSourceId` (**Sync Sources**), `sync_state`, and `/api/health`'s `sources[]`. |
| Q3 | Resolved Dec 25, 2026 03:27:39 PM PST (maintainer confirmed) — Export only the normalized SQLite columns actually synced today (no empty placeholder columns for unsynced SpO2, respiratory rate, sleep skin temp, or VO2 max, and no Google Health sync expansion). Honor persisted **Deduplication Overrides** (`isDuplicate = false` for **Workouts**, **Workout Sets**, and **Activities**, per [ADR-0003](../../docs/adr/0003-lossless-dedup-and-override-precedence.md)). Derive per-exercise muscle groups on `Workout Sets` via existing `extractExerciseMuscleGroupsFromWorkoutRawJson` in `apps/server/src/fitbod/parsers.ts`. |
| Q4 | Resolved Dec 25, 2026 03:27:39 PM PST (maintainer confirmed) — Keep `#22` scoped to the shared server workbook builder, HTTP export & `google-drive` OAuth routes, `@wb2/core` types/domain/api/hooks, Web Export modal + Settings card, and docs updates. Defer any `wb2 export` CLI subcommand to a follow-up. Keep `gh-pages`/`oauth-client.json`, SQLite schema migrations (zero migrations needed), `#79`, and `#46` strictly out of scope. |
| G1 | Resolved Dec 25, 2026 03:27:39 PM PST (auto-taken Critical) — Store optional `tokenSource?: 'google-health' \| 'google-drive'` on `PendingAuthEntry`; dispatch `/auth/google/callback` (and `/auth/google-drive/callback` alias) strictly on `pending.tokenSource` so `'google-drive'` never touches `sync_state`, never triggers `syncGoogleHealth`, never runs `revokePoisonedGoogleHealthTokenIfNeeded`, and omits `include_granted_scopes` unconditionally. Register `POST /auth/google-drive/disconnect`, `POST /api/export/xlsx`, and `POST /api/export/google-sheets` in `EXPECTED_MUTATING_ROUTES` in `apps/server/src/__tests__/security-contracts.test.ts` and assert `/api/health` never includes `'google-drive'`. |
| G2 | Resolved Dec 25, 2026 03:27:39 PM PST (auto-taken Critical) — Pin `DEFAULT_GOOGLE_DRIVE_UPLOAD_URI = 'https://www.googleapis.com/upload/drive/v3/files'` in `apps/server/src/google/config.ts` (validated via `assertSafeGoogleEndpoint`, never read from `client_secret.json`); enforce `30_000ms` `AbortSignal` timeout and zero automatic retries on non-idempotent `POST` upload; distinguish `401`/`403 insufficientPermissions` (`requiresReconnect: true`) from `403 accessNotConfigured` (Drive API disabled guidance); validate returned `webViewLink` uses `https:` (fallback to `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`); keep tokens and `Authorization` headers out of logs and HTTP errors. |
| G3 | Resolved Dec 25, 2026 03:27:39 PM PST (auto-taken Critical) — Fail closed (`400`) on invalid preset/tab IDs, empty `tabs`, invalid calendar `YYYY-MM-DD` custom dates (e.g., `2026-02-30`), or `from > to`; chunk `workout_sets` `inArray(workoutSets.workoutId, chunk)` at `500` rows to avoid SQLite `SQLITE_MAX_VARIABLE_NUMBER`; apply `Number.isFinite` guards before writing numeric cells (writing `null`, never `NaN`/`Infinity`); sort deterministically with UTF-16 ordering (`compareUtf16`); neutralize leading spreadsheet formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) on untrusted external text cells (`exerciseName`, `activity.name`, `muscleGroup`) and emit strict ASCII `Content-Disposition` filenames with `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`. |
| G4 | Resolved Dec 25, 2026 03:27:39 PM PST (auto-taken Low-risk) — Keep `@wb2/core` strictly Expo-portable (`lib: ["ES2022"]`, zero DOM `Blob`/`Headers` imports) by extending `Wb2FetchResponse` in `packages/core/src/api/transport.ts` with optional `arrayBuffer?(): Promise<ArrayBuffer>` and structural `headers?: { get(name: string): string | null }`, returning `{ bytes: Uint8Array; filename: string; contentType: string }` and doing browser `Blob` download only in `apps/web/src/features/export/export-helpers.ts`. Split server/web modules cleanly (`apps/server/src/export/{validation,data-loader,workbook-builder,google-drive,index}.ts`, `apps/server/src/routes/export.ts`, `apps/web/src/features/export/{ExportModal,GoogleDriveConnectionCard,export-helpers}.ts(x)`) so every file stays well under ESLint's 500-line `max-lines` limit (`routes/auth-sync.ts` is currently 469 lines and `AppShell.tsx` is 436 lines). |
| G5 | Resolved Dec 25, 2026 03:27:39 PM PST (auto-taken Low-risk) — Lock exact 6-tab column layouts (`Summary Report`, `Daily Rollup` chronological ascending with synced columns only, `Workouts`, `Workout Sets` using `extractExerciseMuscleGroupsFromWorkoutRawJson`, `Activities` with `isDuplicate = false`, `PRs` with Settings unit conversion), zero SQLite migrations, untouched `gh-pages`/`oauth-client.json`, and `#79`/`#46`/CLI export excluded. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Export Modal UX & Navigation (`Q1`) | Render **Export** as an accessible overlay modal (`role="dialog"`, `aria-modal="true"`, Escape & backdrop dismiss, focus return) opened from both the Top Bar **Export** button and the Left Icon Rail **Export Excel** button without changing the active view (`dashboard`, `workouts-biometrics`, `ask-wb2`, `settings`). Support `Full Workbook` (default, all 6 tabs) and `Shareable Report` (`Summary Report`, `Daily Rollup`, `PRs`) presets, custom tab checkboxes, and `Active Range` vs. custom `Start`–`End` date picker. Preserve `?nav=<activeNav>&export=open` across Google Drive OAuth `returnTo` callbacks so consent automatically reopens the Export modal over the prior view. Update `apps/web/e2e/app-shell.spec.ts` to assert modal open/dismiss behavior instead of an `Export Excel` page heading. |
| Isolated `google-drive` OAuth Flow & Callback Dispatch (`Q2`, `G1`) | Keep `DataSourceId` strictly `'fitbod' \| 'google-health'` (**Sync Sources** only). Add optional `tokenSource?: 'google-health' \| 'google-drive'` to `PendingAuthEntry` in `apps/server/src/shared/oauth-common.ts`. Expose `GET /auth/google-drive/start`, `GET /auth/google-drive/callback` (alias sharing the handler), `POST /auth/google-drive/disconnect`, optional `GOOGLE_DRIVE_REDIRECT_URI` override, and `GET /api/export/google-drive/status`. Reuse `/auth/google/callback` by dispatching strictly on `pending.tokenSource`: `'google-drive'` exchanges using `GOOGLE_DRIVE_SCOPES` (`drive.file`), omits `include_granted_scopes` unconditionally, never calls `recordSyncState` or `syncGoogleHealth`, never invokes `revokePoisonedGoogleHealthTokenIfNeeded`, and never appears in `/api/health`'s `sources[]`. |
| Google Drive v3 Multipart Conversion & Error Classification (`Q2`, `G2`) | Pin `DEFAULT_GOOGLE_DRIVE_UPLOAD_URI = 'https://www.googleapis.com/upload/drive/v3/files'` in `apps/server/src/google/config.ts` (validated via `assertSafeGoogleEndpoint`, never read from `client_secret.json`). Upload the exact `.xlsx` `Buffer` from the shared `exceljs` builder as `multipart/related` (`uploadType=multipart&fields=id,name,webViewLink`) with metadata `name` (`WB2 <Preset> (<Range>) — YYYY-MM-DD`) and `mimeType: 'application/vnd.google-apps.spreadsheet'`. Enforce a `30_000ms` `AbortSignal` timeout and zero automatic retries on the non-idempotent `POST` upload. Classify `401` and `403 insufficientPermissions` as `requiresReconnect: true` (prompting reconnect) separately from `403 accessNotConfigured` (clear guidance to enable Google Drive API in GCP). Validate returned `webViewLink` starts with `https:` (else fallback to `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`). Never leak tokens or `Authorization` headers in logs or HTTP error JSON. |
| 6-Tab Workbook Schema, Native Types, Formatting & Partial-Source Rules (`Q3`, `G3`, `G5`) | Build a single shared `exceljs` workbook builder over deduplicated SQLite data respecting active Settings unit system (`imperial`: `lb`/`mi`, `metric`: `kg`/`km`) with units embedded in column headers, native numeric/date Excel cell types, frozen header rows, AutoFilter, and auto-fit column widths (no charts/macros). Include only currently synced SQLite columns across 6 tabs: (1) `Summary Report` (range KPIs, sleep & HRV/RHR vs. **Personal Baseline Range** — zero synthetic scores, weekly **Workout** cadence, muscle balance breakdown, body weight/fat trend, notable PRs, export metadata with date range, unit system, and per-**Sync Source** `"Last synced"` footer flagging zero-row sources), (2) `Daily Rollup` (chronological ascending, one row per calendar day joining synced **Health Metrics**, sleep duration/efficiency/stages, HRV + **Personal Baseline Range**, RHR + **Personal Baseline Range**, steps, AZM, calories, weight/body fat, plus daily **Workout** count/volume and **Activity** count/duration; no empty SpO2/respiratory rate/skin temp/VO2 max placeholders), (3) `Workouts` (`isDuplicate = false`, one row per Fitbod **Workout**), (4) `Workout Sets` (sets for non-duplicate **Workouts**, muscle groups derived via `extractExerciseMuscleGroupsFromWorkoutRawJson`), (5) `Activities` (`isDuplicate = false`, non-Fitbod Google Health **Activities**), (6) `PRs` (personal records in range converted to active units). Always allow offline `.xlsx` export from local cache even when offline or a **Sync Source** is disconnected/stale. |
| Fail-Closed Validation, SQL Chunking, Formula Safety & Security Contracts (`G1`, `G3`) | Fail closed (`400`) on invalid preset/tab IDs, empty `tabs`, invalid calendar `YYYY-MM-DD` custom dates (e.g., `2026-02-30`), or `from > to`. Chunk `workout_sets` `inArray(workoutSets.workoutId, chunk)` queries at `500` IDs to stay under SQLite `SQLITE_MAX_VARIABLE_NUMBER`. Guard numeric cells with `Number.isFinite` (write `null`, never `NaN`/`Infinity`). Sort rows deterministically using UTF-16 code-unit comparison (`compareUtf16`). Prefix leading spreadsheet formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) with `'` on untrusted external text cells (`exerciseName`, `activity.name`, `muscleGroup`) to neutralize formula injection. Emit strict ASCII `Content-Disposition: attachment; filename="..."` with `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`. Add `POST /auth/google-drive/disconnect`, `POST /api/export/xlsx`, and `POST /api/export/google-sheets` to `EXPECTED_MUTATING_ROUTES` in `apps/server/src/__tests__/security-contracts.test.ts` (inheriting central CSRF `403` and strict JSON `415` guards). |
| Expo-Portable `@wb2/core` Contracts & Modular File Sizing (`G4`) | Keep `@wb2/core` strictly Expo-portable (`lib: ["ES2022"]`, zero DOM `Blob`/`Headers` or Node imports): extend `Wb2FetchResponse` in `packages/core/src/api/transport.ts` with optional `arrayBuffer?(): Promise<ArrayBuffer>` and structural `headers?: { get(name: string): string | null }`. Return `{ bytes: Uint8Array; filename: string; contentType: string }` from `exportXlsx` and perform browser `Blob` download strictly inside `apps/web/src/features/export/export-helpers.ts`. Surface `Google Drive` connection controls inline in `ExportModal.tsx` and in a separate "Export Integrations" card in `SettingsView.tsx`. Split server and web files cleanly so every module stays comfortably below ESLint's 500-line `max-lines` limit (`routes/auth-sync.ts` is 469 lines; `AppShell.tsx` is 436 lines). |
| Scope Exclusions (`Q4`, `G5`) | Zero SQLite schema migrations (`oauth_tokens` and `oauth_refresh_locks` already accept `OAuthTokenSource`). Leave `gh-pages` and `oauth-client.json` completely untouched (`Risk: Critical`). Defer any `wb2 export` CLI subcommand to a follow-up. Keep Ask-WB2 **Conversations** out of spreadsheet exports (stay copy-as-Markdown, 100% **No-LLM** native). Exclude unsynced secondary metrics (SpO2, respiratory rate, sleep skin temp, VO2 max), `#79`, and `#46`. |

## Grill

**Recorded:** Dec 25, 2026 03:27:39 PM PST

### Design tree

- Export modal vs. navigation destination & OAuth return reopen (`Q1`)
  - Overlay modal dialog (`role="dialog"`, Escape/backdrop dismiss, focus return) opened from both Top Bar **Export** and Left Icon Rail **Export Excel** without leaving the active view vs. full-page `<main>` destination (rejected — breaks in-context export workflow).
  - Auto-reopen via `?nav=<activeNav>&export=open` after Google Drive OAuth `returnTo` callback; update `apps/web/e2e/app-shell.spec.ts` nav test.
- Multi-token `google-drive` OAuth isolation & callback dispatch (`Q2`, `G1`)
  - Reuse `/auth/google/callback` (plus `/auth/google-drive/callback` alias) dispatched strictly on `pending.tokenSource` stored in `PendingOAuthStateStore`, supporting both `installed` Desktop and `web` OAuth clients with optional `GOOGLE_DRIVE_REDIRECT_URI`.
  - Keep `'google-drive'` completely isolated from `DataSourceId`, `sync_state`, `syncGoogleHealth`, `revokePoisonedGoogleHealthTokenIfNeeded`, and `/api/health`'s `sources[]`.
  - Omit `include_granted_scopes` unconditionally per [ADR-0002](../../docs/adr/0002-google-health-v4-strict-scope-separation.md).
- Drive v3 multipart upload, pinned URL, retries, and error classification (`Q2`, `G2`)
  - Upload the exact `exceljs` `.xlsx` buffer via `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink` with `mimeType: 'application/vnd.google-apps.spreadsheet'`.
  - Pin upload URI in `apps/server/src/google/config.ts` (validated via `assertSafeGoogleEndpoint`, never from `client_secret.json`).
  - `30_000ms` timeout, zero automatic retries on non-idempotent `POST` upload; split `401`/`403 insufficientPermissions` (reconnect) vs. `403 accessNotConfigured` (enable Drive API); validate returned `https:` `webViewLink` with safe fallback URL.
- Workbook data loading, dedup overrides, SQL chunking, UTC boundaries & formula safety (`Q3`, `G3`, `G5`)
  - Export only currently synced SQLite columns (no empty SpO2/respiratory/skin temp/VO2 max columns).
  - Honor persisted **Deduplication Overrides** (`isDuplicate = false` for **Workouts**, **Workout Sets**, **Activities**); derive `Workout Sets` muscle groups via `extractExerciseMuscleGroupsFromWorkoutRawJson`.
  - Fail closed (`400`) on invalid preset/tabs/calendar dates/`from > to`; chunk `inArray(workoutSets.workoutId, chunk)` at `500`; `Number.isFinite` guards; UTF-16 deterministic sorting (`compareUtf16`); neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` formula chars; strict ASCII `Content-Disposition` + `nosniff` + `no-store`.
- Expo-portable `@wb2/core` binary transport & modular file sizing (`G4`)
  - Optional `arrayBuffer?()` + structural `headers` on `Wb2FetchResponse` (zero DOM `Blob`/`Headers` in `@wb2/core`); browser `Blob` download lives solely in `apps/web/src/features/export/export-helpers.ts`.
  - Separate modules (`apps/server/src/export/*`, `apps/server/src/routes/export.ts`, `apps/web/src/features/export/*`) keep all files well below ESLint's 500-line `max-lines` limit.
- Scope boundaries & exclusions (`Q4`, `G5`)
  - Zero SQLite migrations, untouched `gh-pages`/`oauth-client.json`, no `wb2 export` CLI, no Ask-WB2 **Conversations** export, no `#79`/`#46`.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Store optional `tokenSource?: 'google-health' \| 'google-drive'` on `PendingAuthEntry`; dispatch `/auth/google/callback` (and `/auth/google-drive/callback` alias) strictly on `pending.tokenSource` so `'google-drive'` never touches `sync_state`, `syncGoogleHealth`, or `revokePoisonedGoogleHealthTokenIfNeeded`; omit `include_granted_scopes`; add all 3 new mutating routes to `EXPECTED_MUTATING_ROUTES` in `security-contracts.test.ts` and assert `/api/health` excludes `'google-drive'` | Decisions / Phase 1B |
| G2 | Critical | Pin `DEFAULT_GOOGLE_DRIVE_UPLOAD_URI` in `apps/server/src/google/config.ts` via `assertSafeGoogleEndpoint`; enforce `30_000ms` timeout and zero retries on non-idempotent `POST` upload; split `401`/`403 insufficientPermissions` vs. `403 accessNotConfigured`; validate `https:` `webViewLink` with safe fallback; keep tokens/`Authorization` out of logs and HTTP errors | Decisions / Phase 1B |
| G3 | Critical | Fail closed (`400`) on invalid preset/tabs/empty `tabs`/invalid calendar dates/`from > to`; chunk `workout_sets` `inArray` at `500`; `Number.isFinite` numeric cell guards; UTF-16 sorting (`compareUtf16`); formula-injection neutralization on untrusted text cells (`=`, `+`, `-`, `@`, `\t`, `\r`); ASCII `Content-Disposition`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` | Decisions / Phase 1A |
| G4 | Low-risk | Extend `Wb2FetchResponse` with optional `arrayBuffer?()` and structural `headers` (keeping `@wb2/core` free of DOM `Blob`/`Headers`), keep browser `Blob` download in `apps/web/src/features/export/export-helpers.ts`, and split server/web files under ESLint `max-lines: 500` | Decisions / Phase 1A, 1B, 2A |
| G5 | Low-risk | Lock exact 6-tab column layouts (chronological `Daily Rollup`, synced columns only, `extractExerciseMuscleGroupsFromWorkoutRawJson`, `isDuplicate = false`, Settings unit conversion), zero SQLite migrations, untouched `gh-pages`/`oauth-client.json`, and `#79`/`#46`/CLI export excluded | Decisions / Phase 1A, 2B |

### Remaining (Other → Open Questions)

None (`0` unresolved `Other` recommendations). Halting at the Wave 0 Ask-First Gate (`Risk: High` — `exceljs` lockfile addition, `google-drive` OAuth routes/guards, and user-visible Export modal) for maintainer approval before **Engineering** edits code.

## Parallel Execution

| Wave | Phases | Parallel? | Agent count | Gate |
|------|--------|-----------|-------------|------|
| **0** | 0 | No (serial) | 1 | Maintainer approves plan (Wave 0 Gate) |
| **1** | 1A, 1B | No (serial — shared `@wb2/core` types + `apps/server/src/export/` & `app.ts`) | 1 | After Wave 0; `pnpm verify` green |
| **2** | 2A, 2B | **Yes** (disjoint `apps/web/` vs. `docs/` & `README.md`) | 2 | After Wave 1; `pnpm verify` + `pnpm test:e2e` green |
| **3** | 3 | No (serial — `Reviewer` L2 → `Planner` Acceptance Check T4 → `Release` T5 PR prep) | 1 | After Wave 2; stops at human merge gate |

## Wave 0: Scope Lock, Plan Authoring & Approval Gate <!-- serial -->

**Triggered by:** User request (`/coordinator Start the next issue you recommend us working on for this project.`) — Dec 25, 2026 03:27:39 PM PST

### Phase 0: Plan Authoring, Issue Claim & Wave 0 Gate

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Planner`) — Dec 25, 2026 03:27:39 PM PST

- [x] Verify `#22` against `main` (`f989d86`) and lock `Q1`–`Q4` decisions with maintainer.
- [x] Create branch `feature/excel-and-sheets-export` off `main` (`f989d86`).
- [x] Author `plans/excel-and-sheets-export.md` with same-turn `## Grill` pass (`G1`–`G5` locked; `0` blocking Open Questions) and register in `plans/README.md`.
- [x] Claim Issue `#22` (`@me`, `work-started`, Wave 0 kickoff comment linking `plans/excel-and-sheets-export.md` and `feature/excel-and-sheets-export`).
- [x] Obtain maintainer Wave 0 approval to proceed to **Engineering** (`High`-risk Ask-First Gate for `exceljs` lockfile, `google-drive` OAuth, and user-visible Export modal).

#### Verification Plan

- `node scripts/validate-repo.mjs` exits `0` (`Plan Indexes` and `Hooks & Glossary _Avoid_ Scan` passing).
- `git diff --name-only main` shows only `plans/excel-and-sheets-export.md` and `plans/README.md` on `feature/excel-and-sheets-export`.
- `gh issue view 22 --repo GCherry/win-by-two --json assignees,labels,comments` confirms `@me`, `ready-for-agent`, `work-started`, and the Wave 0 kickoff comment.

#### Phase Summary

Completed Dec 25, 2026 03:38:16 PM PST — Wave 0 plan (`2187563`) committed on `feature/excel-and-sheets-export`, Issue `#22` claimed (`GCherry`, `ready-for-agent`, `work-started`, comment `#8079036260`), `node scripts/validate-repo.mjs` passed (9/9 checks), `guard.py --role planner` passed, and maintainer approved (`"finish the change"`) proceeding to **Engineering** Waves 1–3.

## Wave 1: Core Export Contracts, `exceljs` Workbook Builder & Isolated `google-drive` OAuth <!-- serial -->

**Triggered by:** Maintainer Wave 0 approval — Dec 25, 2026 03:38:16 PM PST

### Phase 1A: `@wb2/core` Export Contracts, Helpers & `exceljs` 6-Tab Workbook Builder

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 25, 2026 03:38:16 PM PST

- [x] Add `exceljs` dependency to `apps/server/package.json` and update `pnpm-lock.yaml` (no unrelated package upgrades).
- [x] Add Expo-portable export types in `packages/core/src/types/export.ts` (re-exported from `packages/core/src/types/index.ts`), preset/tab/filename helpers in `packages/core/src/domain/export.ts` (re-exported from `packages/core/src/domain/index.ts`), and unit header/conversion helpers if needed in `packages/core/src/format/index.ts`.
- [x] Extend `Wb2FetchResponse` in `packages/core/src/api/transport.ts` with optional `arrayBuffer?(): Promise<ArrayBuffer>` and structural `headers?: { get(name: string): string | null }`; add export route helpers in `packages/core/src/api/paths.ts`, client methods (`getGoogleDriveExportStatus`, `disconnectGoogleDrive`, `exportXlsx`, `exportGoogleSheets`) in `packages/core/src/api/export-client.ts` (wired via `packages/core/src/api/index.ts`), and TanStack Query v5 options/keys in `packages/core/src/hooks/index.ts`.
- [x] Implement `apps/server/src/export/validation.ts` (fail-closed validation for presets, tab IDs, non-empty `tabs`, strict calendar `YYYY-MM-DD` dates, `from <= to`, default active range resolution).
- [x] Implement `apps/server/src/export/data-loader.ts` (plus `apps/server/src/export/data-types.ts`) reading deduplicated `workouts` / `activities` (`isDuplicate = false`), chunking `workout_sets` `inArray` at `500`, extracting muscle groups via `extractExerciseMuscleGroupsFromWorkoutRawJson`, applying `Number.isFinite` and `compareUtf16`, and computing **Personal Baseline Range** via canonical helpers.
- [x] Implement `apps/server/src/export/workbook-builder.ts` and `apps/server/src/export/index.ts` building all 6 tabs (`Summary Report`, `Daily Rollup` ascending, `Workouts`, `Workout Sets`, `Activities`, `PRs`) with Settings units in headers, native numeric/date Excel cell types, AutoFilter, frozen header rows, auto-fit widths, per-**Sync Source** `"Last synced"` footer flagging zero-row sources, and formula-injection neutralization.
- [x] Add thorough unit/integration tests (`packages/core/src/__tests__/export.test.ts` and `apps/server/src/__tests__/export-workbook.test.ts`) round-tripping generated `.xlsx` buffers back through `exceljs`.

#### Verification Plan

- `pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/core build && pnpm --filter @wb2/core test` exits `0`.
- `pnpm --filter @wb2/server test` exits `0` (covering new workbook builder, validation, and chunking tests).
- Confirm zero DOM `Blob`/`Headers` or Node imports inside `packages/core/src/`.

#### Phase Summary

Completed Dec 25, 2026 03:41:00 PM PST — Added `exceljs@4.4.0` to `@wb2/server` with scoped `pnpm-workspace.yaml` override `"exceljs>unzipper": ">=0.12.5"` resolving HIGH `GHSA-2756-j7rr-9464` (removing deprecated `fstream`/`rimraf`/`glob`/`inflight` and leaving `pnpm audit --prod --audit-level=high` exiting `0` with only 1 moderate `uuid@8.3.2` advisory below the CI high gate). Built Expo-portable `@wb2/core` export contracts (`32/32` tests passing) and server `exceljs` 6-tab workbook builder (`5/5` round-trip tests passing; split `data-types.ts` to keep all files under ESLint `max-lines: 500`).

### Phase 1B: Isolated `google-drive` OAuth Flow, Drive v3 Multipart Conversion & HTTP Export Routes

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 25, 2026 03:41:00 PM PST

- [x] Add optional `tokenSource?: 'google-health' | 'google-drive'` field to `PendingAuthEntry` in `apps/server/src/shared/oauth-common.ts`.
- [x] Add pinned `DEFAULT_GOOGLE_DRIVE_UPLOAD_URI = 'https://www.googleapis.com/upload/drive/v3/files'` and optional `GOOGLE_DRIVE_REDIRECT_URI` support (`assertSafeGoogleEndpoint`, never read from `client_secret.json`) in `apps/server/src/google/config.ts`, and pass `tokenSource` through `buildGoogleAuthUrl` (still omitting `include_granted_scopes` unconditionally) in `apps/server/src/google/oauth.ts`.
- [x] Update `apps/server/src/routes/auth-sync.ts` (extracting shared `apps/server/src/routes/google-callback.ts`) so `/auth/google/callback` dispatches strictly on `pending.tokenSource` (never touching `sync_state`, `syncGoogleHealth`, or `revokePoisonedGoogleHealthTokenIfNeeded` when `'google-drive'`, and returning `returnTo` query params cleanly), while adding `GET /auth/google-drive/start`, `GET /auth/google-drive/callback` (shared handler alias), and `POST /auth/google-drive/disconnect` (keeping `GET /auth/health` unchanged for `server.test.ts`).
- [x] Implement `apps/server/src/export/google-drive.ts` (`getGoogleDriveExportStatus`, `uploadWorkbookToGoogleSheets` using Drive v3 `multipart/related` conversion to `application/vnd.google-apps.spreadsheet`, `30_000ms` timeout, zero automatic retries on `POST`, split `401`/`403 insufficientPermissions` vs. `403 accessNotConfigured`, `https:` `webViewLink` validation with safe fallback URL, and secret-free error messages).
- [x] Implement `apps/server/src/routes/export.ts` (`GET /api/export/google-drive/status`, `POST /api/export/xlsx` emitting strict ASCII `Content-Disposition`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and `POST /api/export/google-sheets`) and register it in `apps/server/src/app.ts`.
- [x] Update `EXPECTED_MUTATING_ROUTES` in `apps/server/src/__tests__/security-contracts.test.ts` with `POST /auth/google-drive/disconnect`, `POST /api/export/xlsx`, and `POST /api/export/google-sheets`, and add tests (`apps/server/src/__tests__/export-routes.test.ts`) verifying `google-drive` OAuth state dispatch, strict `sync_state` / `/api/health` isolation, `include_granted_scopes` omission, Drive multipart payload/error classification, `webViewLink` validation, and `400` fail-closed export responses.

#### Verification Plan

- `pnpm verify` exits `0` (lint including `max-lines`, typecheck, build, all unit/security-contract tests, and `validate:repo`).
- Confirm `GET /api/health` never includes `'google-drive'` in `sources[]`, and confirm `routes/auth-sync.ts` stays under 500 lines.

#### Phase Summary

Completed Dec 25, 2026 03:43:15 PM PST — Added isolated `google-drive` OAuth flow with shared `handleGoogleOAuthCallback` dispatch (`routes/google-callback.ts`), Drive v3 multipart `.xlsx`-to-Sheets uploader (`export/google-drive.ts`), HTTP routes (`routes/export.ts`), and security contract updates. `pnpm verify` exited `0` (`@wb2/core` `32/32`, `@wb2/web` `41/41`, `@wb2/server` `193/193` with `2` skipped live tests, `validate:repo` `9/9`).

## Wave 2: Web Export Modal, Settings Integration Card & Docs <!-- parallel: up to 2 tracks -->

**Triggered by:** Wave 1 completion (`pnpm verify` green) — Dec 25, 2026 03:43:15 PM PST

### Phase 2A: Web Export Modal, Settings Integration Card & OAuth Return Reopen

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 25, 2026 03:43:15 PM PST

- [x] Add `isExportModalOpen`, `openExportModal`, and `closeExportModal` state in `apps/web/src/app/providers.tsx`, initializing open when `?export=open` is present and preserving `?nav=<activeNav>` allowlist handling.
- [x] Extend `apps/web/src/features/sync/oauth-links.ts` (`buildGoogleDriveOAuthStartHref` encoding `returnTo=/?nav=<activeNav>&export=open` or `/?export=open`), `apps/web/src/features/sync/useOAuthCallbackFeedback.ts` (strip `export` param alongside `oauth`/`status`/`reason`/`nav`, handle `oauth=google-drive` feedback without polling `/api/health` sync state), and `apps/web/src/features/sync/OAuthFeedbackBanner.tsx` (label `'Google Drive'`).
- [x] Build `apps/web/src/features/export/export-helpers.ts` (browser `Blob` `.xlsx` download trigger + safe filename fallback), `apps/web/src/features/export/GoogleDriveConnectionCard.tsx` (status badge, expiry warning, `Connect` / `Reconnect` / `Disconnect`, missing-credentials hint), and `apps/web/src/features/export/ExportModal.tsx` (accessible native `<dialog closedby="any">`, Escape & backdrop dismiss with Safari pointer fallback, focus return, `Full Workbook` vs. `Shareable Report` presets, 6 individual tab checkboxes, `Active Range` vs. custom `Start`–`End` dates, per-**Sync Source** `"Last synced"` freshness strip, **Download .xlsx** always-available CTA, **Export to Google Sheets** button with clickable returned Drive link or clear reconnect / Drive API guidance).
- [x] Wire both the Top Bar **Export** button and Left Icon Rail **Export Excel** button in `apps/web/src/app/AppShell.tsx` to open `ExportModal` without leaving the active view (removing the placeholder Export `<section>` and keeping `AppShell.tsx` under 500 lines).
- [x] Render `GoogleDriveConnectionCard` in a separate "Export Integrations" section below **Sync Sources** in `apps/web/src/features/settings/SettingsView.tsx`.
- [x] Add React Testing Library unit tests for `ExportModal`, `GoogleDriveConnectionCard`, and `google-drive` OAuth return reopen/feedback; update `apps/web/e2e/app-shell.spec.ts` to verify modal open/dismiss from both Top Bar and Left Icon Rail (and add an E2E export download flow assertion).

#### Verification Plan

- `pnpm --filter @wb2/web typecheck && pnpm --filter @wb2/web test && pnpm --filter @wb2/web build` exits `0`.
- `pnpm test:e2e` exits `0` (including updated Icon Rail + Top Bar Export modal tests).

#### Phase Summary

Completed Dec 25, 2026 03:51:43 PM PST — Built the accessible native `<dialog>` `ExportModal` (with `GoogleDriveConnectionCard` supporting lazy `enabled={isExportModalOpen}` polling, compact missing-credentials hint, and status invalidation on `requiresReconnect`), `export-helpers.ts`, `AppShell`/`providers` modal & `?export=open` return wiring, `SettingsView` Export Integrations section, `tokens.css` `dialog:modal`/`dialog::backdrop` overscroll rules, unit tests (`ExportModal.test.tsx`), and Playwright E2E coverage (`app-shell.spec.ts`). Installed Playwright Chromium `v1260`; `pnpm verify && pnpm audit --prod --audit-level=high && pnpm test:e2e` exited `0` (0 ESLint errors/warnings, typecheck & build clean, `@wb2/core` `32/32`, `@wb2/web` `43/43`, `@wb2/server` `193/193` + `2` skipped live, `validate:repo` `9/9`, audit `0` high/critical with `1` moderate `uuid@8.3.2`, Playwright E2E `7/7` in `16.4s`).

### Phase 2B: Integration Docs & README Updates

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 25, 2026 03:45:00 PM PST

- [x] Update `docs/integrations/google-health-api.md` to document the shipped `google-drive` OAuth flow (`GET /auth/google-drive/start`, shared callback dispatch on `PendingAuthEntry.tokenSource`, `POST /auth/google-drive/disconnect`, optional `GOOGLE_DRIVE_REDIRECT_URI`), required GCP step to enable Google Drive API, and continued strict separation from `GOOGLE_HEALTH_SCOPES` ([ADR-0002](../../docs/adr/0002-google-health-v4-strict-scope-separation.md)).
- [x] Update `README.md` with Excel (`.xlsx`) & Google Sheets export usage, optional `GOOGLE_DRIVE_REDIRECT_URI` env var, and Google Drive API enablement note.

#### Verification Plan

- `node scripts/validate-repo.mjs` exits `0` (all relative links and `_Avoid_` term checks pass).
- Verify docs use canonical `GLOSSARY.md` terms and leave `gh-pages`/`oauth-client.json` references accurate.

#### Phase Summary

Completed Dec 25, 2026 03:51:43 PM PST — Updated `docs/integrations/google-health-api.md`, `README.md`, and `.env.example` with the isolated `google-drive` OAuth routes, optional `GOOGLE_DRIVE_REDIRECT_URI`, Google Drive API enablement note, and `.xlsx` / Google Sheets export usage while keeping `gh-pages`/`oauth-client.json` and `GOOGLE_HEALTH_SCOPES` separation accurate. `node scripts/validate-repo.mjs` exited `0` (`9/9` checks passed, including `Relative Markdown Links` over 46 Markdown files and `Hooks & Glossary _Avoid_ Scan` over 18 `_Avoid_` terms).

## Wave 3: Verification, Review, Acceptance Check & PR Prep <!-- serial -->

**Triggered by:** Agent (`Planner`, queued pending Wave 2 completion) — Dec 25, 2026 03:27:39 PM PST

### Phase 3: Full Verification, `Reviewer` (`L2`), `Acceptance Check` (`T4`) & `Release` (`T5`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering` / `Reviewer` / `Planner` / `Release`) — Dec 25, 2026 03:52:00 PM PST

- [x] Run full compound verification (`pnpm verify` and `pnpm test:e2e`) and record exact commands, exit codes, and counts in this plan.
- [x] Run fresh read-only **Reviewer** 2-axis code review (`Standards` + `Spec`) under `L2` until `0` blocking findings.
- [x] Run read-only **Planner** `Acceptance Check` (`T4`) grading every phase checkbox and verification item against the diff and recorded test outputs.
- [x] Sync Issue `#22` `- [x]` checkboxes, fill **Final Recap** and **Deployment Plan**, and hand off to **Release** (`T5`) to open PR with `Closes #22` (stopping at the human merge gate per `project-profile.md`, `Auto-Merge: off`).

#### Verification Plan

- `pnpm verify` exits `0`.
- `pnpm test:e2e` exits `0`.
- **Reviewer** returns `0` blocking findings on both axes; **Planner** `Acceptance Check` grades all items `met`.
- PR body includes `Closes #22`, CI checks pass, and `plans/excel-and-sheets-export.md` stays ready for archival per `real-work` Section 3 on merge.

#### Phase Summary

Completed Dec 25, 2026 03:58:00 PM PST — At `cc5a0ea8efa65c1f581e5b2e4ac811bf8a65df07`: `pnpm verify && pnpm audit --prod --audit-level=high && pnpm test:e2e` exited `0` (`eslint .` 0 errors / 0 warnings, typecheck & build clean, `@wb2/core` `32/32`, `@wb2/web` `43/43`, `@wb2/server` `193/193` + `2` skipped live tests, `validate:repo` `9/9`, audit `0` high/critical with `1` moderate `uuid@8.3.2`, Playwright E2E `7/7` in `16.4s`). `guard.py --check-probes` and `--check-clean` exited `0`. Fresh read-only **Code Reviewer (`L2`, Round 1)** returned `Standards: PASS`, `Spec: PASS`, `0` blocking findings. Fresh read-only **Planner Acceptance Check (`T4`, Run 1)** returned `PASS` (`0` `gap` items; `1` out-of-repo `can't tell`: P0.5 chat approval confirmed by maintainer). Plan archived into `plans/archive/excel-and-sheets-export.md` per `real-work` Section 3 ahead of PR creation (`Mode 1 — pre-merge`, stopping at human merge gate with `Auto-Merge: off`).

## Final Recap

Delivered Issue [#22](https://github.com/GCherry/win-by-two/issues/22) on `feature/excel-and-sheets-export` off `main` (`f989d86`):

- **Expo-portable `@wb2/core` export contracts & client:** Added `types/export.ts`, `domain/export.ts`, unit conversion helpers in `format/index.ts`, optional `arrayBuffer?()` / structural `headers` on `Wb2FetchResponse` in `api/transport.ts`, `api/paths.ts`, `api/export-client.ts`, and TanStack Query v5 hooks/keys in `hooks/index.ts` (zero DOM `Blob`/`Headers` or Node imports).
- **Shared `exceljs` 6-tab workbook builder (`apps/server/src/export/`):** Added `exceljs@^4.4.0` with scoped override `"exceljs>unzipper": ">=0.12.5"` in `pnpm-workspace.yaml` (resolving HIGH `GHSA-2756-j7rr-9464`). Builds `Summary Report`, chronological `Daily Rollup`, `Workouts`, `Workout Sets` (muscle groups via `extractExerciseMuscleGroupsFromWorkoutRawJson`, `500`-row SQLite `inArray` chunking), `Activities`, and `PRs` honoring **Deduplication Overrides** (`isDuplicate = false`), Settings units, native numeric/date types, frozen headers, AutoFilter on tabular tabs, per-**Sync Source** freshness, `Number.isFinite` guards, UTF-16 sorting, formula-injection neutralization, and strict fail-closed validation.
- **Isolated `google-drive` OAuth & Drive v3 conversion ([ADR-0002](../../docs/adr/0002-google-health-v4-strict-scope-separation.md)):** Dispatched `/auth/google/callback` (and `/auth/google-drive/callback` alias) strictly on `PendingAuthEntry.tokenSource`, kept `GOOGLE_HEALTH_SCOPES` untouched, omitted `include_granted_scopes`, never touched `sync_state` or `/api/health`'s `sources[]`, pinned `DEFAULT_GOOGLE_DRIVE_UPLOAD_URI` via `assertSafeGoogleEndpoint`, enforced `30_000ms` timeout with zero retries on non-idempotent `POST` upload, validated `https:` `webViewLink`, and registered all 3 new mutating routes in `EXPECTED_MUTATING_ROUTES`.
- **Web Export Modal, Settings Export Integrations Card & Docs:** Built native `<dialog closedby="any">` `ExportModal` (with Safari light-dismiss fallback, lazy `enabled={isExportModalOpen}` Drive status query, and `requiresReconnect` status invalidation), `GoogleDriveConnectionCard` below **Sync Sources** in Settings, `?nav=<activeNav>&export=open` OAuth return reopen, RTL + Playwright E2E coverage, and updates to `docs/integrations/google-health-api.md`, `README.md`, and `.env.example`. Zero SQLite schema migrations; `gh-pages` and `oauth-client.json` untouched.

## Deployment Plan

Two-way door change with zero SQLite schema migrations, no changes to `gh-pages` / `oauth-client.json`, and full offline `.xlsx` operability even without Google Drive OAuth configured:

1. **Merge PR:** Human reviewer approves and merges the PR (`Auto-Merge: off` per `docs/agents/project-profile.md`) using squash-merge with `--delete-branch`.
2. **Local setup for optional Google Sheets export:** Users who want one-click **Export to Google Sheets** enable the **Google Drive API** in their existing Google Cloud project, optionally set `GOOGLE_DRIVE_REDIRECT_URI` in `.env` (not required when reusing `/auth/google/callback`), restart the local server, and connect Google Drive from Settings (**Export Integrations**) or the Export modal.
3. **Rollback:** Standard `git revert <merge-sha>` cleanly reverts all code, lockfile, and doc changes with zero database rollback required.
