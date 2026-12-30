import { fontFaceCss } from './fonts.js';

/**
 * The design toolkit: what makes a bot's poster look designed rather than
 * default.
 *
 * A model asked for "a strong brand kit" writes HTML, and left alone it writes
 * the same page every time: Times New Roman or Arial, 16px everywhere, a
 * centred heading, no grid, no rhythm. The fix is not a longer prompt about
 * taste. It is a small set of decisions already made -- a type scale, a
 * spacing scale, a handful of palettes that were chosen together, and a few
 * layout patterns -- that the bot can reach for by class name, the way a
 * designer reaches for a system. Everything here is plain CSS, injected into
 * every page `post_design` and `post_slides` render, so a bot that uses none of
 * it still gets the fonts and sensible defaults.
 *
 * Sizes are in `rem`, and the root size is set per canvas (see `SIZES`), so the
 * same classes read right on an A4 page and on a 1920px slide.
 *
 * The vocabulary is documented once, in `TOOLKIT_GUIDE`, which goes into the
 * tool's description. Keep the two in step: a class the guide names and the
 * CSS lacks is a design that silently falls apart.
 */

export interface Palette {
  label: string;
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  accent2: string;
  /** Text on `accent`. */
  onAccent: string;
}

export const PALETTES: Record<string, Palette> = {
  paper: { label: 'warm white, black, vermilion', bg: '#FAF9F6', surface: '#FFFFFF', ink: '#111111', muted: '#6B6A65', line: '#E4E1DA', accent: '#FF4F1F', accent2: '#1F3BFF', onAccent: '#FFFFFF' },
  ink: { label: 'near-black, off-white, electric lime', bg: '#0C0C0D', surface: '#17171A', ink: '#F4F4F1', muted: '#9C9C97', line: '#2B2B2F', accent: '#D6FF3D', accent2: '#8B6CFF', onAccent: '#0C0C0D' },
  ocean: { label: 'deep navy, ice, aqua', bg: '#08172B', surface: '#0F2340', ink: '#EAF2FF', muted: '#8FA6C4', line: '#1D3557', accent: '#4FE3C1', accent2: '#7CB6FF', onAccent: '#08172B' },
  forest: { label: 'linen, deep green, brass', bg: '#F2EFE6', surface: '#FBFAF6', ink: '#13241B', muted: '#5E6B62', line: '#DAD5C7', accent: '#1E6B47', accent2: '#B8892B', onAccent: '#FFFFFF' },
  sunset: { label: 'peach, burnt orange, plum', bg: '#FFF3EA', surface: '#FFFFFF', ink: '#2A120A', muted: '#83604F', line: '#F1D9C9', accent: '#E8552B', accent2: '#6E2A5C', onAccent: '#FFFFFF' },
  mono: { label: 'strict black and white', bg: '#FFFFFF', surface: '#F5F5F4', ink: '#0A0A0A', muted: '#737373', line: '#E5E5E5', accent: '#0A0A0A', accent2: '#737373', onAccent: '#FFFFFF' },
  plum: { label: 'aubergine, blush, marigold', bg: '#1A0F24', surface: '#261734', ink: '#F8EFFF', muted: '#B39BC6', line: '#3A2750', accent: '#FF7EC7', accent2: '#FFC857', onAccent: '#1A0F24' },
  sand: { label: 'sand, espresso, terracotta, slate', bg: '#EEE7DA', surface: '#F7F2E9', ink: '#29231E', muted: '#76695C', line: '#D8CDBB', accent: '#B5532C', accent2: '#3F5B74', onAccent: '#FFFFFF' },
};

export type PaletteName = keyof typeof PALETTES;
export const PALETTE_NAMES = Object.keys(PALETTES) as PaletteName[];

export interface CanvasSize {
  /** CSS pixels. */
  width: number;
  height: number;
  /** The root font size: what 1rem is on this canvas. */
  base: number;
  /** Outer padding, in px. */
  pad: number;
  label: string;
}

/** 96 CSS pixels to the inch, which is what `@page` and Chromium's PDF agree on. */
export const SIZES: Record<string, CanvasSize> = {
  a4: { width: 794, height: 1123, base: 15, pad: 64, label: 'A4 portrait' },
  'a4-landscape': { width: 1123, height: 794, base: 15, pad: 64, label: 'A4 landscape' },
  letter: { width: 816, height: 1056, base: 15, pad: 64, label: 'US Letter portrait' },
  'letter-landscape': { width: 1056, height: 816, base: 15, pad: 64, label: 'US Letter landscape' },
  square: { width: 1080, height: 1080, base: 22, pad: 88, label: '1080×1080 (Instagram post)' },
  story: { width: 1080, height: 1920, base: 24, pad: 96, label: '1080×1920 (story, reel cover)' },
  og: { width: 1200, height: 630, base: 18, pad: 72, label: '1200×630 (link preview, X/LinkedIn card)' },
  slide: { width: 1920, height: 1080, base: 26, pad: 120, label: '1920×1080 (slide, screen)' },
};

export type SizeName = keyof typeof SIZES;
export const SIZE_NAMES = Object.keys(SIZES) as SizeName[];

/** A custom canvas, clamped to something a browser can render and a person can open. */
export function customSize(width: number, height: number): CanvasSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const w = Math.round(width);
  const h = Math.round(height);
  if (w < 200 || h < 200 || w > 4000 || h > 4000) return null;
  const short = Math.min(w, h);
  return { width: w, height: h, base: Math.max(12, Math.round(short / 50)), pad: Math.round(short / 12), label: `${w}×${h}` };
}

export function paletteVars(p: Palette): string {
  return (
    `--bg:${p.bg};--surface:${p.surface};--ink:${p.ink};--muted:${p.muted};--line:${p.line};` +
    `--accent:${p.accent};--accent-2:${p.accent2};--on-accent:${p.onAccent};`
  );
}

/** The shared reset and tokens. Palette and canvas come in as custom properties. */
export const TOOLKIT_CSS = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;font-size:var(--base,16px)}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--font-sans);font-size:1rem;line-height:1.5;font-feature-settings:"ss01","cv11"}
:root{
  --font-sans:"Geist",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --font-mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
  --t-xs:.75rem;--t-sm:.875rem;--t-base:1rem;--t-md:1.25rem;--t-lg:1.625rem;--t-xl:2.25rem;
  --t-2xl:3.25rem;--t-3xl:4.5rem;--t-4xl:6.5rem;--t-5xl:9rem;
  --sp-1:.25rem;--sp-2:.5rem;--sp-3:.75rem;--sp-4:1rem;--sp-5:1.5rem;--sp-6:2rem;--sp-7:3rem;--sp-8:4rem;--sp-9:6rem;
  --r-sm:6px;--r-md:14px;--r-lg:28px;--r-full:999px;
  --gap:var(--sp-5);
}
h1,h2,h3,h4,p,figure,blockquote,ul,ol{margin:0}
ul,ol{padding-left:1.2em}
img,svg{display:block;max-width:100%}
code,.mono{font-family:var(--font-mono);font-size:.92em}
a{color:inherit}
.page{position:relative;width:var(--w)!important;height:var(--h)!important;min-height:0!important;max-height:none!important;overflow:hidden!important;margin:0!important;background:var(--bg);color:var(--ink);break-after:page;page-break-after:always}
.page:last-child{break-after:auto;page-break-after:auto}
.canvas{position:relative;width:100%;height:100%;padding:var(--pad);display:flex;flex-direction:column;gap:var(--gap)}
/* type */
.display{font-size:var(--t-4xl);font-weight:750;line-height:.92;letter-spacing:-.045em}
.display-xl{font-size:var(--t-5xl);font-weight:800;line-height:.88;letter-spacing:-.05em}
.headline{font-size:var(--t-2xl);font-weight:700;line-height:1;letter-spacing:-.035em}
.title{font-size:var(--t-xl);font-weight:650;line-height:1.08;letter-spacing:-.025em}
.subtitle{font-size:var(--t-lg);font-weight:550;line-height:1.2;letter-spacing:-.015em}
.lede{font-size:var(--t-md);line-height:1.45;color:var(--muted);max-width:34em}
.body{font-size:var(--t-base);line-height:1.6;max-width:38em}
.small{font-size:var(--t-sm)}
.caption{font-size:var(--t-xs);line-height:1.4;color:var(--muted)}
.eyebrow{font-family:var(--font-mono);font-size:var(--t-xs);font-weight:500;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.accent{color:var(--accent)}.accent-2{color:var(--accent-2)}.muted{color:var(--muted)}
.balance{text-wrap:balance}.tabular{font-variant-numeric:tabular-nums}
.upper{text-transform:uppercase;letter-spacing:.06em}
.light{font-weight:300}.medium{font-weight:500}.bold{font-weight:700}.black{font-weight:900}
/* layout */
.stack{display:flex;flex-direction:column;gap:var(--gap)}
.stack-sm{display:flex;flex-direction:column;gap:var(--sp-2)}
.stack-lg{display:flex;flex-direction:column;gap:var(--sp-7)}
.cluster{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-3)}
.row{display:flex;align-items:center;justify-content:space-between;gap:var(--gap)}
.split{display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-7);align-items:center}
.split-wide{display:grid;grid-template-columns:3fr 2fr;gap:var(--sp-7);align-items:center}
.grid-2{display:grid;grid-template-columns:repeat(2,1fr);gap:var(--gap)}
.grid-3{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--gap)}
.grid-4{display:grid;grid-template-columns:repeat(4,1fr);gap:var(--gap)}
.grid-12{display:grid;grid-template-columns:repeat(12,1fr);gap:var(--gap)}
.span-2{grid-column:span 2}.span-3{grid-column:span 3}.span-4{grid-column:span 4}.span-5{grid-column:span 5}
.span-6{grid-column:span 6}.span-7{grid-column:span 7}.span-8{grid-column:span 8}.span-12{grid-column:1/-1}
.row-2{grid-row:span 2}
.center{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.grow{flex:1}.push{margin-top:auto}.fill{height:100%}
.bottom{margin-top:auto}
/* surfaces */
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-md);padding:var(--sp-6)}
.card-flat{background:var(--surface);border-radius:var(--r-md);padding:var(--sp-6)}
.invert{background:var(--ink);color:var(--bg)}
.invert .muted,.invert .eyebrow,.invert .lede,.invert .caption{color:color-mix(in srgb,var(--bg) 62%,transparent)}
.on-accent{background:var(--accent);color:var(--on-accent)}
.on-accent .muted,.on-accent .eyebrow,.on-accent .lede,.on-accent .caption{color:color-mix(in srgb,var(--on-accent) 70%,transparent)}
.bleed{margin:calc(var(--pad) * -1);padding:var(--pad)}
.rule{height:1px;background:var(--line);border:0;width:100%}
.rule-accent{height:6px;width:4rem;background:var(--accent);border-radius:var(--r-full)}
.chip{display:inline-flex;align-items:center;gap:.4em;padding:.35em .9em;border-radius:var(--r-full);border:1px solid var(--line);font-size:var(--t-sm);font-weight:500}
.chip-accent{background:var(--accent);color:var(--on-accent);border-color:transparent}
.rounded{border-radius:var(--r-lg)}.circle{border-radius:50%}
.img-cover{width:100%;height:100%;object-fit:cover}
/* pieces */
.kpi{display:flex;flex-direction:column;gap:var(--sp-1)}
.kpi-value{font-size:var(--t-2xl);font-weight:700;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums}
.kpi-label{font-size:var(--t-sm);color:var(--muted)}
.swatch{display:flex;flex-direction:column;justify-content:flex-end;gap:.15em;min-height:9rem;padding:var(--sp-4);border-radius:var(--r-md);background:var(--c);color:var(--c-ink,#fff);border:1px solid color-mix(in srgb,var(--ink) 8%,transparent)}
.swatch b{font-weight:600;font-size:var(--t-base)}
.swatch code{font-size:var(--t-xs);opacity:.8}
.specimen{font-size:var(--t-5xl);font-weight:700;letter-spacing:-.05em;line-height:.9}
.quote{font-size:var(--t-xl);font-weight:500;line-height:1.2;letter-spacing:-.02em;text-wrap:balance}
.quote::before{content:"\\201C";color:var(--accent)}.quote::after{content:"\\201D";color:var(--accent)}
.list-clean{list-style:none;padding:0;display:flex;flex-direction:column;gap:var(--sp-3)}
.list-clean li{padding-top:var(--sp-3);border-top:1px solid var(--line)}
.numbered{counter-reset:n;list-style:none;padding:0;display:flex;flex-direction:column;gap:var(--sp-4)}
.numbered li{counter-increment:n;display:grid;grid-template-columns:2.2em 1fr;gap:var(--sp-3)}
.numbered li::before{content:counter(n,decimal-leading-zero);font-family:var(--font-mono);color:var(--accent);font-size:var(--t-sm);padding-top:.2em}
.frame{position:absolute;inset:calc(var(--pad) * .5);border:1.5px solid var(--line);border-radius:var(--r-sm);pointer-events:none}
/* texture */
.dots{background-image:radial-gradient(color-mix(in srgb,var(--ink) 16%,transparent) 1.2px,transparent 1.2px);background-size:22px 22px}
.gridlines{background-image:linear-gradient(color-mix(in srgb,var(--ink) 7%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--ink) 7%,transparent) 1px,transparent 1px);background-size:48px 48px}
.aura{background:radial-gradient(60% 60% at 85% 10%,color-mix(in srgb,var(--accent) 38%,transparent),transparent 70%),radial-gradient(50% 50% at 0% 100%,color-mix(in srgb,var(--accent-2) 30%,transparent),transparent 70%),var(--bg)}
.shape-circle{position:absolute;border-radius:50%;background:var(--accent)}
`;

/**
 * The toolkit, as the model reads it. Short, because it rides in a tool
 * description on every turn; exact, because every name here must exist above.
 */
export const TOOLKIT_GUIDE =
  'Design toolkit (already loaded; use the classes, write only the CSS you need on top): ' +
  'Fonts: Geist (sans, weights 100-900) and JetBrains Mono, embedded. No other fonts load. ' +
  'Pages: wrap each page in <section class="page"><div class="canvas">…</div></section> (one page if you leave it out); .canvas has the margins and stacks its children. ' +
  'Type, big to small: .display-xl .display .headline .title .subtitle .lede .body .small .caption, plus .eyebrow (small mono caps label). ' +
  'Colour: palette tokens var(--bg) --surface --ink --muted --line --accent --accent-2 --on-accent; helpers .accent .muted .invert .on-accent. ' +
  'Layout: .stack .stack-lg .cluster .row .split .split-wide .grid-2/3/4 .grid-12 with .span-N, .center, .push (pins to the bottom). ' +
  'Pieces: .card .chip .chip-accent .rule .rule-accent .kpi(.kpi-value .kpi-label) .quote .list-clean .numbered .frame, ' +
  '.swatch (style="--c:#hex;--c-ink:#fff", with <b>name</b><code>#hex</code>), .specimen (a big "Aa"). ' +
  'Texture: .aura (soft colour glow) .dots .gridlines. Spacing tokens var(--sp-1…9), radii var(--r-sm/md/lg). ' +
  'Good design here means: one idea per page, one very large element, lots of empty space, at most two type sizes per block, ' +
  'left-aligned text, colour used sparingly (accent on one thing), real content not lorem ipsum.';

/** The `<style>` block every toolkit page starts with. */
export function toolkitHead(opts: { palette: Palette; size: CanvasSize }): string {
  const { palette, size } = opts;
  return (
    `<style>${fontFaceCss()}</style>` +
    `<style>:root{${paletteVars(palette)}--w:${size.width}px;--h:${size.height}px;--base:${size.base}px;--pad:${size.pad}px}` +
    `@page{size:${size.width}px ${size.height}px;margin:0}html,body{width:${size.width}px}${TOOLKIT_CSS}</style>`
  );
}
