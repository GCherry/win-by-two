# Google Health API — Scopes, Endpoints, and Available Fitbit Metrics

> **Wayfinder Ticket:** [`GCherry/win-by-two#4`](https://github.com/GCherry/win-by-two/issues/4) (Parent Map: [`#1`](https://github.com/GCherry/win-by-two/issues/1))
> **Researched:** December 14, 2026
> **Scope:** The consumer **Google Health API** (`health.googleapis.com`, the 2026 successor to the retired legacy Fitbit Web API and deprecated Google Fit REST API) — *not* the clinical Google Cloud Healthcare API (`healthcare.googleapis.com` for FHIR/DICOM).

---

## Executive Summary

- **Availability & Base URL:** **Publicly available (GA)** on stable **`v4`** (`https://health.googleapis.com/v4`) with no waitlist or allowlist; any Google Cloud project can enable `health.googleapis.com`. A public **`v4beta`** superset (`https://health.googleapis.com/v4beta`) exposes early-access features. The legacy Fitbit Web API ended support Sept 30, 2026 and was turned off Nov 2, 2026 (`410 Gone`).
- **Core Read-Only Scopes for WB2:** `activity_and_fitness.readonly`, `health_metrics_and_measurements.readonly`, `sleep.readonly`, plus optionally `profile.readonly` and `settings.readonly` (all under `https://www.googleapis.com/auth/googlehealth.*`).
- **Available Metrics & Key Gap:** Exposes steps, distance, floors, active zone minutes, active/total calories, workouts/exercise, heart rate, resting heart rate, HRV (sample + daily + personal range), sleep sessions/stages/efficiency, SpO2, respiratory rate, sleep skin temperature, VO2 max, weight, and body fat. **Notable gap:** Fitbit's **Daily Readiness Score** and **Sleep Score** are **not exposed** in the API (open Google feature request); WB2 must derive or display recovery signals from HRV, RHR, sleep stages/efficiency, and temperature deviations instead.
- **Recommended Endpoints:** Prefer `GET .../dataPoints:reconcile` (deduplicated across devices, off-wrist filtered; *required* for `sleep`) and `POST .../dataPoints:dailyRollUp` (civil-day aggregations + HRV/RHR personal ranges) over raw `list`.
- **Personal-Use OAuth Caveat:** Most scopes are **Restricted**. Staying in **`Testing`** mode requires no domain/verification/CASA but **expires refresh tokens every 7 days** (`invalid_grant`). Switching to **`In production` (unverified, <100 users)** under Google's Personal-Use exemption avoids CASA and removes the 7-day expiry, but requires an OAuth Branding screen (homepage + privacy policy on an owned domain) and clicking through the unverified-app warning. Neither Internal Workspace apps nor Service Accounts can read user health data.
- **SDKs:** Official clients exist for both **Node.js/TypeScript** (`@google-cloud/health` / `@googleapis/health`, or lightweight `google-auth-library` + `fetch`) and **Python** (`google-api-python-client` for REST, `grpcio` + `.proto` for gRPC), plus the official open-source **Google Health CLI (`ghealth`)**.

---

## 1. API Identity, Base URL, and Availability Status

| Attribute | Value | Primary Source |
|---|---|---|
| **Official API Name** | Google Health API | [Health API Overview](https://developers.google.com/health) |
| **Service Name** | `health.googleapis.com` (`gcloud services enable health.googleapis.com`) | [REST Reference](https://developers.google.com/health/reference/rest) |
| **Stable REST Base URL** | `https://health.googleapis.com/v4` | [About the Google Health API](https://developers.google.com/health/about) |
| **Public Beta REST Base URL** | `https://health.googleapis.com/v4beta` (superset of `v4`; breaking changes possible) | [About the Google Health API](https://developers.google.com/health/about) |
| **gRPC Packages** | `google.devicesandservices.health.v4` (stable), `...v4beta` (beta) | [RPC Reference](https://developers.google.com/health/reference/rpc) |
| **Availability / Access Status** | **Public / General Availability (`v4`)** — self-serve enablement in Google Cloud Console; no allowlist or early-access gate required to start calling the API. | [Get Started](https://developers.google.com/health/get-started), [Setup](https://developers.google.com/health/setup) |
| **Legacy API Status** | Legacy **Fitbit Web API** ended support Sept 30, 2026 and turned off Nov 2, 2026 (returns HTTP `410 Gone`). **Google Fit REST API** deprecated end of 2026 (new sign-ups closed May 1, 2024). | [About the Google Health API](https://developers.google.com/health/about), [Google Fit REST](https://developers.google.com/fit/rest) |

---

## 2. OAuth 2.0 Scopes (Read-Only)

All Google Health API scopes share the prefix `https://www.googleapis.com/auth/googlehealth.` ([Scopes](https://developers.google.com/health/scopes), [API Specifications](https://developers.google.com/health/migration/api-specifications), [`dataPoints.get`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/get)).

### Core Scopes for WB2 (Read-Only)

| Scope URI | Classification | Metrics / Resources Covered |
|---|---|---|
| `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly` | Restricted | `steps`, `distance`, `floors`, `altitude`, `active-zone-minutes`, `active-minutes`, `activity-level`, `active-energy-burned`, `total-calories`, `exercise`, `sedentary-period`, `swim-lengths-data`, `vo2-max`, `daily-vo2-max`, `run-vo2-max` |
| `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly` | Restricted | `heart-rate`, `daily-resting-heart-rate`, `heart-rate-variability`, `daily-heart-rate-variability`, `daily-heart-rate-zones`, `time-in-heart-rate-zone`, `calories-in-heart-rate-zone`, `oxygen-saturation`, `daily-oxygen-saturation`, `respiratory-rate`, `daily-respiratory-rate`, `respiratory-rate-sleep-summary`, `daily-sleep-temperature-derivations`, `skin-temperature`, `core-body-temperature`, `weight`, `body-fat`, `height`, `blood-glucose` |
| `https://www.googleapis.com/auth/googlehealth.sleep.readonly` | Restricted | `sleep` (sleep sessions, Light/Deep/REM/Awake stages, short awakenings, out-of-bed segments, sleep efficiency & duration summaries) |
| `https://www.googleapis.com/auth/googlehealth.profile.readonly` | Sensitive/Restricted | `GET /v4/users/me/profile` (e.g., `age`, profile metadata) ([`users.getProfile`](https://developers.google.com/health/reference/rest/v4/users/getProfile)) |
| `https://www.googleapis.com/auth/googlehealth.settings.readonly` | Sensitive/Restricted | `GET /v4/users/me/settings` (locale/unit/timezone settings) ([`users.getSettings`](https://developers.google.com/health/reference/rest/v4/users/getSettings)) |

### Additional Available Read-Only Scopes (Optional / Future)

- `https://www.googleapis.com/auth/googlehealth.nutrition.readonly` (`nutrition-log`, `hydration-log`, `food`)
- `https://www.googleapis.com/auth/googlehealth.location.readonly`
- `https://www.googleapis.com/auth/googlehealth.reproductive_health.readonly`
- `https://www.googleapis.com/auth/googlehealth.logged_symptoms.readonly`
- `https://www.googleapis.com/auth/googlehealth.mindfulness.readonly`
- `https://www.googleapis.com/auth/googlehealth.ecg.readonly` (`electrocardiogram`)
- `https://www.googleapis.com/auth/googlehealth.irn.readonly` (`irregular-rhythm-notification`)

> **Notes on scope behavior:**
> - Corresponding `.writeonly` scopes exist for 7 domains (`activity_and_fitness`, `health_metrics_and_measurements`, `nutrition`, `sleep`, `reproductive_health`, `logged_symptoms`, `mindfulness`). Write-only callers can only read back data they wrote themselves (`self-sources`); requesting any other `dataSourceFamily` returns `403 PERMISSION_DENIED` ([Filter Data](https://developers.google.com/health/filters)).
> - Missing a required scope returns `403 Forbidden` with `MISSING_OAUTH_SCOPE`. Apps must handle partial user consent gracefully ([API Specifications](https://developers.google.com/health/migration/api-specifications)).

---

## 3. Available Fitbit / Google Health Data Types & Known Gaps

Data type slugs are **kebab-case in REST URLs** (e.g., `users/me/dataTypes/body-fat/dataPoints`) and **snake_case in AIP-160 filter expressions** (e.g., `body_fat.sample_time.civil_time >= "2026-12-01"`) ([Filter Data](https://developers.google.com/health/filters), [DataPoint Resource](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints)).

### Exposed Metrics Relevant to WB2

| Domain | Data Type Slugs (`{dataType}`) | Granularity / Notes |
|---|---|---|
| **Activity & Steps** | `steps`, `distance`, `floors`, `altitude`, `active-zone-minutes`, `active-minutes`, `activity-level`, `sedentary-period` | 1-min storage resolution for steps/AZM/distance/floors/calories ([Aggregate Data](https://developers.google.com/health/aggregate-data)). |
| **Calories & Energy** | `active-energy-burned`, `total-calories` | `total-calories` is read-only derived (includes BMR + active; truncates in-progress days at current time) ([Calories Guide](https://developers.google.com/health/data-types/calories)). |
| **Workouts / Cardio** | `exercise`, `swim-lengths-data`, `vo2-max`, `daily-vo2-max`, `run-vo2-max` | `exercise` includes `metricsSummary` (`caloriesKcal`, `distanceMillimeters`, `steps`, `averageHeartRateBeatsPerMinute`, `activeZoneMinutes`, `averagePaceSecondsPerMeter`, `elevationGainMillimeters`, running dynamics) ([Workouts Guide](https://developers.google.com/health/data-types/workouts)). |
| **Heart Rate & Zones** | `heart-rate`, `daily-resting-heart-rate`, `daily-heart-rate-zones`, `time-in-heart-rate-zone`, `calories-in-heart-rate-zone` | `heart-rate` has 1-second storage resolution. `dailyRollUp` also returns `RestingHeartRatePersonalRangeRollupValue` (`beatsPerMinuteMin`/`Max`) ([`dailyRollUp`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/dailyRollUp)). |
| **HRV & Recovery Vitals** | `heart-rate-variability`, `daily-heart-rate-variability`, `oxygen-saturation`, `daily-oxygen-saturation`, `respiratory-rate`, `daily-respiratory-rate`, `respiratory-rate-sleep-summary`, `daily-sleep-temperature-derivations`, `skin-temperature`, `core-body-temperature` | Recorded primarily during sleep. `dailyRollUp` returns `HeartRateVariabilityPersonalRangeRollupValue` (`averageHeartRateVariabilityMillisecondsMin`/`Max`). `oxygen-saturation` filters out low-confidence (<50%) & motion-artifact minutes ([Sleep Guide](https://developers.google.com/health/data-types/sleep)). |
| **Sleep** | `sleep` | Discrete sessions with `LIGHT`, `DEEP`, `REM`, `AWAKE` stages, `shortAwakenings`, `outOfBedSegments`, `summary.minutesAsleep`, `summary.minutesToFallAsleep`, sleep efficiency score, and `metadata.mainSleep` ([Sleep Guide](https://developers.google.com/health/data-types/sleep)). |
| **Body Metrics** | `weight`, `body-fat`, `height` | Sample observations (`weightGrams`, `heightMillimeters`, body fat %). |
| **Nutrition & Clinical** | `nutrition-log`, `hydration-log`, `blood-glucose`, `electrocardiogram`, `irregular-rhythm-notification` | Optional for WB2. |

### Critical Gaps (NOT Exposed in Google Health API)

1. **Daily Readiness Score & Sleep Score:** **Not exposed** in `v4` or `v4beta`. Google confirmed an open engineering feature request with no timeline ([Google Health Community #451160655](https://support.google.com/googlehealth/thread/451160655/feature-request-expose-sleep-score-readiness-score-in-api?hl=en); tracked externally in [open-wearables#1470](https://github.com/the-momentum/open-wearables/issues/1470)).
   - *Workaround for WB2:* Combine `daily-heart-rate-variability` (plus its `dailyRollUp` personal range), `daily-resting-heart-rate` (plus personal range), `sleep` duration/efficiency/stages, and `daily-sleep-temperature-derivations` to surface recovery trends.
2. **Basal Metabolic Rate (BMR) & Biological Sex:** Not exposed directly; must be computed client-side (e.g., Harris-Benedict using `weight`, `height`, `Profile.age`, and user-entered biological sex) if separating BMR from `total-calories` ([API Specifications](https://developers.google.com/health/migration/api-specifications)).

---

## 4. Key REST Endpoints, Query Parameters, and Pagination

All endpoints accept `{user}` as either the alias `me` (inferred from the OAuth bearer token) or the numeric `health_user_id` from `users.getIdentity` ([API Specifications](https://developers.google.com/health/migration/api-specifications)).

### Core Read Endpoints (`v4`)

| Method & URL | Purpose | When to Use in WB2 |
|---|---|---|
| `GET /v4/users/{user}/dataTypes/{dataType}/dataPoints:reconcile` | Deduplicates multi-device streams and excludes off-wrist wearable intervals ([`reconcile`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/reconcile)). | **Default for raw/session sync** (steps, HR, HRV, weight, workouts). **Mandatory for `sleep`** (`list` is not supported for `sleep`). |
| `POST /v4/users/{user}/dataTypes/{dataType}/dataPoints:dailyRollUp` | Aggregates reconciled data across local **civil calendar days** (`windowSizeDays`, default `1`) ([`dailyRollUp`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/dailyRollUp), [Aggregate Data](https://developers.google.com/health/aggregate-data)). | **Default for daily summaries** (daily steps, active zone minutes, calories, distance, RHR/HRV personal ranges) without summing raw records client-side. |
| `POST /v4/users/{user}/dataTypes/{dataType}/dataPoints:rollUp` | Aggregates reconciled data over **physical UTC windows** (`windowSize`, e.g., `"60s"`, `"300s"`, min `"1s"`) ([`rollUp`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/rollUp)). | Intraday charting / bucketing (e.g., hourly steps or 5-min HR). |
| `GET /v4/users/{user}/dataTypes/{dataType}/dataPoints` | Lists raw unreconciled data points ([`list`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/list)). | Only if inspecting raw per-source records (`dataSource` attribution). Not supported for `sleep`. |
| `GET /v4/users/{user}/dataTypes/{dataType}/dataPoints/{dataPoint}` | Fetches a single identifiable data point ([`get`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/get)). | Point lookups for identifiable sessions (`sleep`, `exercise`). |
| `GET /v4/users/me/identity` | Returns Google `health_user_id` and legacy Fitbit user ID ([`users.getIdentity`](https://developers.google.com/health/reference/rest/v4/users/getIdentity)). | Initial account linking. |
| `GET /v4/users/me/profile` | Returns user profile (`age`, etc.) ([`users.getProfile`](https://developers.google.com/health/reference/rest/v4/users/getProfile)). | User metadata / BMR fallback. |
| `GET /v4/users/me/settings` | Returns user settings (units, timezone) ([`users.getSettings`](https://developers.google.com/health/reference/rest/v4/users/getSettings)). | Civil-time / display preferences. |
| `GET /v4/users/me/pairedDevices` | Lists paired Fitbit/Google devices ([`users.pairedDevices`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/list)). | Device sync status. |

### Query Parameters, Filtering (AIP-160), and Gotchas

1. **Filter Syntax (`filter` query param on `list` / `reconcile`):**
   - Follows [AIP-160](https://google.aip.dev/160), using **snake_case** data type names matching the URL's kebab-case `{dataType}`.
   - **Operators:** Only `>=`, `<`, and `AND` are allowed. Using `OR` returns `400 INVALID_ARGUMENT` (`INVALID_DATA_POINT_FILTER_EXPRESSION_STRUCTURE`) ([Filter Data](https://developers.google.com/health/filters)).
   - **Time Formats:** Physical UTC uses RFC 3339 (`"2026-12-01T00:00:00Z"`); local civil time uses ISO 8601 without offset (`"2026-12-01"` or `"2026-12-01T00:00:00"`). **Never mix physical and civil time** in the same filter.
   - **Patterns by Record Class:**
     - Interval types (e.g., `steps`, `distance`): `steps.interval.start_time >= "..." AND steps.interval.start_time < "..."`
     - Sample types (e.g., `weight`, `heart_rate`): `weight.sample_time.physical_time >= "..."` or `weight.sample_time.civil_time >= "2026-12-01"`
     - Exercise sessions: `exercise.interval.civil_start_time >= "2026-12-01"`
     - **Sleep (special rule!):** Must filter by **end time** (`sleep.interval.end_time` or `sleep.interval.civil_end_time`). Filtering by `start_time` returns `400 INVALID_ARGUMENT` (`INVALID_DATA_POINT_FILTER_DATA_TYPE_MEMBER`) ([Sleep Guide](https://developers.google.com/health/data-types/sleep)).
2. **Data Source Family (`dataSourceFamily`):**
   - Query param on `list`/`reconcile`; JSON body field on `rollUp`/`dailyRollUp`.
   - **Must use full resource URI** (short strings like `"google-wearables"` return `400 INVALID_ARGUMENT`):
     - `users/me/dataSourceFamilies/all-sources` (default — all reconciled sources)
     - `users/me/dataSourceFamilies/google-wearables` (Fitbit/Pixel Watch hardware only; excludes manual/phone estimates)
     - `users/me/dataSourceFamilies/google-sources` (Google/Fitbit hardware + Health Connect + first-party manual logs)
     - `users/me/dataSourceFamilies/self-sources` (only data written by the calling OAuth client)
3. **Pagination & Ordering:**
   - Cursor-based via `pageSize` and `pageToken` → `nextPageToken` (omit/empty when done).
   - **Ordering:** Reverse-chronological (newest data points / windows first).
   - **Page Size Limits (`list` / `reconcile`):** Default **1,440**, max **10,000** (higher values truncated). **Exception:** For `exercise` and `sleep`, both default and max `pageSize` are **25** (higher values clamped to 25) ([`dataPoints.list`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/list)).

---

## 5. Rate Limits, Quotas, and Personal-Use OAuth Caveats

### Default Quotas ([Quotas and Rate Limits](https://developers.google.com/health/rate-limits))

| Metric | Default Limit | QPS Equivalent / Notes |
|---|---|---|
| **Per project (daily)** | **86.4M requests / day** | ~1,000 QPS sustained |
| **Per project (minutely)** | **120,000 requests / minute** | ~2,000 QPS burst |
| **Per user (minutely)** | **300 requests / minute** | 5 QPS/user (standard). **Unverified apps:** capped at **100 users**, max 250 QPS total (~2.5 QPS/user). |
| **OAuth token grants** | **10,000 grants / 24h** | Sliding window for sign-ups / re-consents. |
| **Error handling** | `429 RESOURCE_EXHAUSTED`, `503 UNAVAILABLE`, `504 DEADLINE_EXCEEDED` | Implement exponential backoff with random jitter. |

For a single-user local WB2 app, **300 req/min** (~2.5–5 QPS) is vastly more than needed, even for multi-year initial backfills.

### Personal-Use & Testing-Mode OAuth Caveats (Critical for WB2 Architecture)

Most Google Health API scopes are classified as **Restricted**, which triggers OAuth App Verification + an annual **CASA** third-party security assessment (\$500–\$4,500 USD) for public apps or apps exceeding 100 users ([App Verification](https://developers.google.com/health/app-verification)).

For a **single-user personal app** like WB2, there are two supported paths — and two dead ends:

| Option | Refresh Token Lifetime | Verification / CASA Required? | Branding / Domain Required? | Tradeoffs for WB2 |
|---|---|---|---|---|
| **1. `Testing` mode** (External audience, add own email under Test Users) | **7 days** (`604,800s`), then fails with `invalid_grant` ([Setup](https://developers.google.com/health/setup), [OAuth 2.0 Docs](https://developers.google.com/identity/protocols/oauth2)) | **No** (capped at 100 test users) | **No** — zero domain or hosted privacy policy needed ([Google Support #473830953](https://support.google.com/googlehealth/thread/473830953/does-a-single-user-personal-app-need-casa-verification-to-move-from-testing-to-production?hl=en)) | Simplest zero-infra setup, **but** requires a 1-click browser re-consent flow every 7 days. WB2 should detect `invalid_grant` and surface a clean "Reconnect Google Health" button/CLI command. |
| **2. `In production` (Unverified, <100 users)** (External audience, Personal-Use exemption) | **Long-lived** (no 7-day expiry; valid until revoked or ~6 months unused) ([Setup](https://developers.google.com/health/setup)) | **No** — exempted under Google's Personal-Use (<100 users) exemption ([Google Support #473268813](https://support.google.com/googlehealth/thread/473268813/personal-use-google-health-production-access%E2%80%94security-assessment-applicability?hl=en)) | **Yes** — requires completing the OAuth Branding page (app name, support email, homepage & privacy policy on a domain you own) + clicking through the "Unverified app" warning on consent | Best long-term UX if the user already owns a domain (e.g., personal site / GitHub Pages custom domain) and wants hands-off daily syncs. |

**Unavailable Workarounds (Confirmed Dead Ends):**
- **OAuth `Internal` audience:** Requires Google Workspace, and **Google Health does not support Google Workspace accounts** ([Google Support #476159724](https://support.google.com/googlehealth/thread/476159724/personal-use-google-health-api-app-blocked-by-restricted-scope-verification-requirements?hl=en)).
- **Service Accounts:** **Cannot** query user health data (only permitted for webhook subscriber/subscription management) ([Google Support #476159724](https://support.google.com/googlehealth/thread/476159724/personal-use-google-health-api-app-blocked-by-restricted-scope-verification-requirements?hl=en)).
- **Access Token Lifetime:** Always **1 hour** (unlike legacy Fitbit's 1-year implicit grant tokens); refresh tokens are required for ongoing sync.
- **Desktop OAuth Client Convenience:** Creating an OAuth Client of type **Desktop app** allows dynamic loopback redirects (`http://127.0.0.1:<port>`) without registering fixed redirect URIs.

---

## 6. Official Client SDK Availability (TypeScript/Node vs. Python)

Google publishes official client libraries across languages ([Client Libraries](https://developers.google.com/health/libraries)):

| Ecosystem | Official SDK / Package | Transport | Assessment for WB2 |
|---|---|---|---|
| **TypeScript / Node.js** | Official Node.js client (`@google-cloud/health` / `@googleapis/health`, [Node.js Reference](https://docs.cloud.google.com/nodejs/docs/reference/health/latest)) or `google-auth-library` + native `fetch` | REST / JSON (and gRPC) | **First-class.** Because `v4` REST has only ~4 core read endpoints (`reconcile`, `dailyRollUp`, `rollUp`, `list`), using `google-auth-library` (for OAuth2 + token refresh) with a thin typed `fetch` wrapper (or `@googleapis/health`) is minimal, transparent, and easy to type strictly in TypeScript. |
| **Python** | `google-api-python-client` (`pip install --upgrade google-api-python-client`) + `google-auth-oauthlib` ([Client Libraries](https://developers.google.com/health/libraries)) | REST (Discovery) or gRPC (`grpcio` + compiled `.proto` stubs) | **First-class.** Mature `InstalledAppFlow` in `google-auth-oauthlib` makes local loopback OAuth trivial. |
| **CLI (Go)** | Official open-source **Google Health CLI (`ghealth`)** ([`Google-Health-API/google-health-cli`](https://github.com/Google-Health-API/google-health-cli), Go 1.23+) | REST | Useful for quick manual exploration, verifying OAuth scopes, and debugging live payloads before coding the sync client. |
| **Other Languages** | Go, Java, .NET (`Google.Apis`), Dart, PHP, Ruby, Objective-C | REST / gRPC | Available if needed. |

---

## 7. Primary Sources Cited

1. Google for Developers — [Google Health API Overview](https://developers.google.com/health) & [About the Google Health API](https://developers.google.com/health/about)
2. Google for Developers — [Get Started](https://developers.google.com/health/get-started) & [Set up Google Cloud and OAuth](https://developers.google.com/health/setup)
3. Google for Developers — [Scopes](https://developers.google.com/health/scopes) & [App Verification](https://developers.google.com/health/app-verification)
4. Google for Developers — [Endpoints](https://developers.google.com/health/endpoints), [Filter Data](https://developers.google.com/health/filters), & [Aggregate Data](https://developers.google.com/health/aggregate-data)
5. Google for Developers — [REST Reference (`v4`)](https://developers.google.com/health/reference/rest): [`users.dataTypes.dataPoints`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints), [`list`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/list), [`reconcile`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/reconcile), [`rollUp`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/rollUp), [`dailyRollUp`](https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/dailyRollUp), [`users.getProfile`](https://developers.google.com/health/reference/rest/v4/users/getProfile), [`users.getSettings`](https://developers.google.com/health/reference/rest/v4/users/getSettings), [`users.getIdentity`](https://developers.google.com/health/reference/rest/v4/users/getIdentity)
6. Google for Developers — [Data Types](https://developers.google.com/health/data-types): [Sleep](https://developers.google.com/health/data-types/sleep), [Workouts](https://developers.google.com/health/data-types/workouts), [Calories](https://developers.google.com/health/data-types/calories), [Device Compatibility](https://developers.google.com/health/data-types/device-compatibility)
7. Google for Developers — [Quotas and Rate Limits](https://developers.google.com/health/rate-limits)
8. Google for Developers — [Fitbit Migration: API Specifications](https://developers.google.com/health/migration/api-specifications)
9. Google for Developers — [Client Libraries](https://developers.google.com/health/libraries) & [Node.js Client Reference](https://docs.cloud.google.com/nodejs/docs/reference/health/latest)
10. Google Identity — [Using OAuth 2.0 to Access Google APIs](https://developers.google.com/identity/protocols/oauth2)
11. Google Health Developer Community — [Personal-use production access & CASA exemption (#473268813)](https://support.google.com/googlehealth/thread/473268813/personal-use-google-health-production-access%E2%80%94security-assessment-applicability?hl=en), [Single-user Testing vs. Production (#473830953)](https://support.google.com/googlehealth/thread/473830953/does-a-single-user-personal-app-need-casa-verification-to-move-from-testing-to-production?hl=en), [Internal/Service Account restrictions (#476159724)](https://support.google.com/googlehealth/thread/476159724/personal-use-google-health-api-app-blocked-by-restricted-scope-verification-requirements?hl=en), [Feature Request: Sleep Score & Readiness Score (#451160655)](https://support.google.com/googlehealth/thread/451160655/feature-request-expose-sleep-score-readiness-score-in-api?hl=en)
