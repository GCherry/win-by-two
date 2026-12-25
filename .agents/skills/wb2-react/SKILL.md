---
name: wb2-react
description: React 19, Vite, Tailwind CSS v4, TypeScript, and Expo-portable monorepo conventions for Win By Two (WB2). Use whenever building, refactoring, or reviewing files in packages/core or apps/web.
---
# WB2 React and Expo-portable frontend conventions

Apply these judgement-based rules for changes in `packages/core/` or `apps/web/`. TypeScript, `packages/core/tsconfig.json`, and `eslint.config.mjs` enforce import boundaries, hex-color bans, and Recharts path isolation automatically.

## 1. Monorepo boundaries and unit conversion

- Place shared code in the matching `@wb2/core` subpath: `./types` (DTOs), `./format` (SI to Imperial/Metric display), `./domain` (defaults, staleness, dedup windows, chart shapers), `./api` (injectable-`fetch` client), and `./hooks` (`wb2Keys` and TanStack Query v5 factories).
- Link internal workspace packages with `workspace:*`.
- Store canonical SI units (`kg`, `m`, `s`, UTC ISO timestamps) in API payloads and `@wb2/core/types`. Convert values for display through `@wb2/core/format` using the active unit setting.
- Follow canonical domain terms in [docs/agents/domain.md](../../../docs/agents/domain.md) and cross-layer invariants in [CODING_STANDARDS.md](../../../CODING_STANDARDS.md).

## 2. Feature layout and React 19

- Organize `apps/web/src/features/` by domain feature. Keep page and panel components thin by fetching through `@wb2/core/hooks`, deriving display values through `@wb2/core/format` and `@wb2/core/domain`, and rendering shared UI primitives.
- Derive values during render, run mutations in event handlers, and fetch server state through TanStack Query. Reserve `useEffect` for external system sync such as `data-theme`, `data-palette`, `<meta name="color-scheme">`, and keyboard listeners.
- Let React Compiler and `eslint-plugin-react-hooks` handle memoization unless profiling shows a bottleneck; explain any `"use no memo"` directive with a comment.
- Use React 19 idioms: accept `ref` as a regular prop and render `<Context value={...}>`.

## 3. Server state and partial sources

- Define each query with TanStack Query v5 `queryOptions(...)` in `@wb2/core/hooks`, forwarding `{ signal }` to `@wb2/core/api`.
- Keep query keys centralized in `wb2Keys` and invalidate the exact affected keys after sync or settings mutations.
- Render partial-source states gracefully (for example, Fitbod connected while Google Health requires 7-day OAuth reconnect) so healthy sibling panels keep working.

## 4. Styling, charts, and accessibility

- Use Tailwind CSS v4 `@tailwindcss/vite`, `@custom-variant dark`, and `@theme inline` tokens mapped to `--wb2-*` variables from [DESIGN.md](../../../DESIGN.md) so both palettes (`mint-gold-black`, `gold-black-white`) and Dark/Light modes update together.
- Use Recharts v3 with matching `react-is` (`19.x`), pass pre-shaped series from `@wb2/core/domain`, style strokes and fills with `var(--wb2-*)`, and keep Recharts' default `accessibilityLayer` active.
- Build interactive controls with native `<button>` elements, semantic landmarks, and clear ARIA labels.

## 5. Secrets and verification

- Keep OAuth credentials, tokens, and BYO LLM API keys strictly in `apps/server`, outside `VITE_*` variables and browser storage.
- Run `pnpm verify` (plus `pnpm test:e2e` for UI flow changes) before completing frontend work.
