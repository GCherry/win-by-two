# React + TypeScript Project Structure (Expo-Portable) & `wb2-react` Skill Spec

> **Wayfinder Ticket:** [GCherry/win-by-two#10](https://github.com/GCherry/win-by-two/issues/10) (child of [Map #1](https://github.com/GCherry/win-by-two/issues/1))
> **Date:** 2026-12-14
> **Scope:** Primary-source best practices for structuring WB2's **React + Vite + Tailwind + TypeScript** frontend inside a `pnpm` workspace (`packages/core`, `apps/server`, `apps/web`) so domain types, formatting, and API hooks remain cleanly portable to a future **Expo / React Native** mobile app, plus the concrete specification for `win-by-two/.agents/skills/wb2-react/SKILL.md`.

---

## Executive Summary

1. **Workspace & Expo Readiness (`pnpm` + Expo SDK 52–55):** Keep `pnpm-workspace.yaml` with `workspace:*` internal dependencies and default `nodeLinker: isolated` (supported by Expo SDK 54+ with automatic Metro monorepo detection via `expo/metro-config`; only fall back to `nodeLinker: hoisted` in `pnpm-workspace.yaml` if a future React Native native library breaks under symlinks). Never hand-configure Metro `watchFolders`/`nodeModulesPaths` when `apps/mobile` is added later.
2. **Strict Portability Boundary (`packages/core` subpath exports):** Partition `packages/core` into clean `package.json` `exports` subpaths (`./types`, `./format`, `./domain`, `./api`, `./hooks`) with zero DOM (`window`, `document`, `localStorage`, `HTMLElement`), Node built-in (`node:*`), or web-UI (`recharts`, `lucide-react`, Tailwind) imports. Keep `react` and `@tanstack/react-query` as optional `peerDependencies` scoped exclusively to `@wb2/core/hooks` so `apps/server` can import `@wb2/core/types`, `@wb2/core/domain`, and `@wb2/core/format` without pulling in React.
3. **TypeScript Module Resolution Without "Bundler Infection":** TypeScript's official docs warn that `moduleResolution: "bundler"` is *infectious*—it permits code that fails in Node.js. Use `module: "nodenext"` / `moduleResolution: "nodenext"` for `apps/server` and `packages/core` (Node-compatible ESM works in Node, Vite, and Expo Metro), and `module: "preserve"` + `moduleResolution: "bundler"` + `noEmit: true` for `apps/web` (Vite). Enable `strict: true` and `verbatimModuleSyntax: true` workspace-wide.
4. **Typed API & Shared Hooks (TanStack Query v5 `queryOptions` + Core DTOs):** Define typed DTOs, Zod schemas, and a thin injectable-`fetch` API client in `@wb2/core/api`, plus TanStack Query v5 `queryOptions(...)` factories in `@wb2/core/hooks`. Both `apps/web` and a future `apps/mobile` reuse the exact same query keys, cache invalidation, and types—only the platform shell wires `onlineManager`/`focusManager`. Avoid importing `apps/server`'s `AppType` into `packages/core` (prevents circular workspace dependencies and Hono RPC IDE slowdowns).
5. **React 19 + Vite + Tailwind CSS v4 + Recharts v3:**
   - Enable `eslint-plugin-react-hooks@latest` (`recommended-latest`) from day 1 and opt into **React Compiler** (`@vitejs/plugin-react` + `reactCompilerPreset`), eliminating manual `useMemo`/`useCallback` boilerplate.
   - Use **`@tailwindcss/vite`** + **`@theme inline`** for WB2's **2 palettes × Dark/Light mode** CSS variables (required by Tailwind v4 when theme tokens reference runtime CSS custom properties) and **`@custom-variant dark`** driven by `data-theme="dark"`.
   - Use **Recharts v3 (`^3.11+`)** (v2 is deprecated) with a matching **`react-is` `19.x`** dependency, isolated strictly inside `apps/web` chart components consuming pre-shaped series from `packages/core`.
6. **Repo-Specific Skill (`win-by-two/.agents/skills/wb2-react/SKILL.md`):** A concise, harness-neutral rule set (frontmatter `name` + `description` only) enforcing the portability boundary, canonical WB2 glossary terms, SI-to-display unit conversion, React 19/Compiler discipline, TanStack Query patterns, Tailwind v4 `@theme inline` tokens, and Recharts v3 isolation.

---

## 1. Monorepo Layout & Expo-Portable Package Boundaries

### Recommended Workspace Topology

Aligned with [Issue #9](https://github.com/GCherry/win-by-two/issues/9) and the [Expo Monorepo Guide](https://docs.expo.dev/guides/monorepos/):

```text
win-by-two/
├── pnpm-workspace.yaml
├── package.json                 # root scripts, devEngines, shared dev tooling
├── tsconfig.base.json           # shared strict compiler flags
├── packages/
│   └── core/                    # @wb2/core — 100% platform-agnostic (Node + Web + Expo)
│       ├── package.json         # explicit subpath "exports"
│       ├── tsconfig.json        # Node-compatible ESM (nodenext)
│       └── src/
│           ├── types/           # Workout, Activity, HealthMetric, Conversation, Settings, API DTOs
│           ├── format/          # SI <-> Imperial/Metric converters, date/duration formatters
│           ├── domain/          # overlap deduplication, chart-series shapers, KPI aggregations
│           ├── api/             # createWb2Client({ baseUrl, fetch }) — pure standard fetch + AbortSignal
│           └── hooks/           # TanStack Query v5 queryOptions() factories + shared hooks
├── apps/
│   ├── server/                  # @wb2/server — Hono HTTP API/BFF, SQLite/Drizzle, MCP/Google sync, wb2 CLI
│   └── web/                     # @wb2/web — React 19 + Vite + Tailwind v4 + Recharts v3 SPA
│       ├── vite.config.ts
│       ├── tsconfig.json        # module: "preserve", moduleResolution: "bundler", noEmit: true
│       └── src/
│           ├── app/             # providers (QueryClient, Theme/Palette, Unit), router/shell
│           ├── components/ui/   # headless/accessible web primitives (buttons, cards, modals, badges)
│           ├── features/
│           │   ├── dashboard/   # Wave x Pulse Cockpit panels & Recharts v3 visualizations
│           │   ├── ask-wb2/     # Conversation list, streaming Q&A, No-LLM empty state, provenance drawer
│           │   ├── export/      # Export modal (.xlsx download + Google Sheets export)
│           │   ├── sync/        # Sync Now trigger, per-source freshness, 7-day OAuth reconnect banners
│           │   └── settings/    # Units (Imperial/Metric), palette/theme switcher, local targets, AI mode
│           ├── styles/          # app.css (@import "tailwindcss", @theme inline, palette tokens)
│           └── main.tsx
└── (future) apps/mobile/        # Expo SDK 54+ app consuming @wb2/core identically
```

### Primary-Source Expo & `pnpm` Rules

- **Zero manual Metro monorepo hacks:** Since Expo SDK 52, `expo/metro-config` automatically detects workspaces (`pnpm`, `npm`, `yarn`, `bun`) and configures watching and module resolution. Expo's official guide explicitly instructs deleting manual `watchFolders`, `resolver.nodeModulesPaths`, `resolver.extraNodeModules`, and `resolver.disableHierarchicalLookup` overrides ([Work with monorepos — Expo Docs](https://docs.expo.dev/guides/monorepos/)).
- **`pnpm` `nodeLinker` & v11+ config location:**
  - Starting with **Expo SDK 54**, Expo supports `pnpm`'s default `isolated` dependency layout, and **SDK 54/55** adds `experiments.autolinkingModuleResolution` (enabled automatically for monorepos in SDK 55) to prevent duplicate native modules and duplicate React Context instances ([Work with monorepos — Expo Docs](https://docs.expo.dev/guides/monorepos/)).
  - If a future React Native third-party library fails under isolated symlinks, switch to `nodeLinker: hoisted` in `pnpm-workspace.yaml`—note that in **pnpm v11+**, all non-auth settings (`nodeLinker`, `hoistPattern`, `allowBuilds`) live in `pnpm-workspace.yaml` with camelCase keys rather than `.npmrc` or `package.json#pnpm` ([Node-Modules & Hoisting Settings — pnpm](https://pnpm.io/settings/node-modules); [Migrating from v10 — pnpm](https://pnpm.io/migration)).
- **Always use `workspace:*`:** Declare internal dependencies as `"@wb2/core": "workspace:*"` so `pnpm` never resolves a published npm package by accident ([Work with monorepos — Expo Docs](https://docs.expo.dev/guides/monorepos/)).
- **Subpath exports isolate React from the Node server:** Define explicit `"exports"` in `packages/core/package.json`:

```json
{
  "name": "@wb2/core",
  "type": "module",
  "exports": {
    "./types": { "types": "./dist/types/index.d.ts", "default": "./dist/types/index.js" },
    "./format": { "types": "./dist/format/index.d.ts", "default": "./dist/format/index.js" },
    "./domain": { "types": "./dist/domain/index.d.ts", "default": "./dist/domain/index.js" },
    "./api": { "types": "./dist/api/index.d.ts", "default": "./dist/api/index.js" },
    "./hooks": { "types": "./dist/hooks/index.d.ts", "default": "./dist/hooks/index.js" }
  },
  "peerDependencies": {
    "react": "^19.0.0",
    "@tanstack/react-query": "^5.0.0"
  },
  "peerDependenciesMeta": {
    "react": { "optional": true },
    "@tanstack/react-query": { "optional": true }
  }
}
```

> **Live-source dev ergonomics (optional custom condition):** To avoid rebuilding `packages/core` on every edit during dev, add a custom condition (e.g., `"@wb2/source": "./src/types/index.ts"`) ahead of `"types"`/`"default"` in each export entry, and list `"customConditions": ["@wb2/source"]` in `tsconfig.base.json` and `resolve.conditions: ["@wb2/source"]` in `apps/web/vite.config.ts` ([TypeScript `customConditions`](https://www.typescriptlang.org/docs/handbook/compiler-options.html); [Vite `resolve.conditions`](https://v2.vitejs.dev/config/)). Metro also respects `package.json:exports` ([Expo `metro.config.js` docs](https://docs.expo.dev/versions/latest/config/metro/)).

### Hard Portability Rules for `packages/core`

| Allowed in `packages/core` | Forbidden in `packages/core` |
|---|---|
| Pure TypeScript domain types, Zod schemas, enums/unions | Browser DOM globals (`window`, `document`, `localStorage`, `HTMLElement`, `CSSStyleDeclaration`) |
| Pure math/formatting (`Intl.DateTimeFormat`, `Intl.NumberFormat`, SI↔Imperial conversion) | Node.js built-ins (`node:fs`, `node:path`, `node:crypto`, `process.env`) |
| Web-standard `fetch`, `URL`, `URLSearchParams`, `AbortSignal`, `Headers` | Web UI / charting libs (`react-dom`, `recharts`, `lucide-react`, Tailwind classes) |
| `react` + `@tanstack/react-query` (strictly inside `src/hooks/` via optional `peerDependencies`) | Native mobile libs (`react-native`, `expo-*`) or backend libs (`hono`, `drizzle-orm`, `better-sqlite3`) |

---

## 2. TypeScript Configuration Across Node, Vite, and Future Expo

Primary sources: [TypeScript Modules — Theory](https://www.typescriptlang.org/docs/handbook/modules/theory.html), [Choosing Compiler Options](https://www.typescriptlang.org/docs/handbook/modules/guides/choosing-compiler-options.html), [TypeScript 5.4 (`module: "preserve"`)](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-4.html), [TypeScript 5.7 (`rewriteRelativeImportExtensions`)](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-7.html), [TypeScript 6.0 Release Notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html).

1. **Avoid "bundler infection" in shared packages:** TypeScript's handbook explicitly notes that `"moduleResolution": "bundler"` is *infectious*—it accepts extensionless imports and patterns that fail when emitted for Node.js, whereas Node-compatible ESM (`"module": "nodenext"`) works in **both** Node.js and bundlers (Vite + Metro).
2. **Per-workspace `tsconfig.json` matrix:**
   - **`tsconfig.base.json` (root):** `"strict": true`, `"verbatimModuleSyntax": true`, `"noUncheckedIndexedAccess": true`, `"isolatedModules": true`, `"skipLibCheck": true`, `"target": "ES2022"`.
   - **`packages/core/tsconfig.json`:** extends base; `"module": "nodenext"`, `"moduleResolution": "nodenext"`, `"composite": true`, `"declaration": true`, `"declarationMap": true`, `"lib": ["ES2022"]` (**intentionally omit `"DOM"`** so TypeScript itself catches any accidental `window`/`document` usage in `packages/core` at compile time!).
   - **`apps/server/tsconfig.json`:** extends base; `"module": "nodenext"`, `"moduleResolution": "nodenext"`, `"lib": ["ES2022"]`, `"types": ["node"]`.
   - **`apps/web/tsconfig.json`:** extends base; `"module": "preserve"` (implies `"moduleResolution": "bundler"`, `"esModuleInterop": true`, `"resolveJsonModule": true`), `"noEmit": true`, `"jsx": "react-jsx"`, `"lib": ["ES2022", "DOM", "DOM.Iterable"]`.
3. **Never use deprecated `"moduleResolution": "node"` (`node10`):** Deprecated in TypeScript 6.0; always use `"nodenext"` or `"bundler"` ([TypeScript 6.0](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html)).
4. **Internal path aliases:** Prefer standard `package.json#imports` (`"#/*": "./src/*"`)—supported by Node 20+, TypeScript 6.0 (`nodenext` + `bundler`), Vite, and Metro—over custom `tsconfig.json` `paths` that require duplicate bundler plugins ([TypeScript 6.0 Subpath Imports](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html)).

---

## 3. Data Fetching, Caching, & API Contract (TanStack Query v5 vs. Hono RPC)

### Why Core DTOs + Injectable `fetch` Beats Coupling `packages/core` to `apps/server`

- **Hono RPC (`hc<AppType>`)** ([Hono RPC Docs](https://hono.dev/docs/guides/rpc)) requires importing `AppType` from `apps/server`, matching exact Hono versions across packages, chaining every route handler, and using TypeScript project references + pre-compiled `hcWithType` to prevent `tsserver` slowdowns as routes grow.
- More importantly, `apps/server` already depends on `packages/core` for domain types (`Workout`, `Activity`, `HealthMetric`, `Conversation`). Importing `apps/server` back into `packages/core` would create a **circular workspace dependency** and leak server-side dependencies into the Expo-portable client layer.
- **Recommended pattern:**
  1. Put **request/response DTOs and Zod schemas** in `packages/core/src/types/`.
  2. `apps/server` imports those schemas to validate inputs (`@hono/zod-validator`) and type its JSON responses.
  3. `packages/core/src/api/` exports a tiny typed client factory `createWb2Client({ baseUrl, fetch })` using standard `fetch` + `AbortSignal` (web passes `baseUrl: ""` for same-origin `/api/*`; future Expo passes the local LAN URL).
  4. `packages/core/src/hooks/` exports **TanStack Query v5 `queryOptions(...)` factories** ([TanStack Query — Query Options](https://tanstack.com/query/latest/docs/framework/react/guides/query-options)):

```ts
// packages/core/src/hooks/dashboard.ts
import { queryOptions } from '@tanstack/react-query';
import type { Wb2Client } from '../api/client.js';
import type { DateRangePreset } from '../types/dashboard.js';

export const wb2Keys = {
  all: ['wb2'] as const,
  dashboard: (range: DateRangePreset) => [...wb2Keys.all, 'dashboard', range] as const,
  syncStatus: () => [...wb2Keys.all, 'sync-status'] as const,
  conversations: () => [...wb2Keys.all, 'conversations'] as const,
};

export function dashboardQueryOptions(client: Wb2Client, range: DateRangePreset) {
  return queryOptions({
    queryKey: wb2Keys.dashboard(range),
    queryFn: ({ signal }) => client.getDashboard({ range }, { signal }),
    staleTime: 60_000, // local SQLite cache; invalidated explicitly on Sync Now
  });
}
```

- **Expo portability payoff:** TanStack Query v5 works out of the box in React Native ([TanStack Query — React Native](https://tanstack.com/query/latest/docs/framework/react/react-native)). Every `queryOptions` factory and custom hook in `@wb2/core/hooks` runs unchanged on Expo; `apps/mobile` only adds ~15 lines at app startup to wire `onlineManager.setEventListener` (`expo-network`) and `focusManager.setFocused` (`AppState`).
- **Ask-WB2 streaming:** Keep SSE/stream parsing (`ReadableStream` / `fetch` streaming) in a thin helper with `AbortController` cleanup, updating the `Conversation` query cache on completion rather than storing server history in `useState`.

---

## 4. React 19, React Compiler, & State Discipline

Primary sources: [You Might Not Need an Effect — React](https://react.dev/learn/you-might-not-need-an-effect), [React Compiler — React](https://react.dev/learn/react-compiler), [React Compiler Installation — React](https://react.dev/learn/react-compiler/installation).

1. **Effects are an escape hatch only:**
   - Never use `useEffect` to compute derived state (unit-converted numbers, filtered workouts, chart series) — compute during render.
   - Never use `useEffect` + `fetch` for server data — use TanStack Query hooks from `@wb2/core/hooks`.
   - Never use `useEffect` to respond to user events (Sync Now, unit toggle, export click) — run side effects in event handlers or `useMutation`.
   - Reserve `useEffect` strictly for external browser/system synchronization (e.g., syncing `data-theme`/`data-palette` to `document.documentElement`, keyboard shortcuts, or `MediaQueryList` listeners).
2. **React Compiler + ESLint from day 1:**
   - Install `eslint-plugin-react-hooks@latest` with the `recommended-latest` preset to statically flag Rules of React violations ([React Compiler Installation](https://react.dev/learn/react-compiler/installation)).
   - Enable React Compiler in `apps/web/vite.config.ts` via `@vitejs/plugin-react` (`reactCompilerPreset` + `@rolldown/plugin-babel`, or `babel-plugin-react-compiler`). Do not sprinkle manual `useMemo`, `useCallback`, or `React.memo` by default; reserve `"use no memo"` only for verified third-party interop bugs.
3. **React 19 idioms:** Pass `ref` directly as a prop (no `forwardRef` wrapper), render `<Context value={...}>` directly (no `.Provider`), and use `useId()` for accessible form/chart labels.

---

## 5. Vite, Tailwind CSS v4, & Recharts v3 Best Practices

### Vite (`apps/web/vite.config.ts`)
- **Dev proxy:** Proxy `/api` and `/auth` to `http://127.0.0.1:8765` (matching [Issue #9](https://github.com/GCherry/win-by-two/issues/9) so both dev and production single-process `pnpm start` use identical relative URLs).
- **Monorepo React deduplication:** Set `resolve.dedupe: ['react', 'react-dom']` to prevent duplicate React instances when consuming `@wb2/core/hooks` ([Vite `resolve.dedupe`](https://v2.vitejs.dev/config/)).
- **Secrets hygiene:** Never place API keys or OAuth secrets in `VITE_*` env vars (Vite statically inlines them into the client bundle). All OAuth tokens and BYO LLM keys stay strictly on `apps/server`.

### Tailwind CSS v4 (2 Palettes × Dark/Light Mode)
Primary sources: [Tailwind CSS v4 Theme Variables](https://tailwindcss.com/docs/theme), [Tailwind CSS v4 Dark Mode](https://tailwindcss.com/docs/dark-mode), [Tailwind CSS v4 Upgrade Guide](https://tailwindcss.com/docs/upgrade-guide).

- Use the first-party **`@tailwindcss/vite`** plugin and `@import "tailwindcss";` (no `tailwind.config.js` or PostCSS boilerplate).
- **Critical `@theme inline` rule for dynamic palettes:** When theme tokens reference runtime CSS custom properties swapped via `data-palette` / `data-theme` attributes on `<html>`, **use `@theme inline`**, not plain `@theme`. Without `inline`, CSS resolves `var(--wb2-...)` at `:root` where child/attribute overrides may not apply as expected ([Tailwind Theme — Referencing other variables](https://tailwindcss.com/docs/theme)):

```css
@import "tailwindcss";
@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));

:root,
[data-palette="championship"][data-theme="dark"] {
  --wb2-bg: #0b0b0d;
  --wb2-surface: #16161a;
  --wb2-accent: #eab308;
  --wb2-text: #f8fafc;
  --wb2-muted: #94a3b8;
}
/* Additional [data-palette="..."][data-theme="..."] blocks from DESIGN.md */

@theme inline {
  --color-bg: var(--wb2-bg);
  --color-surface: var(--wb2-surface);
  --color-accent: var(--wb2-accent);
  --color-ink: var(--wb2-text);
  --color-muted: var(--wb2-muted);
}
```

- Components use **semantic Tailwind utilities only** (`bg-surface`, `text-ink`, `text-muted`, `border-accent/30`) — never hardcoded hex values or raw palette color names in TSX.

### Recharts v3 (`^3.11+`) + React 19
Primary sources: [Recharts v3.0 Release Discussion #5984](https://github.com/recharts/recharts/discussions/5984), [Recharts v2 Deprecation #7361](https://github.com/recharts/recharts/issues/7361), [Recharts `react-is` Peer Dependency #7186](https://github.com/recharts/recharts/issues/7186).

- **Use Recharts v3 (`^3.11+`):** Recharts v2 is officially deprecated and unmaintained; v3 supports React 19, enables `accessibilityLayer` by default (keyboard arrow navigation), and adds `YAxis width="auto"` and Tooltip/Legend portals.
- **Pin matching `react-is`:** Recharts v3 declares `react-is` as a peer dependency that **must match the installed `react` version (`19.x`)** — install `react-is` explicitly in `apps/web/package.json`.
- **Theme via CSS variables & isolate in `apps/web`:** Pass `stroke="var(--wb2-accent)"` / `fill="var(--wb2-surface)"` directly to SVG props so charts react instantly to palette/theme switches without JS color tables. Keep all Recharts imports inside `apps/web/src/features/**/components/`; pure series shaping lives in `packages/core/src/domain/`.

---

## 6. Specification for `win-by-two/.agents/skills/wb2-react/SKILL.md`

Per `chill-hq/AGENTS.md` skill rules:
- **Location:** `win-by-two/.agents/skills/wb2-react/SKILL.md` (repo-specific skill; wins over `chill-hq/.agents/skills/` when working in `win-by-two`).
- **Frontmatter:** Only `name` and `description` (cross-harness validator requirement).
- **Body:** Harness-neutral, concise, enforceable rules (not prose tutorials).

### Concrete Blueprint for `wb2-react/SKILL.md`

```markdown
---
name: wb2-react
description: React 19, Vite, Tailwind CSS v4, TypeScript, and Expo-portable monorepo conventions for Win By Two (WB2). Use whenever building, refactoring, or reviewing files in packages/core or apps/web.
---
# WB2 React & Expo-Portable Frontend Conventions

Follow these rules for every change touching `packages/core/` or `apps/web/`.

## 1. Monorepo & Expo-Portability Boundary
- `packages/core` (`@wb2/core`) MUST stay 100% platform-agnostic (Node + Web + future Expo).
  - **Allowed:** pure TS domain types/Zod schemas (`./types`), SI↔Imperial/Metric formatters (`./format`), deduplication & chart-series shapers (`./domain`), injectable-`fetch` API client (`./api`), and TanStack Query v5 `queryOptions` factories (`./hooks`).
  - **Forbidden:** DOM globals (`window`, `document`, `localStorage`, `HTMLElement`), Node built-ins (`node:*`, `process.env`), `react-dom`, `recharts`, `lucide-react`, Tailwind classes, `hono`, or `drizzle-orm`.
  - Keep `packages/core/tsconfig.json` on `lib: ["ES2022"]` (no `"DOM"`) and `module: "nodenext"` so compile-time checks block accidental web-only imports.
- Never import from `apps/server` inside `packages/core` or `apps/web` (no circular workspace dependencies). Share API contracts via `@wb2/core/types`.
- Use `workspace:*` for internal package references.

## 2. Canonical Domain Vocabulary & Unit Boundary
- Honor `GLOSSARY.md` in all type names, file names, props, and copy:
  - **Workout** (Fitbod session), **Activity** (non-Fitbod Google Health exercise), **Health Metric** (biometrics/daily rollups), **Conversation** (Ask-WB2 Q&A thread — never call it a "session").
- All API payloads and `@wb2/core/types` store canonical SI units (`kg`, `m`, `s`, UTC ISO timestamps). Convert to Imperial/Metric exclusively at display time via `@wb2/core/format` using the active unit setting.

## 3. Feature-Based `apps/web` Structure
- Organize `apps/web/src/` by feature: `features/dashboard`, `features/ask-wb2`, `features/export`, `features/sync`, `features/settings`, plus `app/` (providers/shell), `components/ui/` (reusable primitives), and `styles/`.
- Keep page/panel components thin: fetch via `@wb2/core/hooks`, derive display values via `@wb2/core/format` and `@wb2/core/domain`, render via semantic UI primitives.

## 4. React 19 & Compiler Discipline
- **No unnecessary `useEffect`:** Derive values during render; trigger mutations/actions in event handlers; fetch server data via TanStack Query. Use `useEffect` only for external system sync (DOM `data-theme`/`data-palette` attributes, keyboard listeners).
- Rely on React Compiler + `eslint-plugin-react-hooks` (`recommended-latest`). Do not add manual `useMemo`/`useCallback`/`React.memo` unless profiling proves a bottleneck; document any `"use no memo"` escape hatch.
- Use React 19 idioms: `ref` as a regular prop (no `forwardRef`), `<Context value={...}>` (no `.Provider`).

## 5. Server State & API Hooks
- Define every query with TanStack Query v5 `queryOptions(...)` in `@wb2/core/hooks`, forwarding `{ signal }` to `@wb2/core/api`.
- Centralize query keys in `wb2Keys`. After a successful **Sync Now** or settings/unit/target mutation, invalidate the exact affected keys (`wb2Keys.dashboard`, `wb2Keys.syncStatus`, etc.).
- Never call `fetch` directly inside React components. Never store server data in `useState`.
- Support graceful partial-source states (e.g., Fitbod connected while Google Health needs 7-day OAuth reconnect) without crashing sibling panels.

## 6. Styling, Palettes, & Dark/Light Mode (Tailwind CSS v4)
- Use `@tailwindcss/vite`, `@import "tailwindcss";`, `@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));`, and `@theme inline` mapping semantic tokens (`--color-bg`, `--color-surface`, `--color-accent`, `--color-ink`, `--color-muted`) to runtime `--wb2-*` CSS variables from `DESIGN.md`.
- Never hardcode hex colors or raw palette classes in TSX; use semantic tokens exclusively so both palettes × Dark/Light modes stay consistent.

## 7. Charts (Recharts v3) & Accessibility
- Use Recharts v3 (`^3.11+`) with a matching `react-is` (`19.x`) dependency; never downgrade to v2.
- Isolate all Recharts imports in `apps/web/src/features/**/components/`. Pass pre-shaped series from `@wb2/core/domain` and style strokes/fills with CSS variables (`var(--wb2-*)`).
- Keep Recharts v3's default `accessibilityLayer` enabled; ensure all interactive controls (date range pills, Sync Now, palette/unit toggles, Export modal, Ask-WB2 chips) are keyboard-accessible with clear ARIA labels.

## 8. Security & Verification
- Never place OAuth credentials, tokens, or BYO LLM API keys in `VITE_*` env vars or `localStorage`; all secrets stay on `apps/server`.
- Run `pnpm typecheck`, `pnpm lint`, and `pnpm test` (`vitest` unit tests for `@wb2/core`, React Testing Library for `apps/web` critical flows) before completing frontend changes.
```

---

## Primary Sources Cited

1. **Expo — Work with monorepos** (updated Nov 2026): https://docs.expo.dev/guides/monorepos/
2. **Expo — `metro.config.js` Reference**: https://docs.expo.dev/versions/latest/config/metro/
3. **pnpm — Node-Modules & Hoisting Settings (`nodeLinker`)**: https://pnpm.io/settings/node-modules
4. **pnpm — Migrating from v10 (`pnpm-workspace.yaml` config)**: https://pnpm.io/migration
5. **TypeScript — Modules: Theory** (updated Jul 2026): https://www.typescriptlang.org/docs/handbook/modules/theory.html
6. **TypeScript — Modules: Choosing Compiler Options**: https://www.typescriptlang.org/docs/handbook/modules/guides/choosing-compiler-options.html
7. **TypeScript — Compiler Options (`customConditions`, `rewriteRelativeImportExtensions`)**: https://www.typescriptlang.org/docs/handbook/compiler-options.html
8. **TypeScript 5.4 Release Notes (`module: "preserve"`)**: https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-4.html
9. **TypeScript 5.7 Release Notes (`rewriteRelativeImportExtensions`)**: https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-7.html
10. **TypeScript 6.0 Release Notes (`node10` deprecation, `#/` subpath imports)**: https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html
11. **React — You Might Not Need an Effect**: https://react.dev/learn/you-might-not-need-an-effect
12. **React — React Compiler & Installation (Vite + `eslint-plugin-react-hooks`)**: https://react.dev/learn/react-compiler/installation
13. **TanStack Query v5 — Query Options**: https://tanstack.com/query/latest/docs/framework/react/guides/query-options
14. **TanStack Query v5 — React Native (`onlineManager`, `focusManager`)**: https://tanstack.com/query/latest/docs/framework/react/react-native
15. **Hono — RPC Guide (monorepo TS, project references, `hcWithType`)**: https://hono.dev/docs/guides/rpc
16. **Tailwind CSS v4 — Theme Variables (`@theme inline`)**: https://tailwindcss.com/docs/theme
17. **Tailwind CSS v4 — Dark Mode (`@custom-variant dark`)**: https://tailwindcss.com/docs/dark-mode
18. **Tailwind CSS v4 — Upgrade Guide (`@tailwindcss/vite`)**: https://tailwindcss.com/docs/upgrade-guide
19. **Vite — Config Reference (`resolve.dedupe`, `resolve.conditions`, `server.proxy`)**: https://v2.vitejs.dev/config/
20. **Recharts v3 — Release Discussion #5984, v2 Deprecation #7361, `react-is` Peer Dep #7186**: https://github.com/recharts/recharts/discussions/5984 · https://github.com/recharts/recharts/issues/7361 · https://github.com/recharts/recharts/issues/7186
