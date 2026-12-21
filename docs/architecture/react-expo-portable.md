# React + TypeScript Expo-Portable Architecture

WB2 is structured as a `pnpm` monorepo so business logic, DTOs, formatting, the API client, and TanStack Query v5 hooks can be shared between `@wb2/server`, `@wb2/web`, and a future Expo `apps/mobile` client without rewrites. For day-to-day agent rules when editing `packages/core/` or `apps/web/`, see [`.agents/skills/wb2-react/SKILL.md`](../../.agents/skills/wb2-react/SKILL.md).

## Implementation Files

- [pnpm-workspace.yaml](../../pnpm-workspace.yaml) — workspace globs (`packages/*`, `apps/*`) and `nodeLinker: isolated`
- [tsconfig.base.json](../../tsconfig.base.json) — shared strict TS flags and `customConditions: ["@wb2/source"]`
- [packages/core/package.json](../../packages/core/package.json) — `@wb2/core` subpath exports and optional peer dependencies
- [packages/core/tsconfig.json](../../packages/core/tsconfig.json) — `module: "nodenext"`, `lib: ["ES2022"]` (no `DOM`)
- [packages/core/src/api/index.ts](../../packages/core/src/api/index.ts) — injectable-`fetch` `createWb2Client`
- [packages/core/src/hooks/index.ts](../../packages/core/src/hooks/index.ts) — `wb2Keys` and TanStack Query v5 `queryOptions` / mutation factories
- [apps/server/tsconfig.json](../../apps/server/tsconfig.json) — Node ESM config (`nodenext`, `types: ["node"]`)
- [apps/web/tsconfig.json](../../apps/web/tsconfig.json) — bundler config (`module: "preserve"`, `noEmit: true`)
- [apps/web/package.json](../../apps/web/package.json) — React 19, Vite 8, Tailwind CSS v4, Recharts v3, `react-is`, React Compiler
- [apps/web/vite.config.ts](../../apps/web/vite.config.ts) — React Compiler Babel preset, `@tailwindcss/vite`, `resolve.dedupe`, `/api` & `/auth` dev proxy
- [apps/web/src/styles/tokens.css](../../apps/web/src/styles/tokens.css) — `@custom-variant dark`, `--wb2-*` palettes, `@theme inline` semantic utilities
- [DESIGN.md](../../DESIGN.md) — locked `mint-gold-black` and `gold-black-white` palettes (Dark & Light modes)
- [wb2-workspace-shell.md](../../plans/archive/wb2-workspace-shell.md) — archived workspace setup plan

## Workspace Topology & `pnpm` Rules

- **Workspaces:** `packages/*` (`@wb2/core`) and `apps/*` (`@wb2/server`, `@wb2/web`), linked with `"@wb2/core": "workspace:*"`.
- **`nodeLinker: isolated`:** Configured in [pnpm-workspace.yaml](../../pnpm-workspace.yaml) (compatible with Expo SDK 54+ automatic Metro monorepo detection via `expo/metro-config`, requiring no manual `watchFolders` / `nodeModulesPaths` overrides). In pnpm v11+, non-auth settings (`nodeLinker`, `allowBuilds`) live in `pnpm-workspace.yaml`.
- **Live-source dev condition:** `tsconfig.base.json` sets `customConditions: ["@wb2/source"]`, `apps/web/vite.config.ts` sets `resolve.conditions: ["@wb2/source"]`, and each `@wb2/core` export maps `@wb2/source` directly to `./src/*/index.ts` so edits are picked up without rebuilding `@wb2/core`.

## `@wb2/core` Expo-Portability Boundary

[packages/core/package.json](../../packages/core/package.json) partitions shared code into five explicit subpath exports:

| Subpath | Contents | Runtime Dependencies |
|---|---|---|
| `@wb2/core/types` | Pure TS DTOs, enums, and domain types | None |
| `@wb2/core/format` | SI (`kg`, `m`, `s`) ↔ Imperial / Metric formatters | None |
| `@wb2/core/domain` | Defaults, staleness (`60m`), dedup windows, chart-series shapers | None |
| `@wb2/core/api` | `createWb2Client({ baseUrl, fetch })` using web-standard `fetch` + `Wb2AbortSignal` | None |
| `@wb2/core/hooks` | `wb2Keys`, `queryOptions` factories, and mutation option factories | Optional `peerDependencies`: `react`, `@tanstack/react-query` |

- **No "bundler infection":** [packages/core/tsconfig.json](../../packages/core/tsconfig.json) uses `module: "nodenext"`, `moduleResolution: "nodenext"`, and `lib: ["ES2022"]` (intentionally omitting `"DOM"`). Accidentally referencing `window`, `document`, `localStorage`, or Node built-ins fails typechecking.
- **No React in `@wb2/server`:** Scoping `react` and `@tanstack/react-query` as optional `peerDependencies` keeps the server bundle free of React.

## API Client & Server State (Why Not Hono RPC)

Instead of coupling `@wb2/core` to `apps/server`'s Hono `AppType` (`hc<AppType>`):

- Importing `apps/server` types into `@wb2/core` would create a **circular workspace dependency** (`apps/server` already depends on `@wb2/core`) and require matching Hono versions plus project-reference workarounds to prevent `tsserver` slowdowns.
- **Implemented pattern:** Shared DTOs live in `@wb2/core/types`; [packages/core/src/api/index.ts](../../packages/core/src/api/index.ts) exposes `createWb2Client({ baseUrl, fetch })` accepting an injectable `fetch` and `Wb2AbortSignal` (web passes same-origin `baseUrl: ""` behind Vite's dev proxy; future Expo passes the server URL); [packages/core/src/hooks/index.ts](../../packages/core/src/hooks/index.ts) exposes `wb2Keys` and TanStack Query v5 `queryOptions(...)` factories (`healthQueryOptions`, `dashboardQueryOptions`, `settingsQueryOptions`) plus mutation option builders.

## `apps/web` Stack

- **React 19 + React Compiler:** Enabled in [apps/web/vite.config.ts](../../apps/web/vite.config.ts) via `@rolldown/plugin-babel` with `reactCompilerPreset()` from `@vitejs/plugin-react` and `babel-plugin-react-compiler`, paired with `eslint-plugin-react-hooks`. Prefer deriving state in render and using TanStack Query for server data rather than `useEffect`.
- **Vite 8:** Deduplicates React (`resolve.dedupe: ['react', 'react-dom']`), consumes `@wb2/source`, and proxies `/api` and `/auth` to `http://127.0.0.1:8765` on `127.0.0.1:5173`. Secrets stay strictly in `apps/server` (never `VITE_*`).
- **Tailwind CSS v4:** Uses `@tailwindcss/vite` and `@import "tailwindcss";` in [apps/web/src/styles/tokens.css](../../apps/web/src/styles/tokens.css) with `@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));`. **`@theme inline`** maps semantic utilities (`--color-bg`, `--color-surface`, `--color-accent`, `--color-ink`, `--color-muted`, etc.) to runtime `--wb2-*` variables so switching `data-palette` (`mint-gold-black` | `gold-black-white`) and `data-theme` (`dark` | `light`) updates every surface dynamically.
- **Recharts v3 + `react-is`:** [apps/web/package.json](../../apps/web/package.json) declares `recharts: ^3.0.0` alongside `react-is: ^19.1.0` in `dependencies` to satisfy Recharts v3's peer dependency. Charts consume pre-shaped series from `@wb2/core/domain` and style strokes/fills via `var(--wb2-*)` CSS variables.

## Future `apps/mobile` (Expo) Integration

When adding `apps/mobile` (Expo SDK 54+):

1. Depend on `"@wb2/core": "workspace:*"` without manual Metro `watchFolders` or `nodeModulesPaths` overrides.
2. Instantiate `createWb2Client({ baseUrl: <server-url> })` and reuse `@wb2/core/hooks` unchanged.
3. Wire TanStack Query v5 React Native lifecycle adapters at app startup (`onlineManager.setEventListener` with `expo-network` and `focusManager.setFocused` with `AppState`).
4. Only add `nodeLinker: hoisted` in `pnpm-workspace.yaml` if a specific React Native dependency breaks under isolated symlinks.

## Primary Sources

- Expo — Work with monorepos & `metro.config.js`: https://docs.expo.dev/guides/monorepos/ · https://docs.expo.dev/versions/latest/config/metro/
- pnpm — Node-Modules & Migration (`nodeLinker`, `pnpm-workspace.yaml`): https://pnpm.io/settings/node-modules · https://pnpm.io/migration
- TypeScript — Modules Theory, Compiler Options & 6.0 Notes: https://www.typescriptlang.org/docs/handbook/modules/theory.html · https://www.typescriptlang.org/docs/handbook/compiler-options.html · https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html
- React 19 — You Might Not Need an Effect & React Compiler: https://react.dev/learn/you-might-not-need-an-effect · https://react.dev/learn/react-compiler/installation
- TanStack Query v5 — Query Options & React Native: https://tanstack.com/query/latest/docs/framework/react/guides/query-options · https://tanstack.com/query/latest/docs/framework/react/react-native
- Hono RPC Guide: https://hono.dev/docs/guides/rpc
- Tailwind CSS v4 — Theme Variables (`@theme inline`) & Dark Mode: https://tailwindcss.com/docs/theme · https://tailwindcss.com/docs/dark-mode
- Vite Config Reference (`resolve.dedupe`, `resolve.conditions`): https://v2.vitejs.dev/config/
- Recharts v3 & `react-is`: https://github.com/recharts/recharts/discussions/5984 · https://github.com/recharts/recharts/issues/7186
