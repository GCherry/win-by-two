# Fitbod MCP Integration

WB2 integrates with Fitbod's official beta MCP server (`https://fitbod-mcp.fitbod.me/mcp`) through the local server BFF in `apps/server/src/fitbod/`. This document captures the verified transport, OAuth 2.1 CIMD flow, live tool contracts, rate-limit resilience, and known beta constraints reflected in the shipped implementation.

## Implementation Files

- [shared/](../../apps/server/src/shared/) — shared server plumbing (`env.ts`, `oauth-common.ts`, `oauth-errors.ts`, `oauth-lifecycle.ts`, `oauth-callback.ts`, `sync-state.ts`, `http-errors.ts`, `sleep.ts`) reused by Fitbod and Google integrations
- [config.ts](../../apps/server/src/fitbod/config.ts) — defaults, `.env`/`PORT` overrides, and HTTPS endpoint pinning (`assertSafeOAuthEndpoint`)
- [discovery.ts](../../apps/server/src/fitbod/discovery.ts) — RFC 9728 / RFC 8414 discovery, per-`fetchFn` `WeakMap` 1h TTL cache, error invalidation, exact RFC 9207 `issuer` capture
- [oauth.ts](../../apps/server/src/fitbod/oauth.ts) — thin PKCE `S256` adapter over [oauth-lifecycle.ts](../../apps/server/src/shared/oauth-lifecycle.ts) with real-refresh-first token rotation (calling `withTokenRefreshLock` from [db/oauth.ts](../../apps/server/src/db/oauth.ts)), RFC 9207 `iss` validation, and best-effort revocation
- [oauth-callback.ts](../../apps/server/src/routes/oauth-callback.ts) — unified callback handler delegating to [oauth-callback.ts](../../apps/server/src/shared/oauth-callback.ts)
- [client.ts](../../apps/server/src/fitbod/client.ts) — Streamable HTTP MCP client (`@modelcontextprotocol/sdk`), concurrency helper, retry/backoff logic
- [parsers.ts](../../apps/server/src/fitbod/parsers.ts) — structured/JSON MCP payload extraction and SI unit normalization (`kg`, `m`)
- [sync.ts](../../apps/server/src/fitbod/sync.ts) — backfill/incremental/full sync orchestration with in-process `WeakMap` single-flight deduplication (`createDbSingleFlight`), cached detail skip, SQLite checkpointing
- [errors.ts](../../apps/server/src/fitbod/errors.ts) — error classification (`401`/`403`/`invalid_grant`, `429`, `5xx`, network) and `Retry-After` parsing
- [orchestrator.ts](../../apps/server/src/sync/orchestrator.ts) — independent parallel sync across Fitbod and Google Health (`> 60m` stale check)
- [engine.ts](../../apps/server/src/dedup/engine.ts) — lossless cross-source and in-source cardio deduplication
- [fitbod-mcp-and-parallel-sync.md](../../plans/archive/fitbod-mcp-and-parallel-sync.md) — archived implementation plan

## Transport & Protocol

- **Endpoint:** `https://fitbod-mcp.fitbod.me/mcp` (default `FITBOD_MCP_URL`)
- **Transport:** MCP **Streamable HTTP** (`POST`, `GET`, `DELETE`, `OPTIONS` with `MCP-Protocol-Version` and `MCP-Session-Id` headers). Legacy `/sse` is not exposed (`403 cf-mitigated: challenge`).
- **Protocol version:** `MCP-Protocol-Version: 2025-11-25` (`FITBOD_PROTOCOL_VERSION` in [config.ts](../../apps/server/src/fitbod/config.ts)).
- **Authentication gating:** Unauthenticated `GET`, `POST`, and `DELETE` requests to `/mcp` return `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata="https://fitbod-mcp.fitbod.me/.well-known/oauth-protected-resource/mcp", scope="workouts:read"`.

## Why a Local BFF Is Required

Browser-direct requests cannot talk to Fitbod's MCP or OAuth token endpoints:

1. `OPTIONS /mcp` with `Origin: http://localhost:3000` is rejected with `403 {"error":"origin_not_allowed"}` (strict server-side `Origin` allowlist).
2. `OPTIONS https://gate-keeper.fitbod.me/oauth/token` triggers a Cloudflare managed challenge (`403 cf-mitigated: challenge`).
3. Server-side `POST https://gate-keeper.fitbod.me/oauth/token` and header-authenticated MCP calls pass directly without browser `Origin` headers.

All OAuth callbacks, token exchanges, refresh rotations, and Streamable HTTP calls therefore execute strictly inside `apps/server`.

## OAuth 2.1, PKCE, RFC 8707 & CIMD Flow

Fitbod advertises public-client-only OAuth 2.1 with **Client ID Metadata Documents (CIMD)** and **no Dynamic Client Registration (DCR)** (`registration_endpoint` is absent).

- **Discovery & cache:** [discovery.ts](../../apps/server/src/fitbod/discovery.ts) checks RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource/mcp`, then `/.well-known/oauth-protected-resource`) and RFC 8414 Authorization Server Metadata on `https://gate-keeper.fitbod.me` (`/.well-known/oauth-authorization-server` matches first and stops; OpenID configuration fallback exists only if RFC 8414 fails). All discovered URLs must pass `assertSafeOAuthEndpoint` (HTTPS required, no embedded credentials; HTTP loopback permitted only when `allowInsecureLocalEndpoints` is explicitly set in tests). Discovered metadata is cached per `fetchFn` reference in a `WeakMap` for 1 hour (`DEFAULT_FITBOD_DISCOVERY_CACHE_TTL_MS`, using injected `now`) and invalidated automatically on token exchange/refresh errors.
- **Default CIMD `client_id`:** `https://gcherry.github.io/win-by-two/oauth-client.json`, served statically by GitHub Pages from the `gh-pages` branch. Keep `gh-pages` active so OAuth continues to work.
- **Public client parameters & RFC 9207 `iss`:** `token_endpoint_auth_methods_supported: ["none"]`, PKCE `S256`, single read-only scope `workouts:read`. When RFC 8414 discovery advertises `issuer`, [discovery.ts](../../apps/server/src/fitbod/discovery.ts) preserves the exact trimmed string (no `URL.toString()` trailing-slash normalization), `buildFitbodAuthUrl` stores `expectedIssuer` and `requireIssuerParam` on `PendingAuthEntry`, and `/auth/fitbod/callback` in [auth-sync.ts](../../apps/server/src/routes/auth-sync.ts) validates RFC 9207 §2.4 `iss` fail-closed before exchanging the code—rejecting duplicate `iss` parameters, missing required `iss`, or mismatched values (`status=error&reason=invalid_issuer`).
- **RFC 8707 `resource`:** Strictly enforced (`resource=https://fitbod-mcp.fitbod.me/mcp`). Omitting it returns `400 {"error":"invalid_target"}`.
- **Callback & redirect:** Local loopback callback at `http://127.0.0.1:8765/auth/fitbod/callback` (`FITBOD_REDIRECT_URI`, follows `PORT`). Post-callback redirects are constrained to `WB2_WEB_URL` (`http://127.0.0.1:5173` default).
- **Token lifecycle:**
  - Access token default TTL: `300s` (`FITBOD_DEFAULT_ACCESS_TTL_SEC` in [config.ts](../../apps/server/src/fitbod/config.ts)).
  - Refresh token expiry: stored as `null` when `refresh_token_expires_in` is omitted (no guessed Day-7 lockout), and reset to `null` when a rotated refresh token returns without a new `refresh_token_expires_in`. Whenever a `refreshToken` is present, [oauth.ts](../../apps/server/src/fitbod/oauth.ts) always attempts a real refresh against Fitbod before transitioning to `needs-reconnect`, and clears stale `token_expired` error state on refresh success.
  - Concurrent refreshes are serialized via `withTokenRefreshLock('fitbod', ...)` (defined in [db/oauth.ts](../../apps/server/src/db/oauth.ts), called in [oauth.ts](../../apps/server/src/fitbod/oauth.ts)) and persisted atomically to SQLite so rotating refresh tokens cannot race.
  - Disconnect preserves the local SQLite workout cache (modifying only `oauth_tokens` and `sync_state`). `disconnectFitbod` calls `FITBOD_REVOCATION_URI` when explicitly configured, or otherwise runs RFC 9728 / RFC 8414 discovery to call the discovered `revocationEndpoint` best-effort via `revokeOAuthTokenBestEffort` (default `5_000ms` timeout via `DEFAULT_OAUTH_REVOKE_TIMEOUT_MS` in [oauth-common.ts](../../apps/server/src/shared/oauth-common.ts)). Discovery or revocation failures never block local disconnect.

## Live MCP Tools Used by WB2

[sync.ts](../../apps/server/src/fitbod/sync.ts) invokes five read-only Fitbod MCP tools under scope `workouts:read`:

| Tool | Arguments Sent by WB2 | Purpose & Storage |
|---|---|---|
| `get_workout_history` | `{ from, to, limit: 200, cursor? }` | Cursor-paginates workout summaries (up to `100` pages) |
| `get_workout_details` | `{ workout_id }` (coerced to number when positive safe integer) | Fetches set-level details, checkpointed per workout into `workouts` + `workout_sets` |
| `get_personal_records` | `{ weeks: 12 \| 52, limit: 100 }` | Syncs PR rows into `personal_records` |
| `get_muscle_group_balance` | `{ weeks: 4 \| 52, top_n: 20 }` | Syncs `4w` (incremental) or `52w` (backfill/full) snapshots into `muscle_balance_snapshots` |
| `get_muscle_strength_scores` | `{}` | Syncs strength scores into `strength_score_snapshots` |

- **SI normalization:** [parsers.ts](../../apps/server/src/fitbod/parsers.ts) extracts `structuredContent` or JSON text blocks from MCP responses and normalizes weights to `kg` and distances to `m`. Display formatting happens exclusively at render time via `@wb2/core/format`.
- **In-source cardio deduplication:** Fitbod can emit duplicate zero-volume cardio entries; [engine.ts](../../apps/server/src/dedup/engine.ts) performs lossless soft-dedup for zero-volume Fitbod entries within `±5m` (`DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS`) and cross-source Fitbod ↔ Google Health overlaps within `±15m` / `±20%` duration (`DEDUP_CROSS_SOURCE_START_WINDOW_MS`, `DEDUP_CROSS_SOURCE_DURATION_TOLERANCE`).

## Sync Modes & Rate-Limit Resilience

- **Windows:**
  - `backfill` (no prior `lastSyncedAt`): last `365 days`.
  - `incremental` (default when `lastSyncedAt` exists): `lastSyncedAt - 7 days` rolling lookback.
  - `full` (explicit trigger): from `2010-01-01T00:00:00Z`.
- **Resumable backfill:** During `backfill` and `full` syncs, workouts older than the 7-day incremental cutoff that are already cached with matching `durationSec` (and non-zero set count when `totalVolumeKg > 0`) are skipped so retrying an interrupted sync resumes cleanly.
- **Concurrency & pacing:** Detail fetches run at `FITBOD_DETAIL_CONCURRENCY = 2`. When more than `10` workouts are queued, requests are paced by `200ms` (`DEFAULT_LARGE_BACKFILL_PACING_MS`).
- **Retries:** `FITBOD_MAX_RETRIES = 2` with exponential backoff (`250ms * 2^attempt` for transient errors; `1000ms * 3^attempt` floor or `Retry-After` header for `429 rate_limited`, capped by `MAX_RETRY_AFTER_MS = 60_000`).
- **Staleness:** Auto-sync on app open skips sources synced within `60m` (`SYNC_STALE_THRESHOLD_MS` in `@wb2/core/domain`).

## Confirmed Beta Limitations

- **Read-only scope:** No write/mutation tools (cannot create or edit planned Fitbod workouts).
- **Missing data types:** No upcoming/planned workouts, no heart rate data, and no gym equipment profile.
- **Cloudflare WAF:** Both `fitbod-mcp.fitbod.me` and `gate-keeper.fitbod.me` sit behind Cloudflare (`__cf_bm`). Avoid probing undocumented routes (e.g., `/sse`, `/.well-known/openid-configuration` on `gate-keeper.fitbod.me`, or `/.well-known/oauth-authorization-server` on `fitbod-mcp.fitbod.me`), which return managed challenges.
- **Beta schema drift:** Fitbod labels both the web dashboard (`https://app.fitbod.me/my/mcp`) and MCP server as beta; keep all payload parsing isolated inside [parsers.ts](../../apps/server/src/fitbod/parsers.ts).

## Primary Sources

- MCP Authorization Specification (`2025-11-25`): https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
- MCP Client Registration Specification (`2026-07-28`): https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration
- MCP Security & CIMD Tutorial: https://modelcontextprotocol.io/docs/draft/tutorials/security/authorization
- Fitbod beta onboarding dashboard: https://app.fitbod.me/my/mcp
- Official Fitbod staff (`u/JessAtFitbod`) beta launch announcements:
  - https://www.reddit.com/r/fitbod/comments/1u6359i/fitbod_mcp/
  - https://www.reddit.com/r/fitbod/comments/1y6bef3/when_is_fitbods_mcp_launching/
  - https://www.reddit.com/r/fitbod/comments/1ygioaj/fitbod_now_has_an_mcp_server/
