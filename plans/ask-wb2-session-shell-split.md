# Ask WB2 Portable Streaming Session & ShellStateProvider Split

**Origin:** Jan 01, 2027 — [GCherry/win-by-two#103](https://github.com/GCherry/win-by-two/issues/103) (Wave B — Step 1 of 2, triaged as `enhancement` + `ready-for-agent`, `priority: soon`)

Extract the Ask WB2 streaming state machine and session controller into Expo-portable `@wb2/core`, split `ShellStateProvider` so SSE deltas never re-render non-Ask views, fix the two live **Conversation** targeting bugs, unify OAuth URL parsing/cleanup onto the single `2_000ms` health poll with automatic `'syncing' → idle` cache refresh, and update the stale `CODING_STANDARDS.md` pointer.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the `real-work` skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read its [`AGENTS.md`](../AGENTS.md) and [`docs/agents/project-profile.md`](../docs/agents/project-profile.md) before building or testing.

**Branch:** `refactor/ask-wb2-session-shell-split` off `main`.

**Domain docs:** [`GLOSSARY.md`](../GLOSSARY.md) (**Conversation**, **Sync Source**, **Enrichment Sidecar**), [`docs/adr/0001-sqlite-si-and-expo-portable-core.md`](../docs/adr/0001-sqlite-si-and-expo-portable-core.md), [`docs/adr/0002-google-health-v4-strict-scope-separation.md`](../docs/adr/0002-google-health-v4-strict-scope-separation.md), [`docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md`](../docs/adr/0005-local-bff-oauth-security-and-cache-first-cli.md), [`docs/architecture/react-expo-portable.md`](../docs/architecture/react-expo-portable.md), [`CODING_STANDARDS.md`](../CODING_STANDARDS.md).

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

Status: In Progress <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

- [x] Verify all issue #103 claims against the live codebase and check for duplicates / `.out-of-scope/`.
- [x] Confirm triage category (`enhancement` + `ready-for-agent`), mid-stream focus, `submitQuickAsk` targeting, and `CODING_STANDARDS.md` scope with the user.
- [x] Update GitHub issue #103 labels (`+enhancement`, `+ready-for-agent`, `+work-started`, `-bug`, `-needs-triage`), assign `@me`, and post the triage **Agent Brief** + kickoff comment.
- [x] Commit `plans/ask-wb2-session-shell-split.md` and `plans/README.md` on `refactor/ask-wb2-session-shell-split` and verify repo hygiene (`node scripts/validate-repo.mjs`).
- [ ] Obtain user approval on Wave 0 plan before starting Wave 1.

#### Verification Plan

- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --root /home/antigravity/GCherry/win-by-two --role planner` exits `0`.
- `gh issue view 103 --repo GCherry/win-by-two --json labels,assignees,comments` shows `enhancement`, `priority: soon`, `ready-for-agent`, `work-started`, assigned to `GCherry`, with the AI-disclaimer Agent Brief and kickoff comment.

#### Phase Summary

_(write when phase completes)_

## Wave 1: Portable `@wb2/core` Streaming Module <!-- serial -->

**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

### Phase 1: Extract Pure Stream Reducer, `streamAsk` Error Details & Portable Session Controller

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

- [ ] Add `AskToolStep`, `AskStreamState` (with `targetConversationId: string | null`), `createInitialAskStreamState`, `reduceAskStreamEvent`, `reduceAskStreamFailure`, and `reduceAskStreamStop` to `packages/core/src/domain/conversations.ts` and export from `packages/core/src/domain/index.ts`.
- [ ] Update `Wb2Client.streamAsk` in `packages/core/src/api/index.ts` to throw via `createWb2ApiErrorFromResponse` (preserving `code` and `requiresReconnect`) and document React Native `expo/fetch` streaming requirements in JSDoc.
- [ ] Add `packages/core/src/hooks/ask-session.ts` with DOM-free `createAskWb2StreamController` (structural `Wb2AbortController`, single-flight stream guard, pure reducer transitions, post-stream `invalidateConversations`) and export from `packages/core/src/hooks/index.ts`.
- [ ] Write unit tests in `packages/core/src/__tests__/core.test.ts` covering all 7 `AskWb2StreamEvent` transitions, `targetConversationId` updates, abort/failure handling, `createAskWb2StreamController` cache invalidation, and `streamAsk` non-2xx `Wb2ApiError` `code`/`requiresReconnect` propagation.

#### Verification Plan

- `pnpm --filter @wb2/core typecheck` exits `0` (verifying zero DOM globals under `lib: ["ES2022"]`).
- `pnpm --filter @wb2/core test` passes including all new reducer, controller, and `streamAsk` error-detail tests.

#### Phase Summary

_(write when phase completes)_

## Wave 2: Split `ShellStateProvider` & Unify OAuth URL / Health Sync Watcher <!-- serial -->

**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

### Phase 2: Split `ShellPreferencesProvider` and `AskWb2SessionProvider` & Fix Conversation Bugs

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

- [ ] Extract `AskWb2SessionProvider` (`apps/web/src/features/ask-wb2/AskWb2SessionProvider.tsx`) backed by `createAskWb2StreamController` from `@wb2/core/hooks`, exposing `useAskWb2Session` (state + actions) and `useAskWb2SessionActions` (stable actions), resolving `resolvedActiveId` from `conversationsQueryOptions`, and enforcing Decision A2 (no focus hijack on `done`) and Decision A3 (consistent `resolvedActiveId` targeting for `AskWb2View`, `AskWb2Drawer`, and `submitQuickAsk`).
- [ ] Trim `apps/web/src/app/providers.tsx` to `ShellPreferencesProvider` (nav, `workoutsTab`, `isAskDrawerOpen`, `isExportModalOpen`, `AppSettings` + setters) and wrap `AskWb2SessionProvider` inside `AppProviders` so active streams survive `AskWb2View` ↔ `AskWb2Drawer` toggles.
- [ ] Update Ask WB2 consumers (`AskWb2View.tsx`, `AskWb2Drawer.tsx`, `ConversationHistoryPanel.tsx`, `AskWb2RightRailWidget.tsx`) to consume `useAskWb2Session` / `useAskWb2SessionActions`, and gate `StreamingAssistantBubble` strictly on `askStreamState.targetConversationId === resolvedActiveId`.
- [ ] Add failing-before regression tests in `apps/web/src/__tests__/AskWb2.test.tsx` proving:
  1. Clicking a benchmark chip on initial load (and via Dashboard right-rail `submitQuickAsk`) targets `conversations[0]` instead of sending `conversationId: null`.
  2. Switching to a second **Conversation** mid-stream hides `StreamingAssistantBubble` in the other **Conversation** and does not yank focus back on `done`, while still invalidating the streamed **Conversation**.
  3. Non-Ask consumers of `useShellPreferences` (e.g., Dashboard / Settings / Export spy) do **not** re-render on SSE `delta` events.

#### Verification Plan

- `pnpm --filter @wb2/web test` passes with all new regression tests green.

#### Phase Summary

_(write when phase completes)_

### Phase 3: Unify OAuth Launch/Return URL Parsing & Drive Sync Refresh From Single `2_000ms` Health Poll

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

- [ ] Consolidate `?nav=`, `?export=`, `?oauth=`, `?status=`, `?reason=` URL parsing and `history.replaceState` parameter cleanup into `apps/web/src/features/sync/oauth-links.ts` (reused by `ShellPreferencesProvider` initial state and `useOAuthCallbackFeedback`).
- [ ] Remove the duplicate `1_500ms` `setInterval` (`OAUTH_HEALTH_POLL_INTERVAL_MS`) from `apps/web/src/features/sync/useOAuthCallbackFeedback.ts`, driving OAuth banner settlement (including already-settled initial fetch and `20_000ms` background-sync copy timeout) and automatic `invalidateSyncedData(queryClient)` on any `'syncing' → idle` transition across `sources` and `peloton` from `healthQueryOptions`'s single `2_000ms` `refetchInterval`.
- [ ] Update `apps/web/src/__tests__/AppShell.test.tsx` to cover: unified URL parsing/cleanup, OAuth banner settlement via the single `2_000ms` health poll, unmount cleanup + `20_000ms` timeout copy transition, and automatic `invalidateSyncedData` when an external sync (`wb2 sync` CLI) transitions `/api/health` from `'syncing'` to `'connected'`.

#### Verification Plan

- `pnpm verify` exits `0` (`lint`, `typecheck`, `build`, `test`, `validate:repo`).
- `pnpm test:e2e` passes (or note explicitly if Playwright browsers are unavailable in headless VM and verify via CI).

#### Phase Summary

_(write when phase completes)_

## Wave 3: Docs Pointer Fix, Review, Acceptance & PR <!-- serial -->

**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

### Phase 4: Update `CODING_STANDARDS.md` Pointer & Run Verification Gates

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent — Jan 01, 2027 01:12:00 PM PST

- [ ] (`Docs` pass) Update `CODING_STANDARDS.md:44` stale pointer from `apps/web/src/app/providers.tsx` to `packages/core/src/hooks/mutations.ts` and verify `guard.py --role docs` on that commit.
- [ ] Run full `pnpm verify`, probe check (`guard.py --check-probes`), `Reviewer` 2-axis `code-review`, and read-only `Planner` `Acceptance Check`.
- [ ] Update issue #103 checkboxes (`- [x]`), open PR with `Closes #103` and Code Review Summary, watch CI, and stop at the human merge gate (`Auto-Merge: off`).

#### Verification Plan

- `pnpm verify` exits `0`.
- `Reviewer` reports `0` blocking findings on Standards and Spec.
- `Planner` `Acceptance Check` grades every phase checkbox and verification item `met`.
- GitHub PR CI checks are green and PR stops cleanly at the human merge gate.

#### Phase Summary

_(write when phase completes)_

## Final Recap

_(write when all phases complete)_

## Deployment Plan

_(write when all phases complete)_
