---
status: accepted
---

# Model Peloton as an isolated Enrichment Sidecar (`peloton_workouts`) with Option A2 matching

Peloton publishes no official public developer API, partner OAuth registration, DCR, or CIMD. Adding Peloton as a primary **Sync Source** would widen `DataSourceId` (`'fitbod' | 'google-health'`) across `/api/health`, `ParallelSyncResponse`, query registries, and deduplication graphs, creating three-way Union-Find components and duplicate overlap cards on every Health Connect-synced ride.

Instead, Peloton ships as an isolated **Enrichment Sidecar** (`Option A2` from research issue `#114`, implemented for issue `#121`):

- **Schema & token isolation:** Completed Peloton sessions persist losslessly in a dedicated `peloton_workouts` SQLite sidecar table (forward-only Drizzle migration `0005`, canonical SI units, sampled `every_n=60` curves, and `raw_json`). `OAuthTokenSource` widens to include `'peloton'` and `sync_state` tracks key `'peloton'`, mirroring the `'google-drive'` token-isolation precedent while keeping `DataSourceId` strictly `'fitbod' | 'google-health'`.
- **Dual-mode Auth0 credential exchange:** Settings offers (1) a one-time Auth0 password grant (`POST https://auth.onepeloton.com/oauth/token`, `Content-Type: application/json`) that discards the password immediately in memory and stores only tokens, and (2) a manual `refresh_token` or `Bearer` `access_token` paste tab verified immediately against `GET /api/me` for SSO/MFA accounts. Both flows reuse `withTokenRefreshLock` for cross-process refresh safety and keep Disconnect strictly best-effort revocation while preserving cached `peloton_workouts`.
- **Deterministic 1-to-1 Option A2 matching:** Read paths match `peloton_workouts` rows against non-duplicate deduplication group slots using the shared cross-source tolerances (`±15 min` start, `±20%` duration), solving candidate edges greedily in strict total order (`startDiffMs` ascending, duration delta ascending, UTF-16 member ID ascending, UTF-16 Peloton ID ascending). Unmatched `COMPLETE` Peloton workouts project into feeds, detail endpoints, attendance calendars, rollups, and exports as standalone Peloton-backed **Activities** (`source: 'peloton'`) without mutating Fitbod or Google Health rows.
- **Fault isolation:** Global sync triggers (`POST /api/sync` and default `wb2 sync`) invoke Peloton best-effort when connected; upstream changes or failures in Peloton never fail Fitbod or Google Health syncs or read-only `wb2 query` calls.

## Considered options

- **Promoting Peloton to a third `DataSourceId`.** Rejected because of high cross-repo blast radius, 3-way Union-Find complexity, and cluttered duplicate cards on every synced ride.
- **Strict enrichment only (`Option A1`).** Rejected because sessions taken without Health Connect sync (for example, on web or TV) would remain invisible.
- **Storing Peloton passwords or headless browser SSO login.** Rejected to uphold localhost credential hygiene (`ADR-0005`); manual token paste handles SSO and MFA cleanly.

## Consequences

- `DataSourceId`, `HealthResponse.sources`, and Fitbod/Google Health OAuth flows remain backwards-compatible, and existing backup scrubbing automatically wipes `'peloton'` tokens while retaining `peloton_workouts`.
- All unofficial REST parsing and positive-allowlist SI conversions live inside `apps/server/src/peloton/parsers.ts`, so upstream schema drift degrades safely inside one module.
- Standalone Peloton **Activities** use `peloton:<workoutId>` IDs routed via query parameters (`/api/activities/detail?id=...`) per `CODING_STANDARDS.md`.

See `docs/integrations/peloton-api.md` (added in Phase 3), [0003-lossless-dedup-and-override-precedence.md](0003-lossless-dedup-and-override-precedence.md), and [0005-local-bff-oauth-security-and-cache-first-cli.md](0005-local-bff-oauth-security-and-cache-first-cli.md).
