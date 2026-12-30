import { unzipSync, type UnzipFileInfo } from 'fflate';
import { all, attr, first, kid, kids, local, parseXml, textOf, type XEl } from './xml.js';
import { esc, hexColour, imageDataUrl, safeLink } from './escape.js';

export { colName, defaultSize } from './officeNames.js';

/**
 * Word, Excel and PowerPoint files, read well enough to look at.
 *
 * An Office file is a ZIP of XML. fflate (MIT) opens the ZIP; `xml.ts` reads
 * the parts; everything below turns them into plain data or into markup this
 * module writes itself, with every piece of text from the file escaped. No
 * markup from the file is ever passed through, so a document cannot carry
 * script into the window however it is built.
 *
 * This is a lazy chunk: nothing here loads until somebody opens one.
 *
 * NOT SheetJS. The npm build of SheetJS CE is years stale and has open
 * advisories; mammoth would pull in JSZip and friends. What a preview needs --
 * cell values, paragraph structure, slide text and pictures -- is a few
 * hundred lines against the published schemas.
 */

/* ------------------------------------------------------------------ */
/* the zip                                                             */
/* ------------------------------------------------------------------ */

/** Refuse archives that would decompress to more than this. */
const MAX_TOTAL = 200 * 1024 * 1024;
const MAX_ENTRY = 60 * 1024 * 1024;

export type Parts = Record<string, Uint8Array>;

export function openZip(bytes: Uint8Array, want: (name: string) => boolean = () => true): Parts {
  let total = 0;
  return unzipSync(bytes, {
    filter: (f: UnzipFileInfo) => {
      if (!want(f.name)) return false;
      if (f.originalSize > MAX_ENTRY) return false;
      total += f.originalSize;
      if (total > MAX_TOTAL) throw new Error('This archive is too large to preview.');
      return true;
    },
  });
}

export interface ZipEntry {
  name: string;
  size: number;
  compressed: number;
  dir: boolean;
}

/** The file list of a ZIP, without decompressing anything. */
export function listZip(bytes: Uint8Array): ZipEntry[] {
  const out: ZipEntry[] = [];
  unzipSync(bytes, {
    filter: (f) => {
      out.push({ name: f.name, size: f.originalSize, compressed: f.size, dir: f.name.endsWith('/') });
      return false;
    },
  });
  return out;
}

const dec = new TextDecoder('utf-8');
function xmlOf(parts: Parts, path: string): XEl | undefined {
  const b = parts[path];
  return b ? parseXml(dec.decode(b)) : undefined;
}

/** Relationship id -> resolved part path, for the part at `path`. */
function relsFor(parts: Parts, path: string): Map<string, { target: string; external: boolean; type: string }> {
  const slash = path.lastIndexOf('/');
  const dir = path.slice(0, slash);
  const file = path.slice(slash + 1);
  const rels = xmlOf(parts, `${dir}/_rels/${file}.rels`);
  const map = new Map<string, { target: string; external: boolean; type: string }>();
  for (const r of all(rels, 'Relationship')) {
    const id = attr(r, 'Id');
    const target = attr(r, 'Target') ?? '';
    const external = attr(r, 'TargetMode') === 'External';
    if (!id) continue;
    map.set(id, { target: external ? target : resolvePath(dir, target), external, type: attr(r, 'Type') ?? '' });
  }
  return map;
}

function resolvePath(dir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const segs = dir ? dir.split('/') : [];
  for (const s of target.split('/')) {
    if (s === '..') segs.pop();
    else if (s && s !== '.') segs.push(s);
  }
  return segs.join('/');
}

/* ------------------------------------------------------------------ */
/* Excel                                                               */
/* ------------------------------------------------------------------ */

export interface SheetCell {
  text: string;
  num: boolean;
}
export interface Sheet {
  name: string;
  rows: SheetCell[][];
  /** Columns in the widest row. */
  width: number;
  truncated: boolean;
}

const MAX_SHEET_ROWS = 5000;
const MAX_SHEET_COLS = 200;

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const BUILTIN_FMT: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%' };

function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  return /[dmyhs]/i.test(bare) && !/[0#]/.test(bare);
}

/** Excel's serial day to an ISO date (the 1900 system, with its leap-year bug). */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return String(serial);
  const iso = d.toISOString();
  return serial % 1 === 0 ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

export function formatNumber(v: number, code: string): string {
  if (!code || code === 'General') return String(Number.isInteger(v) ? v : parseFloat(v.toPrecision(12)));
  const section = code.split(';')[0] ?? code;
  const bare = section.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  const pct = bare.includes('%');
  const n = pct ? v * 100 : v;
  const decimals = /\.(0+)/.exec(bare)?.[1]?.length ?? 0;
  const group = /#,##|0,0/.test(bare);
  const cur = /[$€£¥]/.exec(section.replace(/"([^"]*)"/g, '$1'))?.[0] ?? '';
  const body = n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: group,
  });
  const signless = body.replace(/^-/, '');
  return `${n < 0 ? '-' : ''}${cur}${signless}${pct ? '%' : ''}`;
}

export function readXlsx(bytes: Uint8Array): Sheet[] {
  const parts = openZip(bytes, (n) => n.startsWith('xl/') && n.endsWith('.xml') || n.endsWith('.rels'));
  const wb = xmlOf(parts, 'xl/workbook.xml');
  if (!wb) throw new Error('This does not look like an Excel workbook.');
  const rels = relsFor(parts, 'xl/workbook.xml');

  /* Shared strings: plain `<t>`, or rich runs `<r><t>`; `<rPh>` is phonetic
     guidance for East Asian text and is not part of the value. */
  const shared: string[] = [];
  for (const si of all(xmlOf(parts, 'xl/sharedStrings.xml'), 'si')) {
    let s = '';
    for (const c of kids(si)) {
      const n = local(c.name);
      if (n === 't') s += textOf(c);
      else if (n === 'r') s += textOf(kid(c, 't'));
    }
    shared.push(s);
  }

  const styles = xmlOf(parts, 'xl/styles.xml');
  const custom = new Map<number, string>();
  for (const f of all(styles, 'numFmt')) custom.set(Number(attr(f, 'numFmtId')), attr(f, 'formatCode') ?? '');
  const xfFormats: string[] = [];
  const dateXf: boolean[] = [];
  const cellXfs = first(styles, 'cellXfs');
  for (const xf of kids(cellXfs, 'xf')) {
    const id = Number(attr(xf, 'numFmtId') ?? 0);
    const code = custom.get(id) ?? BUILTIN_FMT[id] ?? '';
    xfFormats.push(code);
    dateXf.push(BUILTIN_DATE.has(id) || (custom.has(id) && isDateFormat(code)));
  }

  const sheets: Sheet[] = [];
  for (const s of all(first(wb, 'sheets'), 'sheet')) {
    const name = attr(s, 'name') ?? `Sheet ${sheets.length + 1}`;
    const rid = attr(s, 'r:id') ?? attr(s, 'id') ?? '';
    const path = rels.get(rid)?.target;
    const doc = path ? xmlOf(parts, path) : undefined;
    const rows: SheetCell[][] = [];
    let width = 0;
    let truncated = false;
    const data = first(doc, 'sheetData');
    let nextRow = 0;
    for (const row of kids(data, 'row')) {
      const r = attr(row, 'r') ? Number(attr(row, 'r')) - 1 : nextRow;
      nextRow = r + 1;
      if (r >= MAX_SHEET_ROWS) {
        truncated = true;
        break;
      }
      const cells: SheetCell[] = [];
      let nextCol = 0;
      for (const c of kids(row, 'c')) {
        const ref = attr(c, 'r');
        const ci = ref ? colIndex(ref) : nextCol;
        nextCol = ci + 1;
        if (ci >= MAX_SHEET_COLS) continue;
        const t = attr(c, 't') ?? 'n';
        const v = textOf(kid(c, 'v'));
        const style = Number(attr(c, 's') ?? 0);
        let cell: SheetCell;
        if (t === 's') cell = { text: shared[Number(v)] ?? '', num: false };
        else if (t === 'inlineStr') cell = { text: all(kid(c, 'is'), 't').map(textOf).join(''), num: false };
        else if (t === 'str') cell = { text: v, num: false };
        else if (t === 'b') cell = { text: v === '1' ? 'TRUE' : 'FALSE', num: false };
        else if (t === 'e') cell = { text: v, num: false };
        else if (v === '') cell = { text: '', num: false };
        else {
          const n = Number(v);
          if (!Number.isFinite(n)) cell = { text: v, num: false };
          else if (dateXf[style]) cell = { text: excelDate(n), num: true };
          else cell = { text: formatNumber(n, xfFormats[style] ?? ''), num: true };
        }
        cells[ci] = cell;
      }
      for (let k = 0; k < cells.length; k += 1) cells[k] ??= { text: '', num: false };
      while (rows.length < r) rows.push([]);
      rows[r] = cells;
      width = Math.max(width, cells.length);
    }
    /* Trailing empty rows are formatting, not data. */
    while (rows.length && rows[rows.length - 1]!.every((c) => !c.text)) rows.pop();
    sheets.push({ name, rows, width, truncated });
  }
  return sheets;
}

/* ------------------------------------------------------------------ */
/* Word                                                                */
/* ------------------------------------------------------------------ */

interface DocxCtx {
  parts: Parts;
  rels: ReturnType<typeof relsFor>;
  styleNames: Map<string, string>;
  /** numId -> level -> ordered? */
  ordered: Map<string, Map<number, boolean>>;
  images: number;
  /** 1 when the document has a Title paragraph (which takes <h1>). */
  headingShift: number;
}

function wAttr(el: XEl | undefined, name: string): string | undefined {
  return attr(el, `w:${name}`) ?? attr(el, name);
}

function on(el: XEl | undefined): boolean {
  if (!el) return false;
  const v = wAttr(el, 'val');
  return v === undefined || !/^(0|false|none)$/i.test(v);
}

function runsHtml(p: XEl, ctx: DocxCtx): string {
  let out = '';
  for (const c of p.children) {
    if (typeof c === 'string') continue;
    const n = local(c.name);
    if (n === 'r') out += runHtml(c, ctx);
    else if (n === 'hyperlink') {
      const rid = attr(c, 'r:id');
      const target = rid ? ctx.rels.get(rid) : undefined;
      const href = target?.external ? safeLink(target.target) : null;
      const inner = runsHtml(c, ctx);
      out += href ? `<a href="${esc(href)}" target="_blank" rel="noreferrer noopener">${inner}</a>` : inner;
    } else if (n === 'ins' || n === 'smartTag' || n === 'sdt' || n === 'sdtContent' || n === 'fldSimple') {
      out += runsHtml(c, ctx);
    }
  }
  return out;
}

function runHtml(r: XEl, ctx: DocxCtx): string {
  const pr = kid(r, 'rPr');
  let text = '';
  for (const c of r.children) {
    if (typeof c === 'string') continue;
    const n = local(c.name);
    if (n === 't') text += esc(textOf(c));
    else if (n === 'tab') text += '&emsp;';
    else if (n === 'br' || n === 'cr') text += '<br>';
    else if (n === 'drawing' || n === 'pict') text += drawingHtml(c, ctx);
    else if (n === 'noBreakHyphen') text += '&#8209;';
  }
  if (!text) return '';
  if (on(kid(pr, 'b'))) text = `<strong>${text}</strong>`;
  if (on(kid(pr, 'i'))) text = `<em>${text}</em>`;
  const u = kid(pr, 'u');
  if (u && wAttr(u, 'val') !== 'none') text = `<u>${text}</u>`;
  if (on(kid(pr, 'strike')) || on(kid(pr, 'dstrike'))) text = `<del>${text}</del>`;
  const va = wAttr(kid(pr, 'vertAlign'), 'val');
  if (va === 'superscript') text = `<sup>${text}</sup>`;
  else if (va === 'subscript') text = `<sub>${text}</sub>`;
  return text;
}

function drawingHtml(d: XEl, ctx: DocxCtx): string {
  const blip = first(d, 'blip');
  const rid = attr(blip, 'r:embed') ?? attr(first(d, 'imagedata'), 'r:id');
  const part = rid ? ctx.rels.get(rid) : undefined;
  if (!part || part.external) return '';
  const bytes = ctx.parts[part.target];
  if (!bytes || ctx.images > 60) return '';
  const url = imageDataUrl(bytes);
  if (!url) return '';
  ctx.images += 1;
  const alt = attr(first(d, 'docPr'), 'descr') ?? '';
  return `<img src="${url}" alt="${esc(alt)}">`;
}

function paraKind(p: XEl, ctx: DocxCtx): { tag: string; cls?: string; list?: { numId: string; level: number } } {
  const pPr = kid(p, 'pPr');
  const styleId = wAttr(kid(pPr, 'pStyle'), 'val') ?? '';
  const name = (ctx.styleNames.get(styleId) ?? styleId).toLowerCase().replace(/\s+/g, '');
  const numPr = kid(pPr, 'numPr');
  const numId = wAttr(kid(numPr, 'numId'), 'val');
  if (numId && numId !== '0') {
    return { tag: 'li', list: { numId, level: Number(wAttr(kid(numPr, 'ilvl'), 'val') ?? 0) } };
  }
  if (name === 'title') return { tag: 'h1' };
  if (name === 'subtitle') return { tag: 'p', cls: 'doc-subtitle' };
  const h = /^heading([1-6])$/.exec(name);
  /* Under a Title, Heading 1 is the first level below it. */
  if (h) return { tag: `h${Math.min(6, Number(h[1]) + ctx.headingShift)}` };
  if (name === 'quote' || name === 'intensequote') return { tag: 'blockquote' };
  if (/^list(bullet|number)/.test(name)) return { tag: 'li', list: { numId: name, level: 0 } };
  return { tag: 'p' };
}

function alignClass(p: XEl): string {
  const jc = wAttr(kid(kid(p, 'pPr'), 'jc'), 'val');
  return jc === 'center' ? ' class="al-center"' : jc === 'right' || jc === 'end' ? ' class="al-right"' : '';
}

function tableHtml(tbl: XEl, ctx: DocxCtx): string {
  let out = '<table>';
  kids(tbl, 'tr').forEach((tr, i) => {
    out += '<tr>';
    for (const tc of kids(tr, 'tc')) {
      const span = Number(wAttr(kid(kid(tc, 'tcPr'), 'gridSpan'), 'val') ?? 1);
      const tag = i === 0 ? 'th' : 'td';
      const inner = kids(tc, 'p').map((p) => runsHtml(p, ctx)).filter(Boolean).join('<br>');
      out += `<${tag}${span > 1 ? ` colspan="${span}"` : ''}>${inner}</${tag}>`;
    }
    out += '</tr>';
  });
  return `${out}</table>`;
}

function blocksHtml(body: XEl, ctx: DocxCtx): string {
  let out = '';
  /* Open lists, innermost last: [tag, level]. */
  const open: Array<{ tag: 'ul' | 'ol'; level: number }> = [];
  const closeAll = (): void => {
    while (open.length) out += `</li></${open.pop()!.tag}>`;
  };

  for (const c of body.children) {
    if (typeof c === 'string') continue;
    const n = local(c.name);
    if (n === 'sdt') {
      closeAll();
      const content = kid(c, 'sdtContent');
      if (content) out += blocksHtml(content, ctx);
      continue;
    }
    if (n === 'tbl') {
      closeAll();
      out += tableHtml(c, ctx);
      continue;
    }
    if (n !== 'p') continue;
    const kind = paraKind(c, ctx);
    const inner = runsHtml(c, ctx);
    if (kind.list) {
      const { numId, level } = kind.list;
      const ordered = ctx.ordered.get(numId)?.get(level) ?? /number/.test(numId);
      const tag = ordered ? 'ol' : 'ul';
      /* Leave any deeper list, then either continue this one or open a new
         (possibly nested) one inside the item that is still open. */
      while (open.length && open[open.length - 1]!.level > level) out += `</li></${open.pop()!.tag}>`;
      const top = open[open.length - 1];
      if (top && top.level === level && top.tag === tag) out += '</li><li>';
      else {
        if (top && top.level === level) out += `</li></${open.pop()!.tag}>`;
        out += `<${tag}><li>`;
        open.push({ tag, level });
      }
      out += inner;
      continue;
    }
    closeAll();
    if (!inner) continue;
    const cls = kind.cls ? ` class="${kind.cls}"` : alignClass(c);
    out += `<${kind.tag}${cls}>${inner}</${kind.tag}>`;
  }
  closeAll();
  return out;
}

/** A Word document as HTML this module wrote, every piece of text escaped. */
export function readDocx(bytes: Uint8Array): { html: string; title: string | null } {
  const parts = openZip(bytes, (n) => n.startsWith('word/') || n.endsWith('.rels') || n.startsWith('docProps/'));
  const doc = xmlOf(parts, 'word/document.xml');
  const body = first(doc, 'body');
  if (!body) throw new Error('This does not look like a Word document.');

  const styleNames = new Map<string, string>();
  for (const s of all(xmlOf(parts, 'word/styles.xml'), 'style')) {
    const id = wAttr(s, 'styleId');
    const name = wAttr(kid(s, 'name'), 'val');
    if (id && name) styleNames.set(id, name);
  }

  const ordered = new Map<string, Map<number, boolean>>();
  const numbering = xmlOf(parts, 'word/numbering.xml');
  const abstract = new Map<string, Map<number, boolean>>();
  for (const a of all(numbering, 'abstractNum')) {
    const levels = new Map<number, boolean>();
    for (const l of kids(a, 'lvl')) {
      const fmt = wAttr(kid(l, 'numFmt'), 'val') ?? 'bullet';
      levels.set(Number(wAttr(l, 'ilvl') ?? 0), fmt !== 'bullet' && fmt !== 'none');
    }
    abstract.set(wAttr(a, 'abstractNumId') ?? '', levels);
  }
  for (const num of all(numbering, 'num')) {
    const id = wAttr(num, 'numId');
    const abs = wAttr(kid(num, 'abstractNumId'), 'val');
    if (id && abs && abstract.has(abs)) ordered.set(id, abstract.get(abs)!);
  }

  const hasTitle = all(body, 'pStyle').some((s) => {
    const id = wAttr(s, 'val') ?? '';
    return (styleNames.get(id) ?? id).toLowerCase() === 'title';
  });
  const ctx: DocxCtx = {
    parts,
    rels: relsFor(parts, 'word/document.xml'),
    styleNames,
    ordered,
    images: 0,
    headingShift: hasTitle ? 1 : 0,
  };
  const title = textOf(first(xmlOf(parts, 'docProps/core.xml'), 'title')).trim() || null;
  return { html: blocksHtml(body, ctx), title };
}

/* ------------------------------------------------------------------ */
/* PowerPoint                                                          */
/* ------------------------------------------------------------------ */

export interface SlideRun {
  text: string;
  bold: boolean;
  italic: boolean;
  /** Points, when the file says. */
  size: number | null;
  colour: string | null;
}
export interface SlideParagraph {
  runs: SlideRun[];
  align: 'left' | 'center' | 'right';
  bullet: boolean;
  level: number;
}
export interface SlideBox {
  kind: 'text' | 'image' | 'table';
  /** EMU, relative to the slide. */
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string | null;
  line: string | null;
  paragraphs: SlideParagraph[];
  /** A data: URL, for pictures. */
  src?: string;
  rows?: string[][];
  /** 'title' | 'body' | ... from the placeholder, for default sizes. */
  role: string;
  anchor: 'top' | 'middle' | 'bottom';
}
export interface Slide {
  index: number;
  background: string | null;
  boxes: SlideBox[];
  title: string;
  notes: string;
}
export interface Deck {
  width: number;
  height: number;
  slides: Slide[];
}

interface Xform {
  x: number;
  y: number;
  w: number;
  h: number;
}

function xfrmOf(spPr: XEl | undefined): Xform | null {
  const x = kid(spPr, 'xfrm');
  const off = kid(x, 'off');
  const ext = kid(x, 'ext');
  if (!off || !ext) return null;
  return {
    x: Number(attr(off, 'x') ?? 0),
    y: Number(attr(off, 'y') ?? 0),
    w: Number(attr(ext, 'cx') ?? 0),
    h: Number(attr(ext, 'cy') ?? 0),
  };
}

type Theme = Map<string, string>;

function themeColours(theme: XEl | undefined): Theme {
  const map: Theme = new Map();
  const scheme = first(theme, 'clrScheme');
  for (const c of kids(scheme)) {
    const v = attr(kid(c, 'srgbClr'), 'val') ?? attr(kid(c, 'sysClr'), 'lastClr');
    if (v) map.set(local(c.name), v);
  }
  map.set('tx1', map.get('dk1') ?? '000000');
  map.set('bg1', map.get('lt1') ?? 'FFFFFF');
  map.set('tx2', map.get('dk2') ?? '000000');
  map.set('bg2', map.get('lt2') ?? 'FFFFFF');
  return map;
}

function colourOf(fillParent: XEl | undefined, theme: Theme): string | null {
  const solid = kid(fillParent, 'solidFill');
  if (!solid) return null;
  const srgb = kid(solid, 'srgbClr');
  if (srgb) return hexColour(attr(srgb, 'val'));
  const scheme = kid(solid, 'schemeClr');
  if (scheme) return hexColour(theme.get(attr(scheme, 'val') ?? ''));
  return null;
}

interface Placeholder {
  type: string;
  idx: string;
}

function phOf(el: XEl): Placeholder | null {
  const nv = kid(el, 'nvSpPr') ?? kid(el, 'nvPicPr') ?? kid(el, 'nvGraphicFramePr');
  const ph = first(nv, 'ph');
  if (!ph) return null;
  return { type: attr(ph, 'type') ?? 'body', idx: attr(ph, 'idx') ?? '' };
}

interface Layer {
  shapes: XEl[];
  bg: string | null;
}

function layerOf(doc: XEl | undefined, theme: Theme): Layer {
  const cSld = first(doc, 'cSld');
  const bgPr = first(kid(cSld, 'bg'), 'bgPr');
  const tree = kid(cSld, 'spTree');
  return { shapes: kids(tree).filter((e) => local(e.name) === 'sp'), bg: colourOf(bgPr, theme) };
}

function inherited(ph: Placeholder, layers: Layer[]): XEl | undefined {
  for (const l of layers) {
    for (const s of l.shapes) {
      const p = phOf(s);
      if (!p) continue;
      if ((ph.idx && p.idx === ph.idx) || (p.type === ph.type && (!ph.idx || !p.idx || p.type !== 'body'))) {
        if (xfrmOf(kid(s, 'spPr'))) return s;
      }
    }
  }
  return undefined;
}

function paragraphsOf(txBody: XEl | undefined, theme: Theme): SlideParagraph[] {
  const out: SlideParagraph[] = [];
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const algn = attr(pPr, 'algn');
    const runs: SlideRun[] = [];
    for (const r of p.children) {
      if (typeof r === 'string') continue;
      const n = local(r.name);
      if (n !== 'r' && n !== 'fld' && n !== 'br') continue;
      if (n === 'br') {
        runs.push({ text: '\n', bold: false, italic: false, size: null, colour: null });
        continue;
      }
      const rPr = kid(r, 'rPr');
      const sz = attr(rPr, 'sz');
      runs.push({
        text: textOf(kid(r, 't')),
        bold: attr(rPr, 'b') === '1',
        italic: attr(rPr, 'i') === '1',
        size: sz ? Number(sz) / 100 : null,
        colour: colourOf(rPr, theme),
      });
    }
    out.push({
      runs,
      align: algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : 'left',
      bullet: Boolean(kid(pPr, 'buChar') || kid(pPr, 'buAutoNum')),
      level: Number(attr(pPr, 'lvl') ?? 0),
    });
  }
  return out;
}

export function readPptx(bytes: Uint8Array): Deck {
  const parts = openZip(bytes, (n) => n.startsWith('ppt/') || n.endsWith('.rels'));
  const pres = xmlOf(parts, 'ppt/presentation.xml');
  if (!pres) throw new Error('This does not look like a PowerPoint deck.');
  const size = first(pres, 'sldSz');
  const width = Number(attr(size, 'cx') ?? 12192000);
  const height = Number(attr(size, 'cy') ?? 6858000);
  const presRels = relsFor(parts, 'ppt/presentation.xml');
  const themePath = [...presRels.values()].find((r) => r.type.endsWith('/theme'))?.target ?? 'ppt/theme/theme1.xml';
  const theme = themeColours(xmlOf(parts, themePath));

  const slides: Slide[] = [];
  for (const id of all(first(pres, 'sldIdLst'), 'sldId')) {
    const path = presRels.get(attr(id, 'r:id') ?? '')?.target;
    if (!path) continue;
    const doc = xmlOf(parts, path);
    if (!doc) continue;
    const rels = relsFor(parts, path);
    const layoutPath = [...rels.values()].find((r) => r.type.endsWith('/slideLayout'))?.target;
    const layoutDoc = layoutPath ? xmlOf(parts, layoutPath) : undefined;
    const masterPath = layoutPath
      ? [...relsFor(parts, layoutPath).values()].find((r) => r.type.endsWith('/slideMaster'))?.target
      : undefined;
    const masterDoc = masterPath ? xmlOf(parts, masterPath) : undefined;
    const layers = [layerOf(layoutDoc, theme), layerOf(masterDoc, theme)];
    const own = layerOf(doc, theme);

    const boxes: SlideBox[] = [];
    let title = '';

    const visit = (el: XEl, map: (f: Xform) => Xform): void => {
      const n = local(el.name);
      if (n === 'grpSp') {
        const g = kid(kid(el, 'grpSpPr'), 'xfrm');
        const off = kid(g, 'off');
        const ext = kid(g, 'ext');
        const chOff = kid(g, 'chOff');
        const chExt = kid(g, 'chExt');
        let inner = map;
        if (off && ext && chOff && chExt) {
          const ox = Number(attr(off, 'x'));
          const oy = Number(attr(off, 'y'));
          const sx = Number(attr(ext, 'cx')) / (Number(attr(chExt, 'cx')) || 1);
          const sy = Number(attr(ext, 'cy')) / (Number(attr(chExt, 'cy')) || 1);
          const cx = Number(attr(chOff, 'x'));
          const cy = Number(attr(chOff, 'y'));
          inner = (f) => map({ x: ox + (f.x - cx) * sx, y: oy + (f.y - cy) * sy, w: f.w * sx, h: f.h * sy });
        }
        for (const c of kids(el)) visit(c, inner);
        return;
      }
      if (n !== 'sp' && n !== 'pic' && n !== 'graphicFrame' && n !== 'cxnSp') return;
      const ph = phOf(el);
      const spPr = kid(el, 'spPr');
      let xf = n === 'graphicFrame' ? (() => {
        const x = kid(el, 'xfrm');
        const off = kid(x, 'off');
        const ext = kid(x, 'ext');
        return off && ext
          ? { x: Number(attr(off, 'x')), y: Number(attr(off, 'y')), w: Number(attr(ext, 'cx')), h: Number(attr(ext, 'cy')) }
          : null;
      })() : xfrmOf(spPr);
      const base = ph ? inherited(ph, layers) : undefined;
      if (!xf && base) xf = xfrmOf(kid(base, 'spPr'));
      if (!xf) return;
      const f = map(xf);
      const role = ph?.type ?? '';
      const bodyPr = kid(kid(el, 'txBody'), 'bodyPr') ?? kid(kid(base, 'txBody'), 'bodyPr');
      const anchorAttr = attr(bodyPr, 'anchor');
      const anchor = anchorAttr === 'ctr' ? 'middle' : anchorAttr === 'b' ? 'bottom' : role === 'ctrTitle' || role === 'title' ? 'middle' : 'top';
      const box: SlideBox = {
        kind: 'text',
        ...f,
        fill: colourOf(spPr, theme),
        line: colourOf(kid(spPr, 'ln'), theme),
        paragraphs: [],
        role,
        anchor,
      };
      if (n === 'pic') {
        const rid = attr(first(el, 'blip'), 'r:embed');
        const part = rid ? rels.get(rid) : undefined;
        const b = part && !part.external ? parts[part.target] : undefined;
        const src = b ? imageDataUrl(b) : null;
        if (!src) return;
        boxes.push({ ...box, kind: 'image', src });
        return;
      }
      if (n === 'graphicFrame') {
        const tbl = first(el, 'tbl');
        if (!tbl) return;
        const rows = kids(tbl, 'tr').map((tr) => kids(tr, 'tc').map((tc) => all(tc, 't').map(textOf).join('')));
        boxes.push({ ...box, kind: 'table', rows });
        return;
      }
      box.paragraphs = paragraphsOf(kid(el, 'txBody'), theme);
      if (!box.fill && !box.line && box.paragraphs.every((p) => p.runs.every((r) => !r.text.trim()))) return;
      if (!title && (role === 'title' || role === 'ctrTitle')) {
        title = box.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join(' ').trim();
      }
      boxes.push(box);
    };

    for (const c of kids(kid(first(doc, 'cSld'), 'spTree'))) visit(c, (f) => f);

    const notesPath = [...rels.values()].find((r) => r.type.endsWith('/notesSlide'))?.target;
    const notesDoc = notesPath ? xmlOf(parts, notesPath) : undefined;
    const notes = notesDoc
      ? all(notesDoc, 'sp')
          .filter((s) => phOf(s)?.type === 'body')
          .map((s) => all(s, 'p').map((p) => all(p, 't').map(textOf).join('')).join('\n'))
          .join('\n')
          .trim()
      : '';

    if (!title) {
      const firstText = boxes.find((b) => b.kind === 'text' && b.paragraphs.some((p) => p.runs.some((r) => r.text.trim())));
      title = firstText ? firstText.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).find((t) => t.trim()) ?? '' : '';
    }
    slides.push({
      index: slides.length + 1,
      background: own.bg ?? layers[0]!.bg ?? layers[1]!.bg,
      boxes,
      title,
      notes,
    });
  }
  return { width, height, slides };
}

