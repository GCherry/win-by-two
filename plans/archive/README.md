# Archived Plans

Completed and abandoned `real-work` plans. Active plans live in [`../README.md`](../README.md).

| Plan | Issue | Summary |
|------|-------|---------|
| [agent-docs-and-project-profile.md](agent-docs-and-project-profile.md) | [#65](https://github.com/GCherry/win-by-two/issues/65) | Agent Context Pointer Hub (`AGENTS.md`), `docs/agents/project-profile.md`, `issue-tracker.md` Hygiene, `DESIGN.md:4` Cleanup & `wb2-react` Pruning |
| [ask-wb2-llm-providers.md](ask-wb2-llm-providers.md) | [#21](https://github.com/GCherry/win-by-two/issues/21) | Ask WB2 In-App LLM Providers (Ollama & BYO API Key) + README Refresh |
| [ask-wb2-panel-and-conversations.md](ask-wb2-panel-and-conversations.md) | [#20](https://github.com/GCherry/win-by-two/issues/20) | Ask WB2 Panel, Local Conversation History, and No-LLM Mode |
| [ask-wb2-session-shell-split.md](ask-wb2-session-shell-split.md) | [#103](https://github.com/GCherry/win-by-two/issues/103) | Extract Expo-Portable Ask WB2 Streaming Session Module in `@wb2/core`, Split `ShellStateProvider`, Fix **Conversation** Targeting & Unify OAuth URL / Single Health Poll |
| [cached-fitness-reader.md](cached-fitness-reader.md) | [#97](https://github.com/GCherry/win-by-two/issues/97) | Consolidate Windowed SQLite Fitness Reading into a Deep Cached Fitness Reader Module, Fix Sleep/Baseline Parity & Eliminate Unbounded/`count(*)` Scans |
| [ci-cd-pipeline.md](ci-cd-pipeline.md) | [#25](https://github.com/GCherry/win-by-two/issues/25) | CI/CD Pipeline: Quality Gates, Tests, Security & Vulnerability Scans, and Release Packaging |
| [ci-dependabot-hygiene-and-gating.md](ci-dependabot-hygiene-and-gating.md) | [#64](https://github.com/GCherry/win-by-two/issues/64) | Group Dependabot Majors with Cooldown, Auto-Clean Branches & `work-started` Labels, Cache/Gate CI, `.gitleaks.toml`, and Fail-Closed Dependency Review |
| [cleanup-dependabot-schedule.md](cleanup-dependabot-schedule.md) | [#64](https://github.com/GCherry/win-by-two/issues/64) follow-up | Switch Dependabot Branch Cleanup Workflow from `pull_request_target` to Scheduled + Manual Sweep |
| [core-hooks-cache-invalidation.md](core-hooks-cache-invalidation.md) | [#101](https://github.com/GCherry/win-by-two/issues/101) | Deepen `@wb2/core/hooks` with Canonical Cache Invalidation, Deleted **Conversation** Removal, Optimistic Settings Rollback, `DEFAULT_SYNC_SOURCES` & Fix Ask WB2 2-of-7 Stale-Cache Bug |
| [dedup-atomic-and-workouts-feed-split.md](dedup-atomic-and-workouts-feed-split.md) | [#99](https://github.com/GCherry/win-by-two/issues/99) | Make Deduplication Override Writes Atomic, Narrow `dedup/` Away from PR/Feed Code, Create Acyclic `workouts/feed.ts`, Single-Pass PR Scan & Direct `queryActivityBalance` Aggregation |
| [dedup-keep-both-and-edge-guards.md](dedup-keep-both-and-edge-guards.md) | [#70](https://github.com/GCherry/win-by-two/issues/70) | Fix Deduplication Transitive `keep-both` Bypass, Duration Guards, and UTF-16 Ordering |
| [dependabot-advisories.md](dependabot-advisories.md) | Dependabot advisories | Resolve 3 moderate npm advisories (`uuid`, `esbuild`, `minimatch`) via scoped `pnpm-workspace.yaml` overrides |
| [excel-and-sheets-export.md](excel-and-sheets-export.md) | [#22](https://github.com/GCherry/win-by-two/issues/22) | Excel (`.xlsx`) & Google Sheets Export Modal, Shared `exceljs` 6-Tab Workbook Builder & Isolated `google-drive` OAuth Flow |
| [export-followup-hardening-and-cli.md](export-followup-hardening-and-cli.md) | [#96](https://github.com/GCherry/win-by-two/issues/96) | Export Hardening, Modal Polish, Test Coverage & `wb2 export` CLI |
| [fitbod-mcp-and-parallel-sync.md](fitbod-mcp-and-parallel-sync.md) | [#15](https://github.com/GCherry/win-by-two/issues/15) | Fitbod MCP OAuth (CIMD), Workout / PR / Muscle-Balance / Strength-Score Sync, and Parallel Sync Orchestrator |
| [google-health-oauth-and-sync.md](google-health-oauth-and-sync.md) | [#14](https://github.com/GCherry/win-by-two/issues/14) | Google Health API OAuth, `dailyRollUp` / `reconcile` Sync, and Reconnect UX |
| [integration-live-smoke-and-contract-invariants.md](integration-live-smoke-and-contract-invariants.md) | [#62](https://github.com/GCherry/win-by-two/issues/62) | Integration Live Smoke Tests & Offline API Contract Invariants |
| [main-cockpit-dashboard.md](main-cockpit-dashboard.md) | [#17](https://github.com/GCherry/win-by-two/issues/17) | Main Cockpit Dashboard (Overview Rings, Daily Targets, Dual-Wave Chart, Focus Cards & Right Rail) |
| [oauth-cross-process-refresh-lock.md](oauth-cross-process-refresh-lock.md) | [#72](https://github.com/GCherry/win-by-two/issues/72) | Cross-Process SQLite OAuth Refresh-Token Lock |
| [oauth-ipv6-loopback.md](oauth-ipv6-loopback.md) | [#71](https://github.com/GCherry/win-by-two/issues/71) | Fix IPv6 Loopback Matching (`'[::1]'`) in OAuth Endpoint Guard |
| [oauth-reauth-friction-strategy.md](oauth-reauth-friction-strategy.md) | [#47](https://github.com/GCherry/win-by-two/issues/47) | OAuth Re-Auth Friction Reduction, Multi-Token Google Boundary (`OAuthTokenSource`), Fitbod Discovery Cache / RFC 9207 `iss` & Reconnect UX |
| [parser-ownership-and-google-split.md](parser-ownership-and-google-split.md) | [#100](https://github.com/GCherry/win-by-two/issues/100) | Split Google Parsers by Domain, Decouple `computeBiometricBaseline`, Move `computeSetVolumeKg` to `@wb2/core/domain` & Add Static/PBT Ownership Guards |
| [pbt-fast-check.md](pbt-fast-check.md) | [#69](https://github.com/GCherry/win-by-two/issues/69), [#73](https://github.com/GCherry/win-by-two/issues/73) | Adopt Tier 2 Property-Based Testing (`fast-check`) Across Pure Modules & Fix Boundary Guards |
| [peloton-enrichment-sidecar.md](peloton-enrichment-sidecar.md) | [#121](https://github.com/GCherry/win-by-two/issues/121) | Isolated Peloton **Enrichment Sidecar** (`peloton_workouts`), Dual-Mode Auth0 Lifecycle, Zero-Volume Cardio Tie-Break, Option A2 Matching & UI/CLI/Export Integration |
| [pr-history-body-part-and-like-search.md](pr-history-body-part-and-like-search.md) | [#126](https://github.com/GCherry/win-by-two/issues/126), [#127](https://github.com/GCherry/win-by-two/issues/127) | PR History Body-Part Metadata, Summary Counts, Shared Expo-Portable `LIKE` Search, and Option C Body-Part Summary Strip + Live Autocomplete Combobox |
| [query-dashboard-hardening.md](query-dashboard-hardening.md) | [#79](https://github.com/GCherry/win-by-two/issues/79) | Harden UTC boundary alignment, SQL scaling, fail-closed validation, Google parser ownership, uncapped activity-balance totals, and numeric/tie-break guards |
| [query-dashboard-parity-and-boundary-fixes.md](query-dashboard-parity-and-boundary-fixes.md) | [#60](https://github.com/GCherry/win-by-two/issues/60) | Query-Dashboard Formula Parity & UI/CLI Boundary Fixes |
| [query-layer-cli-ask-wb2.md](query-layer-cli-ask-wb2.md) | [#19](https://github.com/GCherry/win-by-two/issues/19) | Cache-First Typed Read-Only Query Layer, `wb2` Local CLI, and `ask-wb2` Repo Skill |
| [repo-hygiene-validator-and-hooks.md](repo-hygiene-validator-and-hooks.md) | [#63](https://github.com/GCherry/win-by-two/issues/63) | Repo Hygiene Validator (`pnpm validate:repo`), `actionlint` Workflow Gate & `.agents/hooks.json` Guard |
| [resolve-max-lines-lint-warnings.md](resolve-max-lines-lint-warnings.md) | PR [#88](https://github.com/GCherry/win-by-two/pull/88) follow-up | Split All 12 Oversized Production Files to Clear All ESLint `max-lines` Warnings |
| [server-oauth-parity-and-415-guard.md](server-oauth-parity-and-415-guard.md) | [#59](https://github.com/GCherry/win-by-two/issues/59) | Server OAuth/Env/Sync Parity, POSIX DB Hardening & Centralized 415 Guard |
| [sqlite-backup-and-restore.md](sqlite-backup-and-restore.md) | [#46](https://github.com/GCherry/win-by-two/issues/46) | Periodic Scrubbed SQLite Backup Snapshots, Settings UI (with Inline Two-Step Delete), and Verified Offline `wb2 restore` CLI |
| [sqlite-persistence-and-settings.md](sqlite-persistence-and-settings.md) | [#13](https://github.com/GCherry/win-by-two/issues/13) | Local SQLite Persistence, Core Schema, and Settings / Targets Management |
| [tooling-boundaries-and-verify.md](tooling-boundaries-and-verify.md) | [#61](https://github.com/GCherry/win-by-two/issues/61) | Tooling Boundaries, `@wb2/source` Resolution & Compound `verify` |
| [unify-oauth-lifecycle.md](unify-oauth-lifecycle.md) | [#98](https://github.com/GCherry/win-by-two/issues/98) | Unify OAuth Token Lifecycle & Callback State Machine Across Fitbod, Google Health, and Google Drive |
| [unify-query-registry.md](unify-query-registry.md) | [#102](https://github.com/GCherry/win-by-two/issues/102) | Unify Eight-Query Registry, Strict/Lenient Parameter Validation & Shared `QueryExecutionContext` |
| [wb2-workspace-shell.md](wb2-workspace-shell.md) | [#12](https://github.com/GCherry/win-by-two/issues/12) | Initialize WB2 React + TypeScript Workspace, App Shell, DESIGN.md, and `wb2-react` Skill |
| [workouts-biometrics-feed.md](workouts-biometrics-feed.md) | [#18](https://github.com/GCherry/win-by-two/issues/18) | Workouts & Biometrics Feed with Set-by-Set Drill-Down |

## Historical PRs without a plan file

| PR | Issue | Summary |
|----|-------|---------|
| [PR #43](https://github.com/GCherry/win-by-two/pull/43) | [#42](https://github.com/GCherry/win-by-two/issues/42) | Fitbod resumable backfill checkpointing, cache skip, `Retry-After`, and pacing |
| [PR #45](https://github.com/GCherry/win-by-two/pull/45) | [#16](https://github.com/GCherry/win-by-two/issues/16) | Lossless cross-source and in-source deduplication engine with override controls |
