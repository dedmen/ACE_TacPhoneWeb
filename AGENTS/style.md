# Style guide: military field terminal

The single visual language of TacPhone. Every web surface (host, Map, Messenger,
Radio, Vehicle, Logistics, SampleApp) uses these tokens and primitives. The
design rationale, per-surface specification and migration phases live in
[`plans/PLAN_MILITARY_UI.md`](../plans/PLAN_MILITARY_UI.md).

## Rules that cannot be broken

- **The game draws the bezel.** The web shell is flush with the browser frame:
  no padding, no inset border, no outer radius, no simulated hardware. The only
  chrome the page draws is the 24 px status strip.
- **System fonts only, permanently.** No `@font-face`, no WOFF/WOFF2/TTF, no
  font npm package, no external font request. `scripts/check-styles.mjs`
  enforces this.
- **Tokens are the palette.** UI code uses `--tp-*` custom properties (or the
  `theme.palette()` JS object for canvas/SVG). Raw colours are only allowed for
  game-authored data, map art, user swatches and the functional Vehicle HUD
  palette; the lint allowlist names those files.
- **One UI accent: amber.** `--tp-accent` marks selection, active state and
  focus. Blue, cyan, purple and pink are not part of the system. Red is
  functional (`--tp-danger`: transmit, damage, destructive actions), green is
  status (`--tp-ok`: link/healthy). A status colour is never the only signal:
  always pair it with a word or an icon.
- **Square geometry.** Radii are 2-4 px (`--tp-radius-sm`/`md`); 6 px is the
  maximum. Circles are only LEDs and progress dots. No gradients larger than a
  single control, no blur, no `backdrop-filter`, no shadow on docked panels.
- **Localization.** All user-readable text goes through
  `window.TacPhone.localization.t()` (host code: `t()` from `Backend/i18n.ts`).
  No hardcoded fallbacks. Units and game-supplied names are not translated.
- **PowerShell** for commands, semicolons (`;`) not `&&`.

## Tokens

Defined once in `ACE_TacPhone_Main/src/theme/tokens.css` on `:root`, inherited
into every panel and portal. `[data-tp-theme="night"|"day"]` overrides the
palette; the active variant is written to `<html>` by `Backend/Theme.ts`.

| Group | Tokens |
| --- | --- |
| Surfaces | `--tp-black`, `--tp-bg`, `--tp-panel`, `--tp-surface`, `--tp-raised`, `--tp-inset` |
| Lines | `--tp-line`, `--tp-line-strong` |
| Text | `--tp-text`, `--tp-text-muted`, `--tp-text-faint` |
| Accent | `--tp-accent`, `--tp-accent-strong`, `--tp-accent-soft`, `--tp-on-accent`, `--tp-on-danger` |
| Status | `--tp-ok`, `--tp-ok-soft`, `--tp-warn`, `--tp-warn-soft`, `--tp-danger`, `--tp-danger-text`, `--tp-danger-soft` |
| Focus/selection | `--tp-focus`, `--tp-selection` |
| Icons | `--tp-icon-plate`, `--tp-icon-ink` |
| Type | `--tp-font-ui`, `--tp-font-display`, `--tp-font-data`, `--tp-font-size*`, `--tp-line-height`, `--tp-data-size`, `--tp-tracking-label` |
| Space | `--tp-space-1` (2 px) .. `--tp-space-8` (32 px) |
| Shape | `--tp-radius-sm` (2 px), `--tp-radius-md` (4 px), `--tp-radius-lg` (6 px) |
| Elevation | `--tp-shadow-float` (floating menus/dialogs only) |
| Motion | `--tp-duration` (120 ms), `--tp-ease` |
| Touch | `--tp-touch` (40 px), `--tp-control` (32 px) |
| Z-index | `--tp-z-app-overlay` 900, `--tp-z-host-modal` 1000, `--tp-z-app-menu` 4000, `--tp-z-pairing` 10000 |

Rules of thumb:

- Never put body text on `--tp-text-faint`; it is for hints, timestamps and
  disabled controls.
- Numeric readouts use `--tp-font-data` plus `font-variant-numeric:
  tabular-nums`.
- Labels, buttons, section headers and tab titles are uppercase 10 px with
  `letter-spacing: var(--tp-tracking-label)`. Body copy and message text stay
  sentence case.

## Component kit

`window.TacPhone.components` is the app-facing UI kit. Types live in
`packages/tacphone-api/src/index.ts`; implementation and CSS modules live in
`ACE_TacPhone_Main/src/Components/`. Apps must not import host code.

| Area | Components |
| --- | --- |
| Theme | `ThemeRoot` (portals and deliberate subtree variants) |
| Icons | `Icon`, `AppIcon` |
| Actions | `Button`, `IconButton` |
| Inputs | `TextInput`, `TextArea`, `NumberInput`, `Field`, `Checkbox`, `RadioGroup`, `Switch`, `Slider`, `SegmentedControl`, `SelectMenu` |
| Layout | `Panel`, `PanelHeader`, `Toolbar`, `Section`, `Card`, `ListRow` |
| Status | `Badge`, `StatusDot`, `StatusBadge`, `Notice`, `EmptyState`, `ProgressBar`, `Spinner`, `KeyValue` |
| Overlays | `Dialog`, `Sheet`, `Menu` |

Use `StatusBadge` for every state word (Radio transmit/latch, Vehicle
active/pending/disabled, Logistics queued..cancelled). The state text is always
visible; the dot is secondary. Do not encode state with a unique hue.

### Portals

Tokens inherit from `:root`, but a portal needs the base class. Wrap portaled
content in `components.ThemeRoot`, or use `Dialog`/`Sheet`/`Menu`, which include
it. Do not wrap every panel in a layout-bearing div: flexlayout owns panel size.

Ordering: app overlay 900 < host modal 1000 < app menu 4000 < pairing 10000.

## Canvas, SVG and OpenLayers

```ts
const palette = window.TacPhone.theme.palette();
const night = window.TacPhone.theme.paletteOf('night');
const off = window.TacPhone.theme.onDidChange(() => redraw());

palette.accent; // selection
palette.line;   // grid, routes
palette.panel;  // plates
palette.text;   // labels
```

`palette()` returns the same frozen object while the variant is unchanged, so a
10 Hz GPS HUD or 20 Hz Vehicle HUD may call it in render. Resolve it once per
mode/variant change, never allocate per frame. Map terrain, marker categories,
user swatches and the functional Vehicle HUD art stay app-authored and
allowlisted.

## Content

- Section headers: `// ROUTE`, `// CHANNELS`, `// CONFIG`; the words are
  localized, the `//` is visual.
- Data readouts: `042 deg`, `3.2 km`, `06:40`, `12.4 km/h`, `FREQ 042.500`,
  `REQ-7F3A`. Use localized units where the game has a key; never translate
  unit symbols or game-supplied names.
- Buttons are imperative verbs: `CONNECT`, `CREATE LINK`, `REVOKE`, `PLACE`,
  `FINISH`, `DELETE`.
- Icon-only controls need `aria-label`/`title` from `t()`.

## Enforcement

`npm run check:styles` (also part of `npm run check`) scans every app `src`
tree and fails on:

- raw `#rgb`/`rgba()`/`hsl()` outside the allowlist,
- `@font-face`, font files, `backdrop-filter`, `blur()`, `100vh`,
- `border-radius` above 8 px (except `50%`/`999px` on dots),
- raw emoji in UI source.

Fix the code, not the allowlist. Narrow the allowlist only when a file is
genuinely game-authored data.
