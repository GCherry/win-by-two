# Export Hardening, Modal Polish, Test Coverage & `wb2 export` CLI

**Origin:** Dec 31, 2026 — [Issue #96](https://github.com/GCherry/win-by-two/issues/96) (`enhancement`, `priority: later`), follow-up from [PR #95](https://github.com/GCherry/win-by-two/pull/95) (closing [#22](https://github.com/GCherry/win-by-two/issues/22), plan archived at [`plans/archive/excel-and-sheets-export.md`](excel-and-sheets-export.md)).

Harden Google Drive v3 error classification, OAuth redirect URI validation, `webViewLink` host allowlisting, spreadsheet formula/numeric/filename guards, per-day **Personal Baseline Range** calculation on `Daily Rollup`, `fitbodRowsInRange` snapshot counts, neutral missing-state `/auth/google/callback` handling, `ExportModal` / `GoogleDriveConnectionCard` UX polish and modularity splits, additional server/web/E2E test coverage, and add the cache-first offline `.xlsx` `wb2 export` CLI subcommand.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read [`AGENTS.md`](../../AGENTS.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md), [`DESIGN.md`](../../DESIGN.md), and [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md) before building or testing.

**Branch:** `chore/export-followup-hardening-and-cli` off `main` (`e5b3f58`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0002-google-health-v4-strict-scope-separation.md`](../../docs/adr/0002-google-health-v4-strict-scope-separation.md), [`docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md`](../../docs/adr/0004-domain-metrics-window-semantics-and-zero-synthetic-scores.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md).

**Related skills:** `tdd`, `wb2-react`, `modern-web-guidance`, `code-review`, `real-work`.

## Open Questions

_(None — all product decisions and technical guardrails are locked below.)_

### Resolved

| # | Question | Resolution |
|---|----------|------------|
| Q1 (`A1`) | How should the optional `wb2 export` CLI item from `#22` Q4 be scoped? | Resolved Dec 31, 2026 10:22:35 AM PST (maintainer confirmed) — Include a cache-first, offline-only `.xlsx` `wb2 export` CLI subcommand (`apps/server/src/export/cli.ts`, wired in `apps/server/src/cli.ts` and documented in `README.md`) reusing the shared `exceljs` workbook builder (`--preset`, `--tabs`, `--range`, `--from`/`--to`, `--units`, `--out` defaulting to `./data/exports/<filename>`, `--db`, `--format json|markdown` / `--markdown`; zero network/Google Drive upload in CLI). |
| Q2 (`A2`) | How should historical `Daily Rollup` rows handle **Personal Baseline Range** values? | Resolved Dec 31, 2026 10:22:35 AM PST (maintainer confirmed) — Compute true per-day **Personal Baseline Range** values on each historical `Daily Rollup` row (using each day's explicit Google `personalRange` when present, falling back to trailing 30-day p10–p90 ending on that row's date), while keeping `Summary Report` anchored to `windowEndDate`. Also include in-window `strengthScoreSnapshots` and `muscleBalanceSnapshots` counts in `fitbodRowsInRange`. |
| Q3 (`A3`) | How should missing/expired `state` on `/auth/google/callback` and top-layer OAuth error UX inside `ExportModal` behave? | Resolved Dec 31, 2026 10:22:35 AM PST (maintainer confirmed) — Emit neutral `oauth=google` (`"Google:"` label, error-only, zero `sync_state` writes or `/api/health` polling) on shared `/auth/google/callback` when `state` is missing or expired (preserving `oauth=google-drive` on `/auth/google-drive/callback` and exact `pending.tokenSource` when `state` is valid), and render `OAuthFeedbackBanner` inline inside `ExportModal` while open for `'google-drive'` or `'google'` feedback (suppressing the obscured duplicate banner in `AppShell` while open so `data-testid="oauth-feedback-banner"` stays unique and shares dismiss state). |
| Q4 (`A4`) | How should execution proceed past Wave 0 under Coordinator (`Risk: High`)? | Resolved Dec 31, 2026 10:22:35 AM PST (maintainer confirmed) — Approve Wave 0 scope now and run straight through `Planner` -> `Engineering` (`L1`) -> `Reviewer` (`L2`) -> `Planner` `Acceptance Check` (`T4`) -> `Release` (`T5` ready PR + CI watch), halting at the human merge gate on `main` (`Auto-Merge: off`). |
| G1 | How should redirect URI validation avoid breaking RFC 8252 loopback callbacks while rejecting unsafe URLs? | Resolved Dec 31, 2026 10:28:00 AM PST — **Critical**: pass `allowInsecureLocalEndpoints = true` strictly for `redirectUri` and `driveRedirectUri` in `apps/server/src/google/config.ts` and `redirectUri` in `apps/server/src/fitbod/config.ts` (sibling-module parity), permitting `https:` and loopback `http:` while rejecting non-loopback `http://`, invalid URLs, non-HTTP(S) schemes, and embedded credentials; keep `allowInsecureLocalEndpoints` (default `false`) on `authUri`, `tokenUri`, `revokeUri`, and `driveUploadUri`. |
| G2 | How should Google Drive v3 `403` quota/rate-limit errors and `webViewLink` URLs fail safely? | Resolved Dec 31, 2026 10:28:00 AM PST — **Critical**: add `'storage_quota_exceeded'` to `ExportErrorCode`, classify `rateLimitExceeded` / `userRateLimitExceeded` as `rate_limited` (`429`, `requiresReconnect: false`) and `storageQuotaExceeded` as `storage_quota_exceeded` (`403`, `requiresReconnect: false`), and restrict `webViewLink` to `https:` with no embedded credentials and hostname `docs.google.com` or `drive.google.com` (else canonical fallback URL). |
| G3 | How must `wb2 export` enforce safe offline file writes? | Resolved Dec 31, 2026 10:28:00 AM PST — **Critical**: validate `--out` against empty/null bytes, reject symlink path segments via `assertNoUserSymlinkComponents` before any filesystem write, reject overwriting the live SQLite DB file, create parent directories with `0o700`, and write `.xlsx` atomically via a `0o600` temp sibling + `renameSync`. |
| G4 | How should `ExportModal` avoid duplicate banners, stale async mutations, and Safari date-picker dismissal? | Resolved Dec 31, 2026 10:28:00 AM PST — **Critical**: render one `OAuthFeedbackBanner` at a time (inline inside `ExportModal` when open for `'google-drive'` / `'google'`), increment `modalSessionRef` on close to ignore late mutation results/downloads, guard Safari light-dismiss with `if (!dialog.open) return` + `event.target === dialog && isOutside(event)`, and guard non-compact `Reconnect` / modal `Reconnect Google Drive` on `isConfigured` / `oauthConfigured`. |
| G5 | How must `biometric-baseline.ts` and `oauth-callback.ts` preserve existing static ownership invariants? | Resolved Dec 31, 2026 10:28:00 AM PST — **Critical**: keep `apps/server/src/domain/biometric-baseline.ts` provider-agnostic (`google-parsers.test.ts`), compute per-day **Personal Baseline Range** inside `db/fitness-reader/health-readers.ts`, and keep zero `=== 'google-health'` expressions in `routes/oauth-callback.ts` (`oauth-lifecycle.test.ts`). |
| G6 | How should refactored modules maintain comfortable headroom under ESLint `max-lines: 500`? | Resolved Dec 31, 2026 10:28:00 AM PST — **Low-risk**: extract `createWb2ApiErrorFromResponse` in `packages/core/src/api/transport.ts`, `buildValidatedExportWorkbook` in `apps/server/src/routes/export.ts`, unified return in `apps/server/src/google/config.ts`, `apps/server/src/export/rollup-helpers.ts`, `apps/server/src/export/summary-sheet.ts`, `apps/server/src/export/cli.ts`, and `apps/web/src/features/export/ExportModalBanners.tsx` with grouped `ExportFeedbackState`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| `wb2 export` CLI (`Q1`, `G3`) | Offline, cache-first `.xlsx` generation reusing `validateExportWorkbookRequest`, `loadExportData`, and `buildExportWorkbook`; defaults to `./data/exports/<filename>`; symlink-safe atomic `0o700`/`0o600` writes; zero network or Drive upload. |
| Per-day **Personal Baseline Range** & snapshot count (`Q2`, `G5`) | `readDailyMetrics` optionally returns `perDayBaselines` (each day's explicit Google `personalRange` or trailing 30-day p10–p90 ending on that row's date); `Summary Report` remains anchored to `windowEndDate`; `fitbodRowsInRange` counts `workouts`, `personalRecords`, in-window `strengthScoreSnapshots`, and in-window `muscleBalanceSnapshots`. |
| Neutral missing-state callback & top-layer error UX (`Q3`, `G4`, `G5`) | Shared `/auth/google/callback` emits `oauth=google` when `state` is missing/expired (preserving `oauth=google-drive` on `/auth/google-drive/callback` and `pending.tokenSource` on valid state); `ExportModal` renders `OAuthFeedbackBanner` inline for `'google-drive'` / `'google'` feedback while open, suppressing the obscured `AppShell` copy. |
| Drive error & redirect/link hardening (`G1`, `G2`) | `403` `rateLimitExceeded`/`userRateLimitExceeded` -> `rate_limited` (`429`, `requiresReconnect: false`); `403` `storageQuotaExceeded` -> `storage_quota_exceeded` (`403`, `requiresReconnect: false`); `webViewLink` restricted to `docs.google.com`/`drive.google.com` HTTPS with no credentials; loopback-safe `assertSafeOAuthEndpoint(..., true)` on Google, Drive, and Fitbod redirect URIs. |
| Formula, numeric & filename safety | `sanitizeSpreadsheetText` on `Summary Report` PR col 3 subtitle; `finiteOrNull` around `kgToDisplayWeight`/`metersToDisplayDistance` outputs; strip leading dots and dashes in `parseContentDispositionFilename`. |
| Modal polish & modularity (`G4`, `G6`) | Guard non-compact `Reconnect` and error-banner `Reconnect Google Drive` on `isConfigured`; explicitly focus `Full Workbook (6 tabs)` after `showModal()`; guard Safari light-dismiss (`dialog.open`, `event.target === dialog`); ignore late mutation resolutions via `modalSessionRef`; extract `rollup-helpers.ts`, `summary-sheet.ts`, `ExportModalBanners.tsx`, `buildValidatedExportWorkbook`, and `createWb2ApiErrorFromResponse`. |
| Release gate (`Q4`) | Run `Engineering` (`L1`), fresh read-only `Reviewer` (`L2`), fresh read-only `Planner` `Acceptance Check` (`T4`), and `Release` (`T5` `pre-merge`: archive plan, push, sync `#96`, open ready PR, watch CI green), stopping at the human merge gate on `main`. |

## Grill

**Recorded:** Dec 31, 2026 10:28:00 AM PST

### Design tree

```text
Issue #96 (export hardening, modal polish, modularity, tests & wb2 export CLI)
├── @wb2/core contracts & API transport
│   ├── types/export.ts (+ 'storage_quota_exceeded')
│   ├── api/transport.ts (parseContentDispositionFilename strip [.-]+; createWb2ApiErrorFromResponse)
│   └── api/index.ts & api/export-client.ts (deduplicate Wb2ApiError construction)
├── Server & security hardening
│   ├── google/config.ts & fitbod/config.ts (validate redirect URIs loopback-or-HTTPS; unify return)
│   ├── export/google-drive.ts (403 quota/rate-limit non-reconnect; webViewLink host allowlist)
│   ├── shared/oauth-callback.ts & routes/oauth-callback.ts (neutral oauth=google missing/expired state)
│   ├── db/fitness-reader/ (perDayBaselines + muscleBalanceSnapshots window count)
│   ├── export/{data-loader,rollup-helpers,workbook-builder,summary-sheet}.ts (per-day baselines, snapshots, sanitize/finiteOrNull, max-lines split)
│   └── routes/export.ts (shared buildValidatedExportWorkbook preamble)
├── Offline wb2 export CLI (A1)
│   ├── export/cli.ts (strict flags, assertNoUserSymlinkComponents, 0o700/0o600 atomic write)
│   ├── cli.ts (wire export subcommand)
│   └── README.md (document pnpm wb2 export)
├── Web ExportModal & GoogleDriveConnectionCard polish
│   ├── features/sync/{OAuthFeedbackBanner,useOAuthCallbackFeedback}.ts (error-only 'google' source)
│   ├── features/export/GoogleDriveConnectionCard.tsx (isConfigured guard on non-compact Reconnect)
│   ├── features/export/{ExportModal,ExportModalBanners}.tsx (single feedback state, modalSessionRef, showModal focus, Safari target guard, top-layer OAuth banner, isConfigured guard)
│   └── app/AppShell.tsx (avoid duplicate OAuthFeedbackBanner when modal renders it)
└── Automated tests (core, server, CLI, RTL, Playwright E2E)
    ├── packages/core/src/__tests__/export.test.ts
    ├── apps/server/src/__tests__/{export-workbook,export-routes,oauth-parity,cli}.test.ts
    ├── apps/web/src/features/export/__tests__/ExportModal.test.tsx
    └── apps/web/e2e/app-shell.spec.ts
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Validate Google, Drive, and Fitbod redirect URIs via `assertSafeOAuthEndpoint(..., true)` (loopback HTTP or HTTPS, no credentials) without relaxing provider API endpoints | Decisions / Phase 1A |
| G2 | Critical | Classify Drive `403` `rateLimitExceeded` / `userRateLimitExceeded` / `storageQuotaExceeded` as `requiresReconnect: false` and restrict `webViewLink` to `docs.google.com` / `drive.google.com` | Decisions / Phase 1A |
| G3 | Critical | Enforce `assertNoUserSymlinkComponents`, live-DB overwrite guard, and atomic `0o700`/`0o600` writes in `wb2 export` | Decisions / Phase 1A |
| G4 | Critical | Single-instance top-layer `OAuthFeedbackBanner`, `modalSessionRef` stale-mutation guard, Safari `dialog.open` + `event.target === dialog` guard, and `isConfigured` reconnect guards | Decisions / Phase 1B |
| G5 | Critical | Keep `biometric-baseline.ts` provider-agnostic and zero `=== 'google-health'` expressions in `routes/oauth-callback.ts` | Decisions / Phase 1A |
| G6 | Low-risk | Deduplicate `Wb2ApiError`, export route preamble, config return branches, and feedback state; extract `rollup-helpers.ts`, `summary-sheet.ts`, and `ExportModalBanners.tsx` under `max-lines: 500` | Decisions / Phases 1A–1B |

### Remaining (Other → Open Questions)

_(None — all `Q1`–`Q4` decisions were confirmed with the maintainer before Wave 0.)_

## Wave 0: Scope Lock, Plan Authoring & Issue Claim <!-- serial -->

**Triggered by:** User request (`/coordinator` on `#96`) — Dec 31, 2026 10:28:00 AM PST

### Phase 0: Branch, Grilled Plan & Issue Claim

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Planner`) — Dec 31, 2026 10:28:00 AM PST

- [x] Verify `#96` against `main` (`e5b3f58`), fetch `origin`, create branch `chore/export-followup-hardening-and-cli`, and install workspace dependencies (`pnpm install --frozen-lockfile`).
- [x] Lock `Q1`–`Q4` (`A1`–`A4`) decisions with maintainer and run same-turn `## Grill` (`G1`–`G6`, `0` blocking Open Questions).
- [x] Author `plans/export-followup-hardening-and-cli.md` and register in `plans/README.md`.
- [x] Claim Issue `#96` (`@me`, `ready-for-agent`, `work-started`, remove `needs-triage`, and post Wave 0 kickoff comment).
- [x] Verify `node scripts/validate-repo.mjs` exits `0` and commit Wave 0.

#### Verification Plan

- `node scripts/validate-repo.mjs` exits `0` (`9/9` checks).
  - **Result (`exit 0`):** All 9 checks passed (Plan Indexes, Archived Plans Hygiene [35], Repo Skills & CLAUDE.md Import, DESIGN.md Token Parity, Debug Probe Scan, Relative Markdown Links [61 files, 0 broken], Workflow Expression Safety [5 files], Hooks & Glossary `_Avoid_` Scan [22 `_Avoid_` terms], Dependabot Config Policy).
- `git diff --name-only main` lists only `plans/README.md` and `plans/export-followup-hardening-and-cli.md` (untracked `plans/export-followup-hardening-and-cli.md` staged in Wave 0 commit).
- `gh issue edit 96` + `gh issue comment 96` succeeded (`@me`, `ready-for-agent`, `work-started`, comment [`#8262268603`](https://github.com/GCherry/win-by-two/issues/96#issuecomment-8262268603)).

#### Phase Summary

Completed Dec 31, 2026 10:28:54 AM PST — Created branch `chore/export-followup-hardening-and-cli` off `main` (`e5b3f58`), installed workspace dependencies (`pnpm install --frozen-lockfile`, 490 packages), authored and grilled `plans/export-followup-hardening-and-cli.md` (`0` blocking Open Questions), registered it in `plans/README.md`, claimed Issue `#96` (`@me`, `ready-for-agent`, `work-started`, kickoff comment `#8262268603`), and passed `node scripts/validate-repo.mjs` (9/9 checks). Pre-existing legacy section headings in `docs/agents/project-profile.md` left untouched. Handing off (`T2`) to `Engineering` for Wave 1A.

## Wave 1: Hardening, Modal Polish, `wb2 export` CLI & Tests <!-- serial -->

**Triggered by:** Maintainer Wave 0 approval (`A4`) — Dec 31, 2026 10:28:00 AM PST

### Phase 1A: `@wb2/core` & Server Hardening, Modularity Cleanup, `wb2 export` CLI & Server Tests

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 31, 2026 10:29:00 AM PST

- [x] Update `packages/core/src/types/export.ts` (`'storage_quota_exceeded'`), `packages/core/src/api/transport.ts` (strip leading `[.-]+` + `createWb2ApiErrorFromResponse`), `api/index.ts`, `api/export-client.ts`, and `packages/core/src/__tests__/export.test.ts`.
- [x] Validate `redirectUri` and `driveRedirectUri` in `apps/server/src/google/config.ts` (and unify config return) plus `redirectUri` in `apps/server/src/fitbod/config.ts` with `allowInsecureLocalEndpoints = true` strictly for redirect URIs.
- [x] Classify Google Drive v3 `403` `rateLimitExceeded`, `userRateLimitExceeded`, and `storageQuotaExceeded` as `requiresReconnect: false` and restrict `webViewLink` hostnames to `docs.google.com` / `drive.google.com` in `apps/server/src/export/google-drive.ts`.
- [x] Emit neutral `oauth=google` on shared `/auth/google/callback` when `state` is missing/expired (`apps/server/src/shared/oauth-callback.ts`, `apps/server/src/routes/oauth-callback.ts`), preserving `oauth=google-drive` on `/auth/google-drive/callback` and `pending.tokenSource` on valid state.
- [x] Compute true per-day **Personal Baseline Range** values inside `apps/server/src/db/fitness-reader/health-readers.ts`, add in-window `muscleBalanceSnapshots` counting in `training-readers.ts` / `index.ts`, include snapshot tables in `fitbodRowsInRange`, and split `apps/server/src/export/rollup-helpers.ts` from `data-loader.ts`.
- [x] Apply `sanitizeSpreadsheetText` to `Summary Report` col 3 PR subtitle, wrap `kgToDisplayWeight` / `metersToDisplayDistance` outputs in `finiteOrNull`, extract `apps/server/src/export/summary-sheet.ts` from `workbook-builder.ts`, and extract `buildValidatedExportWorkbook` in `apps/server/src/routes/export.ts`.
- [x] Add cache-first offline `.xlsx` `wb2 export` CLI (`apps/server/src/export/cli.ts`), wire in `apps/server/src/cli.ts`, and document in `README.md`.
- [x] Add server/CLI tests across `export-workbook.test.ts`, `export-routes.test.ts`, `oauth-parity.test.ts`, and `cli.test.ts`.

#### Verification Plan

- `pnpm --filter @wb2/core test && pnpm --filter @wb2/server test` exits `0` with all new regression tests passing.
  - **Red first:** Confirmed 6 new regression assertions failed before implementation (`cli.test.ts` `wb2 export --help`, `export-routes.test.ts` `403 rateLimitExceeded` + neutral `oauth=google`, `export-workbook.test.ts` per-day baseline row 5 vs row 6 & day 5 vs day 10, `oauth-parity.test.ts` non-loopback `GOOGLE_REDIRECT_URI`).
  - **Green (full `pnpm verify` exit `0`):** `@wb2/core` `4/4` files (`41/41` tests); `@wb2/server` `43/43` passed files + `3` skipped opt-in live tests (`281` passed, `3` skipped). `oauth-lifecycle.test.ts` (`9/9`), `google-parsers.test.ts` (`8/8`), `security-contracts.test.ts` (`5/5`), `export-workbook.test.ts` (`6/6`), `export-routes.test.ts` (`5/5`), `oauth-parity.test.ts` (`7/7`), and `cli.test.ts` (`8/8`) all passed.

#### Phase Summary

Completed Dec 31, 2026 10:37:36 AM PST — Hardened `@wb2/core` filename sanitization and error creation, Google/Fitbod redirect URI validation, Drive `403` rate-limit/quota classification, `webViewLink` hostname allowlisting, neutral missing-state `/auth/google/callback` dispatch (`oauth=google`), per-day **Personal Baseline Range** calculation in `fitness-reader/health-readers.ts`, snapshot counts in `fitbodRowsInRange`, PR subtitle sanitization, `finiteOrNull` display-unit guards, route preamble extraction, file splits (`rollup-helpers.ts`, `summary-sheet.ts`), and added the offline cache-first `wb2 export` CLI (using direct `lstatSync` to eliminate `existsSync` TOCTOU, symlink checks via `assertNoUserSymlinkComponents`, and atomic `0o700`/`0o600` writes). Documented `pnpm wb2 export` in `README.md`.

### Phase 1B: Web `ExportModal` & `GoogleDriveConnectionCard` Polish, Modularity & Web/E2E Tests

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Engineering`) — Dec 31, 2026 10:32:30 AM PST

- [x] Extend `OAuthFeedbackBanner.tsx` and `useOAuthCallbackFeedback.ts` to support error-only neutral `'google'` feedback (`"Google:"`, no polling/invalidation).
- [x] Guard non-compact `Reconnect` in `GoogleDriveConnectionCard.tsx` and error-banner `Reconnect Google Drive` in `ExportModalBanners.tsx` on `isConfigured` / `oauthConfigured`.
- [x] Extract `ExportModalBanners.tsx`, group feedback into a discriminated union `ExportFeedbackState`, focus `Full Workbook (6 tabs)` on `showModal()`, guard Safari light-dismiss (`dialog.open`, `event.target === dialog`), ignore late mutation resolutions via `modalSessionRef`, and render `OAuthFeedbackBanner` inline inside `ExportModal` (suppressing duplicate in `AppShell`).
- [x] Update `apps/web/src/features/export/__tests__/ExportModal.test.tsx` (disconnect flow, `needs-reconnect`/`expiringSoon`/`!oauthConfigured`, reopen focus, mid-flight close, Safari light-dismiss, top-layer OAuth error banner) and assert Escape dismiss in `apps/web/e2e/app-shell.spec.ts`.

#### Verification Plan

- `pnpm verify`, `pnpm audit --prod --audit-level=high`, `pnpm test:e2e`, and `guard.py --check-probes` all exit `0` with zero ESLint warnings.
  - **`pnpm verify` (`exit 0`):** `eslint .` (`0` errors, `0` warnings — all files under `max-lines: 500`), `pnpm -r typecheck` (`core`, `server`, `web`), `pnpm build` (`core`, `server`, `web` Vite 8.4.4 in `7.47s`), `pnpm -r test` (`@wb2/core`: `41/41`; `@wb2/web`: `9/9` files / `56/56` tests; `@wb2/server`: `43` passed, `3` skipped live / `281` passed, `3` skipped), `node scripts/validate-repo.mjs` (`9/9` checks).
  - **`pnpm audit --prod --audit-level=high` (`exit 0`):** `No known vulnerabilities found`.
  - **`python3 .../guard.py --check-probes` (`exit 0`):** `[PASS] Zero [DEBUG-...] probes detected.`
  - **`pnpm test:e2e` (`exit 0`):** `9 passed (26.4s)` in headless Chromium (including Top Bar Export modal offline `.xlsx` download + `Escape` dismiss).

#### Phase Summary

Completed Dec 31, 2026 10:37:36 AM PST — Applied **Modern Web Guidance** (`light-dismiss-a-dialog`, `dialog`) patterns: added `OAuthFeedbackSource` (`'google'` error-only, no polling), guarded non-compact `Reconnect` and modal error-banner `Reconnect Google Drive` on `isConfigured`/`oauthConfigured`, extracted `ExportModalBanners.tsx` with grouped `ExportFeedbackState`, focused `Full Workbook (6 tabs)` on `showModal()`, guarded Safari light-dismiss on `dialog.open` + `event.target === dialog`, added `modalSessionRef` stale-mutation guard, moved `google-drive` / `google` `OAuthFeedbackBanner` into the open `<dialog>` top layer (`AppShell.tsx`), expanded `ExportModal.test.tsx`, and added `Escape` dismiss assertion to `apps/web/e2e/app-shell.spec.ts`.

## Wave 2: Review, Acceptance Check & PR Release <!-- serial -->

**Triggered by:** Wave 1 completion (`pnpm verify` + `pnpm test:e2e` green) — Dec 31, 2026 10:37:36 AM PST

### Phase 2: Two-Axis `Reviewer` (`L2`), `Planner` `Acceptance Check` (`T4`) & `Release` (`T5` `pre-merge`)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Coordinator`) — Dec 31, 2026 10:37:36 AM PST

- [x] Run fresh read-only `Reviewer` (`L2`) 2-axis code review at verified `HEAD` SHA until both axes are `clean` (`guard.py --check-clean` exit `0`).
- [x] Run fresh read-only `Planner` `Acceptance Check` (`T4`) grading all plan items and all 19 Issue `#96` checkboxes (`met`).
- [x] Archive `plans/export-followup-hardening-and-cli.md` to `plans/archive/`, push branch, sync Issue `#96` checkboxes, open ready PR (`Closes #96`), watch all CI checks green, and halt at the human merge gate (`Auto-Merge: off`).

#### Verification Plan

- **Round 1 `Reviewer` (`L2`) & Fixes (verified at `task-354`, `exit 0`):**
  - Round 1 at `de8e93f` reported `Standards: clean` (0 blocking, 8 non-blocking notes) and `Spec: blocking` (1 blocking `Weak Verification Evidence` in `ExportModal.test.tsx:451-467`, 2 non-blocking notes).
  - Fixed in Round 1 follow-up commit (`9955f6f`):
    - `apps/web/src/features/export/__tests__/ExportModal.test.tsx`: tracked `lateResponse.arrayBuffer()` completion, returned `queryClient` from `renderShell()` to await `queryClient.isMutating() === 0`, flushed a macrotask inside `act()` before asserting `URL.createObjectURL` was not called and reopening, added `await vi.advanceTimersByTimeAsync(2_000)` past `OAUTH_HEALTH_POLL_INTERVAL_MS` on neutral `oauth=google`, and tested programmatic `dialog.close()` (wrapped in `act()`) between `pointerdown` and `pointerup`.
    - `apps/server/src/export/google-drive.ts` & `apps/server/src/__tests__/export-routes.test.ts`: added `!parsed.port` check in `sanitizeHttpsWebViewLink` and tested `https://docs.google.com:8443/spreadsheets/d/sheet-123/edit` rejection.
    - `apps/server/src/export/cli.ts` & `apps/server/src/__tests__/cli.test.ts`: pre-validated `--out` prior to `loadExportData` and resolved `finalPath` prior to `buildExportWorkbook` (using `data.filename`), added `getForbiddenDbPaths` / `canonicalizeCandidatePath` rejecting the live SQLite DB (including `realpathSync` canonicalization) and `-wal`/`-shm`/`-journal` sidecars, switched `fs.writeFileSync` to `flag: 'wx'`, moved `fs.chmodSync(tmpPath, 0o600)` before `fs.renameSync`, and added DB/sidecar overwrite + symlinked `--db` `ELOOP` regression assertions.
    - `apps/web/src/features/sync/OAuthFeedbackBanner.tsx` & `apps/web/src/features/export/ExportModalBanners.tsx`: added optional `embedded` prop (default `false`) to render a single rounded border inside `ExportModal` instead of a double bottom border.
  - **Re-verification (`task-354`, `exit 0`):** `eslint .` (`0` errors, `0` warnings), `pnpm -r typecheck` (`core`, `server`, `web`), `pnpm build` (Vite `8.4.4` in `6.80s`), `@wb2/core` `4/4` files (`41/41` tests), `@wb2/web` `9/9` files (`56/56` tests), `@wb2/server` `43` passed / `3` skipped live (`281` passed, `3` skipped), `node scripts/validate-repo.mjs` (`9/9` checks), `guard.py --check-probes` (`0` probes), `pnpm test:e2e` (`9 passed (20.0s)`).
- **Round 2 `Reviewer` (`L2`) at `9955f6f`:** `Standards: clean` (`0` blocking) and `Spec: clean` (`0` blocking; Round 1 blocking finding resolved). `guard.py --check-clean` exited `0`. Non-blocking deferred disposals recorded in the PR `## Code Review Summary`.
- **Fresh `Planner` `Acceptance Check` (`T4`) at `9955f6f`:** `19/19` Issue `#96` checkboxes graded `met`; Phases `0`, `1A`, `1B`, and Phase `2` review/`T4` checkboxes graded `met` (zero code gaps). `guard.py --check-clean` exited `0` before and after.
- **`Release` (`T5` `pre-merge`):** `origin/main` remained at `e5b3f58` (`0` behind, `3` ahead prior to archival commit); plan archived cleanly to `plans/archive/export-followup-hardening-and-cli.md` with `node scripts/validate-repo.mjs` (`9/9` checks). Push, Issue `#96` checkbox sync, ready PR creation, `ls-remote` match, and CI watch executed in `T5` immediately following this archival commit.

#### Phase Summary

Completed Dec 31, 2026 — Passed Round 2 `Reviewer` (`L2`) (`Standards: clean`, `Spec: clean`, `0` blocking) and `Planner` `Acceptance Check` (`T4`) (`19/19` Issue `#96` checkboxes `met`, zero code gaps) at `9955f6f`, confirmed zero drift on `origin/main` (`e5b3f58`), and archived this plan to `plans/archive/export-followup-hardening-and-cli.md` ahead of push, Issue `#96` sync, ready PR creation, and CI watch (halting at the human merge gate, `Auto-Merge: off`).

## Final Recap

- Completed all 19 items from Issue `#96` (server & security hardening, Web `ExportModal` & `GoogleDriveConnectionCard` polish, modularity splits under ESLint `max-lines: 500`, expanded unit/RTL/E2E test coverage, and offline cache-first `wb2 export` CLI), plus Round 1 `Reviewer` (`L2`) hardening fixes in `9955f6f`.
- Preserved all existing architectural invariants: zero `=== 'google-health'` expressions in `routes/oauth-callback.ts`, provider-agnostic `domain/biometric-baseline.ts`, strict `fitbod/` <-> `google/` isolation, Expo-portable `@wb2/core`, zero SQLite migrations, zero lockfile changes, and untouched `gh-pages` / `oauth-client.json` / `docs/agents/project-profile.md`.
- Verification passed cleanly with zero errors and zero warnings: `pnpm verify` (`eslint`, `typecheck`, `build`, `@wb2/core` `41/41`, `@wb2/web` `56/56`, `@wb2/server` `281` passed / `3` skipped live, `validate-repo.mjs` `9/9`), `pnpm audit --prod --audit-level=high` (`0` vulnerabilities), `guard.py --check-probes` (`0` probes), `pnpm test:e2e` (`9/9` passed), Round 2 `Reviewer` (`L2`) clean on both axes, and `Planner` `Acceptance Check` (`T4`) `19/19` `met`.

## Deployment Plan

- Two-way door PR against `main` (`chore/export-followup-hardening-and-cli`, zero schema migrations, zero lockfile/dependency changes, zero `gh-pages` changes).
- Halt at human merge gate (`Auto-Merge: off` on `main`); after squash-merge, GitHub Actions runs CI/security checks and `issue-hygiene.yml` strips `work-started` upon closure of `#96`.

