---
status: accepted
---

# Isolate OAuth and upstream I/O in a localhost BFF and keep the `wb2` CLI cache-first

All OAuth callbacks, token exchanges, refresh rotations, Fitbod MCP Streamable HTTP calls, and Google Health API requests run inside the local Hono backend-for-frontend (`apps/server`), bound to `127.0.0.1:8765` and proxied by Vite at `/api` and `/auth` during development. Browser-direct requests cannot talk to Fitbod: `OPTIONS /mcp` with a browser `Origin` returns `403 {"error":"origin_not_allowed"}`, and `OPTIONS https://gate-keeper.fitbod.me/oauth/token` hits a Cloudflare managed challenge. Fitbod also requires public-client OAuth 2.1 with PKCE `S256`, the RFC 8707 `resource` parameter, and a **CIMD** hosted on GitHub Pages (`https://gcherry.github.io/win-by-two/oauth-client.json` on the `gh-pages` branch).

Localhost security boundaries sit in three shared modules:

- **Mutating request guards ([`apps/server/src/app.ts`](../../apps/server/src/app.ts)).** Every `POST`, `PUT`, `PATCH`, and `DELETE` route passes centralized same-origin CSRF checks (`Sec-Fetch-Site` and allowlisted loopback `Origin`) and strict `Content-Type: application/json` enforcement (`415` on mismatch).
- **OAuth URL, state, and redirect guards ([`apps/server/src/shared/oauth-common.ts`](../../apps/server/src/shared/oauth-common.ts)).** Configured and discovered endpoints pass `assertSafeOAuthEndpoint`, requiring HTTPS with no embedded credentials (HTTP loopback is opt-in for local tests only, and `isLoopbackHost` matches bracketed IPv6 `'[::1]'` as well as bare `'::1'`). `PendingOAuthStateStore` provides single-use `consume`, which `apps/server/src/app.ts` calls before side effects, and `sanitizeReturnPath` restricts post-callback redirects to relative same-origin paths.
- **Cross-process refresh locking ([`apps/server/src/db/oauth.ts`](../../apps/server/src/db/oauth.ts)).** Rotating refresh tokens are serialized across both in-process callers and separate `wb2-server` / `wb2 sync` CLI processes by a two-layer lock combining an in-memory `WeakMap` queue with a SQLite `oauth_refresh_locks` lease (added in PR `#82`).

The `wb2` CLI ([`apps/server/src/cli.ts`](../../apps/server/src/cli.ts), backed by `apps/server/src/query/`) stays strictly cache-first for reads. `wb2 query` exposes eight typed read-only queries (`recent-training`, `muscle-balance`, `recovery`, `activity-balance`, `body-trends`, `rollup`, `exercise-progress`, and `status`) that read only from local SQLite, return per-source freshness metadata, and make zero network calls. That design lets [`.agents/skills/ask-wb2/SKILL.md`](../../.agents/skills/ask-wb2/SKILL.md) answer fitness questions offline, deterministically, and without burning upstream rate limits or extra LLM API cost. Upstream refreshes happen only through an explicit `wb2 sync` invocation or UI sync trigger.

## Considered options

- **Browser-direct OAuth and MCP calls.** Rejected because Fitbod's `Origin` allowlist and Cloudflare challenges block browser calls, and Google OAuth client secrets must stay off the frontend.
- **Process-local refresh mutex only.** Rejected because running `wb2 sync` alongside `wb2-server` could spend a single-use rotating refresh token twice and revoke the **Sync Source** (fixed in PR `#82`).
- **Auto-syncing inside `wb2 query`.** Rejected because silent network calls make read queries slow, non-deterministic offline, and prone to rate-limit errors.

## Consequences

- Keep `gh-pages` and `oauth-client.json` intact so Fitbod OAuth continues resolving the **CIMD** URL.
- CLI and server callers share `wb2.sqlite` safely during concurrent token refreshes, while read-only fitness Q&A always reflects the last explicit sync and surfaces staleness warnings directly.

See [fitbod-mcp.md](../integrations/fitbod-mcp.md), [google-health-api.md](../integrations/google-health-api.md), [CODING_STANDARDS.md](../../CODING_STANDARDS.md), and [oauth-cross-process-refresh-lock.md](../../plans/archive/oauth-cross-process-refresh-lock.md).
