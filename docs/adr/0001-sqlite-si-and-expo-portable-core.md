---
status: accepted
---

# Store canonical SI units in local SQLite and share an Expo-portable `@wb2/core` package instead of Hono RPC

Win By Two persists synced data in a single local SQLite database (`./data/wb2.sqlite`) managed by `better-sqlite3` and Drizzle ORM. Connections run in WAL mode with `foreign_keys = ON`, `busy_timeout = 5000`, and POSIX `0o700` directory (skipping `os.tmpdir()`) and `0o600` file permissions in [`apps/server/src/db/client.ts`](../../apps/server/src/db/client.ts), evolved only through forward-only immutable migrations under `apps/server/drizzle/`.

Unit conversion happens at exactly two seams. Integration parsers (`apps/server/src/fitbod/parsers.ts` and `apps/server/src/google/parsers.ts`) convert incoming records to canonical SI units (`kg`, `m`, `s`, UTC ISO timestamps, civil `YYYY-MM-DD` dates, `bpm`, `ms`, `kcal`, and `%`) before persistence, and `@wb2/core/format` converts SI values to US Imperial or Metric exclusively at display time. Changing unit preferences in Settings never requires rewriting stored rows or re-syncing upstream data.

Shared client code lives in `packages/core/` (`@wb2/core`) behind five explicit subpaths: `types`, `format`, `domain`, `api`, and `hooks`. Its TypeScript configuration uses `module: "nodenext"` and `lib: ["ES2022"]` without `"DOM"`, and it declares `react` and `@tanstack/react-query` as optional `peerDependencies`. That boundary keeps `@wb2/server` free of React and lets a future Expo `apps/mobile` client reuse DTOs, formatters, domain helpers, API calls, and TanStack Query hooks without rewrites. Workspace packages use `nodeLinker: isolated` in `pnpm-workspace.yaml` and live source dev resolution via the `@wb2/source` condition.

## Considered options

- **Hono RPC (`hc<AppType>`).** Rejected because importing `apps/server`'s `AppType` into `@wb2/core` would create a circular workspace dependency (`apps/server` already depends on `@wb2/core`), pin Hono versions across packages, and slow `tsserver`. Instead, `@wb2/core/api` exports `createWb2Client({ baseUrl, fetch })` with an injectable `fetch` and `Wb2AbortSignal` over shared DTOs in `@wb2/core/types`.
- **Storing user-selected display units in SQLite.** Rejected because switching between US Imperial and Metric would accumulate rounding error or force migrations and re-syncs.

## Consequences

- Browser and native API callers pass DTOs matching `@wb2/core/types` without runtime coupling to Hono, while server routes and tests must keep wire payloads aligned with those shared types.
- Adding DOM or Node built-in globals inside `packages/core/` fails typechecking immediately.

See [react-expo-portable.md](../architecture/react-expo-portable.md) and [CODING_STANDARDS.md](../../CODING_STANDARDS.md) for package layout and boundary rules.
