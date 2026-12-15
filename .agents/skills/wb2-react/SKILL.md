---
name: wb2-react
description: React 19, Vite, Tailwind CSS v4, TypeScript, and Expo-portable monorepo conventions for Win By Two (WB2). Use whenever building, refactoring, or reviewing files in packages/core or apps/web.
---
# WB2 React & Expo-Portable Frontend Conventions

Follow these rules for every change touching `packages/core/` or `apps/web/`.

## 1. Monorepo & Expo-Portability Boundary

- `packages/core` (`@wb2/core`) MUST stay 100% platform-agnostic (Node + Web + future Expo).
  - **Allowed:** pure TS domain types/schemas (`./types`), SI↔Imperial/Metric formatters (`./format`), deduplication & chart-series shapers (`./domain`), injectable-`fetch` API client (`./api`), and TanStack Query v5 `queryOptions` factories (`./hooks`).
  - **Forbidden:** DOM globals (`window`, `document`, `localStorage`, `HTMLElement`), Node built-ins (`node:*`, `process.env`), `react-dom`, `recharts`, `lucide-react`, Tailwind classes, `hono`, or `drizzle-orm`.
  - Keep `packages/core/tsconfig.json` on `lib: ["ES2022"]` (no `"DOM"`) and `module: "nodenext"` so compile-time checks block accidental web-only imports.
- Never import from `apps/server` inside `packages/core` or `apps/web` (no circular workspace dependencies). Share API contracts via `@wb2/core/types`.
- Use `workspace:*` for internal package references.

## 2. Canonical Domain Vocabulary & Unit Boundary

- Honor `GLOSSARY.md` (when present) and WB2 canonical terms in all type names, file names, props, and copy:
  - **Workout** (Fitbod session), **Activity** (non-Fitbod Google Health exercise), **Health Metric** (biometrics/daily rollups), **Conversation** (Ask-WB2 Q&A thread — never call it a "session").
- All API payloads and `@wb2/core/types` store canonical SI units (`kg`, `m`, `s`, UTC ISO timestamps). Convert to Imperial/Metric exclusively at display time via `@wb2/core/format` using the active unit setting.

## 3. Feature-Based `apps/web` Structure

- Organize `apps/web/src/` by feature: `features/dashboard`, `features/ask-wb2`, `features/export`, `features/sync`, `features/settings`, plus `app/` (providers/shell), `components/ui/` (reusable primitives), and `styles/`.
- Keep page/panel components thin: fetch via `@wb2/core/hooks`, derive display values via `@wb2/core/format` and `@wb2/core/domain`, render via semantic UI primitives.

## 4. React 19 & Compiler Discipline

- **No unnecessary `useEffect`:** Derive values during render; trigger mutations/actions in event handlers; fetch server data via TanStack Query. Use `useEffect` only for external system sync (DOM `data-theme`/`data-palette` attributes, `<meta name="color-scheme">`, keyboard listeners).
- Rely on React Compiler + `eslint-plugin-react-hooks`. Do not add manual `useMemo`/`useCallback`/`React.memo` unless profiling proves a bottleneck; document any `"use no memo"` escape hatch.
- Use React 19 idioms: `ref` as a regular prop (no `forwardRef`), `<Context value={...}>` (no `.Provider`).

## 5. Server State & API Hooks

- Define every query with TanStack Query v5 `queryOptions(...)` in `@wb2/core/hooks`, forwarding `{ signal }` to `@wb2/core/api`.
- Centralize query keys in `wb2Keys`. After a successful **Sync Now** or settings/unit/target mutation, invalidate the exact affected keys.
- Never call `fetch` directly inside React components. Never store server data in `useState`.
- Support graceful partial-source states (e.g., Fitbod connected while Google Health needs 7-day OAuth reconnect) without crashing sibling panels.

## 6. Styling, Palettes, & Dark/Light Mode (Tailwind CSS v4)

- Use `@tailwindcss/vite`, `@import "tailwindcss";`, `@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));`, and `@theme inline` mapping semantic tokens (`--color-bg`, `--color-surface`, `--color-accent`, `--color-ink`, `--color-muted`) to runtime `--wb2-*` CSS variables from `DESIGN.md`.
- Never hardcode hex colors or raw palette classes in TSX; use semantic tokens exclusively so both palettes (`mint-gold-black`, `gold-black-white`) × Dark/Light modes stay consistent.

## 7. Charts (Recharts v3) & Accessibility

- Use Recharts v3 (`^3.11+`) with a matching `react-is` (`19.x`) dependency; never downgrade to v2.
- Isolate all Recharts imports in `apps/web/src/features/**/components/`. Pass pre-shaped series from `@wb2/core/domain` and style strokes/fills with CSS variables (`var(--wb2-*)`).
- Keep Recharts v3's default `accessibilityLayer` enabled; ensure all interactive controls (date range pills, Sync Now, palette/unit toggles, Export modal, Ask-WB2 chips) are keyboard-accessible with native `<button>` elements, semantic landmarks, and clear ARIA labels.

## 8. Security & Verification

- Never place OAuth credentials, tokens, or BYO LLM API keys in `VITE_*` env vars or `localStorage`; all secrets stay on `apps/server`.
- Run `pnpm typecheck`, `pnpm lint`, and `pnpm test` (`vitest` unit tests for `@wb2/core`, React Testing Library for `apps/web` critical flows) before completing frontend changes.
