# Fitbod MCP Server Research (`https://fitbod-mcp.fitbod.me/mcp`)

- **Ticket:** [Fitbod MCP server capabilities, auth, and tool schemas](https://github.com/GCherry/win-by-two/issues/2)
- **Parent Map:** [Win By Two (WB2) v1 Product & Architecture Map](https://github.com/GCherry/win-by-two/issues/1)
- **Date investigated:** 2026-12-14 (UTC)
- **Method:** Live read-only HTTP discovery probes (`GET`, `OPTIONS`, `POST`, `DELETE`) against `https://fitbod-mcp.fitbod.me` and `https://gate-keeper.fitbod.me`, cross-referenced with the [MCP Authorization Specification (2025-11-25 / 2026-07-28)](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration) and official Fitbod staff announcements (`u/JessAtFitbod`). No authentication bypass or login was attempted.

---

## Executive Summary

Fitbod launched its official beta MCP server in December 2026 (`https://fitbod-mcp.fitbod.me/mcp`, user onboarding at `https://app.fitbod.me/my/mcp`). Live discovery metadata establishes four high-impact architectural facts for **Win By Two (WB2)**:

1. **Transport is MCP Streamable HTTP** (`POST`, `GET`, `DELETE`, `OPTIONS` on `/mcp` with `MCP-Protocol-Version` and `MCP-Session-Id` headers). Legacy `/sse` is not exposed.
2. **Auth is OAuth 2.1 + PKCE (`S256`) + RFC 8707 Resource Indicators + Client ID Metadata Documents (CIMD), with NO Dynamic Client Registration (DCR).** Because `registration_endpoint` is absent and `client_id_metadata_document_supported: true` is advertised, a custom local client must identify itself via a publicly hosted HTTPS JSON metadata document URL (e.g., on GitHub Pages) rather than RFC 7591 DCR.
3. **Browser-direct calls from `localhost` are blocked by strict `Origin` validation** (`403 {"error":"origin_not_allowed"}` for `Origin: http://localhost:3000`). WB2 **must** call `fitbod-mcp.fitbod.me/mcp` from a local backend / BFF process (no browser `Origin` header).
4. **Access is strictly read-only (`workouts:read`).** Official beta capabilities cover workout history, workout details, exercise progress, PRs, muscle balance, strength scores, and current training week — **no** upcoming/planned workout reads, **no** writes, **no** heart rate, and **no** gym equipment. Exact tool names, input schemas, and JSON shapes require a live authenticated `tools/list` call in **ticket #8**.

---

## 1. Transport Protocol & MCP Spec Era

### Observed Endpoint Behavior (`2026-12-14T04:22Z`)

| Request | Status | Key Headers / Body | Interpretation |
|---|---|---|---|
| `OPTIONS /mcp` (no `Origin`) | `204 No Content` | `access-control-allow-methods: POST, GET, DELETE, OPTIONS`<br>`access-control-allow-headers: Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id` | Confirms **MCP Streamable HTTP** transport (`POST`, `GET`, `DELETE` + `MCP-Protocol-Version` + `MCP-Session-Id`). |
| `OPTIONS /mcp` (`Origin: http://localhost:3000`) | `403 Forbidden` | `{"error":"origin_not_allowed"}` | Strict server-side `Origin` allowlist (DNS-rebinding mitigation). Rejects browser `localhost` origins. |
| `GET /mcp` (unauthenticated) | `401 Unauthorized` | `www-authenticate: Bearer resource_metadata="https://fitbod-mcp.fitbod.me/.well-known/oauth-protected-resource/mcp", scope="workouts:read"`<br>`{"error":"unauthorized"}` | Auth required before any MCP session or SSE stream can open. |
| `POST /mcp` (`initialize`, unauthenticated) | `401 Unauthorized` | Same `WWW-Authenticate` challenge + `{"error":"unauthorized"}` | Even `initialize` is auth-gated (no unauthenticated capability discovery). |
| `DELETE /mcp` (unauthenticated) | `401 Unauthorized` | `{"error":"unauthorized"}` | Session termination route is wired on `/mcp` (Streamable HTTP). |
| `GET /sse` | `403 Forbidden` | `cf-mitigated: challenge` (Cloudflare managed challenge) | Legacy HTTP+SSE transport is not exposed as a public MCP route. |

### Protocol Version

- Exact negotiated `protocolVersion` (e.g., `2025-11-25` vs. `2026-07-28`) is only returned in an authenticated `initialize` response (**defer to ticket #8**).
- However, the server's OAuth discovery stack (`RFC 9728` Protected Resource Metadata + `RFC 8414` Authorization Server Metadata + `RFC 8707` Resource Indicators + `client_id_metadata_document_supported: true` without DCR) directly matches the **MCP `2025-11-25` / `2026-07-28` authorization specifications** ([MCP Client Registration Spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration), [MCP Python SDK OAuth Clients](https://py.sdk.modelcontextprotocol.io/client/oauth-clients/)).

---

## 2. Authentication Mechanism & Custom Localhost Client Viability

### Primary-Source OAuth Discovery Metadata

#### Protected Resource Metadata (RFC 9728)
Served identically at both `GET https://fitbod-mcp.fitbod.me/.well-known/oauth-protected-resource` and `GET https://fitbod-mcp.fitbod.me/.well-known/oauth-protected-resource/mcp` (`HTTP 200`, `cache-control: no-store`):

```json
{
  "authorization_servers": ["https://gate-keeper.fitbod.me"],
  "bearer_methods_supported": ["header"],
  "resource": "https://fitbod-mcp.fitbod.me/mcp",
  "resource_name": "Fitbod workouts",
  "scopes_supported": ["workouts:read"]
}
```

#### Authorization Server Metadata (RFC 8414)
Served at `GET https://gate-keeper.fitbod.me/.well-known/oauth-authorization-server` (`HTTP 200`):

```json
{
  "issuer": "https://gate-keeper.fitbod.me",
  "authorization_endpoint": "https://gate-keeper.fitbod.me/oauth/authorize",
  "token_endpoint": "https://gate-keeper.fitbod.me/oauth/token",
  "revocation_endpoint": "https://gate-keeper.fitbod.me/oauth/revoke",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "token_endpoint_auth_methods_supported": ["none"],
  "revocation_endpoint_auth_methods_supported": ["none"],
  "code_challenge_methods_supported": ["S256"],
  "scopes_supported": ["workouts:read"],
  "client_id_metadata_document_supported": true,
  "authorization_response_iss_parameter_supported": true
}
```

*(Note: `/.well-known/openid-configuration` on `gate-keeper.fitbod.me` and `/.well-known/oauth-authorization-server` on `fitbod-mcp.fitbod.me` both return Cloudflare `403 cf-mitigated: challenge`.)*

### Auth Flow Requirements

| Aspect | Value / Requirement | Evidence |
|---|---|---|
| **Flow** | OAuth 2.1 Authorization Code + PKCE (`S256`) + Refresh Token | `grant_types_supported`, `code_challenge_methods_supported: ["S256"]` |
| **Client Type** | Public client only (no `client_secret`) | `token_endpoint_auth_methods_supported: ["none"]` |
| **Client Registration** | **CIMD only** (`client_id_metadata_document_supported: true`); **no RFC 7591 DCR** (`registration_endpoint` absent) | RFC 8414 metadata above |
| **Resource Indicator (RFC 8707)** | **Strictly enforced** (`resource=https://fitbod-mcp.fitbod.me/mcp`) | `POST https://gate-keeper.fitbod.me/oauth/token` with empty body returned `HTTP 400 {"error":"invalid_target"}` |
| **Issuer Identification (RFC 9207)** | Supported (`iss` returned in authorization callback) | `authorization_response_iss_parameter_supported: true` |
| **Bearer Transport** | `Authorization: Bearer <token>` HTTP header only | `bearer_methods_supported: ["header"]` |
| **Scopes** | `workouts:read` (read-only) | `scopes_supported: ["workouts:read"]` |
| **Token Revocation** | `POST https://gate-keeper.fitbod.me/oauth/revoke` (public client, auth `none`) | `revocation_endpoint`, `revocation_endpoint_auth_methods_supported` |

### Can a Custom Localhost Web App (WB2) Authenticate Against It?

**Conditionally yes — via CIMD + a local backend/BFF — pending one live gatekeeper check in ticket #8:**

1. **CIMD URL requirement:** Under [MCP CIMD (`draft-ietf-oauth-client-id-metadata-document`)](https://modelcontextprotocol.io/docs/draft/tutorials/security/authorization), `client_id` must be an `https://` URL with a non-root path serving `application/json` (e.g., hosted statically via GitHub Pages at `https://gcherry.github.io/win-by-two/oauth-client.json`). That document declares `client_id` (matching the URL), `client_name`, `token_endpoint_auth_method: "none"`, `grant_types: ["authorization_code", "refresh_token"]`, `response_types: ["code"]`, and `redirect_uris: ["http://127.0.0.1:<port>/auth/fitbod/callback"]`.
2. **Backend/BFF required for token exchange & MCP calls:**
   - Browser-direct `OPTIONS https://gate-keeper.fitbod.me/oauth/token` triggers Cloudflare `403 cf-mitigated: challenge`, whereas server-side `POST https://gate-keeper.fitbod.me/oauth/token` passes directly to Fitbod's backend (`x-runtime: 0.002067`).
   - Browser-direct requests to `https://fitbod-mcp.fitbod.me/mcp` with `Origin: http://localhost:*` are rejected with `403 {"error":"origin_not_allowed"}`.
   - Therefore, WB2's local backend must handle the OAuth callback, `POST /oauth/token` (including `resource=https://fitbod-mcp.fitbod.me/mcp`), refresh token rotation/storage, and all Streamable HTTP calls to `/mcp`.
3. **Critical unknown to verify live in ticket #8:** Does `gate-keeper.fitbod.me` allow **any** valid HTTPS CIMD document with a loopback `redirect_uri` (`http://127.0.0.1:<port>/...`), or does it enforce a **client domain allowlist** (e.g., restricting CIMD domains to Claude/ChatGPT)? A Reddit user noted *"they don't support any clients other than Claude and ChatGPT right now"* ([r/fitbod thread](https://www.reddit.com/r/fitbod/comments/1ygioaj/fitbod_now_has_an_mcp_server/)), though that likely reflects the setup UI rather than a server-side allowlist, as another user reported adding it as a custom MCP server ([r/fitbod thread](https://www.reddit.com/r/fitbod/comments/1y6bef3/when_is_fitbods_mcp_launching/)). **Ticket #8 must test a live CIMD OAuth handshake with a loopback redirect URI to confirm.**

---

## 3. Available MCP Tools, Resources, and Workout Data Shapes

### What Official Primary Sources Confirm (Beta Scope)

Fitbod's official community representative (`u/JessAtFitbod`, moderator on `r/fitbod`) posted the beta launch announcement across multiple threads in December 2026 ([thread 1](https://www.reddit.com/r/fitbod/comments/1u6359i/fitbod_mcp/), [thread 2](https://www.reddit.com/r/fitbod/comments/1y6bef3/when_is_fitbods_mcp_launching/), [thread 3](https://www.reddit.com/r/fitbod/comments/1ygioaj/fitbod_now_has_an_mcp_server/)):

> *"The MCP is now available! Your AI assistant can look at your **workout history, workout details, exercise progress, PRs, muscle balance, strength scores and current training week** after connecting. Get connected via your web dashboard here: `https://app.fitbod.me/my/mcp`. The web dashboard and MCP are in beta, so our team is still working on expanding the features."*

### Confirmed Gaps in Current Beta

Based on the `workouts:read` scope and verified early-user reports in the December 2026 launch thread ([r/fitbod](https://www.reddit.com/r/fitbod/comments/1ygioaj/fitbod_now_has_an_mcp_server/)):
- **Read-only:** No write tools (cannot create, edit, or push planned workouts back to Fitbod).
- **No upcoming/planned workout inspection:** Only logged/completed workouts and current training week summaries are accessible.
- **No heart rate data:** Users explicitly noted heart rate is not exposed via the MCP server.
- **No gym equipment profile:** Available equipment settings are not exposed.

### Unverified / Deferred to Ticket #8 (Live Authenticated Introspection)

Because `fitbod-mcp.fitbod.me/mcp` returns `401 {"error":"unauthorized"}` on all unauthenticated JSON-RPC requests (`initialize`, `tools/list`, `resources/list`) and Fitbod has not published a public OpenAPI/JSON-Schema developer reference for the beta MCP server, the following **cannot** be determined without a live authenticated session and **must be captured in ticket #8**:
- Exact `tools/list` tool names, descriptions, and `inputSchema` parameters (e.g., date range filters, pagination cursors/limits, exercise name/ID filtering).
- Whether `resources/list` or `prompts/list` are implemented.
- Exact returned **Workout data shapes** (timestamps/timezones, workout IDs, exercise IDs/names, set/rep/weight units `lb` vs `kg`, RPE/RIR, warmup flags, muscle-group taxonomy, strength score scale, PR structure).
- Whether responses return structured JSON (`structuredContent` / JSON text) or formatted Markdown text.

---

## 4. Rate Limits & Operational Caveats for a Local Web App Client

1. **No published rate limits:** Neither Fitbod's web announcements nor HTTP response headers (`/.well-known/*`, `401` responses) expose rate-limit quotas (`X-RateLimit-*` / `Retry-After`). Because the service is in **beta** behind Cloudflare, WB2 should assume conservative rate limits, **cache/persist synced workouts locally** (e.g., SQLite) rather than querying Fitbod MCP on every UI render, and implement exponential backoff on `429`/`5xx`.
2. **Cloudflare WAF / Bot Management:** Both `fitbod-mcp.fitbod.me` and `gate-keeper.fitbod.me` sit behind Cloudflare (`server: cloudflare`, `__cf_bm` cookie). While `/mcp`, `/.well-known/oauth-protected-resource*`, `/.well-known/oauth-authorization-server`, and `POST /oauth/token` currently bypass Cloudflare JS challenges for non-browser HTTP clients, non-standard paths (e.g., `/sse`, `/.well-known/openid-configuration`) and browser preflights to `gate-keeper.fitbod.me` return `403 cf-mitigated: challenge`. WB2's backend should use a standard HTTP client with clean headers and avoid probing undocumented routes.
3. **Beta instability:** Fitbod explicitly labels both the web dashboard (`app.fitbod.me/my/mcp`) and MCP server as **beta**. Tool names, parameter schemas, and output formats may change without notice; WB2 should isolate Fitbod MCP parsing behind an adapter layer with schema validation (e.g., Zod/Pydantic) and graceful degradation.
4. **Refresh token rotation & persistence:** Per MCP OAuth 2.1 public-client requirements, `gate-keeper.fitbod.me` may rotate refresh tokens on each refresh. WB2's local backend should persist updated refresh tokens atomically and serialize concurrent refresh requests.
5. **Fallback if CIMD localhost is blocked:** If ticket #8 discovers that `gate-keeper.fitbod.me` blocks custom CIMD domains or loopback redirect URIs, fallback options are (a) checking whether `app.fitbod.me/my/mcp` offers a personal access token or client registration flow, or (b) importing Fitbod CSV exports / Health Connect / Apple Health sync as a secondary ingestion path.

---

## 5. Checklist for Ticket #8 (Live Auth & Schema Capture)

When executing the live spike in ticket #8:
1. Host a minimal CIMD JSON document at an HTTPS URL (e.g., GitHub Pages) with a loopback `redirect_uri` (`http://127.0.0.1:<port>/callback`) and test `GET https://gate-keeper.fitbod.me/oauth/authorize` + `POST /oauth/token` with `resource=https://fitbod-mcp.fitbod.me/mcp` and PKCE `S256`.
2. Record the negotiated `protocolVersion` and `serverInfo` from `initialize`.
3. Capture full `tools/list`, `resources/list` (if supported), and `prompts/list` (if supported) outputs.
4. Execute one sample call per workout/progress/PR/strength-score tool to capture exact JSON/text payloads, units, timezone handling, pagination behavior, and any `X-RateLimit-*` headers.
5. Record access token TTL and whether `refresh_token` rotates on refresh.

---

## Primary Sources

- Live HTTP discovery probes against `https://fitbod-mcp.fitbod.me/mcp`, `https://fitbod-mcp.fitbod.me/.well-known/oauth-protected-resource`, `https://fitbod-mcp.fitbod.me/.well-known/oauth-protected-resource/mcp`, `https://gate-keeper.fitbod.me/.well-known/oauth-authorization-server`, and `https://gate-keeper.fitbod.me/oauth/token` (executed 2026-12-14 UTC).
- Official Fitbod staff (`u/JessAtFitbod`) beta launch announcements referencing `https://app.fitbod.me/my/mcp`:
  - https://www.reddit.com/r/fitbod/comments/1u6359i/fitbod_mcp/
  - https://www.reddit.com/r/fitbod/comments/1y6bef3/when_is_fitbods_mcp_launching/
  - https://www.reddit.com/r/fitbod/comments/1ygioaj/fitbod_now_has_an_mcp_server/
- Model Context Protocol Authorization & Client Registration Specifications:
  - https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
  - https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration
  - https://modelcontextprotocol.io/docs/draft/tutorials/security/authorization
  - https://py.sdk.modelcontextprotocol.io/client/oauth-clients/
