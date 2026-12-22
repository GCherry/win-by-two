---
name: ask-wb2
description: Answer personal fitness, workout, recovery, body-composition, and activity questions from Win By Two (WB2) local SQLite cache via the `wb2` CLI with zero extra LLM API cost. Use whenever the user asks about their workouts, PRs, muscle balance, sleep, HRV, resting heart rate, steps, weight, body fat, calories, or weekly/monthly progress.
---

# Ask WB2 (Local Cache-First Fitness Q&A)

Answer the user's fitness and health questions by querying the local WB2 SQLite cache through the `wb2` CLI (`pnpm wb2 query ...`).

## Core Rules

1. **Always query cache-first:** Run `pnpm wb2 query ...` (reads local SQLite only; makes zero network calls and incurs zero extra LLM API cost). Never call external Fitbod MCP or Google Health APIs directly to answer a Q&A question.
2. **Always check freshness & partial-source warnings:** Every `wb2 query` response includes `freshness.sources` (`fitbod`, `google-health`), `freshness.partialSource`, and `freshness.warnings`.
   - Always mention the relevant source freshness (e.g., `Fitbod synced 2h ago`, `Google Health needs reconnect`) when answering.
   - If a required source is missing data, stale (`isStale: true`), or `needs-reconnect`, still answer using whatever cached data is available and clearly note the partial-source caveat.
   - Suggest `pnpm wb2 sync` when data is stale, or tell the user to reconnect in WB2 Settings (or run `pnpm wb2 sync` after re-authenticating) if `state` is `needs-reconnect` / `401/invalid_grant` / `token_expired`.
3. **Never run `wb2 sync` silently:** Only run `pnpm wb2 sync` if the user explicitly asks to sync/refresh data.

## Query Routing Table

| User Question | `wb2 query` Command | Useful Flags |
|---|---|---|
| Recent workouts, volume, top exercises, PRs | `pnpm wb2 query recent-training` | `--range 7D\|30D\|90D\|YTD\|All`, `--limit N`, `--include-duplicates` |
| Neglected muscles, muscle balance, strength score | `pnpm wb2 query muscle-balance` | `--range 7D\|30D\|90D\|All`, `--window-key 4w\|52w` |
| Per-exercise weight, volume, estimated 1RM progression, PRs | `pnpm wb2 query exercise-progress` | `--exercise "<name>"`, `--range 30D\|90D\|YTD\|All`, `--limit N`, `--include-duplicates` |
| Sleep, HRV, RHR vs. personal baseline ranges | `pnpm wb2 query recovery` | `--range 7D\|30D\|90D`, `--baseline-days 90` |
| Fitbod workouts vs. Google Health activities, steps, AZM | `pnpm wb2 query activity-balance` | `--range 7D\|30D\|90D`, `--include-duplicates` |
| Weight, body fat %, daily calorie trends vs. targets | `pnpm wb2 query body-trends` | `--range 30D\|90D\|YTD\|All` |
| Weekly or monthly progress rollups | `pnpm wb2 query rollup` | `--period weekly\|monthly`, `--range 30D\|90D\|YTD\|All`, `--limit N` |
| Cache health, row counts, sync status, active targets | `pnpm wb2 query status` | `--units imperial\|metric` |

Common flags supported on all queries:
- `--format json` (default, best for exact calculations) or `--format markdown` (`--markdown`)
- `--from YYYY-MM-DD` and `--to YYYY-MM-DD` for explicit date windows
- `--units imperial|metric` to override the saved `app_settings.unit_system`
- `pnpm wb2 query --list` to list all available query tools

## Sync Command (Only When User Requests Refresh)

```sh
pnpm wb2 sync --format markdown
```

Optional flags: `--source fitbod`, `--source google-health`, `--only-stale`. If a source fails with `auth_revoked` (`401/invalid_grant`), `token_expired`, `rate_limited` (`429`), `upstream_error` (`5xx`), or `network_error`, report the exact classified error and tell the user whether a 7-day OAuth reconnect in WB2 Settings is required.
