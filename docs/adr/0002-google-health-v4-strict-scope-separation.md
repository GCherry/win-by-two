---
status: accepted
---

# Isolate Google Health API v4 OAuth tokens from non-Health Google scopes

Google Health API `v4` (`https://health.googleapis.com/v4`) rejects any access token carrying a non-Health scope, such as `https://www.googleapis.com/auth/drive.file`, with HTTP `403 DISALLOWED_OAUTH_SCOPES`. We keep the `google-health` **Sync Source** strictly isolated to Google Health read-only scopes and forbid bundling Google Drive or Google Sheets scopes into that OAuth flow or token.

This decision supersedes the earlier assumption recorded in [`plans/archive/google-health-oauth-and-sync.md`](../../plans/archive/google-health-oauth-and-sync.md) (and issues `#14` and `#22`, noting `#22` cross-referenced `#3` in error) that bundled `drive.file` into a single Google OAuth consent flow. Fixed in PR `#48` (`da34b54`), `GOOGLE_HEALTH_SCOPES` in [`apps/server/src/google/config.ts`](../../apps/server/src/google/config.ts) requests only five read-only scopes (`activity_and_fitness`, `health_metrics_and_measurements`, `sleep`, `profile`, and `settings` under `googlehealth.*.readonly`), and `buildGoogleAuthUrl` in `apps/server/src/google/oauth.ts` omits `include_granted_scopes=true` so Google does not re-attach previously granted non-Health scopes to the issued token.

In [`apps/server/src/google/errors.ts`](../../apps/server/src/google/errors.ts), `classifyGoogleHttpError` maps `403 DISALLOWED_OAUTH_SCOPES` to `code: 'auth_revoked'` (`retryable: false`, `requiresReconnect: true`) with an explicit disconnect-and-reconnect message, distinct from `createTokenExpiredError()` (`code: 'token_expired'`), so the UI does not send users into futile silent-refresh loops.

## Considered options

- **Bundling `drive.file` into Google Health OAuth.** Rejected after live verification showed `v4` rejects the resulting token with `403 DISALLOWED_OAUTH_SCOPES`.
- **Incremental authorization (`include_granted_scopes=true`).** Rejected because Google merges previously granted non-Health scopes into the refreshed token, triggering the same `403` failure.

## Consequences

- Future Google Drive or Sheets export (`#22`, boundary shipped in `#47`) uses a separate OAuth consent flow and stores its token under `OAuthTokenSource` (`'google-drive'`) in `oauth_tokens` / `oauth_refresh_locks` rather than extending `DataSourceId` (**Sync Source**) or writing to `sync_state`.
- Offline `.xlsx` export stays unaffected because it reads local SQLite data without Google OAuth.

See [google-health-api.md](../integrations/google-health-api.md) for the full scope list and endpoint rules.
