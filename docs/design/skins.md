# Skins

Status: built on `claude/skins-cyber-deck` (2026-12-13). Two skins are built: **Lobstack** (the default, unchanged) and **Cyber Deck** (dark only). Cyber Deck is hidden for now (`hidden: true` in `skins/registry.ts`): it is not in the picker, and a device that had chosen it paints Lobstack, with its stored choice left alone. With one skin offered, Settings › General › Appearance shows no Skin row; offer a second and the row comes back.

A skin changes how the app looks. It never changes what anything means. Gold is a person's yes in every skin, red is an error, amber is a warning, and waiting is ink. A skin may add one colour of its own for one status light ("working"), and nothing else.

## How it works

Two attributes on `<html>`, both set by `packages/ui/src/skins/appearance.ts` before the app renders:

| Attribute | Values | Set from |
| --- | --- | --- |
| `data-theme` | `light` or `dark`: the theme actually painted | The theme choice. "Match system" is resolved to light or dark, and followed as the system changes. A dark-only skin forces `dark`. |
| `data-skin` | a skin id from `skins/registry.ts` | The skin choice. An unknown or missing id falls back to `lobstack`. |

Both choices live in this device's storage (`harness.theme`, `harness.skin`), the same way the theme always has. Nothing is stored in the workspace and there is no protocol change. If storage is refused (a private window), the defaults apply and the choice lasts for the session.

`styles/tokens.css` writes each theme once: the bare `:root` is dark (so a client that never runs a script still gets the intended product) and `:root[data-theme="light"]` is light. In the moment before the first script runs `<html>` has no `data-theme`, so the build copies the light block under `@media (prefers-color-scheme: light) { :root:not([data-theme]) { … } }` (`skins/systemThemeFallback.ts`, a PostCSS plugin in `vite.config.ts`). Nobody writes that copy by hand.

A skin is:

1. **A token block**, `skins/<id>/tokens.css`: `:root[data-skin="<id>"] { … }`, plus `:root[data-skin="<id>"][data-theme="light"] { … }` if it has a light palette. Custom properties only (and `color-scheme`). This is the only file of the skin that may hold colour literals.
2. **Optionally, signature parts**, `skins/<id>/parts.css`: rules scoped to `:root[data-skin="<id>"]` that restyle existing parts through their class names. Token-only: no colour literals, no px font sizes or radii, no blurred shadows written as numbers (put them in the token block).
3. **A registry entry** in `skins/registry.ts`: `id`, `name`, `description`, `modes` (`both` or `dark`), and `preview` (ground, panel, ink, lamp) for the picker's swatch. `hidden: true` keeps a skin built and tested but out of the picker.
4. **A calm profile** in `styles/calm.test.ts` (`PROFILES`): where its tokens are, and which props may hold its status-light colour, if it has one.
5. Two `@import` lines in `skins/skins.css`.

The selectors outrank `tokens.css` (`:root[data-skin]` beats `:root`; parts beat a component's own rules by the `:root[data-skin]` prefix), so a skin never needs `!important`.

## Making a new skin

Chrome, Amber terminal and White hardware should each be one small PR:

1. Copy `skins/cyber-deck/tokens.css` to `skins/<id>/tokens.css` and change the values. Start from the token list below and override only what differs; anything you leave out comes from the default skin.
2. If it has a light palette, add the `[data-theme="light"]` block and set `modes: 'both'`. If not, `modes: 'dark'` (or add a light-only mode to the registry type if a White hardware skin needs it).
3. Add the registry entry, the `PROFILES` entry and the imports.
4. Add `parts.css` only for parts that tokens cannot reach (a plate's screws, a keycap's skirt). Reuse the hooks below rather than adding classes to components.
5. Run `pnpm --filter @harness/ui test`. `skins.test.ts` checks the registry, the token file and the swatch; `calm.test.ts` checks the meanings; `hygiene.test.ts` checks token-only CSS. Add the skin's contrast pairs to `skins.test.ts` like Cyber Deck's.

### Tokens a skin overrides

| Group | Tokens |
| --- | --- |
| Ground | `--bg`, `--bg-rail`, `--surface`, `--surface-raised`, `--surface-sunken`, `--surface-quiet`, `--surface-hover`, `--surface-active` |
| Lines | `--border`, `--border-strong`, `--border-quiet`, `--edge-on`, `--edge-focus`, `--scroll-thumb*` |
| Ink | `--text`, `--text-muted`, `--text-faint`, `--accent` (as `var(--accent-dark, …)`), `--accent-ink` (as `var(--accent-fg-dark, …)`) |
| Meanings | `--yes` (must stay `#d9b779`), `--yes-ink`, `--yes-text`, `--wait`, `--warn`, `--danger`, `--on-danger` |
| Agents | `--agent-tile`, `--agent-rim`, `--agent-mark`, `--agent-mark-2`, `--agent-ring` |
| Diff | `--diff-add`, `--diff-add-ink`, `--diff-del`, `--diff-del-ink` |
| Type | `--font`, `--font-mono` (from bundled faces only: Geist, JetBrains Mono), the `--t-*` scale |
| Shape | `--r-hair`, `--r-2xs`, `--r-xs`, `--r-sm`, `--r-md`, `--r-control`, `--r-lg`, `--r-xl`, `--r-2xl` |
| Depth | `--shadow-sm`, `--shadow-md`, `--shadow-pop`, `--shadow-card`, `--shadow-card-on`, `--overlay` |

Leave `--chrome*`, `--mark-*`, `--qr-*`, `--paper`, `--page*` alone: they are the brand mark, the pairing code and printed pages, and are the same in every skin. Lob's face colours are part of the art (`public/avatars`), not tokens.

New fonts: only faces already bundled in `styles/fonts.css`. A skin that truly needs another face bundles an OFL font under `public/fonts/`, adds its `@font-face`, and records the licence in `THIRD_PARTY_NOTICES.md`. No network font loads.

### Signature-part hooks

Stable class names a `parts.css` may target. Restyle them; don't restructure the components.

| Part | Class | Notes |
| --- | --- | --- |
| The shell | `.shell`, `.app`, `.sidenav`, `.rail`, `.navpanel`, `.centre`, `.topbar`, `.tbar` (menu bar), `.mbar` (phone bar) | Plates: Cyber Deck pads `.app` and makes the three columns plates at `min-width: 761px` only. |
| Rail places | `.rail-item`, `.rail-item.is-active`, `.rail-item__glyph`, `.rail-item__label` | Labels must fit 52px. |
| Section headings | `.np-sect__title`, `.sect__title`, `.hsect__sub`, `.sx-group__label` | Where a skin's micro-labels go. Keep names, titles and the conversation in the body face. |
| Home modules | `.hsect`, `.hsect__count`, `.hrow` | |
| Status lights | `.pip--working`, `.pip--needs_you`, `.pip--idle`, `.pip--stuck`; on a face `.sigil__pip.pip--*`; on a team `.team-pip--working`, `.team-pip--waiting`, `.team-pip--ready`; on Home `.hstatus--running .hstatus__pulse` | A skin's lamp colour goes on the `working` ones only. |
| Approval card | `.apr`, `.apr.is-selected`, `.apr__actions` | Its depth is `--shadow-card` / `--shadow-card-on`. |
| Approve / Deny | `.btn--yes`, `.btn--deny` (phone: `.ph-decide__yes`) | Gold only on `.btn--yes`. |
| Composer | `.composer__box` | |
| Receipt | `.receipt` (the receipt itself), `.receipt--more` (the steps it opens) | Any component that draws a receipt carries `.receipt` on its root, so every skin styles it. Today: the line under a finished reply (`RunCard`, `button.receipt[aria-expanded]`) and its steps. |

### Rules every skin keeps

Held by tests, so a skin that breaks one fails CI:

- **Gold is approve-only.** `--yes` is `#d9b779` in every skin, and a `parts.css` rule may reference `--yes` only on `.btn--yes` selectors (`calm.test.ts`).
- **Red is errors-only, amber warnings-only.** Only `--danger` may be red and only `--warn` amber, in every skin's tokens. A `parts.css` may not restyle either.
- **A skin's own colour is a status light for "working".** It lives only in the props its profile names (Cyber Deck: `--led-live*`), must be a green-to-cyan hue, and a `parts.css` rule may use it only on selectors that say `working`, `running` or `queued`. Waiting stays ink; idle is unlit.
- **Contrast.** Every text level on every ground of the skin clears 4.5:1; so do gold, amber and red on its grounds, ink on gold (the Approve key), and any text on the skin's own surfaces (keycaps, receipt paper). A lit lamp clears 3:1 against its plate (`skins.test.ts`).
- **Token-only CSS.** No colour literal outside a token file; no px font size, px radius or blurred shadow in a component or parts stylesheet (`hygiene.test.ts`).
- **Reduced motion.** A skin adds no animation of its own. The app's own loops (the working pulse, the waiting breath) already stop under `prefers-reduced-motion`; a glow is a still halo, never pulsed.

## Cyber Deck (hidden)

A graphite deck: gunmetal plates (`--deck-plate`) on a darker chassis, machined bevels (`--deck-bevel`), a screw in each plate corner (`--deck-screw`, CSS gradients, no images), a hairline grid behind the page (`--deck-grid`), small mono capitals for section headings, phosphor-green lamps for working agents (`--led-live`, still halo), keycap Approve (gold) and Deny (grey) with a skirt that sinks when pressed, and the receipt printed on off-white tape with a torn zigzag foot (`--tape*`, a CSS mask). Dark only. On a phone the chassis and plates are dropped (no room); lamps, keys, labels and tape stay.
