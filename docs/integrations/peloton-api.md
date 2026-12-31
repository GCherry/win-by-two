# Peloton Integration (`Enrichment Sidecar`)

This document captures the verified Peloton Auth0 and REST API contracts, quirks, rate-limit safeguards, SI unit mappings, and Option A2 matching semantics used by Win By Two (`WB2`).

See [`ADR-0007`](../adr/0007-peloton-enrichment-sidecar.md) for architectural rationale and [`ADR-0003`](../adr/0003-lossless-dedup-and-override-precedence.md) for deduplication tie-break precedence.

## Scope and Isolation

- Peloton runs as an isolated **Enrichment Sidecar** inside `apps/server/src/peloton/`.
- `DataSourceId` stays strictly `'fitbod' | 'google-health'`; Peloton uses `OAuthTokenSource` (`'peloton'`) and `sync_state` key `'peloton'`.
- ESLint enforces mutual import isolation across `fitbod/`, `google/`, and `peloton/`.
- Completed Peloton records are cached in `peloton_workouts` (forward-only Drizzle migration `0005`), indexed on `started_at` and unique on `external_id`.
- Read paths (feed, drill-downs, dashboard, CLI queries, Ask WB2, and Excel exports) are strictly cache-first with zero outbound HTTP calls.

## Auth0 Credential Exchange and Token Fallback

Peloton authenticates via Auth0 at pinned official HTTPS origins:

- Token endpoint: `https://auth.onepeloton.com/oauth/token` (`application/json`)
- Revocation endpoint: `https://auth.onepeloton.com/oauth/revoke` (`application/json`)
- API base URL: `https://api.onepeloton.com` (`Peloton-Platform: web`)
- Default scopes: `openid offline_access`

Two connection modes are exposed on `POST /auth/peloton/connect`:

1. **Email / Password (primary):** Sends one `grant_type: "password"` JSON request to Auth0, extracts `access_token` / `refresh_token`, verifies profile identity if the JWT lacks the `http://onepeloton.com/user_id` claim, and discards the password immediately. Passwords are never persisted, logged, or echoed, and the React input clears synchronously on submit.
2. **Paste Token (fallback):** Accepts either a `refresh_token` (exchanged against Auth0 and verified via `GET /api/me`) or a Bearer `access_token` (expiration checked locally and verified via `GET /api/me`). Use this mode when an account uses MFA (`mfa_required`) or federated SSO (Google/Apple).

### Error Classification

- `429` or Cloudflare plain-text `error code: 1015` → `rate_limited` (retryable with monotonic shared `Retry-After` backoff across concurrent workers).
- `mfa_required` → `mfa_required` (HTTP `403`, prompts switch to Paste Token).
- Invalid password / `invalid_grant` / `access_denied` during login → `invalid_credentials` (HTTP `401` or `403`).
- `unauthorized_client` / `invalid_client` → `upstream_error` (guides user to Paste Token).
- `401` / revoked token during refresh or API calls → `needs-reconnect`.
- `5xx` → `upstream_error` (retryable).

Raw upstream bodies, passwords, and tokens are never included in HTTP JSON, logs, or SQLite error messages.

## Sync Strategy and Resilience

- `backfill` (no prior `lastSyncedAt`): 365 days, max 50 pages (`limit=50`).
- `incremental` (prior `lastSyncedAt` present): `lastSyncedAt - 7d`, max 20 pages.
- `full` (`mode: "full"` or `wb2 sync --peloton --full`): full history, max 200 pages.
- Skips non-`COMPLETE` workouts.
- During `backfill` / `full`, uses chunked `inArray` SQLite lookups to skip unchanged cached workouts whose `performance_series_json` is already populated.
- Fetches `GET /api/workout/{id}` and `GET /api/workout/{id}/performance_graph?every_n=60` with `concurrency = 2` and immediate per-workout SQLite upsert checkpointing.
- Wrapped in `createDbSingleFlight` so overlapping triggers coalesce cleanly.
- Included best-effort in global `POST /api/sync` and bare `wb2 sync` whenever Peloton is connected (respecting `onlyStale`); Peloton failures never fail Fitbod or Google Health syncs or cause bare `wb2 sync` to exit non-zero. Explicit `wb2 sync --peloton [--full]` and `--source peloton` exit `1` on Peloton errors or disconnected/needs-reconnect state.

## Known API Quirks

| Quirk | Handling in `apps/server/src/peloton/parsers.ts` |
|---|---|
| `Peloton-Platform: web` header | Sent on all REST API calls. |
| Sentinel Just Ride `ride.id` (`00000000000000000000000000000000`) | Normalized to `rideId: null`. |
| Placeholder titles / instructors (`"Just Ride"`, `"JUST RIDE"`) | Normalized to `null` when matching sentinel/placeholder patterns. |
| `end_time <= start_time` | Falls back `endedAt` to `startedAt + ride.duration`. |
| `total_work` in Joules | Converted J → kJ (`total_work / 1000`, rounded to 0.1 kJ). |
| Tread `pace` `max_value` | Represents fastest (numerically smallest) `min/mi` or `min/km` pace; inverted to m/s so `maxSpeedMps >= avgSpeedMps`. |
| Cloudflare `error code: 1015` | Treated identically to HTTP `429` with shared monotonic `Retry-After` gate. |

## Positive-Allowlist SI Unit Mappings

Unknown units return `null` rather than guessing.

| Category | Allowed Units | Canonical SI Output |
|---|---|---|
| Distance | `mi`, `km`, `m` | Meters (`m`) |
| Elevation | `ft`, `m` | Meters (`m`) |
| Speed | `mph`, `kph`, `km/h`, `m/s` | Meters per second (`m/s`) |
| Pace / Split | `min/mi`, `min/km`, `min/500m`, `s/500m` | Meters per second (`m/s`) |
| Power / Energy | `w`/`watts`, `kj`/`j`, `kcal`/`cal` | Watts (`W`), kilojoules (`kJ`), kilocalories (`kcal`) |
| Rate / Ratio | `rpm`, `spm`, `%`, `bpm` | Numeric value as-is |

## Option A2 Matching Semantics

- Lightweight SQLite projection (`loadPelotonMatchCandidates`) excludes `raw_json` and `performance_series_json` during matching; full JSON loads only on single-row drill-down.
- Reuses `isCrossSourceOverlap` (`±15 min` start, `±20%` duration) against non-duplicate **Deduplication Group** slots (checking every member of a group so either Fitbod or Health Connect timestamps match).
- Candidate `(slot, peloton)` edges sort strictly by `(startDiffMs asc, durationDiffSec asc, compareUtf16(memberId) asc, compareUtf16(pelotonId) asc)` and match greedily 1-to-1 for permutation invariance.
- Matched **Activities** (and zero-volume, zero-set **Workouts**) adopt Peloton's display title (`classTitle · instructorName`) and backfill `null` distance, calories, heart rate, elevation, and exercise type.
- Matched **Workouts** with sets or volume preserve their primary Fitbod title, show Peloton's class title as a secondary line and drill-down section, and backfill `null` `distanceM` and `caloriesKcal`.
- Unmatched `COMPLETE` Peloton rows surface as standalone **Activities** with `source: 'peloton'` and ID `peloton:<workoutId>`, routed through `GET /api/activities/detail?id=peloton:<workoutId>`.
