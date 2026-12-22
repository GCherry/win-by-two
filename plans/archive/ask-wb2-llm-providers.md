# Ask WB2 In-App LLM Providers (Ollama & BYO API Key) + README Refresh

**Origin:** Dec 22, 2026 — [Issue #21](https://github.com/GCherry/win-by-two/issues/21) (Parent: [#1](https://github.com/GCherry/win-by-two/issues/1); decisions locked in [#5](https://github.com/GCherry/win-by-two/issues/5), [#9](https://github.com/GCherry/win-by-two/issues/9), and user answers A1–A5) + user-requested `README.md` update covering recent shipped work.

Wire a zero-dependency server-side `LlmProvider` interface into the Ask WB2 drawer and full view supporting local **Ollama** (with automatic structured snapshot fallback when the selected model does not support tool calling) and **BYO API Key** providers (Gemini, Anthropic, OpenAI, and OpenAI-compatible endpoints) with tool calling over 8 typed read-only SQLite queries, live SSE streaming, collapsible **"Data used"** provenance, and graceful partial-source answers. Refresh `README.md` with everything shipped over the last few weeks (`#16`–`#21`, `#42`, `#48`, `#59`, `#66`).

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last step of every agent, including subagents: mark checkboxes `- [x]`; set phase status; write **Phase Summary**; record **Verification Plan** results. When all phases are done, fill **Final Recap** and **Deployment Plan**, then archive this file per the `real-work` skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md`, `CODING_STANDARDS.md`, `DESIGN.md`, and `.agents/skills/wb2-react/SKILL.md` before building or testing.

**Branch:** `feat/ask-wb2-llm-providers` off `main` (`cb606cf`).

**Domain docs:** `docs/agents/domain.md` (no `GLOSSARY.md` or `docs/adr/` yet; canonical terms from `#6`: Workout, Activity, Health Metric, Conversation).

**Related skills:** `wb2-react`, `tdd`, `code-review`, `real-work`, `unslop`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

- **A1 (Provider SDK):** Zero-dependency native `fetch` adapters behind `LlmProvider` in `apps/server/src/llm/` — resolved Dec 22, 2026 09:47:39 AM PST (user accepted recommendation; zero new npm deps / `pnpm-lock.yaml` churn).
- **A2 (API Key Storage):** Support both `.env` (takes precedence when set and non-empty) and write-only API key entry in Settings persisted in local SQLite (`llm_settings`); never return raw keys to the browser; expose configured/source status (`env | saved | none`) and Clear Saved Key — resolved Dec 22, 2026 09:43:36 AM PST.
- **A3 (Base URL SSRF Policy):** Allow `https://` and `http://` loopback (`localhost`, `127.0.0.1`, `[::1]`, `::1`) by default; allow private RFC1918/ULA/`.local` LAN `http://` only when `WB2_ALLOW_LAN_LLM_URLS=1` (or `true`) in `.env`; always reject embedded credentials, non-`http(s)` protocols, `169.254.0.0/16`, and public `http://` — resolved Dec 22, 2026 09:43:36 AM PST.
- **A4 (8th Query & Benchmark Chips):** Add `exercise-progress` as the 8th typed read-only query across `apps/server/src/query/`, `wb2` CLI, `ask-wb2` skill, and LLM tools; benchmark chips send directly in-chat when an LLM is active while keeping 1-click copy — resolved Dec 22, 2026 09:43:36 AM PST.
- **A5 (Execution Flow):** Author plan, claim `#21`, execute all waves, update `README.md`, run full verification + independent read-only review + acceptance check, archive plan, open ready PR with `Closes #21`, and stop before merge — resolved Dec 22, 2026 09:43:36 AM PST.

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Provider adapters | Zero-dependency native `fetch` adapters in `apps/server/src/llm/providers/` (`ollama`, `openai` / `openai-compatible`, `anthropic`, `gemini`). |
| Secret hygiene | `.env` overrides SQLite `llm_settings`; raw API keys never leave `apps/server` (never in HTTP JSON, logs, errors, `VITE_*`, or browser storage). Gemini uses `x-goog-api-key` header, never `?key=`. |
| URL safety | `assertSafeLlmBaseUrl` enforces HTTPS or loopback HTTP (`127.0.0.1`, `localhost`, `[::1]`, `::1`); LAN HTTP gated on `WB2_ALLOW_LAN_LLM_URLS=1|true`; rejects credentials, non-`http(s)`, `169.254.0.0/16`, and public HTTP. |
| Schema & migrations | Add forward-only Drizzle migration (`0002_*.sql`) creating `llm_settings`. Never edit `0000` or `0001`. |
| Read-only query tools | 8 typed read-only queries (`recent-training`, `muscle-balance`, `exercise-progress`, `recovery`, `activity-balance`, `body-trends`, `rollup`, `status`); zero raw text-to-SQL. |
| Ollama snapshot fallback | On `tools_unsupported` (400 error from Ollama), automatically rebuild system prompt with `buildStructuredSnapshot()`, re-run without `tools`, and record `mode: 'snapshot-fallback'` + `fallbackReason` in provenance. |
| Streaming & provenance | SSE stream (`POST /api/ask/stream`) with events `start | tool_start | tool_result | fallback | delta | done | error`; 10-message context window; collapsible `<details>` **"Data used"** provenance persisted in `conversation_messages.metadata_json`. |
| Expo-portable `@wb2/core` | Pure ES2022 (`lib: ["ES2022"]`, `module: "nodenext"`), zero DOM/Node globals or type references. |
| README refresh | Update `README.md` to cover `#16`–`#21`, `#42`, `#48`, `#59`, `#66`, Ask WB2 LLM setup, `wb2` CLI (8 queries), and doc index links. |

## Grill

**Recorded:** Dec 22, 2026 09:51:45 AM PST

### Design tree

1. LLM adapter transport → **Zero-dep native `fetch`** (A1)
   - Ollama: `/api/tags` discovery + `/api/chat` NDJSON streaming + `tools_unsupported` fallback
   - OpenAI / OpenAI-compatible: `/chat/completions` SSE streaming + `delta.tool_calls` reassembly
   - Anthropic: `/v1/messages` SSE streaming + merged `user` `tool_result` blocks
   - Gemini: `:streamGenerateContent?alt=sse` + `x-goog-api-key` header
2. API key lifecycle → **`.env` precedence + write-only SQLite `llm_settings`** (A2)
3. Base URL SSRF guard → **HTTPS / loopback HTTP; LAN gated on `WB2_ALLOW_LAN_LLM_URLS`** (A3)
4. Query toolset & chip UX → **Add `exercise-progress` (8th tool); direct-ask + copy chips** (A4)
5. Execution & README → **Full end-to-end PR stopping before merge + `README.md` refresh** (A5)

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Handle bracketed `'[::1]'` and `'::1'` in `assertSafeLlmBaseUrl` (per `CODING_STANDARDS.md` §2). | Wave 2B (`url-safety.ts`) |
| G2 | Critical | Keep Gemini API key in `x-goog-api-key` header only; never `?key=`. | Wave 2B (`providers/gemini.ts`) |
| G3 | Critical | Merge multiple Anthropic tool results into one `role: 'user'` message. | Wave 2B (`providers/anthropic.ts`) |
| G4 | Critical | Update `conversations/store.ts` `VALID_QUERY_NAMES` to include `'exercise-progress'` and allow `mode`/`fallbackReason` in provenance metadata. | Wave 2A (`conversations/store.ts`) |
| G5 | Low-risk | Preserve existing tests when `GET /api/llm/settings` returns 404 by defaulting gracefully to `activeProvider: 'none'` in UI while updating test mocks. | Wave 3 |
| G6 | Low-risk | Enforce `EXPECTED_MUTATING_ROUTES` coverage in `security-contracts.test.ts` for all 4 new mutating LLM routes. | Wave 2B |

### Remaining (Other → Open Questions)

None — all decidable product and architecture choices were locked in A1–A5.

## Wave 1: Expo-Portable `@wb2/core` Contracts & Helpers <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 22, 2026 09:51:45 AM PST

### Phase 1: `@wb2/core` Types, Domain Helpers, SSE Parser, API Client & Hooks

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 22, 2026 09:51:45 AM PST

- [x] Add `'exercise-progress'`, `ExerciseProgress*`, `Llm*`, `AskWb2Stream*`, and provenance `mode`/`fallbackReason` types in `packages/core/src/types/index.ts`.
- [x] Add `LLM_PROVIDERS`, `BYO_LLM_PROVIDERS`, `DEFAULT_OLLAMA_BASE_URL`, `DEFAULT_LLM_MODELS`, `parseSseChunk`, and update `compactConversationProvenance`/`formatProvenanceLine` in `packages/core/src/domain/index.ts`.
- [x] Add LLM settings, Ollama model discovery, connection test, and `streamAsk` SSE client (zero DOM globals) in `packages/core/src/api/index.ts`.
- [x] Add `wb2Keys.llmSettings()`, `wb2Keys.ollamaModels()`, and LLM query/mutation options in `packages/core/src/hooks/index.ts`.
- [x] Add unit tests in `packages/core/src/__tests__/core.test.ts`.

#### Verification Plan

- `pnpm --filter @wb2/core build && pnpm --filter @wb2/core typecheck && pnpm --filter @wb2/core test` — **exit `0`** (`1` test file, `20` tests passed).

#### Phase Summary

Implemented Expo-portable `@wb2/core` types for `exercise-progress`, LLM settings/models/tests, and Ask WB2 SSE events; added `parseSseChunk`, LLM constants, and provenance `mode`/`fallbackReason` compaction/formatting; extended `Wb2Client` with safe JSON error extraction and pure-ES2022 UTF-8 `streamAsk`; and added TanStack Query keys/factories plus unit tests.

## Wave 2: Query Layer (`exercise-progress`) & Server LLM Infrastructure <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 22, 2026 09:51:45 AM PST

### Phase 2A: 8th Read-Only Query (`exercise-progress`), CLI, Conversations Validation & `ask-wb2` Skill

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 22, 2026 09:51:45 AM PST

- [x] Add `queryExerciseProgress` to `QUERY_CATALOG`, `runNamedQuery`, `formatQueryResultMarkdown`, and `query/index.ts`.
- [x] Add `--exercise <name>` flag to `apps/server/src/cli.ts`.
- [x] Allow `'exercise-progress'`, `mode`, and `fallbackReason` in `apps/server/src/conversations/store.ts`.
- [x] Update `.agents/skills/ask-wb2/SKILL.md` Query Routing Table with `exercise-progress`.
- [x] Add unit tests in `apps/server/src/__tests__/query.test.ts` and `cli.test.ts`.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/query.test.ts src/__tests__/cli.test.ts src/__tests__/conversations.test.ts` — **exit `0`** (`3` test files, `14` tests passed).

#### Phase Summary

Implemented `queryExerciseProgress` with exact/substring case-insensitive matching, duplicate filtering, Epley estimated 1RM, PR matching, deterministic UTF-16 sorting, and `availableExercises`; wired `--exercise` into `wb2` CLI, allowed `'exercise-progress'` / `mode` / `fallbackReason` in `conversations/store.ts`, and updated `.agents/skills/ask-wb2/SKILL.md`.

### Phase 2B: SQLite Migration, SSRF Guards, Native `fetch` Adapters, Orchestrator & Streaming Routes

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 22, 2026 09:51:45 AM PST

- [x] Add `llmSettings` table to `apps/server/src/db/schema.ts`, generate forward-only `0002_premium_darwin.sql` via `drizzle-kit generate`, and update `db.test.ts`.
- [x] Implement `apps/server/src/llm/` (`url-safety.ts`, `types.ts`, `config.ts`, `stream-utils.ts`, `providers/{ollama,openai,anthropic,gemini,index}.ts`, `tools.ts`, `prompt.ts`, `snapshot.ts`, `orchestrator.ts`).
- [x] Mount `/api/llm/*` and `/api/ask/stream` routes in `apps/server/src/app.ts` and update `security-contracts.test.ts`.
- [x] Add `llm-settings.test.ts`, `llm-providers.test.ts`, and `ask-stream.test.ts`.

#### Verification Plan

- `pnpm --filter @wb2/server typecheck && pnpm --filter @wb2/server test` — **exit `0`** (`20` test files passed, `1` skipped `fitbod.live.test.ts`; `89` tests passed, `1` skipped after `0d8fdec` Round 1 fixes; initial Wave 2B run was `88` passed, `1` skipped).

#### Phase Summary

Added forward-only migration `0002_premium_darwin.sql` (`llm_settings`), SSRF base-URL guard (`assertSafeLlmBaseUrl`), `.env`-precedent write-only secret config, zero-dependency native `fetch` streaming adapters (`ollama`, `openai`/`openai-compatible`, `anthropic`, `gemini`), 8 typed read-only tool executors, automatic Ollama `tools_unsupported` snapshot fallback, cumulative `anyPartialSource` provenance tracking, and CSRF/415-guarded `/api/llm/*` + `/api/ask/stream` routes.

## Wave 3: `@wb2/web` Settings AI Provider Panel & Ask WB2 Streaming UI <!-- serial -->

**Triggered by:** Coordinator (Engineering) — Dec 22, 2026 09:51:45 AM PST

### Phase 3: Settings Panel, Provenance Disclosure, Streaming Drawer & View

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering) — Dec 22, 2026 09:51:45 AM PST

- [x] Build `apps/web/src/features/settings/LlmProviderPanel.tsx` and mount in `SettingsView.tsx`.
- [x] Build `apps/web/src/features/ask-wb2/components/ProvenanceDisclosure.tsx`.
- [x] Extend `apps/web/src/app/providers.tsx` with lifted `askStreamState`, `startAskStream`, `stopAskStream`, and `submitQuickAsk`.
- [x] Update `NoLlmPanel.tsx`, `AskWb2RightRailWidget.tsx`, `ConversationHistoryPanel.tsx`, `AskWb2Drawer.tsx`, and `AskWb2View.tsx`.
- [x] Update `SettingsView.test.tsx`, `AskWb2.test.tsx`, and `apps/web/e2e/app-shell.spec.ts`.

#### Verification Plan

- Zero hardcoded hex colors in `apps/web/src/features/ask-wb2` and `apps/web/src/features/settings` — **exit `0`**.
- `pnpm --filter @wb2/web typecheck && pnpm --filter @wb2/web test` (via full `task-297` / `task-304` runs) — **exit `0`** (`5` test files passed, `35` tests passed; `eslint .` and `tsc -p tsconfig.json` exited `0`).
- `pnpm test:e2e` — **CI-deferred** (`NO_PLAYWRIGHT_CACHE` on local VM; E2E spec updated and will run in GitHub Actions CI).

#### Phase Summary

Added `LlmProviderPanel` (provider selector, Ollama model discovery keeping saved model renderable, write-only BYO key input with privacy notice and Clear Saved Key, Test Connection, server-keyed form state, and `normalizeLlmSettings` guard for partial stubs) and mounted it in `SettingsView.tsx`. Added collapsible **"Data used"** `ProvenanceDisclosure` (`<details>` collapsed by default), lifted streaming state and `submitQuickAsk` into `ShellStateProvider` (`providers.tsx`) removing state-sync `useEffect`s, updated drawer/rail/view/No-LLM components with direct-ask + copy chips and partial-source/fallback notices, and updated unit + E2E tests.

## Wave 4: `.env.example` & Comprehensive `README.md` Refresh <!-- serial -->

**Triggered by:** Coordinator (Docs / Engineering) — Dec 22, 2026 09:51:45 AM PST

### Phase 4: Environment Template & Up-to-Date README

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Docs / Engineering) — Dec 22, 2026 09:51:45 AM PST

- [x] Add commented LLM environment variables to `.env.example`.
- [x] Update `README.md` with shipped features (`#16`–`#21`, `#42`, `#48`, `#59`, `#66`), Ask WB2 LLM setup, local `wb2` CLI (8 queries), and doc links.

#### Verification Plan

- Relative link verification script checked all 8 links in `README.md` — `Missing: []` (**exit `0`**).

#### Phase Summary

Updated `.env.example` with commented Ask WB2 LLM provider environment variables and refreshed `README.md` to cover all shipped features over the last few weeks, local Ollama & BYO API key setup, URL SSRF policy, `wb2` CLI (8 queries including `exercise-progress`), and updated documentation links.

## Wave 5: Full Verification, Read-Only Review, Acceptance Check, Archival & PR <!-- serial -->

**Triggered by:** Coordinator (Engineering / Reviewer / Planner / Release) — Dec 22, 2026 09:51:45 AM PST

### Phase 5: Verification, 2-Axis Review, Acceptance Check & Pre-Merge PR

Status: Complete <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Coordinator (Engineering / Reviewer / Planner / Release) — Dec 22, 2026 09:51:45 AM PST

- [x] Run `pnpm build && pnpm typecheck && pnpm lint && pnpm test` (plus `pnpm test:e2e` if Chromium available) and record exact outputs.
- [x] Independent read-only `Reviewer` (`code-review`, Standards + Spec) passes with `0 blocking findings`.
- [x] Read-only `Planner` `Acceptance Check` grades all items `met`.
- [x] Fill `## Final Recap` + `## Deployment Plan`, archive plan to `plans/archive/ask-wb2-llm-providers.md`, push branch, sync `#21` checkboxes, open PR (`Closes #21`), watch CI, and stop before merge.

#### Verification Plan

- `pnpm build && pnpm typecheck && pnpm lint && pnpm test` (`task-427` on `0d8fdec`) — **exit `0`**:
  - `pnpm build`: `@wb2/core`, `@wb2/server`, `@wb2/web` (Vite 8.4.4, `dist/assets/index-gqZpfyzn.js 890.94 kB`; chunk-size warning only)
  - `pnpm -r typecheck`: `@wb2/core`, `@wb2/server`, `@wb2/web` passed
  - `eslint .`: exit `0`
  - `@wb2/core`: `1` test file passed, `20` tests passed
  - `@wb2/server`: `20 passed | 1 skipped (21)` test files, `89 passed | 1 skipped (90)` tests (`fitbod.live.test.ts` skipped)
  - `@wb2/web`: `5` test files passed, `35` tests passed
  - Hardcoded hex scan in `apps/web/src/features/ask-wb2` and `apps/web/src/features/settings`: clean (`HEX_SCAN_CLEAN`)
  - `git diff pnpm-lock.yaml`: empty (zero new npm dependencies)
  - `pnpm test:e2e`: **CI-deferred** locally (`NO_PLAYWRIGHT_CACHE` on VM); verified via GitHub Actions CI Playwright job on the PR.
- Independent read-only `Reviewer` (`code-review`): Round 1 (`ad07b07`) Axis 2 `PASS` / Axis 1 `FAIL` (3 blocking: `redirect: 'error'`, pre-slice `exercise-progress` metrics, `AbortError` classification) → fixed in `0d8fdec` → Round 2 Axis 1 `PASS` / Axis 2 `PASS`, **`0 blocking findings`**.
- Read-only `Planner` `Acceptance Check` (`0d8fdec`): **`ALL MET`** (Issue #21 AC1–AC5, A1–A5, `README.md` refresh, Phases 1–4 checkboxes).
- Push / remote SHA verification & CI watch recorded on the PR and Issue #21.

#### Phase Summary

Completed Round 1 review fixes (`redirect: 'error'` on all provider fetches, pre-slice `exercise-progress` totals/peaks with `exerciseName` tie-break, `DOMException(..., 'AbortError')` timeout/abort handling, IPv6 unspecified URL checks, ISO date regex escape, snapshot fallback `partialSource` latching, `isReadOnlyQueryTool` SSE guard, React stream lifecycle/race fix, `LlmProviderPanel` mutation error handling + blur/refresh discovery URL + dirty Test Connection hint, `StreamingAssistantBubble` helper, E2E streaming submission, and `README.md` CLI wording), verified clean via `task-427`, passed Round 2 read-only `Reviewer` (`0` blocking) and `Acceptance Check` (`ALL MET`), archived plan to `plans/archive/ask-wb2-llm-providers.md`, and handed off via ready PR closing `#21` (stopping before merge).

## Final Recap

- **Delivered:** Zero-dependency server-side `LlmProvider` interface (`ollama`, `openai`, `openai-compatible`, `anthropic`, `gemini`) with native `fetch` streaming (`redirect: 'error'`), `.env`-precedent write-only SQLite API keys (`llm_settings` via forward-only `0002_premium_darwin.sql`), SSRF URL guard (`WB2_ALLOW_LAN_LLM_URLS`), 8th typed read-only query `exercise-progress` across `query/` / `wb2` CLI / `ask-wb2` skill / LLM tools, automatic Ollama `tools_unsupported` snapshot fallback, collapsible **"Data used"** provenance persisted in `conversation_messages.metadata_json`, Settings AI Provider panel, live SSE streaming in Ask WB2 drawer & view with direct-ask + copy benchmark chips, `.env.example` vars, and a full `README.md` refresh covering `#16`–`#21`, `#42`, `#48`, `#59`, and `#66`.
- **Outcome:** All tests/lint/typecheck/build pass with zero new dependencies; Round 2 code review `PASS` on both axes (`0` blocking); Acceptance Check `ALL MET`; PR opened targeting `main` with `Closes #21`, stopped before merge per `Risk: High` and user decision A5.
- **Follow-ups (non-blocking from Round 2 review):** parse IPv4-mapped hex hextets uniformly in `url-safety.ts`; broaden `redirect: 'error'` assertions across all 4 adapters + `discoverOllamaModels`; handle cancel-during-invalidation edge case in `providers.tsx`; add a pre-slice peak-weight assertion in `query.test.ts`.

## Deployment Plan

- **Risk level:** `High` (adds SQLite `llm_settings` API-key columns and configurable outbound LLM URLs).
- **Database migration:** Forward-only additive Drizzle migration `apps/server/drizzle/0002_premium_darwin.sql` creates `llm_settings`. Existing migrations (`0000`, `0001`) are untouched. Runs automatically via server startup migration flow on local SQLite DB.
- **Environment variables:** Optional — No-LLM mode remains default (`activeProvider: 'none'`). Users opting in via `.env` can set vars documented in `.env.example` (`WB2_LLM_PROVIDER`, `OLLAMA_*`, `GEMINI_*`, `ANTHROPIC_*`, `OPENAI_*`, `OPENAI_COMPATIBLE_*`, `WB2_ALLOW_LAN_LLM_URLS=1`).
- **Rollback (two-way door):** Safe PR revert restores prior server/web behavior cleanly without breaking existing tables (additive `llm_settings` table can remain inert or be dropped manually on local SQLite).
- **Merge gate:** Stop before merge — human review and merge approval required on the PR (`main`).
