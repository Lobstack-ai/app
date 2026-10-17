import { chartSvg, imageSize, parseChart, parseInline, type ChartSpec } from '@harness/core';
import { strToU8, zipSync } from 'fflate';
import { chartWorkbook, chartXml, type ChartPalette } from '../docxChart.js';
import { escapeHtml, type ImageLookup, type ThreadImage } from './design.js';
import { PALETTES, toolkitHead, SIZES, type Palette } from './toolkit.js';

/**
 * A slide deck from structured slides: an editable .pptx, and the same deck
 * as HTML for the renderer to print to PDF.
 *
 * ONE LAYOUT, TWO WRITERS. Every slide is first laid out into boxes -- text,
 * shapes, pictures, charts, tables -- in a 1920×1080 space. The PowerPoint
 * writer turns boxes into DrawingML; the HTML writer turns the same boxes into
 * absolutely positioned elements. So the PDF and the .pptx agree about where
 * everything is, and a layout fix is made once.
 *
 * EDITABLE, NOT A PICTURE OF A DECK. Titles are real title placeholders (the
 * outline view and screen readers find them), text is text, charts are native
 * charts with their numbers in an embedded workbook, and tables are tables.
 * Speaker notes go in the notes pane. The deck opens in PowerPoint, Keynote,
 * Google Slides and LibreOffice, and someone can change a word without asking
 * a bot to do it again.
 *
 * THE LAYOUTS ARE THE DESIGN. A bot does not place anything; it picks a
 * layout per slide and fills in fields, and the layout decides sizes, spacing
 * and hierarchy. That is what keeps a deck of twelve slides consistent -- the
 * thing a model placing boxes by hand gets wrong by slide four.
 *
 * Fonts: both outputs use the same widely available fallback. The PDF still
 * carries the shared toolkit's embedded fonts for other output types, but a
 * deck explicitly overrides those tokens to Arial/Consolas so its appearance
 * matches the editable .pptx on machines where Geist is not installed.
 */

export const SLIDE_LAYOUTS = [
  'title', 'section', 'bullets', 'two-column', 'big-number', 'stats', 'quote', 'image', 'chart', 'table', 'steps', 'closing',
] as const;
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number];

export interface SlideInput {
  layout?: string;
  title?: string;
  subtitle?: string;
  kicker?: string;
  bullets?: string[];
  left?: { title?: string; bullets?: string[] };
  right?: { title?: string; bullets?: string[] };
  number?: string;
  label?: string;
  body?: string;
  quote?: string;
  attribution?: string;
  image?: string;
  caption?: string;
  chart?: string;
  table?: { columns?: string[]; rows?: string[][] };
  stats?: Array<{ value?: string; label?: string }>;
  steps?: Array<{ title?: string; body?: string }>;
  notes?: string;
}

export const DECK_LIMITS = { slides: 40, bullets: 7, bulletChars: 220, notesChars: 4000, tableRows: 10, tableCols: 6, stats: 4, steps: 5 } as const;

/* ------------------------------------------------------------------ */
/* Boxes                                                                 */
/* ------------------------------------------------------------------ */

interface Para {
  /** Inline Markdown: **bold** and *italic* survive into both outputs. */
  text: string;
  size: number;
  weight?: number;
  color: string;
  mono?: boolean;
  bullet?: boolean;
  upper?: boolean;
  /** In em, like CSS letter-spacing. */
  tracking?: number;
  lineHeight?: number;
  spaceBefore?: number;
  align?: 'l' | 'ctr' | 'r';
}

type Box =
  | { kind: 'text'; x: number; y: number; w: number; h: number; paras: Para[]; anchor?: 't' | 'ctr' | 'b'; title?: boolean }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill: string; alpha?: number; ellipse?: boolean; radius?: number }
  | { kind: 'image'; x: number; y: number; w: number; h: number; image: ThreadImage & { width: number; height: number }; cover?: boolean }
  | { kind: 'chart'; x: number; y: number; w: number; h: number; spec: ChartSpec; card: string | null }
  | { kind: 'table'; x: number; y: number; w: number; h: number; head: string[]; rows: string[][] };

interface LaidSlide {
  bg: string;
  boxes: Box[];
  notes: string;
  title: string;
}

const W = 1920;
const H = 1080;
const PAD = 120;

// Keep the browser/PDF writer and the Office writer on the same deterministic
// fallback. Embedding a font in OOXML requires Office's obfuscated font
// embedding format; using common installed faces avoids a second rendering
// path that can silently substitute a different typeface.
const DECK_SANS = 'Arial';
const DECK_MONO = 'Consolas';

type Theme = Palette & { dark: boolean };

function isDark(hex: string): boolean {
  const n = parseInt(hex.replace('#', ''), 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum < 110;
}

export function deckTheme(name: string | undefined): Theme | null {
  const p = PALETTES[(name ?? 'paper').trim().toLowerCase() || 'paper'];
  return p ? { ...p, dark: isDark(p.bg) } : null;
}

/** Title size from its length: short titles get to be big. */
function titleSize(text: string, big: number): number {
  const n = text.length;
  if (n <= 24) return big;
  if (n <= 44) return Math.round(big * 0.86);
  if (n <= 72) return Math.round(big * 0.76);
  if (n <= 100) return Math.round(big * 0.64);
  return Math.round(big * 0.54);
}

function bulletSize(items: string[]): number {
  const chars = items.reduce((a, b) => a + b.length, 0);
  if (items.length <= 3 && chars < 180) return 44;
  if (items.length <= 5 && chars < 360) return 38;
  return 31;
}

function footer(t: Theme, deckTitle: string, n: number, total: number): Box[] {
  const mono = { size: 17, color: t.muted, mono: true, tracking: 0.12 };
  return [
    { kind: 'text', x: PAD, y: 996, w: 1300, h: 32, paras: [{ ...mono, text: deckTitle, upper: true }] },
    { kind: 'text', x: W - PAD - 200, y: 996, w: 200, h: 32, paras: [{ ...mono, text: `${String(n).padStart(2, '0')} / ${String(total).padStart(2, '0')}`, align: 'r' }] },
  ];
}

function heading(t: Theme, s: SlideInput, y = 104): Box[] {
  const out: Box[] = [];
  if (s.kicker) out.push({ kind: 'text', x: PAD, y, w: 1400, h: 34, paras: [{ text: s.kicker, size: 20, color: t.accent, mono: true, upper: true, tracking: 0.14, weight: 500 }] });
  const title = s.title ?? '';
  out.push({
    kind: 'text',
    x: PAD,
    y: y + (s.kicker ? 46 : 0),
    w: 1680,
    h: 190,
    title: true,
    paras: [{ text: title, size: titleSize(title, 88), weight: 700, color: t.ink, tracking: -0.035, lineHeight: 1.02 }],
  });
  return out;
}

function bulletParas(t: Theme, items: string[], size: number): Para[] {
  return items.map((b, i) => ({ text: b, size, color: t.ink, bullet: true, lineHeight: 1.3, spaceBefore: i === 0 ? 0 : Math.round(size * 0.7) }));
}

/* ------------------------------------------------------------------ */
/* Layouts                                                               */
/* ------------------------------------------------------------------ */

export type LaidOut = { ok: true; slides: LaidSlide[] } | { ok: false; error: string };

export function layoutDeck(input: { title: string; theme: Theme; slides: SlideInput[]; images: ImageLookup }): LaidOut {
  const { theme: t } = input;
  const total = input.slides.length;
  if (total === 0) return { ok: false, error: 'Give at least one slide.' };
  if (total > DECK_LIMITS.slides) return { ok: false, error: `At most ${DECK_LIMITS.slides} slides in one deck.` };

  const slides: LaidSlide[] = [];
  for (const [i, s] of input.slides.entries()) {
    const n = i + 1;
    const where = `Slide ${n}`;
    const layout = (s.layout ?? (i === 0 ? 'title' : 'bullets')).trim().toLowerCase() as SlideLayout;
    if (!SLIDE_LAYOUTS.includes(layout)) {
      return { ok: false, error: `${where}: "${s.layout}" is not a layout. Use one of: ${SLIDE_LAYOUTS.join(', ')}.` };
    }
    const need = (field: keyof SlideInput, ok: boolean): string | null => (ok ? null : `${where} (${layout}) needs ${String(field)}.`);
    const check = (list: unknown, name: string, max: number): string | null => {
      if (list === undefined) return null;
      if (!Array.isArray(list)) return `${where}: ${name} must be a list.`;
      if (list.length > max) return `${where}: at most ${max} ${name}; split the rest onto another slide.`;
      if (list.some((b) => typeof b === 'string' && b.length > DECK_LIMITS.bulletChars)) {
        return `${where}: a point is longer than ${DECK_LIMITS.bulletChars} characters. A slide is not a page; shorten it or move the detail to the notes.`;
      }
      return null;
    };
    const problem =
      check(s.bullets, 'bullets', DECK_LIMITS.bullets) ??
      check(s.left?.bullets, 'bullets per column', DECK_LIMITS.bullets) ??
      check(s.right?.bullets, 'bullets per column', DECK_LIMITS.bullets) ??
      (s.notes && s.notes.length > DECK_LIMITS.notesChars ? `${where}: the notes are longer than ${DECK_LIMITS.notesChars} characters.` : null);
    if (problem) return { ok: false, error: problem };

    let bg = t.bg;
    const boxes: Box[] = [];
    const title = (s.title ?? '').trim();
    const bullets = (s.bullets ?? []).map(String).filter((b) => b.trim());

    switch (layout) {
      case 'title':
      case 'closing': {
        const err = need('title', Boolean(title));
        if (err) return { ok: false, error: err };
        boxes.push({ kind: 'rect', x: 1340, y: -260, w: 860, h: 860, fill: t.accent, alpha: 0.16, ellipse: true });
        boxes.push({ kind: 'rect', x: 1560, y: 520, w: 420, h: 420, fill: t.accent, alpha: 0.1, ellipse: true });
        if (s.kicker) boxes.push({ kind: 'text', x: PAD, y: 250, w: 1300, h: 40, paras: [{ text: s.kicker, size: 22, color: t.accent, mono: true, upper: true, tracking: 0.16, weight: 500 }] });
        const big = layout === 'title' ? 128 : 112;
        boxes.push({ kind: 'text', x: PAD, y: 300, w: 1480, h: 420, anchor: 'b', title: true, paras: [{ text: title, size: titleSize(title, big), weight: 800, color: t.ink, tracking: -0.045, lineHeight: 0.98 }] });
        boxes.push({ kind: 'rect', x: PAD, y: 758, w: 96, h: 8, fill: t.accent, radius: 4 });
        const sub = s.subtitle ?? (layout === 'closing' ? bullets.join('\n') : '');
        if (sub) {
          boxes.push({ kind: 'text', x: PAD, y: 800, w: 1400, h: 150, paras: sub.split('\n').filter(Boolean).map((line, k) => ({ text: line, size: 34, color: t.muted, lineHeight: 1.3, spaceBefore: k ? 8 : 0 })) });
        }
        if (s.body) boxes.push({ kind: 'text', x: PAD, y: 986, w: 1680, h: 40, paras: [{ text: s.body, size: 18, color: t.muted, mono: true, upper: true, tracking: 0.12 }] });
        break;
      }
      case 'section': {
        const err = need('title', Boolean(title));
        if (err) return { ok: false, error: err };
        bg = t.accent;
        const on = t.onAccent;
        boxes.push({ kind: 'text', x: PAD, y: 300, w: 800, h: 60, paras: [{ text: s.number ?? s.kicker ?? String(n).padStart(2, '0'), size: 30, color: on, mono: true, tracking: 0.1, weight: 500 }] });
        boxes.push({ kind: 'text', x: PAD, y: 380, w: 1600, h: 380, title: true, paras: [{ text: title, size: titleSize(title, 120), weight: 800, color: on, tracking: -0.045, lineHeight: 0.98 }] });
        if (s.subtitle) boxes.push({ kind: 'text', x: PAD, y: 790, w: 1400, h: 120, paras: [{ text: s.subtitle, size: 34, color: on, lineHeight: 1.3 }] });
        break;
      }
      case 'bullets': {
        const err = need('title', Boolean(title)) ?? need('bullets', bullets.length > 0);
        if (err) return { ok: false, error: err };
        boxes.push(...heading(t, s));
        boxes.push({ kind: 'text', x: PAD, y: 390, w: 1480, h: 560, paras: bulletParas(t, bullets, bulletSize(bullets)) });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
      case 'two-column': {
        const l = (s.left?.bullets ?? []).map(String);
        const r = (s.right?.bullets ?? []).map(String);
        const err = need('title', Boolean(title)) ?? need('left', l.length > 0) ?? need('right', r.length > 0);
        if (err) return { ok: false, error: err };
        boxes.push(...heading(t, s));
        const size = Math.min(bulletSize(l), bulletSize(r), 38);
        [s.left!, s.right!].forEach((col, k) => {
          const x = PAD + k * 880;
          boxes.push({ kind: 'rect', x, y: 390, w: 800, h: 4, fill: k === 0 ? t.accent : t.line });
          let y = 420;
          if (col.title) {
            boxes.push({ kind: 'text', x, y, w: 800, h: 44, paras: [{ text: col.title, size: 22, color: k === 0 ? t.accent : t.muted, mono: true, upper: true, tracking: 0.12, weight: 500 }] });
            y += 70;
          }
          boxes.push({ kind: 'text', x, y, w: 800, h: 950 - y, paras: bulletParas(t, (col.bullets ?? []).map(String), size) });
        });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
      case 'big-number': {
        const err = need('number', Boolean(s.number));
        if (err) return { ok: false, error: err };
        if (s.kicker || title) boxes.push({ kind: 'text', x: PAD, y: 150, w: 1500, h: 40, paras: [{ text: s.kicker ?? title, size: 22, color: t.muted, mono: true, upper: true, tracking: 0.14, weight: 500 }] });
        boxes.push({ kind: 'text', x: PAD - 8, y: 210, w: 1700, h: 380, anchor: 'b', title: Boolean(!s.kicker && title), paras: [{ text: s.number!, size: s.number!.length > 7 ? 200 : 280, weight: 800, color: t.accent, tracking: -0.05, lineHeight: 0.9 }] });
        if (s.label) boxes.push({ kind: 'text', x: PAD, y: 630, w: 1500, h: 90, paras: [{ text: s.label, size: 52, weight: 650, color: t.ink, tracking: -0.02, lineHeight: 1.1 }] });
        if (s.body) boxes.push({ kind: 'text', x: PAD, y: 740, w: 1300, h: 200, paras: [{ text: s.body, size: 32, color: t.muted, lineHeight: 1.4 }] });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
      case 'stats': {
        const stats = (s.stats ?? []).filter((x) => x && (x.value ?? '').toString().trim());
        const err = need('title', Boolean(title)) ?? need('stats', stats.length > 0);
        if (err) return { ok: false, error: err };
        if (stats.length > DECK_LIMITS.stats) return { ok: false, error: `${where}: at most ${DECK_LIMITS.stats} stats on one slide.` };
        boxes.push(...heading(t, s));
        const gap = 60;
        const colW = (1680 - gap * (stats.length - 1)) / stats.length;
        stats.forEach((st, k) => {
          const x = PAD + k * (colW + gap);
          boxes.push({ kind: 'rect', x, y: 430, w: colW, h: 4, fill: k === 0 ? t.accent : t.line });
          boxes.push({ kind: 'text', x, y: 470, w: colW, h: 170, paras: [{ text: String(st.value), size: stats.length > 3 ? 104 : 128, weight: 750, color: k === 0 ? t.accent : t.ink, tracking: -0.045, lineHeight: 1 }] });
          boxes.push({ kind: 'text', x, y: 660, w: colW - 20, h: 240, paras: [{ text: String(st.label ?? ''), size: 28, color: t.muted, lineHeight: 1.35 }] });
        });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
      case 'quote': {
        const err = need('quote', Boolean(s.quote));
        if (err) return { ok: false, error: err };
        boxes.push({ kind: 'text', x: PAD - 10, y: 120, w: 300, h: 240, paras: [{ text: '“', size: 300, weight: 800, color: t.accent, lineHeight: 1 }] });
        const q = s.quote!;
        boxes.push({ kind: 'text', x: PAD, y: 330, w: 1560, h: 480, anchor: 't', paras: [{ text: q, size: q.length > 160 ? 48 : q.length > 90 ? 58 : 70, weight: 600, color: t.ink, tracking: -0.025, lineHeight: 1.18 }] });
        if (s.attribution) boxes.push({ kind: 'text', x: PAD, y: 850, w: 1500, h: 50, paras: [{ text: `— ${s.attribution}`, size: 24, color: t.muted, mono: true, upper: true, tracking: 0.1 }] });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
      case 'image': {
        const err = need('image', Boolean(s.image));
        if (err) return { ok: false, error: err };
        const img = loadImage(s.image!, input.images);
        if (typeof img === 'string') return { ok: false, error: `${where}: ${img}` };
        const withText = Boolean(title || bullets.length || s.body);
        if (withText) {
          boxes.push({ kind: 'image', x: 1000, y: 0, w: 920, h: H, image: img, cover: true });
          if (s.kicker) boxes.push({ kind: 'text', x: PAD, y: 220, w: 780, h: 36, paras: [{ text: s.kicker, size: 20, color: t.accent, mono: true, upper: true, tracking: 0.14, weight: 500 }] });
          if (title) boxes.push({ kind: 'text', x: PAD, y: 270, w: 780, h: 240, anchor: 'b', title: true, paras: [{ text: title, size: titleSize(title, 72), weight: 700, color: t.ink, tracking: -0.03, lineHeight: 1.04 }] });
          const paras = [...(s.body ? [{ text: s.body, size: 30, color: t.muted, lineHeight: 1.45 } as Para] : []), ...bulletParas(t, bullets, 30)];
          if (paras.length) boxes.push({ kind: 'text', x: PAD, y: 550, w: 780, h: 400, paras });
          if (s.caption) boxes.push({ kind: 'text', x: 1040, y: 1010, w: 840, h: 40, paras: [{ text: s.caption, size: 18, color: '#FFFFFF', mono: true, tracking: 0.06 }] });
        } else {
          boxes.push({ kind: 'image', x: PAD, y: 100, w: 1680, h: s.caption ? 800 : 860, image: img });
          if (s.caption) boxes.push({ kind: 'text', x: PAD, y: 930, w: 1680, h: 40, paras: [{ text: s.caption, size: 22, color: t.muted, align: 'ctr' }] });
        }
        break;
      }
      case 'chart': {
        const err = need('title', Boolean(title)) ?? need('chart', Boolean(s.chart));
        if (err) return { ok: false, error: err };
        const src = s.chart!.replace(/^\s*```\s*chart\s*\n?/i, '').replace(/```\s*$/, '');
        const spec = parseChart(src);
        if (!spec) {
          return {
            ok: false,
            error: `${where}: the chart did not parse. Write it as lines: "type: bar", "labels: A, B, C", "series: 2026 = 1, 2, 3" (one value per label), optional "unit:".`,
          };
        }
        boxes.push(...heading(t, s));
        const side = Boolean(s.body);
        const card = t.dark ? '#FFFFFF' : null;
        boxes.push({ kind: 'chart', x: PAD, y: 360, w: side ? 1120 : 1680, h: 590, spec: { ...spec, title: '' }, card });
        if (side) boxes.push({ kind: 'text', x: 1320, y: 380, w: 480, h: 560, paras: [{ text: s.body!, size: 34, weight: 550, color: t.ink, lineHeight: 1.3, tracking: -0.01 }] });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
      case 'table': {
        const cols = (s.table?.columns ?? []).map(String);
        const rows = (s.table?.rows ?? []).map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : []));
        const err = need('title', Boolean(title)) ?? need('table', cols.length > 0 && rows.length > 0);
        if (err) return { ok: false, error: err };
        if (cols.length > DECK_LIMITS.tableCols || rows.length > DECK_LIMITS.tableRows) {
          return { ok: false, error: `${where}: a slide table can have at most ${DECK_LIMITS.tableCols} columns and ${DECK_LIMITS.tableRows} rows. Put the full table in a spreadsheet.` };
        }
        boxes.push(...heading(t, s));
        boxes.push({ kind: 'table', x: PAD, y: 380, w: 1680, h: Math.min(570, 64 * (rows.length + 1)), head: cols, rows: rows.map((r) => cols.map((_, c) => r[c] ?? '')) });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
      case 'steps': {
        const steps = (s.steps ?? []).filter((x) => x && (x.title ?? '').trim());
        const err = need('title', Boolean(title)) ?? need('steps', steps.length > 1);
        if (err) return { ok: false, error: err };
        if (steps.length > DECK_LIMITS.steps) return { ok: false, error: `${where}: at most ${DECK_LIMITS.steps} steps on one slide.` };
        boxes.push(...heading(t, s));
        const gap = 40;
        const colW = (1680 - gap * (steps.length - 1)) / steps.length;
        steps.forEach((st, k) => {
          const x = PAD + k * (colW + gap);
          boxes.push({ kind: 'rect', x, y: 420, w: colW, h: 4, fill: t.accent });
          boxes.push({ kind: 'text', x, y: 450, w: colW, h: 40, paras: [{ text: String(k + 1).padStart(2, '0'), size: 22, color: t.accent, mono: true, weight: 500 }] });
          boxes.push({ kind: 'text', x, y: 500, w: colW - 10, h: 130, paras: [{ text: st.title!, size: steps.length > 4 ? 30 : 36, weight: 650, color: t.ink, tracking: -0.015, lineHeight: 1.15 }] });
          if (st.body) boxes.push({ kind: 'text', x, y: 640, w: colW - 10, h: 300, paras: [{ text: st.body, size: steps.length > 4 ? 22 : 25, color: t.muted, lineHeight: 1.45 }] });
        });
        boxes.push(...footer(t, input.title, n, total));
        break;
      }
    }
    slides.push({ bg, boxes, notes: (s.notes ?? '').trim(), title: title || s.quote || s.number || `Slide ${n}` });
  }
  return { ok: true, slides };
}

function loadImage(ref: string, images: ImageLookup): (ThreadImage & { width: number; height: number }) | string {
  const name = decodeURIComponent(ref.replace(/^attachment:/i, '').trim());
  if (/^(https?:|\/\/|data:|file:)/i.test(name)) {
    return 'images must be files attached to this conversation, named like "attachment:photo.png".';
  }
  const img = images(name);
  if (!img) return `no image called "${name}" is attached to this conversation.`;
  const type = img.mediaType === 'image/png' ? 'png' : img.mediaType === 'image/jpeg' ? 'jpeg' : null;
  if (!type) return `"${name}" is ${img.mediaType}; a slide image must be a PNG or JPEG.`;
  const size = imageSize(new Uint8Array(img.data), type);
  if (!size || size.width < 1 || size.height < 1) return `"${name}" could not be read as an image.`;
  return { ...img, ...size };
}

/* ------------------------------------------------------------------ */
/* HTML (for the PDF)                                                     */
/* ------------------------------------------------------------------ */

function inlineHtml(raw: string): string {
  return parseInline(raw)
    .map((s) => {
      let out = escapeHtml(s.text);
      if (s.code) out = `<code>${out}</code>`;
      if (s.bold) out = `<strong>${out}</strong>`;
      if (s.italic) out = `<em>${out}</em>`;
      return out;
    })
    .join('');
}

function paraCss(p: Para): string {
  return (
    `font-size:${p.size}px;font-weight:${p.weight ?? 400};color:${p.color};line-height:${p.lineHeight ?? 1.25};` +
    (p.mono ? 'font-family:var(--font-mono);' : '') +
    (p.upper ? 'text-transform:uppercase;' : '') +
    (p.tracking ? `letter-spacing:${p.tracking}em;` : '') +
    (p.spaceBefore ? `margin-top:${p.spaceBefore}px;` : '') +
    (p.align === 'ctr' ? 'text-align:center;' : p.align === 'r' ? 'text-align:right;' : '')
  );
}

function boxHtml(b: Box, t: Theme): string {
  const pos = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;`;
  switch (b.kind) {
    case 'rect':
      return `<div class="bx" style="${pos}background:${b.fill};opacity:${b.alpha ?? 1};border-radius:${b.ellipse ? '50%' : `${b.radius ?? 0}px`}"></div>`;
    case 'text': {
      const justify = b.anchor === 'b' ? 'flex-end' : b.anchor === 'ctr' ? 'center' : 'flex-start';
      const paras = b.paras
        .map((p) => `<p class="${p.bullet ? 'li' : ''}" style="${paraCss(p)}">${p.bullet ? `<span class="dot" style="color:${t.accent}">•</span>` : ''}<span>${inlineHtml(p.text)}</span></p>`)
        .join('');
      return `<div class="bx txt" style="${pos}justify-content:${justify}">${paras}</div>`;
    }
    case 'image':
      return `<div class="bx" style="${pos}overflow:hidden"><img src="data:${b.image.mediaType};base64,${b.image.data.toString('base64')}" style="width:100%;height:100%;object-fit:${b.cover ? 'cover' : 'contain'}"></div>`;
    case 'chart':
      return (
        `<div class="bx chartbox" style="${pos}${b.card ? `background:${b.card};border-radius:24px;padding:32px;` : ''}">` +
        chartSvg(b.spec).replace(/<table[\s\S]*<\/table>/, '') +
        `</div>`
      );
    case 'table': {
      const head = b.head.map((h) => `<th>${inlineHtml(h)}</th>`).join('');
      const rows = b.rows.map((r) => `<tr>${r.map((c) => `<td>${inlineHtml(c)}</td>`).join('')}</tr>`).join('');
      return `<div class="bx" style="${pos}"><table class="deck-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
    }
  }
}

export function deckHtml(title: string, t: Theme, slides: LaidSlide[]): string {
  const series = [t.accent, t.accent2, t.muted, t.ink, t.line, t.surface];
  const chartInk = t.dark ? '#1F2328' : t.ink;
  const chartMuted = t.dark ? '#57606A' : t.muted;
  const css =
    `.slide{position:relative;width:${W}px;height:${H}px;overflow:hidden;break-after:page}` +
    `.slide:last-child{break-after:auto}` +
    `.bx{position:absolute}.txt{display:flex;flex-direction:column}.txt p{margin:0}` +
    `.li{display:grid;grid-template-columns:1.1em 1fr;align-items:baseline}.dot{font-weight:700}` +
    `.chartbox .chart{margin:0;height:100%;display:flex;flex-direction:column}.chartbox .chart__svg{width:100%;height:100%;flex:1}` +
    `.chart__grid{stroke:${t.dark ? '#D0D7DE' : t.line};stroke-width:1}.chart__zero{stroke:${chartMuted};stroke-width:1}` +
    `.chart__tick,.chart__cat,.chart__legend,.chart__pct{font-size:13px;fill:${chartMuted}}.chart__legend{fill:${chartInk}}` +
    `.chart__value{font-size:12px;font-weight:600;fill:${chartMuted}}.chart__total{font-size:22px;font-weight:700;fill:${chartInk}}` +
    `.chart__end{font-size:13px;font-weight:600}.chart__hole{fill:${t.dark ? '#FFFFFF' : t.bg}}` +
    `.chart__line{fill:none;stroke-width:3;stroke-linejoin:round;stroke-linecap:round}.chart__slice{stroke:${t.dark ? '#FFFFFF' : t.bg};stroke-width:2}` +
    series.map((c, i) => `.chart__s${i + 1}{fill:${c};stroke:${c}}.chart__s${i + 1}-text{fill:${c}}`).join('') +
    `rect[class^="chart__s"]{stroke:none}.chart__line[class*="chart__s"]{fill:none}circle[class^="chart__s"]{stroke:${t.dark ? '#FFFFFF' : t.bg};stroke-width:2}` +
    `.sr-only{display:none}` +
    `.deck-table{width:100%;border-collapse:collapse;font-size:26px}` +
    `.deck-table th{font-family:var(--font-mono);font-size:19px;font-weight:500;text-transform:uppercase;letter-spacing:.1em;color:${t.muted};text-align:left;padding:0 20px 16px 0;border-bottom:2px solid ${t.ink}}` +
    `.deck-table td{padding:16px 20px 16px 0;border-bottom:1px solid ${t.line};color:${t.ink}}` +
    `.deck-table td:first-child{font-weight:600}`;
  const body = slides
    .map((s) => `<section class="slide" style="background:${s.bg}">${s.boxes.map((b) => boxHtml(b, t)).join('')}</section>`)
    .join('');
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
    toolkitHead({ palette: t, size: SIZES.slide! }) +
    `<style>:root{--font-sans:"${DECK_SANS}",sans-serif;--font-mono:"${DECK_MONO}",monospace}</style>` +
    `<style>${css}</style></head><body>${body}</body></html>`
  );
}

/* ------------------------------------------------------------------ */
/* PPTX                                                                  */
/* ------------------------------------------------------------------ */

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_PR = 'http://schemas.openxmlformats.org/package/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NSS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`;
/** EMU per design pixel: 12,192,000 EMU across 1920px. */
const EMU = 6350;
const e = (px: number): number => Math.round(px * EMU);
const hex = (c: string): string => c.replace('#', '').toUpperCase();

function xml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function runs(p: Para): string {
  const pt = p.size / 2;
  const sz = Math.round(pt * 100);
  const bold = (p.weight ?? 400) >= 600;
  const spc = p.tracking ? ` spc="${Math.round(p.tracking * pt * 100)}"` : '';
  const face = p.mono ? `<a:latin typeface="${DECK_MONO}"/><a:cs typeface="${DECK_MONO}"/>` : '';
  const cap = p.upper ? ' cap="all"' : '';
  const spans = parseInline(p.text);
  if (spans.length === 0) spans.push({ text: '' });
  return spans
    .map(
      (s) =>
        `<a:r><a:rPr lang="en-US" sz="${sz}" b="${bold || s.bold ? 1 : 0}" i="${s.italic ? 1 : 0}"${spc}${cap} dirty="0">` +
        `<a:solidFill><a:srgbClr val="${hex(p.color)}"/></a:solidFill>${face}</a:rPr><a:t>${xml(s.text)}</a:t></a:r>`,
    )
    .join('');
}

function paraXml(p: Para, accent: string): string {
  const ln = `<a:lnSpc><a:spcPct val="${Math.round((p.lineHeight ?? 1.25) * 88000)}"/></a:lnSpc>`;
  const before = p.spaceBefore ? `<a:spcBef><a:spcPts val="${Math.round((p.spaceBefore / 2) * 100)}"/></a:spcBef>` : '<a:spcBef><a:spcPts val="0"/></a:spcBef>';
  const algn = p.align === 'ctr' ? ' algn="ctr"' : p.align === 'r' ? ' algn="r"' : ' algn="l"';
  const bullet = p.bullet
    ? { attrs: ` marL="${e(p.size * 1.1)}" indent="-${e(p.size * 1.1)}"`, xml: `<a:buClr><a:srgbClr val="${hex(accent)}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>` }
    : { attrs: ' marL="0" indent="0"', xml: '<a:buNone/>' };
  return `<a:p><a:pPr${bullet.attrs}${algn}>${ln}${before}${bullet.xml}</a:pPr>${runs(p)}</a:p>`;
}

function xfrm(b: { x: number; y: number; w: number; h: number }, tag = 'a:xfrm'): string {
  return `<${tag}><a:off x="${e(b.x)}" y="${e(b.y)}"/><a:ext cx="${e(b.w)}" cy="${e(b.h)}"/></${tag}>`;
}

interface SlideParts {
  xml: string;
  rels: string[];
  media: Array<{ path: string; data: Uint8Array }>;
  charts: Array<{ n: number; spec: ChartSpec; palette: ChartPalette }>;
}

function slideXml(s: LaidSlide, t: Theme, counters: { media: number; chart: number }): SlideParts {
  let id = 2;
  let rel = 2; // rId1 is the layout.
  const rels: string[] = [];
  const media: SlideParts['media'] = [];
  const charts: SlideParts['charts'] = [];
  const shapes = s.boxes
    .map((b) => {
      const sid = id++;
      switch (b.kind) {
        case 'rect': {
          const alpha = b.alpha !== undefined ? `<a:alpha val="${Math.round(b.alpha * 100000)}"/>` : '';
          const geom = b.ellipse ? 'ellipse' : b.radius ? 'roundRect' : 'rect';
          const av = geom === 'roundRect' ? `<a:gd name="adj" fmla="val ${Math.min(50000, Math.round(((b.radius ?? 0) / Math.min(b.w, b.h)) * 100000))}"/>` : '';
          return (
            `<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="Shape ${sid}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
            `<p:spPr>${xfrm(b)}<a:prstGeom prst="${geom}"><a:avLst>${av}</a:avLst></a:prstGeom>` +
            `<a:solidFill><a:srgbClr val="${hex(b.fill)}">${alpha}</a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`
          );
        }
        case 'text': {
          const ph = b.title ? '<p:ph type="title"/>' : '';
          const lock = b.title ? '<a:spLocks noGrp="1"/>' : '';
          const anchor = b.anchor === 'b' ? 'b' : b.anchor === 'ctr' ? 'ctr' : 't';
          return (
            `<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="${b.title ? 'Title' : 'Text'} ${sid}"/><p:cNvSpPr txBox="${b.title ? 0 : 1}">${lock}</p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr>` +
            `<p:spPr>${xfrm(b)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
            `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}" rtlCol="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>` +
            b.paras.map((p) => paraXml(p, t.accent)).join('') +
            `</p:txBody></p:sp>`
          );
        }
        case 'image': {
          const n = ++counters.media;
          const ext = b.image.mediaType === 'image/png' ? 'png' : 'jpeg';
          media.push({ path: `ppt/media/image${n}.${ext}`, data: new Uint8Array(b.image.data) });
          const r = `rId${rel++}`;
          rels.push(`<Relationship Id="${r}" Type="${NS_R}/image" Target="../media/image${n}.${ext}"/>`);
          // Fit: `cover` crops the picture to fill the box; otherwise the box shrinks to the picture.
          const ir = b.image.width / b.image.height;
          const br = b.w / b.h;
          let box = { x: b.x, y: b.y, w: b.w, h: b.h };
          let crop = '<a:srcRect/>';
          if (b.cover) {
            if (ir > br) {
              const cut = Math.round(((1 - br / ir) / 2) * 100000);
              crop = `<a:srcRect l="${cut}" r="${cut}"/>`;
            } else {
              const cut = Math.round(((1 - ir / br) / 2) * 100000);
              crop = `<a:srcRect t="${cut}" b="${cut}"/>`;
            }
          } else if (ir > br) {
            const h = b.w / ir;
            box = { x: b.x, y: b.y + (b.h - h) / 2, w: b.w, h };
          } else {
            const w = b.h * ir;
            box = { x: b.x + (b.w - w) / 2, y: b.y, w, h: b.h };
          }
          return (
            `<p:pic><p:nvPicPr><p:cNvPr id="${sid}" name="Picture ${sid}" descr="${xml(b.image.name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
            `<p:blipFill><a:blip r:embed="${r}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
            `<p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
          );
        }
        case 'chart': {
          const n = ++counters.chart;
          const r = `rId${rel++}`;
          rels.push(`<Relationship Id="${r}" Type="${NS_R}/chart" Target="../charts/chart${n}.xml"/>`);
          const onCard = Boolean(b.card);
          const palette: ChartPalette = {
            series: [t.accent, t.accent2, t.muted, t.ink, t.line].map(hex),
            ink: onCard ? '1F2328' : hex(t.ink),
            text: onCard ? '57606A' : hex(t.muted),
            grid: onCard ? 'D0D7DE' : hex(t.line),
            font: DECK_SANS,
          };
          charts.push({ n, spec: b.spec, palette });
          const card = b.card
            ? `<p:sp><p:nvSpPr><p:cNvPr id="${id++}" name="Chart card"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(b)}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 5000"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="${hex(b.card)}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`
            : '';
          const inner = b.card ? { x: b.x + 32, y: b.y + 32, w: b.w - 64, h: b.h - 64 } : b;
          return (
            card +
            `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${sid}" name="Chart ${sid}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
            xfrm(inner, 'p:xfrm') +
            `<a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" r:id="${r}"/></a:graphicData></a:graphic></p:graphicFrame>`
          );
        }
        case 'table': {
          const cols = b.head.length;
          const colW = Math.floor(e(b.w) / cols);
          const rowH = e(Math.min(64, b.h / (b.rows.length + 1)));
          const border = (side: string, c: string | null, w = 12700): string =>
            c ? `<a:${side} w="${w}"><a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill></a:${side}>` : `<a:${side} w="0"><a:noFill/></a:${side}>`;
          const cell = (text: string, p: Para, bottom: string, w: number): string =>
            `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paraXml(p, t.accent)}</a:txBody>` +
            `<a:tcPr marL="0" marR="${e(20)}" marT="${e(12)}" marB="${e(12)}" anchor="ctr">` +
            `${border('lnL', null)}${border('lnR', null)}${border('lnT', null)}${border('lnB', bottom, w)}<a:noFill/></a:tcPr></a:tc>`;
          const headRow =
            `<a:tr h="${rowH}">` +
            b.head.map((h) => cell(h, { text: h, size: 19, color: t.muted, mono: true, upper: true, tracking: 0.1 }, t.ink, 25400)).join('') +
            `</a:tr>`;
          const bodyRows = b.rows
            .map((r) => `<a:tr h="${rowH}">${r.map((c, ci) => cell(c, { text: c, size: 26, color: t.ink, weight: ci === 0 ? 600 : 400 }, t.line, 12700)).join('')}</a:tr>`)
            .join('');
          return (
            `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${sid}" name="Table ${sid}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
            xfrm(b, 'p:xfrm') +
            `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/>` +
            `<a:tblGrid>${b.head.map(() => `<a:gridCol w="${colW}"/>`).join('')}</a:tblGrid>${headRow}${bodyRows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
          );
        }
      }
    })
    .join('');

  const out =
    HEAD +
    `<p:sld ${NSS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(s.bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
    `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    shapes +
    `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  return { xml: out, rels, media, charts };
}

function themeXml(t: Theme): string {
  // For a dark deck the dark colour is the background: the colour map below
  // swaps bg1/tx1 so "text" in PowerPoint's own UI stays readable.
  const dk1 = t.dark ? t.bg : t.ink;
  const lt1 = t.dark ? t.ink : t.bg;
  const clr = (name: string, c: string): string => `<a:${name}><a:srgbClr val="${hex(c)}"/></a:${name}>`;
  const solid = (v: string): string => `<a:solidFill><a:schemeClr val="${v}"/></a:solidFill>`;
  return (
    HEAD +
    `<a:theme xmlns:a="${NS_A}" name="Deck"><a:themeElements>` +
    `<a:clrScheme name="Deck">${clr('dk1', dk1)}${clr('lt1', lt1)}${clr('dk2', t.dark ? t.surface : t.ink)}${clr('lt2', t.dark ? t.muted : t.surface)}` +
    `${clr('accent1', t.accent)}${clr('accent2', t.accent2)}${clr('accent3', t.muted)}${clr('accent4', t.line)}${clr('accent5', t.ink)}${clr('accent6', t.surface)}` +
    `${clr('hlink', t.accent)}${clr('folHlink', t.accent2)}</a:clrScheme>` +
    `<a:fontScheme name="Deck"><a:majorFont><a:latin typeface="${DECK_SANS}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="${DECK_SANS}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="Deck"><a:fillStyleLst>${solid('phClr')}${solid('phClr')}${solid('phClr')}</a:fillStyleLst>` +
    `<a:lnStyleLst><a:ln w="6350">${solid('phClr')}</a:ln><a:ln w="12700">${solid('phClr')}</a:ln><a:ln w="19050">${solid('phClr')}</a:ln></a:lnStyleLst>` +
    `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
    `<a:bgFillStyleLst>${solid('phClr')}${solid('phClr')}${solid('phClr')}</a:bgFillStyleLst></a:fmtScheme>` +
    `</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
  );
}

const CLR_MAP_LIGHT = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"';
const CLR_MAP_DARK = 'bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2"';
const CLR_MAP_REST = 'accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';

function grpSp(): string {
  return (
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`
  );
}

function level(n: number, size: number, extra = ''): string {
  return (
    `<a:lvl${n}pPr marL="${n === 1 ? 0 : (n - 1) * 457200}" indent="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">` +
    `<a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/>` +
    `<a:defRPr sz="${size}" kern="1200">${extra}<a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${n}pPr>`
  );
}

function masterXml(t: Theme): string {
  const titleStyle =
    `<p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">` +
    `<a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>` +
    `<a:defRPr sz="4000" b="1" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>`;
  const body = `<p:bodyStyle>${[1, 2, 3].map((n) => level(n, 2000)).join('')}</p:bodyStyle>`;
  const other = `<p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>${level(1, 1800)}</p:otherStyle>`;
  return (
    HEAD +
    `<p:sldMaster ${NSS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(t.bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${grpSp()}` +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>` +
    `<p:spPr>${xfrm({ x: PAD, y: 104, w: 1680, h: 190 })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:txBody><a:bodyPr vert="horz" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Text Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>` +
    `<p:spPr>${xfrm({ x: PAD, y: 390, w: 1680, h: 560 })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:txBody><a:bodyPr vert="horz" lIns="0" tIns="0" rIns="0" bIns="0"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Text</a:t></a:r></a:p></p:txBody></p:sp>` +
    `</p:spTree></p:cSld>` +
    `<p:clrMap ${t.dark ? CLR_MAP_DARK : CLR_MAP_LIGHT} ${CLR_MAP_REST}/>` +
    `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>` +
    `<p:txStyles>${titleStyle}${body}${other}</p:txStyles></p:sldMaster>`
  );
}

const LAYOUT_XML =
  HEAD +
  `<p:sldLayout ${NSS} type="titleOnly" preserve="1"><p:cSld name="Title Only"><p:spTree>${grpSp()}` +
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/>` +
  `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>` +
  `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

function notesMasterXml(): string {
  return (
    HEAD +
    `<p:notesMaster ${NSS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${grpSp()}` +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Notes</a:t></a:r></a:p></p:txBody></p:sp>` +
    `</p:spTree></p:cSld><p:clrMap ${CLR_MAP_LIGHT} ${CLR_MAP_REST}/>` +
    `<p:notesStyle>${level(1, 1200)}</p:notesStyle></p:notesMaster>`
  );
}

function notesSlideXml(text: string): string {
  const paras = text
    .split(/\n+/)
    .map((line) => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xml(line)}</a:t></a:r></a:p>`)
    .join('');
  return (
    HEAD +
    `<p:notes ${NSS}><p:cSld><p:spTree>${grpSp()}` +
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>` +
    `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`
  );
}

function relsXml(items: string[]): string {
  return HEAD + `<Relationships xmlns="${NS_PR}">${items.join('')}</Relationships>`;
}

export function deckPptx(opts: { title: string; author: string; theme: Theme; slides: LaidSlide[] }): Uint8Array {
  const { theme: t, slides } = opts;
  const files: Record<string, Uint8Array> = {};
  const counters = { media: 0, chart: 0 };
  const hasNotes = slides.some((s) => s.notes);
  const types: string[] = [];
  const override = (part: string, type: string): void => {
    types.push(`<Override PartName="/${part}" ContentType="${type}"/>`);
  };
  const PML = 'application/vnd.openxmlformats-officedocument.presentationml';

  slides.forEach((s, i) => {
    const n = i + 1;
    const parts = slideXml(s, t, counters);
    const rels = [`<Relationship Id="rId1" Type="${NS_R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`, ...parts.rels];
    if (s.notes) {
      rels.push(`<Relationship Id="rId${rels.length + 1}" Type="${NS_R}/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/>`);
      files[`ppt/notesSlides/notesSlide${n}.xml`] = strToU8(notesSlideXml(s.notes));
      files[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = strToU8(
        relsXml([
          `<Relationship Id="rId1" Type="${NS_R}/notesMaster" Target="../notesMasters/notesMaster1.xml"/>`,
          `<Relationship Id="rId2" Type="${NS_R}/slide" Target="../slides/slide${n}.xml"/>`,
        ]),
      );
      override(`ppt/notesSlides/notesSlide${n}.xml`, `${PML}.notesSlide+xml`);
    }
    files[`ppt/slides/slide${n}.xml`] = strToU8(parts.xml);
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = strToU8(relsXml(rels));
    override(`ppt/slides/slide${n}.xml`, `${PML}.slide+xml`);
    for (const m of parts.media) files[m.path] = m.data;
    for (const c of parts.charts) {
      files[`ppt/charts/chart${c.n}.xml`] = strToU8(chartXml(c.spec, 'rId1', c.palette));
      files[`ppt/charts/_rels/chart${c.n}.xml.rels`] = strToU8(
        relsXml([`<Relationship Id="rId1" Type="${NS_R}/package" Target="../embeddings/Workbook${c.n}.xlsx"/>`]),
      );
      files[`ppt/embeddings/Workbook${c.n}.xlsx`] = chartWorkbook(c.spec);
      override(`ppt/charts/chart${c.n}.xml`, 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml');
    }
  });

  const presRels = [
    `<Relationship Id="rId1" Type="${NS_R}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
    `<Relationship Id="rId2" Type="${NS_R}/theme" Target="theme/theme1.xml"/>`,
    `<Relationship Id="rId3" Type="${NS_R}/presProps" Target="presProps.xml"/>`,
    `<Relationship Id="rId4" Type="${NS_R}/viewProps" Target="viewProps.xml"/>`,
    `<Relationship Id="rId5" Type="${NS_R}/tableStyles" Target="tableStyles.xml"/>`,
  ];
  if (hasNotes) presRels.push(`<Relationship Id="rId6" Type="${NS_R}/notesMaster" Target="notesMasters/notesMaster1.xml"/>`);
  const slideRel = (i: number): string => `rId${10 + i}`;
  slides.forEach((_, i) => presRels.push(`<Relationship Id="${slideRel(i)}" Type="${NS_R}/slide" Target="slides/slide${i + 1}.xml"/>`));

  files['ppt/presentation.xml'] = strToU8(
    HEAD +
      `<p:presentation ${NSS} saveSubsetFonts="1">` +
      `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      (hasNotes ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId6"/></p:notesMasterIdLst>` : '') +
      `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="${slideRel(i)}"/>`).join('')}</p:sldIdLst>` +
      `<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>` +
      `<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>${level(1, 1800)}</p:defaultTextStyle>` +
      `</p:presentation>`,
  );
  files['ppt/_rels/presentation.xml.rels'] = strToU8(relsXml(presRels));
  files['ppt/presProps.xml'] = strToU8(HEAD + `<p:presentationPr ${NSS}/>`);
  files['ppt/viewProps.xml'] = strToU8(
    HEAD + `<p:viewPr ${NSS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
  );
  files['ppt/tableStyles.xml'] = strToU8(HEAD + `<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`);
  files['ppt/theme/theme1.xml'] = strToU8(themeXml(t));
  files['ppt/slideMasters/slideMaster1.xml'] = strToU8(masterXml(t));
  files['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = strToU8(
    relsXml([
      `<Relationship Id="rId1" Type="${NS_R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`,
      `<Relationship Id="rId2" Type="${NS_R}/theme" Target="../theme/theme1.xml"/>`,
    ]),
  );
  files['ppt/slideLayouts/slideLayout1.xml'] = strToU8(LAYOUT_XML);
  files['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = strToU8(
    relsXml([`<Relationship Id="rId1" Type="${NS_R}/slideMaster" Target="../slideMasters/slideMaster1.xml"/>`]),
  );
  if (hasNotes) {
    files['ppt/notesMasters/notesMaster1.xml'] = strToU8(notesMasterXml());
    files['ppt/notesMasters/_rels/notesMaster1.xml.rels'] = strToU8(
      relsXml([`<Relationship Id="rId1" Type="${NS_R}/theme" Target="../theme/theme2.xml"/>`]),
    );
    // A notes page is printed on paper: a light theme, whatever the deck is.
    files['ppt/theme/theme2.xml'] = strToU8(themeXml({ ...PALETTES.mono!, dark: false }));
    override('ppt/notesMasters/notesMaster1.xml', `${PML}.notesMaster+xml`);
    override('ppt/theme/theme2.xml', 'application/vnd.openxmlformats-officedocument.theme+xml');
  }

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  files['docProps/core.xml'] = strToU8(
    HEAD +
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      `<dc:title>${xml(opts.title)}</dc:title><dc:creator>${xml(opts.author)}</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
  );
  files['_rels/.rels'] = strToU8(
    relsXml([
      `<Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="ppt/presentation.xml"/>`,
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`,
    ]),
  );
  override('ppt/presentation.xml', `${PML}.presentation.main+xml`);
  override('ppt/presProps.xml', `${PML}.presProps+xml`);
  override('ppt/viewProps.xml', `${PML}.viewProps+xml`);
  override('ppt/tableStyles.xml', `${PML}.tableStyles+xml`);
  override('ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml');
  override('ppt/slideMasters/slideMaster1.xml', `${PML}.slideMaster+xml`);
  override('ppt/slideLayouts/slideLayout1.xml', `${PML}.slideLayout+xml`);
  override('docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml');
  files['[Content_Types].xml'] = strToU8(
    HEAD +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
      `<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>` +
      types.join('') +
      `</Types>`,
  );
  return zipSync(files, { level: 6 });
}
