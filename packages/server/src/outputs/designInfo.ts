import { countPages } from './design.js';
import { PALETTES, SIZES, TOOLKIT_CSS } from './toolkit.js';

/**
 * What a design is, read back: its size, pages, palette and fonts.
 *
 * TWO SOURCES, AND WHICH ONE WINS. `post_design` records what it made in the
 * artifact's `meta_json` (`DesignFileMeta` below), and it also writes the same
 * facts into the page itself -- `--w`, `--h` and the palette in `:root`,
 * `@page{size:…}`. The page wins for anything a person can change by editing
 * it (size, pages, colours, fonts), because a person who drags the size bar or
 * recolours the palette saves a new `.html` and expects the PNG to follow what
 * they saved, not what the bot first chose. The meta wins for what the page
 * cannot say: the palette's NAME it started from, which formats were asked
 * for, and which option of a set it is.
 *
 * Designs posted before the meta existed have only the page, and that is
 * enough: `parseDesignHtml` is the whole answer for them.
 */

/** The most options `post_design` makes in one call ("show me a few"). */
export const MAX_DESIGN_OPTIONS = 4;

export type DesignFormat = 'html' | 'png' | 'pdf';

/** Recorded by post_design on every file it makes, and carried to later versions. */
export interface DesignMeta {
  width: number;
  height: number;
  /** A `SIZES` name, or null for a custom size. */
  preset: string | null;
  /** The `PALETTES` name it started from. */
  palette: string | null;
  pages: number;
  /** What was asked for. A person's edit re-renders the PNG and PDF of these. */
  formats: DesignFormat[];
}

/** One of a set of options made in one call. Every option is a version of one series. */
export interface OptionMeta {
  label: string;
  /** Shared by the options of one call; a series can hold more than one set. */
  group: string;
  /** 0-based position in the set, the order the bot gave them. */
  index: number;
  of: number;
}

/** On a PNG or PDF: which rendering of the design this is. */
export interface ExportMeta {
  format: 'png' | 'pdf';
  /** 1-based page of a PNG; null for the PDF, which has them all. */
  page: number | null;
}

export interface DesignFileMeta {
  design: DesignMeta;
  option?: OptionMeta;
  export?: ExportMeta;
  /** The `.html` version a re-rendered PNG or PDF was made from. */
  source?: string;
  /** The version a restore copied. */
  restoredFrom?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The design meta on an artifact, or null when it has none (or it is not ours). Never throws. */
export function readDesignMeta(metaJson: string | null | undefined): DesignFileMeta | null {
  let raw: unknown;
  try {
    raw = JSON.parse(metaJson || '{}');
  } catch {
    return null;
  }
  if (!isObj(raw) || !isObj(raw.design)) return null;
  const d = raw.design;
  if (typeof d.width !== 'number' || typeof d.height !== 'number') return null;
  const meta: DesignFileMeta = {
    design: {
      width: d.width,
      height: d.height,
      preset: typeof d.preset === 'string' ? d.preset : null,
      palette: typeof d.palette === 'string' ? d.palette : null,
      pages: typeof d.pages === 'number' ? d.pages : 1,
      formats: Array.isArray(d.formats) ? d.formats.filter((f): f is DesignFormat => f === 'html' || f === 'png' || f === 'pdf') : [],
    },
  };
  const o = raw.option;
  if (isObj(o) && typeof o.label === 'string' && typeof o.group === 'string' && typeof o.index === 'number') {
    meta.option = { label: o.label, group: o.group, index: o.index, of: typeof o.of === 'number' ? o.of : 0 };
  }
  const e = raw.export;
  if (isObj(e) && (e.format === 'png' || e.format === 'pdf')) {
    meta.export = { format: e.format, page: typeof e.page === 'number' ? e.page : null };
  }
  if (typeof raw.source === 'string') meta.source = raw.source;
  if (typeof raw.restoredFrom === 'string') meta.restoredFrom = raw.restoredFrom;
  return meta;
}

/** The preset a size is, by its pixels; null for a custom size. */
export function presetFor(width: number, height: number): string | null {
  for (const [name, s] of Object.entries(SIZES)) if (s.width === width && s.height === height) return name;
  return null;
}

export interface ParsedDesign {
  width: number;
  height: number;
  preset: string | null;
  pages: number;
  palette: Array<{ name: string; value: string }>;
  /** The toolkit palette whose values the page started from, or null. */
  paletteName: string | null;
  fonts: string[];
}

/** A CSS colour value we can show as a swatch. Named colours are left out: `transparent` is not a palette entry. */
const COLOUR = /^(#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\))$/i;

/** Variables the toolkit puts in `:root` that are sizes, not colours. Excluded by name as well as by value. */
const SIZE_VARS = new Set(['--w', '--h', '--base', '--pad']);

/** Not a family at all. A generic one (`serif`) is kept: it is what the page asks for. */
const NOT_A_FAMILY = new Set(['inherit', 'initial', 'unset', 'revert']);

/**
 * Read a design's `.html`. Null when it is not a design: a design is a page
 * that declares its canvas, `--w`/`--h` in `:root` or a pixel `@page` size,
 * which is what `post_design` has always written and a document page never
 * does (`post_document` prints to `@page{size:a4}`, named, not pixels).
 */
export function parseDesignHtml(html: string): ParsedDesign | null {
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1] ?? '');
  // The embedded fonts are hundreds of kilobytes of base64; nothing below wants them.
  const css = styles.map((s) => s.replace(/@font-face\s*\{[^}]*\}/gi, '')).join('\n');

  /* Custom properties on :root, in declared order. A later declaration
     changes the value but keeps the first position, which is how a person's
     `:root{--accent:…}` appended at the end reads: the same palette, recoloured. */
  const first = new Map<string, string>();
  const last = new Map<string, string>();
  for (const block of css.matchAll(/(?:^|[}\s;,])(?:html)?:root\s*\{([^}]*)\}/gi)) {
    for (const decl of (block[1] ?? '').split(';')) {
      const m = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*(?:!important)?\s*$/.exec(decl);
      if (!m) continue;
      const name = m[1]!.toLowerCase();
      if (!first.has(name)) first.set(name, m[2]!);
      last.set(name, m[2]!);
    }
  }

  const px = (v: string | undefined): number | null => {
    const m = v ? /^(\d+(?:\.\d+)?)px$/i.exec(v.trim()) : null;
    return m ? Math.round(Number(m[1])) : null;
  };
  let width = px(last.get('--w'));
  let height = px(last.get('--h'));
  if (width === null || height === null) {
    const page = /@page\s*\{[^}]*\bsize\s*:\s*(\d+(?:\.\d+)?)px\s+(\d+(?:\.\d+)?)px/i.exec(css);
    if (!page) return null;
    width = Math.round(Number(page[1]));
    height = Math.round(Number(page[2]));
  }
  if (!(width > 0 && height > 0)) return null;

  const palette: Array<{ name: string; value: string }> = [];
  for (const name of first.keys()) {
    const value = last.get(name)!.trim();
    if (!SIZE_VARS.has(name) && COLOUR.test(value)) palette.push({ name, value });
  }

  /* The toolkit's own eight, as first declared: what it started from, even after recolouring. */
  const startedWith = (key: string): string => (first.get(key) ?? '').trim().toLowerCase();
  let paletteName: string | null = null;
  for (const [name, p] of Object.entries(PALETTES)) {
    const pairs: Array<[string, string]> = [
      ['--bg', p.bg], ['--surface', p.surface], ['--ink', p.ink], ['--muted', p.muted],
      ['--line', p.line], ['--accent', p.accent], ['--accent-2', p.accent2], ['--on-accent', p.onAccent],
    ];
    if (pairs.every(([k, v]) => startedWith(k) === v.toLowerCase())) {
      paletteName = name;
      break;
    }
  }

  return { width, height, preset: presetFor(width, height), pages: countPages(html), palette, paletteName, fonts: fontsOf(html, css, last) };
}

/**
 * The fonts a design asks for: the first family of each `font-family` stack,
 * with `var(--font-sans)` and friends followed to what they hold.
 *
 * The toolkit's own CSS mentions both of its families whether or not the
 * page uses them, so it is taken out before scanning; what it contributes is
 * counted by use instead -- its body font always, its mono when the page uses
 * something set in mono. The `font:` shorthand is not read.
 */
function fontsOf(html: string, css: string, vars: Map<string, string>): string[] {
  const out: string[] = [];
  const add = (f: string | null): void => {
    if (f && !out.some((x) => x.toLowerCase() === f.toLowerCase())) out.push(f);
  };
  const firstFamily = (stack: string, depth = 0): string | null => {
    const head = stack.trim();
    const v = /^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/i.exec(head);
    if (v) {
      const held = vars.get(v[1]!.toLowerCase());
      if (held && depth < 4) return firstFamily(held, depth + 1);
      return v[2] ? firstFamily(v[2], depth + 1) : null;
    }
    const name = (head.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '').trim();
    if (!name || NOT_A_FAMILY.has(name.toLowerCase())) return null;
    return name;
  };

  if (vars.has('--font-sans')) add(firstFamily('var(--font-sans)'));
  const own = css.split(TOOLKIT_CSS.trim()).join('');
  // Toolkit classes set in mono, and the elements the toolkit sets in mono.
  const body = html.replace(/<style\b[\s\S]*?<\/style\s*>/gi, '');
  if (vars.has('--font-mono') && (/\bclass\s*=\s*["'][^"']*\b(eyebrow|mono|numbered)\b/i.test(body) || /<code\b/i.test(body))) {
    add(firstFamily('var(--font-mono)'));
  }
  for (const m of own.matchAll(/font-family\s*:\s*([^;}]+)/gi)) add(firstFamily(m[1]!));
  for (const m of body.matchAll(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    for (const f of (m[2] ?? m[3] ?? '').matchAll(/font-family\s*:\s*([^;]+)/gi)) add(firstFamily(f[1]!.replace(/&quot;/g, '"')));
  }
  return out;
}
