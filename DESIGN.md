# Win By Two (`WB2`) Design System (`DESIGN.md`)

**Layout:** Persistent Left Icon Rail + Top Bar (**Icon Rail + Wave × Pulse Cockpit**)
**Source:** Live CSS custom properties in [`apps/web/src/styles/tokens.css`](apps/web/src/styles/tokens.css) (original exploration prototype archived on branch `prototype/wb2-ui`).

## 1. Visual Aesthetic & Typography

- **Body Font:** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
- **Display Font (`.display-type`):** `"Arial Narrow", "Impact", "Helvetica Neue", -apple-system, sans-serif` — weight `900`, tracking `-0.03em`, line-height `0.96`, uppercase
- **Numeric Figures (`.stat-num`, `.num`):** `font-variant-numeric: tabular-nums`; stat numerals use weight `800`, tracking `-0.04em`, line-height `1`
- **Radii:** Primary card surfaces `18px`, subtle nested surfaces `12px`, pills/toggles `12px` (`rounded-xl`)

## 2. Color Palettes (2 Switchable Palettes × Dark & Light Modes)

Active theme is controlled at `:root` via `data-palette="mint-gold-black" | "gold-black-white"` and `data-theme="dark" | "light"` (defaulting to `mint-gold-black` + `dark`).

### Palette A: `mint-gold-black` (**Mint · Gold · Black**)

| Token | Dark Mode (`data-theme="dark"`) | Light Mode (`data-theme="light"`) | Role |
|---|---|---|---|
| `--wb2-bg` | `#050606` | `#F3F8F5` | Page canvas background |
| `--wb2-surface` | `#101312` | `#FFFFFF` | Primary elevated card surface |
| `--wb2-surface-2` | `#181E1C` | `#E6F1EC` | Subtle nested surface / hover fill |
| `--wb2-rail-bg` | `#000000` | `#050606` | Persistent Left Icon Rail background |
| `--wb2-invert-bg` | `#000000` | `#050606` | High-contrast inverted block background |
| `--wb2-invert-ink` | `#FFFFFF` | `#FFFFFF` | High-contrast inverted block ink |
| `--wb2-ink` | `#F8FAFC` | `#070B09` | Primary foreground text |
| `--wb2-muted` | `#95A59F` | `#4B5E57` | Secondary / muted text |
| `--wb2-line` | `rgba(248, 250, 252, 0.12)` | `rgba(7, 11, 9, 0.11)` | Subtle hairlines & card borders |
| `--wb2-line-strong` | `rgba(248, 250, 252, 0.24)` | `rgba(7, 11, 9, 0.24)` | Interactive control borders |
| `--wb2-accent` | `#2EE59D` | `#059669` | Primary action / active pill fill |
| `--wb2-accent-ink` | `#04120C` | `#FFFFFF` | Text/icon on `--wb2-accent` |
| `--wb2-accent-2` | `#FACC15` | `#CA8A04` | Secondary highlight / PR badge |
| `--wb2-accent-2-ink` | `#141002` | `#FFFFFF` | Text/icon on `--wb2-accent-2` |
| `--wb2-accent-soft` | `rgba(46, 229, 157, 0.18)` | `rgba(5, 150, 105, 0.14)` | Soft primary tint |
| `--wb2-accent-2-soft` | `rgba(250, 204, 21, 0.18)` | `rgba(202, 138, 4, 0.16)` | Soft secondary tint |
| `--wb2-ring-secondary` | `var(--wb2-accent-2)` | `var(--wb2-accent-2)` | Secondary ring stroke |

### Palette B: `gold-black-white` (**Gold · Black · White**)

| Token | Dark Mode (`data-theme="dark"`) | Light Mode (`data-theme="light"`) | Role |
|---|---|---|---|
| `--wb2-bg` | `#050505` | `#F7F7F7` | Page canvas background |
| `--wb2-surface` | `#111111` | `#FFFFFF` | Primary elevated card surface |
| `--wb2-surface-2` | `#1C1C1C` | `#EBEBEB` | Subtle nested surface / hover fill |
| `--wb2-rail-bg` | `#000000` | `#050505` | Persistent Left Icon Rail background |
| `--wb2-invert-bg` | `#000000` | `#050505` | High-contrast inverted block background |
| `--wb2-invert-ink` | `#FFFFFF` | `#FFFFFF` | High-contrast inverted block ink |
| `--wb2-ink` | `#FFFFFF` | `#050505` | Primary foreground text |
| `--wb2-muted` | `#A3A3A3` | `#525252` | Secondary / muted text |
| `--wb2-line` | `rgba(255, 255, 255, 0.13)` | `rgba(5, 5, 5, 0.12)` | Subtle hairlines & card borders |
| `--wb2-line-strong` | `rgba(255, 255, 255, 0.26)` | `rgba(5, 5, 5, 0.26)` | Interactive control borders |
| `--wb2-accent` | `#FACC15` | `#D4A017` | Primary action / active pill fill |
| `--wb2-accent-ink` | `#050505` | `#FFFFFF` | Text/icon on `--wb2-accent` |
| `--wb2-accent-2` | `#FFFFFF` | `#050505` | Secondary highlight |
| `--wb2-accent-2-ink` | `#050505` | `#FFFFFF` | Text/icon on `--wb2-accent-2` |
| `--wb2-accent-soft` | `rgba(250, 204, 21, 0.18)` | `rgba(212, 160, 23, 0.18)` | Soft primary tint |
| `--wb2-accent-2-soft` | `rgba(255, 255, 255, 0.12)` | `rgba(5, 5, 5, 0.09)` | Soft secondary tint |
| `--wb2-ring-secondary` | `var(--wb2-accent-2)` | `var(--wb2-invert-ink)` | Secondary ring stroke |

### Semantic Status Tokens (Shared)

| Token | Value | Role |
|---|---|---|
| `--wb2-ok` | `#22C55E` | Connected / synced indicator |
| `--wb2-ok-soft` | `rgba(34, 197, 94, 0.16)` | Connected badge tint |
| `--wb2-danger` | `#F43F5E` | Error / reconnect required |
| `--wb2-danger-soft` | `rgba(244, 63, 94, 0.16)` | Error badge tint |

## 3. Tailwind CSS v4 `@theme inline` Mapping

`apps/web/src/styles/tokens.css` maps every `--wb2-*` runtime variable into Tailwind v4 semantic utilities:

- `--color-bg: var(--wb2-bg)`
- `--color-surface: var(--wb2-surface)`
- `--color-surface-2: var(--wb2-surface-2)`
- `--color-rail: var(--wb2-rail-bg)`
- `--color-invert: var(--wb2-invert-bg)`
- `--color-invert-ink: var(--wb2-invert-ink)`
- `--color-ink: var(--wb2-ink)`
- `--color-muted: var(--wb2-muted)`
- `--color-line: var(--wb2-line)`
- `--color-line-strong: var(--wb2-line-strong)`
- `--color-accent: var(--wb2-accent)`
- `--color-accent-ink: var(--wb2-accent-ink)`
- `--color-accent-2: var(--wb2-accent-2)`
- `--color-accent-2-ink: var(--wb2-accent-2-ink)`
- `--color-accent-soft: var(--wb2-accent-soft)`
- `--color-accent-2-soft: var(--wb2-accent-2-soft)`
- `--color-ok: var(--wb2-ok)`
- `--color-ok-soft: var(--wb2-ok-soft)`
- `--color-danger: var(--wb2-danger)`
- `--color-danger-soft: var(--wb2-danger-soft)`
