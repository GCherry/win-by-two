# Google Health API Integration

WB2 integrates with the **Google Health API (`v4`)** (`https://health.googleapis.com/v4`), the GA successor to the retired legacy Fitbit Web API (turned off Nov 2, 2026) and deprecated Google Fit REST API. The server integration lives in `apps/server/src/google/`.

## Implementation Files

- [config.ts](../../apps/server/src/google/config.ts) — strict `GOOGLE_HEALTH_SCOPES`, API base URL, `.env` / `client_secret.json` loading
- [oauth.ts](../../apps/server/src/google/oauth.ts) — declarative OAuth 2.0 adapters over [oauth-lifecycle.ts](../../apps/server/src/shared/oauth-lifecycle.ts) (`withTokenRefreshLock`, pre-lock fast-path, `staleAccessToken` dedup, post-fast-path `isRefreshTokenExpired`, revocation)
- [shared/](../../apps/server/src/shared/) — shared OAuth modules (`oauth-common.ts`, `oauth-errors.ts`, `oauth-lifecycle.ts`, `oauth-callback.ts`)
- [client.ts](../../apps/server/src/google/client.ts) — typed `dailyRollUp` and `reconcile` HTTP client, pagination, retries, expired sync-token detection
- [parsers.ts](../../apps/server/src/google/parsers.ts) — response normalization for daily rollups, sleep, exercise, body metrics, HRV, and RHR
- [sync.ts](../../apps/server/src/google/sync.ts) — `365d` backfill, `7d` incremental lookback, AIP-160 filters, sync-token recovery
- [errors.ts](../../apps/server/src/google/errors.ts) — error classification including `403 DISALLOWED_OAUTH_SCOPES` and `401`/`invalid_grant`
- [google-health-oauth-and-sync.md](../../plans/archive/google-health-oauth-and-sync.md) — archived implementation plan

## OAuth 2.0 Scopes & Strict Scope Separation

`GOOGLE_HEALTH_SCOPES` in [config.ts](../../apps/server/src/google/config.ts) requests five read-only scopes:

- `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly`
- `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly`
- `https://www.googleapis.com/auth/googlehealth.sleep.readonly`
- `https://www.googleapis.com/auth/googlehealth.profile.readonly`
- `https://www.googleapis.com/auth/googlehealth.settings.readonly`

> **Strict scope separation (PR #48, #47, #22):** Google Health API `v4` rejects access tokens carrying non-Health scopes with `403 DISALLOWED_OAUTH_SCOPES` (for example, `drive.file`). Never add Drive/Sheets scopes to `GOOGLE_HEALTH_SCOPES`. One-click Google Sheets export (`#22`) uses the separate `GOOGLE_DRIVE_SCOPES` constant and dedicated `OAuthTokenSource = 'google-drive'` token entry (without extending **Sync Source** `DataSourceId`, writing to `sync_state`, or appearing in `/api/health`'s `sources[]`).

Google Drive OAuth routes live in [routes/export.ts](../../apps/server/src/routes/export.ts) and [routes/oauth-callback.ts](../../apps/server/src/routes/oauth-callback.ts):

- `GET /auth/google-drive/start` starts a separate PKCE flow requesting strictly `drive.file` (omitting `include_granted_scopes` unconditionally, never calling `revokePoisonedGoogleHealthTokenIfNeeded`).
- `/auth/google/callback` (and alias `GET /auth/google-drive/callback`) dispatches strictly on `PendingAuthEntry.tokenSource` stored in single-use server state, so zero extra redirect URI setup is needed for default Desktop or Web OAuth clients. Set `GOOGLE_DRIVE_REDIRECT_URI` in `.env` only if you want a separate redirect URI.
- `POST /auth/google-drive/disconnect` revokes and deletes only the `'google-drive'` token, leaving `'google-health'` untouched.
- `POST /api/export/google-sheets` uploads the shared `exceljs` `.xlsx` buffer via Google Drive API v3 multipart conversion (`https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink`) with `mimeType: 'application/vnd.google-apps.spreadsheet'`. Enable **Google Drive API** in **APIs & Services -> Library** in your Google Cloud project for Sheets export; offline `.xlsx` export requires no Google API or OAuth token.

[errors.ts](../../apps/server/src/google/errors.ts) surfaces `DISALLOWED_OAUTH_SCOPES` explicitly as a reconnect-required error (`Disallowed OAuth scope (403/DISALLOWED_OAUTH_SCOPES) — Disconnect & Reconnect required`). When the user clicks Reconnect (`GET /auth/google/start`), [oauth.ts](../../apps/server/src/google/oauth.ts) (`revokePoisonedGoogleHealthTokenIfNeeded`) best-effort revokes (with the `5_000ms` default `DEFAULT_OAUTH_REVOKE_TIMEOUT_MS` timeout in [oauth-common.ts](../../apps/server/src/shared/oauth-common.ts)) and deletes the poisoned `google-health` token before redirecting—only when stored `sync_state` matches `needs-reconnect` + `auth_revoked` + `DISALLOWED_OAUTH_SCOPES` and fetch metadata confirms a non-cross-site, non-embedded navigation (`Sec-Fetch-Site !== 'cross-site'`, `Sec-Fetch-Dest` not `iframe`/`object`/`embed`, and `Sec-Fetch-Mode`, if present, is `'navigate'`), with no unauthenticated `?reset=1` parameter.

## Endpoints & Synced Data Types

[client.ts](../../apps/server/src/google/client.ts) and [sync.ts](../../apps/server/src/google/sync.ts) use two `v4` endpoints with `dataSourceFamily = users/me/dataSourceFamilies/all-sources`:

### `POST /v4/users/me/dataTypes/{dataType}/dataPoints:dailyRollUp`

Aggregates reconciled values into civil calendar days (`windowSizeDays: 1`, `{ start: { date }, end: { date } }`):

- `steps`
- `active-zone-minutes`
- `total-calories` (read-only derived total including BMR + active; in-progress day truncates at current time)

### `GET /v4/users/me/dataTypes/{dataType}/dataPoints:reconcile`

Returns deduplicated, off-wrist-filtered points (`daily-*` types do not support `dailyRollUp`, and `list` is unsupported for `sleep`):

- `sleep` (sessions, stages, efficiency, summaries)
- `exercise` (cardio/workout sessions + `metricsSummary`)
- `weight`
- `body-fat`
- `daily-resting-heart-rate` (daily value + `rawJson`; personal range extracted in [dashboard/query.ts](../../apps/server/src/dashboard/query.ts))
- `daily-heart-rate-variability` (daily value + `rawJson`; personal range extracted in [dashboard/query.ts](../../apps/server/src/dashboard/query.ts))

## Filtering, `dataSourceFamily`, Pagination & Sync Rules

1. **Naming:** URL `{dataType}` slugs are **kebab-case** (`body-fat`, `daily-heart-rate-variability`); AIP-160 `filter` expressions use **snake_case** (`body_fat`, `daily_heart_rate_variability`).
2. **AIP-160 operators:** Only `>=`, `<`, and `AND` are accepted (`OR` returns `400 INVALID_ARGUMENT`). Do not mix physical UTC timestamps (RFC 3339) and local civil timestamps in the same filter.
3. **Per-type filters implemented in [sync.ts](../../apps/server/src/google/sync.ts):**
   - `sleep`: `sleep.interval.end_time >= "<startIso>"` (**required:** filtering `sleep` by `start_time` returns `400 INVALID_ARGUMENT`).
   - `exercise`: `exercise.interval.civil_start_time >= "<civilDateTime>"` (fixed in PR #48).
   - `weight`: `weight.sample_time.physical_time >= "<startIso>"`.
   - `body-fat`: `body_fat.sample_time.physical_time >= "<startIso>"`.
   - `daily-resting-heart-rate`: `daily_resting_heart_rate.date >= "<civilDate>"`.
   - `daily-heart-rate-variability`: `daily_heart_rate_variability.date >= "<civilDate>"`.
4. **`dataSourceFamily` URI:** Must be a full resource name (e.g., `users/me/dataSourceFamilies/all-sources`); short slugs return `400 INVALID_ARGUMENT`.
5. **Page sizes:** `sleep` and `exercise` clamp `pageSize` to max `25` (`MAX_SESSION_PAGE_SIZE`). Other types accept up to `10,000` (API default `1,440`); WB2 requests `1,000` (`DEFAULT_DATA_PAGE_SIZE`).
6. **Sync windows & cursor recovery:** `INITIAL_BACKFILL_DAYS = 365`, `INCREMENTAL_LOOKBACK_DAYS = 7`. `reconcile` stores `nextSyncToken` cursors per data type and detects expired tokens (`410`, or non-reconnect `400` mentioning `sync_token`/`synctoken`/`expired` in `isExpiredSyncTokenError`).
7. **Retries:** [client.ts](../../apps/server/src/google/client.ts) retries retryable errors up to `maxRetries = 2` with `250ms * 2^attempt` backoff.

## Known API Gaps

- **Daily Readiness Score & Sleep Score:** Not exposed in `v4` or `v4beta`. WB2 surfaces recovery trends from `daily-heart-rate-variability` (+ personal range), `daily-resting-heart-rate` (+ personal range), and `sleep` duration/efficiency/stages rather than inventing synthetic scores.
- **Basal Metabolic Rate (BMR) & biological sex:** Not exposed directly; separating BMR from `total-calories` requires client-side calculation with user-supplied inputs.

## Quotas & Personal-Use OAuth Caveats

Default quotas ([Quotas and Rate Limits](https://developers.google.com/health/rate-limits)):

- **Per project:** `86.4M` req/day, `120,000` req/min.
- **Per user:** `300` req/min (`5` QPS standard; unverified apps capped at `100` users, `~2.5` QPS/user).
- **Access tokens:** Always expire after **1 hour** (`3599s`); refresh tokens are required for ongoing sync.

Most Google Health scopes are **Restricted**. For a single-user personal app (`#47`):

| Option | Refresh Token Lifetime | Verification / CASA | Branding / Domain |
|---|---|---|---|
| **`Testing` mode** (External, own email in Test Users) | **7 days** (`604,800s`), then `invalid_grant` | None (≤100 test users) | None — simplest zero-infra local setup (current WB2 default) |
| **`In production` (Unverified, <100 users)** | Long-lived (until revoked or ~6 months unused) | Exempt under Google's Personal-Use (<100 users) exemption | Required — OAuth Branding page with homepage + privacy policy on an owned domain + unverified-app warning click-through |

### Optional: Switch to Production (Unverified Personal Use)

Stay on **`Testing` mode** (WB2 default) if you want zero domain/branding setup and don't mind a weekly one-click reconnect. To avoid the 7-day cap for your own personal account without undergoing CASA verification:

1. **Publish minimal Branding pages on a domain you own:** Host a public homepage and a brief privacy policy describing local-only personal access (keep them completely separate from the `gh-pages` branch, which serves Fitbod's live **CIMD** at `oauth-client.json`).
2. **Configure Google Auth Platform → Branding:** Set the App Name, support email, homepage URL, privacy policy URL, and authorized domain in your Google Cloud project.
3. **Keep scopes minimal and isolated:** Ensure the OAuth consent screen lists only the 5 `googlehealth.*.readonly` scopes above (no `drive.file`).
4. **Publish to `In production` (do not submit for verification):** Under Google Auth Platform → Audience, switch publishing status from **Testing** to **In production**. As a personal-use app under the `<100` user cap, leave verification unsubmitted (CASA-exempt).
5. **Reconnect once in WB2:** Click **Reconnect Google Health**, accept the "Google hasn't verified this app" warning (**Advanced → Go to <app> (unsafe)**), and confirm `refreshTokenExpiresAt` is no longer capped at 7 days.

**Confirmed dead ends:**
- **OAuth `Internal` audience:** Requires Google Workspace, and Google Health does not support Google Workspace accounts.
- **Service Accounts:** Cannot query user health data (only webhook subscription management).

## Primary Sources

- Google Health API Overview & Setup: https://developers.google.com/health · https://developers.google.com/health/about · https://developers.google.com/health/setup
- Scopes & App Verification: https://developers.google.com/health/scopes · https://developers.google.com/health/app-verification
- Endpoints, Filters & Aggregation: https://developers.google.com/health/endpoints · https://developers.google.com/health/filters · https://developers.google.com/health/aggregate-data
- REST Reference (`v4`): https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/reconcile · https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/dailyRollUp · https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/list
- Data Type Guides: https://developers.google.com/health/data-types/sleep · https://developers.google.com/health/data-types/workouts · https://developers.google.com/health/data-types/calories
- Quotas & API Migration: https://developers.google.com/health/rate-limits · https://developers.google.com/health/migration/api-specifications
- Community Support Threads:
  - Personal-use CASA exemption (#473268813): https://support.google.com/googlehealth/thread/473268813/personal-use-google-health-production-access%E2%80%94security-assessment-applicability?hl=en
  - Single-user Testing vs. Production (#473830953): https://support.google.com/googlehealth/thread/473830953/does-a-single-user-personal-app-need-casa-verification-to-move-from-testing-to-production?hl=en
  - Workspace / Service Account restrictions (#476159724): https://support.google.com/googlehealth/thread/476159724/personal-use-google-health-api-app-blocked-by-restricted-scope-verification-requirements?hl=en
  - Missing Sleep / Readiness Scores (#451160655): https://support.google.com/googlehealth/thread/451160655/feature-request-expose-sleep-score-readiness-score-in-api?hl=en
