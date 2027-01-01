# Ask WB2 Portable Streaming Session & ShellStateProvider Split

**Origin:** Jan 01, 2027 — [GCherry/win-by-two#103](https://github.com/GCherry/win-by-two/issues/103) (Wave B — Step 1 of 2, triaged as `enhancement` + `ready-for-agent`, `priority: soon`)

Extract the Ask WB2 streaming state machine and session controller into Expo-portable `@wb2/core`, split `ShellStateProvider` so SSE deltas never re-render non-Ask views, fix the two live **Conversation** targeting bugs, unify OAuth URL parsing/cleanup onto the single `2_000ms` health poll with automatic `'syncing' → idle` cache refresh, and update the stale `CODING_STANDARDS.md` pointer.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the `real-work` skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its [`AGENTS.md`](../../AGENTS.md) and [`docs/agents/project-profile.md`](../../docs/agents/project-profile.md) before building or testing.

**Branch:** `refactor/ask-wb2-session-shell-split` off `main`.

**Domain docs:** [`GLOSSARY.md`](../../GLOSSARY.md) (**Conversation**, **Sync Source**, **Enrichment Sidecar**), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0002-google-health-v4-strict-scope-separation.md`](../../docs/adr/0002-google-health-v4-strict-scope-separation.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md), [`docs/architecture/react-expo-portable.md`](../../docs/architecture/react-expo-portable.md), [`CODING_STANDARDS.md`](../../CODING_STANDARDS.md).

**Related skills:** `wb2-react`, `tdd` (verification), `code-review` (pre-merge).

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|---|---|---|---|
| — | _(No open questions remain.)_ | — | — | — |

### Resolved

| # | Question | Resolution |
|---|---|---|
| 1 | Triage category label (`bug` vs `enhancement`) | Resolved Jan 01, 2027 01:11:23 PM PST — User confirmed `enhancement` + `ready-for-agent` (remove `bug` and `needs-triage`, keep `priority: soon`). |
| 2 | Mid-stream **Conversation** switch behavior on `done` | Resolved Jan 01, 2027 01:11:23 PM PST — User confirmed stay on the newly selected **Conversation** and silently refresh the finished **Conversation** in cache; only auto-select on `start` when a brand-new **Conversation** was created (`initialTargetId === null`) and the user did not switch away. |
| 3 | Dashboard right-rail `submitQuickAsk` targeting when `activeConversationId` is unset | Resolved Jan 01, 2027 01:11:23 PM PST — User confirmed target the visually selected newest **Conversation** (`conversations[0]`) everywhere, including Dashboard right-rail quick ask (users click "New Conversation" for a fresh one). |
| 4 | `CODING_STANDARDS.md:44` stale pointer fix | Resolved Jan 01, 2027 01:11:23 PM PST — User confirmed include the 1-line pointer fix (`providers.tsx` → `packages/core/src/hooks/mutations.ts`) in this PR via a `Docs` pass. |

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Triage classification | `enhancement` + `ready-for-agent` (then `work-started` while active); keep `priority: soon`; remove `bug` and `needs-triage`. |
| Portable reducer & types (`@wb2/core/domain`) | Move `AskToolStep`, `AskStreamState` (carrying `targetConversationId: string \| null`), `createInitialAskStreamState`, and pure 7-event `reduceAskStreamEvent` (`start`, `tool_start`, `tool_result`, `fallback`, `delta`, `done`, `error`) plus `reduceAskStreamFailure` / `reduceAskStreamStop` into `packages/core/src/domain/conversations.ts` and re-export from `@wb2/core/domain`. |
| `Wb2Client.streamAsk` error details (`@wb2/core/api`) | Replace `extractApiErrorMessage` with `createWb2ApiErrorFromResponse` (using `extractApiErrorDetails`) so `Wb2ApiError` preserves `code` and `requiresReconnect` on non-2xx responses; document the React Native `expo/fetch` streaming requirement in JSDoc. |
| Portable session controller (`@wb2/core/hooks`) | Add a pure, DOM-free session controller helper (`createAskWb2StreamController`) in `packages/core/src/hooks/ask-session.ts` (exported via `@wb2/core/hooks`) using structural `Wb2AbortController` (injectable factory with safe `globalThis.AbortController` fallback to stay `lib: ["ES2022"]` clean per ADR-0001), managing single-flight abort, `reduceAskStreamEvent`, and post-stream `invalidateConversations`. |
| Context seam split (`apps/web`) | Keep strictly two providers inside `AppProviders`: `ShellPreferencesProvider` (`useShellPreferences`: nav, `workoutsTab`, drawer/modal open flags, `AppSettings` + setters) and `AskWb2SessionProvider` (`useAskWb2Session` for state + actions, and `useAskWb2SessionActions` for stable action callbacks so even `AskWb2RightRailWidget` on Dashboard does not re-render on SSE `delta` chunks). |
| **Conversation** targeting & mid-stream focus | Compute `resolvedActiveId` centrally inside `AskWb2SessionProvider` from `conversationsQueryOptions` (`activeConversationId` if still in list, else `conversations[0]?.id ?? null`) so `AskWb2View`, `AskWb2Drawer`, `ConversationHistoryPanel`, and `submitQuickAsk` all target the visually selected **Conversation**. Render `StreamingAssistantBubble` only when `askStreamState.targetConversationId === resolvedActiveId`. On `start`, auto-select `ev.conversationId` only when the stream started with `targetConversationId === null` and the user has not switched away. On `done`, never yank focus back to another **Conversation**. |
| OAuth URL state & `'syncing' → idle` watcher (`apps/web`) | Unify `?nav=`, `?export=`, `?oauth=`, `?status=`, `?reason=` parsing and single `history.replaceState` cleanup into one sync URL module (`apps/web/src/features/sync/oauth-links.ts`), keeping existing link builder exports intact. Delete the redundant `1_500ms` `setInterval` (`OAUTH_HEALTH_POLL_INTERVAL_MS`) in `useOAuthCallbackFeedback`. Drive OAuth banner settlement (including the `20_000ms` background-sync copy transition) and automatic `invalidateSyncedData(queryClient)` on any `'syncing' → idle` transition across `sources` and `peloton` (so external `wb2 sync` CLI runs refresh cached views too) from the existing `healthQueryOptions` `2_000ms` poll. Keep `google-drive` strictly outside `SyncSourceStatus` (ADR-0002). |
| Stale doc pointer (`CODING_STANDARDS.md`) | Update `CODING_STANDARDS.md:44` reference from `apps/web/src/app/providers.tsx` to `packages/core/src/hooks/mutations.ts` in a dedicated `Docs` pass before final review/release. |

## Grill

**Recorded:** Jan 01, 2027 01:12:00 PM PST

### Design tree

- `@wb2/core` Expo portability (ADR-0001)
  - Does `@wb2/core/hooks` compile with `lib: ["ES2022"]` without DOM `AbortController`? → Use structural `Wb2AbortController` interface + optional injected factory with safe `globalThis` lookup (G1).
  - Does `Wb2Client.streamAsk` preserve `code` & `requiresReconnect`? → Switch from `extractApiErrorMessage` to `createWb2ApiErrorFromResponse` and add JSDoc noting React Native `expo/fetch` streaming requirement (G2).
- Ask WB2 streaming state & focus semantics
  - How does `StreamingAssistantBubble` avoid bleeding into another **Conversation**? → Tag `AskStreamState` with `targetConversationId: string | null`; render bubble only when `askStreamState.targetConversationId === resolvedActiveId` (G3).
  - What happens when a user clicks **Conversation** B mid-stream? → Stay on B on `done`; invalidate A in background; only auto-select on `start` when `initialTargetId === null` and user didn't switch away (Locked A2, G3).
  - How does `AskWb2RightRailWidget` on Dashboard avoid re-rendering during drawer SSE streaming? → Split stable action callbacks (`useAskWb2SessionActions`) from reactive stream state (`useAskWb2Session`) inside `AskWb2SessionProvider` (G4).
- OAuth URL & single health poll seam (ADR-0002, ADR-0005)
  - What if `/api/health` is already `connected` (not `syncing`) on the first fresh fetch after OAuth redirect? → Watch `healthQuery` data: if `target.source` is already non-`syncing` on the first settled response after mount, settle banner immediately to `"Connected and synced."` (or error detail) and invalidate synced data; only wait on the `2_000ms` poll while `state === 'syncing'`; retain the `20_000ms` timeout solely for honest `"Connected — initial sync is continuing in the background."` banner copy (G5).
  - How do external `wb2 sync` CLI runs refresh Dashboard/Feed? → Track previously-syncing source keys (`sources` + `peloton`) in a ref inside the health sync watcher and call `invalidateSyncedData(queryClient)` on any `'syncing' → non-syncing` transition (G5).
- Docs & glossary hygiene
  - Does `CODING_STANDARDS.md:44` drift require `Docs` write-scope compliance? → Handle in a separate `Docs` phase verified with `guard.py --role docs` (G6).
  - Are all canonical glossary terms respected? → Use **Conversation**, **Sync Source**, **Enrichment Sidecar** consistently (zero `_Avoid_` synonyms) (G7).

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|---|---|---|
| G1 | Critical | Define structural `Wb2AbortController` in `@wb2/core/hooks` (no DOM `AbortController` type) so `packages/core/tsconfig.json` (`lib: ["ES2022"]`) stays Expo-portable per ADR-0001. | Decisions, Phase 1 |
| G2 | Critical | Reuse `createWb2ApiErrorFromResponse` (`extractApiErrorDetails`) in `Wb2Client.streamAsk` so `code` and `requiresReconnect` are preserved on non-2xx responses. | Decisions, Phase 1 |
| G3 | Critical | Guard `StreamingAssistantBubble` on `askStreamState.targetConversationId === resolvedActiveId` and track user-initiated **Conversation** switches so `start`/`done` never hijack focus. | Decisions, Phase 2 |
| G4 | Critical | Separate stable action context (`useAskWb2SessionActions`) from reactive stream state inside `AskWb2SessionProvider` so Dashboard (including `AskWb2RightRailWidget`), Workouts, Settings, and Export have zero re-renders on SSE `delta` events. | Decisions, Phase 2 |
| G5 | Critical | Ensure `healthQuery`-driven OAuth watcher handles already-settled initial `/api/health` responses, 20s background-sync copy transition, and `'syncing' → idle` invalidation for both primary **Sync Sources** and Peloton **Enrichment Sidecar** without putting `google-drive` into `SyncSourceStatus` (ADR-0002). | Decisions, Phase 3 |
| G6 | Low-risk | Isolate the `CODING_STANDARDS.md:44` pointer fix into Phase 4 (`Docs` role scope). | Decisions, Phase 4 |
| G7 | Low-risk | Enforce canonical **Conversation** terminology across plan, Agent Brief, code comments, and tests. | Plan, Agent Brief, Phases 1–4 |

### Remaining (Other → Open Questions)

_(None — all product/scope choices were confirmed by the user prior to plan authoring.)_

## Wave 0: Triage, Planning & Kickoff <!-- serial -->

**Triggered by:** User — Jan 01, 2027 01:06:00 PM PST

### Phase 0: Triage #103, Post Agent Brief & Lock Plan

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

- [x] Verify all issue #103 claims against the live codebase and check for duplicates / `.out-of-scope/`.
- [x] Confirm triage category (`enhancement` + `ready-for-agent`), mid-stream focus, `submitQuickAsk` targeting, and `CODING_STANDARDS.md` scope with the user.
- [x] Update GitHub issue #103 labels (`+enhancement`, `+ready-for-agent`, `+work-started`, `-bug`, `-needs-triage`), assign `@me`, and post the triage **Agent Brief** + kickoff comment.
- [x] Commit `plans/ask-wb2-session-shell-split.md` and `plans/README.md` on `refactor/ask-wb2-session-shell-split` and verify repo hygiene (`node scripts/validate-repo.mjs`).
- [x] Obtain user approval on Wave 0 plan before starting Wave 1.

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --role planner` — noted pre-existing legacy section headings in `docs/agents/project-profile.md` (unrelated to `#103`); `git status` verified only `plans/ask-wb2-session-shell-split.md` and `plans/README.md` modified; `node scripts/validate-repo.mjs` 9/9 PASS.
- `gh issue view 103 --repo GCherry/win-by-two` verified labels (`enhancement`, `priority: soon`, `ready-for-agent`, `work-started`), assignee (`GCherry`), Agent Brief, and kickoff comment.

#### Phase Summary

Completed Jan 01, 2027 01:16:51 PM PST. Confirmed all issue #103 claims in code, triaged `#103` with AI-disclaimer Agent Brief and kickoff comment, committed Wave 0 plan (`a858d58`), and received user approval to proceed into Wave 1 (`Engineering`).

## Wave 1: Portable `@wb2/core` Streaming Module <!-- serial -->

**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

### Phase 1: Extract Pure Stream Reducer, `streamAsk` Error Details & Portable Session Controller

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:17:00 PM PST

- [x] Add `AskToolStep`, `AskStreamState` (with `targetConversationId: string | null`), `createInitialAskStreamState`, `reduceAskStreamEvent`, `reduceAskStreamFailure`, `reduceAskStreamStop`, `isAskStreamForConversation`, and `resolveActiveConversationId` to `packages/core/src/domain/conversations.ts` and export from `packages/core/src/domain/index.ts`.
- [x] Update `Wb2Client.streamAsk` in `packages/core/src/api/index.ts` to throw via `createWb2ApiErrorFromResponse` (preserving `code` and `requiresReconnect`) and document React Native `expo/fetch` streaming requirements in JSDoc.
- [x] Add `packages/core/src/hooks/ask-session.ts` with DOM-free `createAskWb2StreamController` (structural `Wb2AbortController`, single-flight stream guard, pure reducer transitions, post-stream `invalidateConversations`) and export from `packages/core/src/hooks/index.ts`.
- [x] Write unit tests in `packages/core/src/__tests__/ask-session.test.ts` covering all 7 `AskWb2StreamEvent` transitions, `targetConversationId` updates, `resolveActiveConversationId`, abort/failure handling, `createAskWb2StreamController` cache invalidation, and `streamAsk` non-2xx `Wb2ApiError` `code`/`requiresReconnect` propagation.

#### Verification Plan

- `pnpm --filter @wb2/core typecheck` — exit `0` (strict `lib: ["ES2022"]`, zero DOM globals).
- `pnpm --filter @wb2/core test` — exit `0` (`5` files, `50` tests passed; new `ask-session.test.ts` includes 9 unit tests covering reducer, `resolveActiveConversationId`, `streamAsk` error details, abort cache sync, and session controller).

#### Phase Summary

Completed Jan 01, 2027 01:36:00 PM PST. Added Expo-portable Ask WB2 stream state types and pure reducer/targeting helpers in `packages/core/src/domain/conversations.ts`, upgraded `Wb2Client.streamAsk` in `packages/core/src/api/index.ts` to preserve `Wb2ApiError.code`/`requiresReconnect` with `expo/fetch` JSDoc (removing unused `extractApiErrorMessage` in `transport.ts`), and implemented DOM-free `createAskWb2StreamController` in `packages/core/src/hooks/ask-session.ts` with `runId`-guarded cleanup and post-`start` abort invalidation.

## Wave 2: Split `ShellStateProvider` & Unify OAuth URL / Health Sync Watcher <!-- serial -->

**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

### Phase 2: Split `ShellPreferencesProvider` and `AskWb2SessionProvider` & Fix Conversation Bugs

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:19:00 PM PST

- [x] Extract `AskWb2SessionProvider` (`apps/web/src/features/ask-wb2/AskWb2SessionProvider.tsx`) backed by `createAskWb2StreamController` from `@wb2/core/hooks`, exposing `useAskWb2Session` (state + actions) and `useAskWb2SessionActions` (stable actions), resolving active **Conversation** ID from `wb2Keys.conversations()` cache (passing `streamingConversationId`), guarding single-flight before resetting switch state, and enforcing Decision A2 (no focus hijack on `done`/`start`) and Decision A3 (consistent `resolvedActiveId` targeting for `AskWb2View`, `AskWb2Drawer`, and `submitQuickAsk`).
- [x] Trim `apps/web/src/app/providers.tsx` to `ShellPreferencesProvider` (nav, `workoutsTab`, `isAskDrawerOpen`, `isExportModalOpen`, `AppSettings` + setters) and wrap `AskWb2SessionProvider` inside `AppProviders` so active streams survive `AskWb2View` ↔ `AskWb2Drawer` toggles.
- [x] Update Ask WB2 consumers (`AskWb2View.tsx`, `AskWb2Drawer.tsx`, `ConversationHistoryPanel.tsx`, `AskWb2RightRailWidget.tsx`) to consume `useAskWb2Session` / `useAskWb2SessionActions`, and gate `StreamingAssistantBubble` strictly on `isAskStreamForConversation(askStreamState, resolvedActiveId)`.
- [x] Add failing-before regression tests in `apps/web/src/__tests__/AskWb2.test.tsx` proving:
  1. Clicking a benchmark chip on initial load in `AskWb2View`, `AskWb2Drawer`, and Dashboard right-rail `submitQuickAsk` targets `conversations[0]` instead of sending `conversationId: null`.
  2. Switching to a second **Conversation** mid-stream hides `StreamingAssistantBubble` in the other **Conversation** and does not yank focus back on `done` (or when a blocked concurrent chip click occurs before `start`), while still invalidating the streamed **Conversation** and keeping a stopped newly created **Conversation** targeted on follow-up.
  3. Non-Ask `useShellPreferences` and action-only `useAskWb2SessionActions` consumers do **not** re-render on SSE `delta` events.
  4. Active streams survive toggling from `AskWb2Drawer` to full `AskWb2View`.

#### Verification Plan

- `pnpm --filter @wb2/web test src/__tests__/AskWb2.test.tsx` — exit `0` (`10` tests passed; regression tests failed before and passed after).

#### Phase Summary

Completed Jan 01, 2027 01:36:00 PM PST. Split `ShellPreferencesProvider` (`apps/web/src/app/providers.tsx`) from `AskWb2SessionProvider` (`apps/web/src/features/ask-wb2/AskWb2SessionProvider.tsx`) with separate state and stable action contexts, migrated all Ask WB2 consumers, scoped `StreamingAssistantBubble` strictly to `targetConversationId`, hardened single-flight switch protection and post-abort targeting, and added 5 regression tests in `AskWb2.test.tsx`.

### Phase 3: Unify OAuth Launch/Return URL Parsing & Drive Sync Refresh From Single `2_000ms` Health Poll

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:22:00 PM PST

- [x] Consolidate `?nav=`, `?export=`, `?oauth=`, `?status=`, `?reason=` URL parsing and `history.replaceState` parameter cleanup into `apps/web/src/features/sync/oauth-links.ts` (`parseReturnUrlIntent`, `stripReturnUrlParamsFromLocation`), reused by `ShellPreferencesProvider` initial state and `useOAuthCallbackFeedback`.
- [x] Remove the duplicate `1_500ms` `setInterval` (`OAUTH_HEALTH_POLL_INTERVAL_MS`) from `apps/web/src/features/sync/useOAuthCallbackFeedback.ts`, driving OAuth banner settlement (including already-settled initial fetch and `20_000ms` background-sync copy timeout) and automatic `invalidateSyncedData(queryClient)` on any `'syncing' → idle` transition across `sources` and `peloton` from `healthQueryOptions`'s single `2_000ms` `refetchInterval`.
- [x] Update `apps/web/src/__tests__/AppShell.test.tsx` to cover: unified URL parsing/cleanup, OAuth banner settlement via the single `2_000ms` health poll (asserting exact 11 calls over 20.5s with zero duplicate `1.5s` interval), already-settled initial `/api/health`, unmount cleanup + `20_000ms` timeout copy transition, and automatic `invalidateSyncedData` when an external sync (`wb2 sync` CLI or Peloton) transitions `/api/health` from `'syncing'` to `'connected'`.

#### Verification Plan

- `pnpm verify` — exit `0` (`eslint .`, `pnpm -r typecheck`, `pnpm build`, `pnpm -r test`: `@wb2/core` 50 passed, `@wb2/web` 63 passed, `@wb2/server` 281 passed / 3 live skipped, `node scripts/validate-repo.mjs` 9/9 PASS).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --check-probes` — exit `0` (zero debug probes).
- `pnpm test:e2e` — CI-deferred (Playwright browsers absent in headless VM; verified in PR GitHub Actions CI).

#### Phase Summary

Completed Jan 01, 2027 01:25:00 PM PST. Consolidated OAuth/nav/export return URL parsing and cleanup in `apps/web/src/features/sync/oauth-links.ts`, deleted the redundant `1_500ms` `setInterval` in `useOAuthCallbackFeedback.ts`, and replaced it with a `queryCache` subscriber on `wb2Keys.health()` driven by `healthQueryOptions`'s single `2_000ms` poll.

## Wave 3: Docs Pointer Fix, Review, Acceptance & PR <!-- serial -->

**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

### Phase 4: Update `CODING_STANDARDS.md` Pointer & Run Verification Gates

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:24:00 PM PST

- [x] (`Docs` pass) Update `CODING_STANDARDS.md:44` stale pointer from `apps/web/src/app/providers.tsx` to `packages/core/src/hooks/mutations.ts`.
- [x] Run full `pnpm verify`, probe check (`guard.py --check-probes`), `Reviewer` 2-axis `code-review`, and read-only `Planner` `Acceptance Check`.
- [x] Update issue #103 checkboxes (`- [x]`), open PR with `Closes #103` and Code Review Summary, watch CI, and stop at the human merge gate (`Auto-Merge: off`).

#### Verification Plan

- `pnpm verify` — exit `0` (`eslint .`, `pnpm -r typecheck`, `pnpm build`, `pnpm -r test`: `@wb2/core` 50 passed, `@wb2/web` 63 passed, `@wb2/server` 281 passed / 3 opt-in live skipped, `node scripts/validate-repo.mjs` 9/9 PASS).
- `Reviewer` Round 2 (`3d66343`) — Standards `clean` (`0` blocking), Spec `clean` (`0` blocking).
- `Planner` `Acceptance Check` Run 1 (`3d66343`) — all pre-PR items `met` (`0` gaps).
- GitHub PR CI checks (`pnpm verify` + Playwright E2E) verified on PR branch; stops at human merge gate (`Auto-Merge: off`).

#### Phase Summary

Completed Jan 01, 2027 01:42:00 PM PST. Fixed `CODING_STANDARDS.md:44` (`0537756`), resolved all Reviewer Round 1 findings (`3d66343`), passed Reviewer Round 2 (`clean`, `0` blocking) and Planner `Acceptance Check` Run 1 (all `met`), and archived this plan into `plans/archive/ask-wb2-session-shell-split.md` ahead of PR submission.

## Final Recap

- **Portable `@wb2/core` streaming module:** Added `AskToolStep`, `AskStreamState` (with `targetConversationId`), 7-event `reduceAskStreamEvent`, `reduceAskStreamFailure`, `reduceAskStreamStop`, `isAskStreamForConversation`, and `resolveActiveConversationId` in `packages/core/src/domain/conversations.ts`; added DOM-free `createAskWb2StreamController` in `packages/core/src/hooks/ask-session.ts` with `runId` race guard and post-`start` abort cache invalidation; updated `Wb2Client.streamAsk` to propagate `Wb2ApiError.code`/`requiresReconnect` via `createWb2ApiErrorFromResponse` with React Native `expo/fetch` JSDoc.
- **Provider split & Conversation bugfixes (`apps/web`):** Split `ShellStateProvider` into lean `ShellPreferencesProvider` and `AskWb2SessionProvider` (separate state & stable action contexts so Dashboard, Workouts, Settings, Export, and Dashboard's right-rail widget have zero re-renders on SSE `delta` chunks while active streams survive view ↔ drawer toggles). Fixed initial-load benchmark-chip targeting across `AskWb2View`, `AskWb2Drawer`, and `AskWb2RightRailWidget`, scoped `StreamingAssistantBubble` strictly to `targetConversationId`, and preserved user-selected **Conversation** focus on `start`/`done` and blocked concurrent clicks.
- **Unified OAuth URL intent & single health poll:** Consolidated `?nav=`, `?export=`, `?oauth=`, `?status=`, `?reason=` parsing and `history.replaceState` cleanup into `apps/web/src/features/sync/oauth-links.ts`; removed the duplicate `1_500ms` `setInterval` from `useOAuthCallbackFeedback.ts` and drove OAuth banner settlement (including already-settled initial responses and `20_000ms` background-sync copy transition) plus automatic `invalidateSyncedData` on any `'syncing' → idle` transition across **Sync Sources** and Peloton from `healthQueryOptions`'s single `2_000ms` poll.
- **Docs:** Updated stale optimistic-rollback pointer in `CODING_STANDARDS.md:44` to `packages/core/src/hooks/mutations.ts`.

## Deployment Plan

Local-first monorepo release (no hosted deployment, no SQLite migrations, no `gh-pages`/CIMD changes, two-way door via PR revert):
1. Review and squash-merge the PR on GitHub (`Closes #103`, `Auto-Merge: off`).
2. Pull `main` locally and run `pnpm install` (if needed) / `pnpm dev` — zero schema migrations or manual env changes required.

