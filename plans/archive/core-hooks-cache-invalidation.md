# Deepen `@wb2/core/hooks` Cache Invalidation & Optimistic Settings Rollback

**Origin:** Dec 27, 2026 — Issue [#101](https://github.com/GCherry/win-by-two/issues/101) (`bug`, `priority: soon`), triaged and claimed after PR #106 (`cea7f28`) merged #99.

Deepen `@wb2/core/hooks` so mutation option builders own canonical cache invalidation, cache updates, deleted **Conversation** detail removal, and `updateSettings` optimistic merge/empty-cache rollback, export canonical disconnected `DEFAULT_SYNC_SOURCES` and settings helpers from `@wb2/core/domain`, fix the 2-of-7 stale-cache bug in Ask WB2 sync buttons, and migrate all 12 web callers.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its `AGENTS.md` before building or testing.

**Branch:** `fix/core-hooks-cache-invalidation` off `main` (`cea7f28`).

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/architecture/react-expo-portable.md`](../../docs/architecture/react-expo-portable.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md).

**Related skills:** `tdd`, `code-review`, `wb2-react`, `real-work`.

## Open Questions

_(None — all design decisions are locked below or verified against repository facts.)_

### Resolved

| # | Question | Resolution |
|---|---|---|
| G1 | Should cache-managing `*MutationOptions` builders require `queryClient` and always run canonical cache updates before caller callbacks? | Resolved Dec 27, 2026 10:05:30 PM UTC — **Critical**: yes, all 14 cache-managing builders accept `(client, queryClient, callbacks?)` and compose caller `onSuccess`/`onError`/`onSettled` after canonical cache logic so spreading options can never silently drop invalidation. |
| G2 | Where should `updateSettings` optimistic merge and empty-cache `onError` rollback live? | Resolved Dec 27, 2026 10:05:30 PM UTC — **Critical**: in `@wb2/core/hooks` using `normalizeAppSettings` / `mergeAppSettings` from `@wb2/core/domain` with empty `updatedAt: ''` default (no synthetic timestamps), preserving `updatedAt`, and removing `wb2Keys.settings()` (`exact: true`) when `prev === undefined` per `CODING_STANDARDS.md` Section 5. |
| G3 | How should `deleteConversation` and `clearConversations` clean up cached **Conversation** details? | Resolved Dec 27, 2026 10:05:30 PM UTC — **Critical**: cancel and remove deleted detail cache entries (`removeConversationDetail` / `removeAllConversationDetails`) and invalidate `wb2Keys.conversations()` with `exact: true` so deleted threads never trigger 404 refetches or disturb unrelated cached threads. |
| G4 | Should `packages/core/src/hooks/` be split internally? | Resolved Dec 27, 2026 10:05:30 PM UTC — **Low-risk**: split internally into `keys.ts`, `mutations.ts`, and `index.ts` re-exported through the existing `@wb2/core/hooks` subpath export to keep every file well under ESLint's 500-line `max-lines` limit. |
| G5 | Should canonical invalidation helpers be exported directly for non-mutation callers? | Resolved Dec 27, 2026 10:05:30 PM UTC — **Low-risk**: export `invalidateSyncedData`, `invalidateDedupData`, `invalidateConversations`, `removeConversationDetail`, `removeAllConversationDetails`, and `invalidateGoogleDriveExportStatus` so `useOAuthCallbackFeedback` and `startAskStream` reuse the exact same key groups. |
| G6 | Should cache-neutral builders take an unused `queryClient` parameter? | Resolved Dec 27, 2026 10:05:30 PM UTC — **Low-risk**: keep `testLlmConnectionMutationOptions` and `exportXlsxMutationOptions` on `(client, callbacks?)` without an unused `queryClient`. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Category & state labels | Issue #101 normalized to single category `bug`, `ready-for-agent`, `work-started`, `priority: soon` (`enhancement` and `needs-triage` removed). |
| Domain defaults & helpers | Export frozen `DEFAULT_SYNC_SOURCES`, `normalizeAppSettings(candidate?)` (`updatedAt: ''` default), and `mergeAppSettings(current, patch)` (preserving `current.updatedAt`) from `packages/core/src/domain/index.ts`. |
| Hooks internal layout | Keep `@wb2/core/hooks` subpath unchanged in `packages/core/package.json`; split internally into `keys.ts`, `mutations.ts`, and `index.ts` (`export * from './keys.js'; export * from './mutations.js';`). |
| Canonical invalidation groups | Sync/disconnect (`triggerSync`, `triggerParallelSync`, `disconnectSource`): all 7 synced roots (`health`, `dashboards`, `feeds`, `workoutDetails`, `activityDetails`, `personalRecordsAll`, `biometricsAll`) on `onSettled`. **Deduplication Override** (`upsertDedupOverride`, `deleteDedupOverride`): 4 roots (`feeds`, `dashboards`, `workoutDetails`, `activityDetails`) on `onSuccess`. **Conversation**: list + target detail (`exact: true`); delete/clear cancel & remove deleted details + exact-invalidate list. Google Drive: `disconnectGoogleDrive` invalidates `googleDriveExportStatus` on `onSettled`; `exportGoogleSheets` invalidates on `Wb2ApiError` with `requiresReconnect: true`. LLM: `updateLlmSettings`/`clearLlmApiKey` set `llmSettings` cache on `onSuccess`. |
| Optimistic settings lifecycle | `updateSettingsMutationOptions` owns `onMutate` (cancel, snapshot `prev`, optimistic `mergeAppSettings`), `onSuccess` (normalize response, invalidate `dashboards` only when `input.targets !== undefined`), and `onError` (restore `prev` when defined, else `removeQueries({ queryKey: wb2Keys.settings(), exact: true })`). Caller callbacks cannot override `onMutate`. |
| Callback composition | `composeMutationCallbacks` executes core cache callbacks before caller `onSuccess`/`onError`/`onSettled`, forwarding all 4 TanStack Query v5 callback arguments. |
| Cache-neutral builders | `testLlmConnectionMutationOptions(client, callbacks?)` and `exportXlsxMutationOptions(client, callbacks?)` omit `queryClient` and still support callback composition. |
| Web ownership | Migrate all 12 `apps/web/src/` callers so zero direct `queryClient.invalidateQueries`/`setQueryData`/`removeQueries` calls and zero `DEFAULT_SOURCES`/`FALLBACK_SOURCES` duplicates remain in production web source. |
| Out of scope | Zero SQLite schema/migration edits, zero `apps/server/` changes, zero `package.json`/`pnpm-lock.yaml` changes, zero new `@wb2/core` subpath exports, zero `gh-pages`/`oauth-client.json` changes, zero work from `#97`, `#98`, `#100`, or `#102`–`#104`. |

## Grill

**Recorded:** Dec 27, 2026 10:05:30 PM UTC

### Design tree

```text
Issue #101 (deepen @wb2/core/hooks + fix 2-of-7 Ask WB2 stale-cache bug)
├── @wb2/core/domain canonical defaults & settings helpers
│   ├── Frozen DEFAULT_SYNC_SOURCES (fitbod, google-health disconnected)
│   ├── normalizeAppSettings (updatedAt: '' default, never synthetic clock)
│   └── mergeAppSettings (preserves current.updatedAt, shallow-merges targets)
├── @wb2/core/hooks internal split (subpath exports unchanged)
│   ├── keys.ts: wb2Keys, key groups, canonical invalidation/removal helpers
│   ├── mutations.ts: types, composeMutationCallbacks, 16 deepened builders
│   └── index.ts: *QueryOptions + re-exports from keys.ts and mutations.ts
├── Conversation & Settings cache invariants
│   ├── deleteConversation / clearConversations cancel & remove detail entries + exact list invalidate
│   └── updateSettings owns onMutate + normalize onSuccess + empty-cache removeQueries onError
└── Web caller migration (12 files) & verification
    ├── Ask WB2 NoLlmPanel & AskWb2RightRailWidget (fixes 2-of-7 bug)
    ├── AppShell, useOAuthCallbackFeedback, providers, DataSourcesPanel, AskWb2View,
    │   ConversationHistoryPanel, ActivityFeedList, LlmProviderPanel,
    │   GoogleDriveConnectionCard, ExportModal
    └── Headless QueryClient tests (packages/core) + failing-before web regression test
```

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Require `queryClient` on all 14 cache-managing builders and run core callbacks before caller callbacks | Decisions / Phase 2 |
| G2 | Critical | Own `updateSettings` `onMutate`, response normalization, and empty-cache `removeQueries` rollback in `@wb2/core/hooks` with zero synthetic timestamps (`CODING_STANDARDS.md` Section 5) | Decisions / Phase 2 |
| G3 | Critical | Cancel and remove deleted **Conversation** detail entries on `deleteConversation`/`clearConversations` + exact-invalidate list to prevent 404 refetches | Decisions / Phase 2 |
| G4 | Low-risk | Split `packages/core/src/hooks/` internally into `keys.ts`, `mutations.ts`, and `index.ts` under ESLint's 500-line `max-lines` limit | Decisions / Phase 2 |
| G5 | Low-risk | Export canonical invalidation/removal helpers for non-mutation callers (`useOAuthCallbackFeedback`, `startAskStream`) | Decisions / Phase 2 |
| G6 | Low-risk | Keep cache-neutral `testLlmConnectionMutationOptions` and `exportXlsxMutationOptions` on `(client, callbacks?)` without an unused `queryClient` parameter | Decisions / Phase 2 |

### Remaining (Other → Open Questions)

_(None — zero `Other` recommendations or blocking Open Questions remain.)_

## Wave 0: Triage & Plan <!-- serial -->

**Triggered by:** Parent agent (Planner) — Dec 27, 2026 10:05:30 PM UTC

### Phase 0: Issue Triage, Claim & Grilled Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Planner) — Dec 27, 2026 10:05:30 PM UTC

- [x] Create branch `fix/core-hooks-cache-invalidation` off `main` (`cea7f28`) and run `pnpm install --frozen-lockfile`
- [x] Normalize `#101` labels to single category `bug`, add `ready-for-agent` and `work-started`, assign `@me`
- [x] Post durable AI-disclaimed Agent Brief and kickoff comments on `#101`
- [x] Author and same-turn grill `plans/core-hooks-cache-invalidation.md`, update `plans/README.md`

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` exits `0`.

#### Phase Summary

Issue `#101` triaged (`bug`, `ready-for-agent`, `work-started`, `priority: soon`), assigned to `@me`, durable Agent Brief and kickoff comments posted, dependencies installed (`489` packages), plan authored and grilled with `0` blocking Open Questions.

## Wave 1: Regression Tests, Implementation & Verification <!-- serial -->

**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 10:05:30 PM UTC

### Phase 1: Failing-Before Regression Tests (Red)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 10:05:30 PM UTC

- [x] Add regression tests in `apps/web/src/__tests__/AskWb2.test.tsx` verifying `Refresh / Sync` in both `AskWb2RightRailWidget` and `NoLlmPanel` invalidates all 7 synced query roots (asserting `isInvalidated === true` on the 6 inactive cached queries and spy assertion on `invalidateQueries` for all 7 keys including active `wb2Keys.health()`)
- [x] Run `pnpm --filter @wb2/web test -- src/__tests__/AskWb2.test.tsx` and verify failure on the 5 missing synced keys before modifying production code

#### Verification Plan

- `pnpm --filter @wb2/web test -- src/__tests__/AskWb2.test.tsx` fails cleanly on the 5 un-invalidated query roots (`feed`, `workoutDetail`, `activityDetail`, `personalRecords`, `biometrics`).
  - **Result (`exit 1`):** Confirmed both `AskWb2RightRailWidget` and `NoLlmPanel` tests failed as expected (`2 failed | 44 passed (46)` across 6 files; `AssertionError: expected "invalidateQueries" to be called with arguments: [ { queryKey: [ 'wb2', 'feed' ] } ]`; received only `['wb2', 'health']` and `['wb2', 'dashboard']`).

#### Phase Summary

Added failing-before `it.each` regression tests for `AskWb2RightRailWidget` and `NoLlmPanel` in `apps/web/src/__tests__/AskWb2.test.tsx` reproducing the live 2-of-7 stale-cache bug before editing production code.

### Phase 2: Core Domain/Hooks Deepening, Headless Tests & Web Migration (Green)

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Parent agent (Engineering) — Dec 27, 2026 10:05:30 PM UTC

- [x] Export frozen `DEFAULT_SYNC_SOURCES`, `normalizeAppSettings`, and `mergeAppSettings` from `packages/core/src/domain/index.ts`
- [x] Split `packages/core/src/hooks/` into `keys.ts`, `mutations.ts`, and `index.ts` with canonical helpers, types, callback composition, and all 16 deepened `*MutationOptions` builders (preserving `./hooks` export unchanged)
- [x] Update existing mutation builder calls in `packages/core/src/__tests__/core.test.ts` and `packages/core/src/__tests__/export.test.ts` and add comprehensive headless `QueryClient` tests in `packages/core/src/__tests__/hooks.test.ts`
- [x] Migrate all 12 `apps/web/src/` callers (`AppShell.tsx`, `useOAuthCallbackFeedback.ts`, `providers.tsx`, `DataSourcesPanel.tsx`, `NoLlmPanel.tsx`, `AskWb2RightRailWidget.tsx`, `AskWb2View.tsx`, `ConversationHistoryPanel.tsx`, `ActivityFeedList.tsx`, `LlmProviderPanel.tsx`, `GoogleDriveConnectionCard.tsx`, `ExportModal.tsx`)
- [x] Verify full suite (`pnpm verify && pnpm exec eslint . --max-warnings 0`), static ownership `rg` checks, and `guard.py` (`--check-probes`, `--role engineering`)

#### Verification Plan

- `pnpm verify && pnpm exec eslint . --max-warnings 0` exits `0`
  - **Result (`exit 0`):**
    - `packages/core`: `4 passed (4)` test files, `40 passed (40)` tests (`hooks.test.ts`: 8, `core.test.ts`: 20, `core.pbt.test.ts`: 8, `export.test.ts`: 4)
    - `apps/server`: `32 passed | 2 skipped (34)` test files, `212 passed | 2 skipped (214)` tests (opt-in live smoke tests `fitbod.live.test.ts` and `google.live.test.ts` skipped as expected)
    - `apps/web`: `6 passed (6)` test files, `46 passed (46)` tests (including both previously failing `AskWb2.test.tsx` regression tests)
    - `pnpm validate:repo`: `9/9` checks PASS (`plan-indexes`, `archived-plans`: 27 checked, `repo-skills`: 2 checked, `design-tokens`, `debug-probes`, `markdown-links`: 50 files / 0 broken, `workflow-expressions`: 5 checked, `hooks-and-glossary`: 18 `_Avoid_` terms, `dependabot-config`: 2 ecosystems)
    - `eslint --max-warnings 0`: exit `0` (`0` errors, `0` warnings)
- `! rg -n "queryClient\.(invalidateQueries|setQueryData|removeQueries)\(" apps/web/src/ --glob "!**/__tests__/**"` exits `0` (zero matches)
- `! rg -n "\b(DEFAULT_SOURCES|FALLBACK_SOURCES)\b" apps/web/src/ --glob "!**/__tests__/**"` exits `0` (zero matches)
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` exits `0` (`[PASS] Zero [DEBUG-...] probes detected.`)
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role engineering --root /home/antigravity/GCherry/win-by-two --base main` exits `0` (`[PASS] Role 'engineering' write-scope check passed.`)

#### Phase Summary

Exported frozen `DEFAULT_SYNC_SOURCES`, `normalizeAppSettings`, and `mergeAppSettings` from `@wb2/core/domain`; split `@wb2/core/hooks` internally into `keys.ts`, `mutations.ts`, and `index.ts` (preserving subpath exports unchanged); deepened all 14 cache-managing and 2 cache-neutral `*MutationOptions` builders with callback composition, deleted **Conversation** detail removal, and `updateSettings` optimistic merge/empty-cache rollback; migrated all 12 `apps/web/src/` callers; updated existing core tests and added 8 headless `QueryClient` tests in `packages/core/src/__tests__/hooks.test.ts`. Full Stage 4 verification passed with zero errors and zero warnings. Skipped: opt-in `*.live.test.ts` smoke tests and Playwright `pnpm test:e2e` (not required by unit/jsdom regression gate; CI covers repo gates).

## Final Recap

- **Bug fixed:** `Refresh / Sync` in both `NoLlmPanel` and `AskWb2RightRailWidget` now invalidates all 7 synced query key roots (`health`, `dashboards`, `feeds`, `workoutDetails`, `activityDetails`, `personalRecordsAll`, `biometricsAll`) via deepened `triggerParallelSyncMutationOptions(wb2Client, queryClient)`.
- **Deepened Expo-portable modules:** `@wb2/core/domain` owns `DEFAULT_SYNC_SOURCES`, `normalizeAppSettings`, and `mergeAppSettings`. `@wb2/core/hooks` (`keys.ts`, `mutations.ts`, `index.ts`) owns canonical cache key groups, invalidation/removal helpers (including canceling and removing deleted **Conversation** details and exact-invalidating the list), callback composition (`composeMutationCallbacks`), and `updateSettings` optimistic merge/empty-cache rollback.
- **Web cleanup:** All 12 `apps/web/src/` callers migrated with zero direct `queryClient.invalidateQueries`/`setQueryData`/`removeQueries` calls and zero duplicate `DEFAULT_SOURCES`/`FALLBACK_SOURCES` arrays remaining in production web source.
- **Scope respected:** Zero changes to `apps/server/`, `package.json`, `pnpm-lock.yaml`, Drizzle migrations/schema, `@wb2/core` subpath exports, `.github/workflows/`, or `gh-pages`/`oauth-client.json`.

## Deployment Plan

- **Release path:** PR from `fix/core-hooks-cache-invalidation` into `main` referencing `Closes #101`.
- **Reversibility:** Two-way door — reverting the PR cleanly restores prior hook wrappers and web callers without schema or data impact.
- **Human merge gate:** `Auto-Merge: off` per `docs/agents/project-profile.md`; stop for human approval and merge after Reviewer, Acceptance Check, and PR CI pass.
- **Post-merge:** Confirm PR CI green on `main`, verify `#101` closes and strip `work-started`, delete remote/local branch.
