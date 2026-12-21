# Ask WB2 Panel, Local Conversation History, and No-LLM Mode

**Origin:** Dec 21, 2026 — [Issue #20](https://github.com/GCherry/win-by-two/issues/20) (Parent: [#1](https://github.com/GCherry/win-by-two/issues/1); decisions locked in [#3](https://github.com/GCherry/win-by-two/issues/3), [#5](https://github.com/GCherry/win-by-two/issues/5), [#6](https://github.com/GCherry/win-by-two/issues/6))

Build the docked Right-Rail **Ask WB2** panel, expandable slide-over **Conversation** drawer (and full `Ask WB2` nav view), full local SQLite **Conversation** history management, and the first-class **No-LLM** default experience so Ask WB2 is immediately useful without configuring Ollama or an API key.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per `real-work` (Section 3).

**Repo:** `GCherry/win-by-two` (`D:\CodingWorkspace\win-by-two`) — read `AGENTS.md`, `DESIGN.md`, and `.agents/skills/wb2-react/SKILL.md` before building or testing.

**Branch:** `feat/ask-wb2-panel-and-conversations` off `main` (`12bf474`).

**Related skills:** `wb2-react`, `tdd`, `code-review`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Scope boundary with `#21` | Issue `#20` implements the No-LLM native experience, local SQLite **Conversation** persistence, 10-message context-window slicing helper, and clean API/UI extension seams. Live Ollama / BYO API Key streaming and tool-call dispatch belong to `#21`. |
| Zero DB schema migrations | Reuse existing `conversations` and `conversation_messages` tables (`ON DELETE CASCADE`) in `apps/server/src/db/schema.ts` and `0000_fancy_karen_page.sql`. |
| `@wb2/core` Expo portability | Keep `@wb2/core` 100% platform-agnostic (`lib: ["ES2022"]`, `module: "nodenext"`, zero DOM/Node/React-DOM/Recharts imports). |
| Compact provenance & 10-message window | `compactConversationProvenance()` strips empty keys and preserves compact provenance (`queries`, `windowRange`, `from`, `to`, `sources`, `partialSource`, `provider`, `model`); `buildConversationContextWindow()` caps history at the last 10 messages chronologically. |
| Semantic tokens & accessibility | Use semantic Tailwind v4 tokens and `--wb2-*` CSS variables exclusively (zero hardcoded hex colors); keyboard-accessible native `<button>` controls and `Escape`/backdrop dismissal on the slide-over drawer. |

## Wave 1: `@wb2/core` Conversation Contracts & Helpers <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026

### Phase 1: `@wb2/core` Types, Domain Helpers, API Client & TanStack Query Hooks

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->

- [x] Add Conversation DTOs, provenance types, context window types, and `BenchmarkQuestionChip` to `packages/core/src/types/index.ts`.
- [x] Add `CONVERSATION_CONTEXT_WINDOW_SIZE`, `ASK_WB2_BENCHMARK_QUESTIONS` (6 chips), `compactConversationProvenance`, `buildConversationContextWindow`, and `formatConversationAsMarkdown` to `packages/core/src/domain/index.ts`.
- [x] Add `listConversations`, `getConversation`, `createConversation`, `appendConversationMessage`, `deleteConversation`, and `clearConversations` to `Wb2Client` in `packages/core/src/api/index.ts`.
- [x] Add `wb2Keys.conversations()` / `wb2Keys.conversation(id)` and query/mutation options to `packages/core/src/hooks/index.ts`.
- [x] Add unit tests in `packages/core/src/__tests__/core.test.ts` and verify `pnpm --filter @wb2/core build && pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/core test`.

#### Verification Plan

- `corepack pnpm --filter @wb2/core build && corepack pnpm --filter @wb2/core typecheck && corepack pnpm --filter @wb2/core test` — **exit `0`** (`1` test file, `15` tests passed).

#### Phase Summary

Implemented Expo-portable Conversation DTOs, 6 locked benchmark question chips, `compactConversationProvenance`, `buildConversationContextWindow` (10-message cap), `formatConversationAsMarkdown`, `Wb2Client` conversation methods, and `wb2Keys.conversations()` / TanStack Query options in `@wb2/core`.

## Wave 2: Server Conversation Store & Web Ask WB2 UI <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 21, 2026

### Phase 2A: `@wb2/server` SQLite Conversation Store & REST API

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->

- [x] Implement `apps/server/src/conversations/store.ts` with fail-closed validation and Drizzle SQLite CRUD + 10-message context-window helper.
- [x] Mount `/api/conversations` endpoints (`GET`, `POST`, `DELETE`, `GET /:id`, `GET /:id/context`, `POST /:id/messages`, `DELETE /:id`) in `apps/server/src/app.ts` under existing CSRF middleware.
- [x] Add `apps/server/src/__tests__/conversations.test.ts` covering CRUD, restart persistence, 10-message context window slicing, cascade delete, clear-all, and fail-closed `400`/`404`/`415`/`403` errors.

#### Verification Plan

- `corepack pnpm --filter @wb2/server typecheck && corepack pnpm --filter @wb2/server test` — **exit `0`** (`14` test files passed, `1` skipped `fitbod.live.test.ts`; `54` tests passed, `1` skipped).

#### Phase Summary

Implemented `apps/server/src/conversations/store.ts` and mounted `/api/conversations` endpoints in `apps/server/src/app.ts` over the existing `conversations` and `conversation_messages` tables (`ON DELETE CASCADE`, zero migrations) with fail-closed validation and CSRF protection.

### Phase 2B: `@wb2/web` Ask WB2 Right-Rail Widget, Slide-Over Drawer, Full View & No-LLM Mode

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->

- [x] Extend `apps/web/src/app/providers.tsx` with Ask WB2 drawer state (`isAskDrawerOpen`, `activeConversationId`, `openAskDrawer`, `closeAskDrawer`, `setActiveConversationId`).
- [x] Implement `apps/web/src/features/ask-wb2/components/NoLlmPanel.tsx`, `ConversationHistoryPanel.tsx`, `AskWb2RightRailWidget.tsx`, `AskWb2Drawer.tsx`, and `AskWb2View.tsx`.
- [x] Wire `<AskWb2RightRailWidget />` into `DashboardView.tsx` and `<AskWb2View />` + `<AskWb2Drawer />` into `AppShell.tsx`.
- [x] Add `apps/web/src/__tests__/AskWb2.test.tsx` and update `apps/web/src/__tests__/AppShell.test.tsx`.

#### Verification Plan

- Zero hardcoded hex colors in `apps/web/src/features/ask-wb2`.
- `corepack pnpm --filter @wb2/web typecheck && corepack pnpm --filter @wb2/web test` — **exit `0`** (`4` test files, `23` tests passed).

#### Phase Summary

Built the docked Right-Rail `AskWb2RightRailWidget`, slide-over `AskWb2Drawer`, full `AskWb2View`, `NoLlmPanel` (per-source freshness, `Refresh / Sync` CTA, 6 one-click copy benchmark chips), and `ConversationHistoryPanel` (SQLite list/view, 10-message context-window indicator, copy-as-Markdown, single delete, clear-all) using semantic Tailwind v4 tokens only.

## Wave 3: Full Verification, Review & Pre-Merge Prep <!-- serial -->

**Triggered by:** Coordinator (Engineering / Reviewer / Release) — Dec 21, 2026

### Phase 3: Full Workspace Verification, Read-Only Review, Archival & PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->

- [x] Run `pnpm build && pnpm typecheck && pnpm lint && pnpm test`.
- [x] Complete independent read-only `Reviewer` (`code-review`, 2-axis Standards + Spec) on `main...HEAD`.
- [x] Update Issue `#20` checkboxes (`- [x]`), archive `plans/ask-wb2-panel-and-conversations.md` → `plans/archive/ask-wb2-panel-and-conversations.md`, push branch, and open PR with `Closes #20`.

#### Verification Plan

- `corepack pnpm --filter @wb2/core build && corepack pnpm --filter @wb2/server build && corepack pnpm --filter @wb2/web build && corepack pnpm -r typecheck && corepack pnpm lint && corepack pnpm -r test` — **exit `0`**:
  - `@wb2/core`: `1` test file, `15` tests passed
  - `@wb2/server`: `14` test files passed, `1` skipped (`fitbod.live.test.ts`); `54` tests passed, `1` skipped
  - `@wb2/web`: `4` test files, `23` tests passed
  - `tsc` (core, server, web) and `eslint .`: `0` errors, `0` warnings
- Zero hardcoded hex colors in `apps/web/src/features/ask-wb2`.
- Independent read-only `Reviewer` (`code-review`): **`PASS` (Standards) / `PASS` (Spec), `0 blocking findings`** on `64fe845f7e79b62830d6e56e0691a5d9e3e82071`.

## Final Recap

Implemented the docked Right-Rail **Ask WB2** widget, expandable slide-over **Conversation** drawer, full `Ask WB2` nav view, SQLite **Conversation** persistence, and first-class **No-LLM** mode (`#20`) across `@wb2/core`, `@wb2/server`, and `@wb2/web` with zero DB migrations:
- **Expo-portable `@wb2/core`:** Added Conversation DTOs, `ASK_WB2_BENCHMARK_QUESTIONS` (6 chips), `compactConversationProvenance`, `buildConversationContextWindow` (10-message cap), `formatConversationAsMarkdown`, `Wb2Client` conversation methods, and `wb2Keys.conversations()` / TanStack Query options.
- **SQLite API (`@wb2/server`):** Added `apps/server/src/conversations/store.ts` and `/api/conversations` endpoints (`GET`, `POST`, `DELETE`, `GET /:id`, `GET /:id/context`, `POST /:id/messages`, `DELETE /:id`) over existing `conversations` and `conversation_messages` tables (`ON DELETE CASCADE`) with fail-closed validation and CSRF protection.
- **No-LLM & Conversation UI (`@wb2/web`):** Added `AskWb2RightRailWidget` (docked on Dashboard Right Rail), `AskWb2Drawer` (slide-over dialog with `Escape` and backdrop dismissal), `AskWb2View` (Left Icon Rail destination), `NoLlmPanel` (per-source freshness, `Refresh / Sync` CTA, 6 one-click copy chips), and `ConversationHistoryPanel` (SQLite list/view, 10-message context-window indicator, copy-as-Markdown, single delete, confirmed clear-all).

## Deployment Plan

Local-only desktop web application (`127.0.0.1:8765`). Zero DB migrations or environment variable changes required. Two-way door (`Medium` risk): cleanly reversible via PR revert. Merge PR into `main` after human review.
