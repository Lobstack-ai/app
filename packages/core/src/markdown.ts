/**
 * Markdown, parsed once, rendered many ways.
 *
 * The chat renderer was a single pass from Markdown straight to an HTML
 * string, which left nothing to reuse: a Word document of the same text would
 * have needed a second parser, and two parsers of one format disagree about
 * the edges -- a loose list, a pipe in prose -- in exactly the places people
 * notice. So the structure is decided here, into a tree, and each output walks
 * the tree: `ui/lib/markdown.ts` for the screen, `server/docx.ts` for Word.
 *
 * THE SAFETY RULE MOVES WITH IT. Text in this tree is the source's own
 * characters, NOT escaped. Every renderer escapes for its own format at the
 * leaves -- HTML escapes before emitting a tag, DOCX escapes for XML -- and
 * nothing in this file ever builds markup.
 *
 * Supported: ATX headings, paragraphs (with hard breaks: two trailing spaces
 * or a backslash), fenced code, block quotes containing any of these,
 * thematic breaks, tables with column alignment, ordered and unordered lists
 * that nest by indentation and whose items can run to several paragraphs,
 * task-list items, and images (as a block when alone on a line).
 */

import { parseChart, type ChartSpec } from './chart.js';
export type MdAlign = 'left' | 'center' | 'right' | null;

export type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  /** `lines` are joined by a space, or by a hard break where `breaks[i]` is set after line i. */
  | { type: 'paragraph'; lines: string[]; breaks: boolean[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'quote'; blocks: MdBlock[] }
  | { type: 'hr' }
  | { type: 'table'; align: MdAlign[]; head: string[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; start: number; items: MdListItem[] }
  | { type: 'image'; alt: string; src: string }
  /** A ```chart fence that parsed. One that did not stays a `code` block. */
  | { type: 'chart'; spec: ChartSpec; source: string };

export interface MdListItem {
  blocks: MdBlock[];
  /** A task item: `- [ ]` is false, `- [x]` true; anything else null. */
  checked: boolean | null;
}

const H = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^(\s*)(```+|~~~+)\s*([^\s`]*)\s*$/;
const HR = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const TABLE_RULE_SHAPE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/* A rule needs a pipe, or `---` under a one-cell row would be a table rule
   rather than the thematic break it is. */
const isTableRule = (line: string): boolean => line.includes('|') && TABLE_RULE_SHAPE.test(line);
const IMAGE_LINE = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;

/** Split `| a | b |` into cells, respecting `\|` as a literal pipe. */
export function splitTableRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (ch === '\\' && inner[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function alignOf(rule: string): MdAlign[] {
  return splitTableRow(rule).map((c) => {
    const l = c.startsWith(':');
    const r = c.endsWith(':');
    return l && r ? 'center' : r ? 'right' : l ? 'left' : null;
  });
}

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n += 1;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

function stripIndent(line: string, n: number): string {
  let i = 0;
  let removed = 0;
  while (i < line.length && removed < n) {
    const ch = line[i];
    if (ch === ' ') removed += 1;
    else if (ch === '\t') removed += 4;
    else break;
    i += 1;
  }
  return line.slice(i);
}

const isBlank = (l: string | undefined): boolean => (l ?? '').trim() === '';

export function parseMarkdown(source: string): MdBlock[] {
  const lines = (source ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '').split('\n');
  return parseBlocks(lines);
}

function parseBlocks(lines: string[]): MdBlock[] {
  const out: MdBlock[] = [];
  let para: { lines: string[]; breaks: boolean[] } | null = null;

  const flushPara = (): void => {
    if (para && para.lines.length) out.push({ type: 'paragraph', lines: para.lines, breaks: para.breaks });
    para = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    const fence = FENCE.exec(line);
    if (fence) {
      flushPara();
      const marker = fence[2]!;
      const indent = fence[1]!.length;
      const body: string[] = [];
      i += 1;
      while (i < lines.length) {
        const l = lines[i] ?? '';
        const close = FENCE.exec(l);
        if (close && close[2]!.startsWith(marker[0]!) && close[2]!.length >= marker.length && !close[3]) break;
        body.push(stripIndent(l, indent));
        i += 1;
      }
      const lang = fence[3] ?? '';
      const text = body.join('\n');
      const spec = lang.trim().toLowerCase() === 'chart' ? parseChart(text) : null;
      out.push(spec ? { type: 'chart', spec, source: text } : { type: 'code', lang, text });
      continue;
    }

    if (isBlank(line)) {
      flushPara();
      continue;
    }

    const heading = H.exec(line);
    if (heading) {
      flushPara();
      out.push({ type: 'heading', level: heading[1]!.length as 1, text: heading[2] ?? '' });
      continue;
    }

    if (HR.test(line)) {
      flushPara();
      out.push({ type: 'hr' });
      continue;
    }

    /* A table only when the header is followed by its rule: prose with a pipe
       in it -- `ls -la | grep foo` -- is prose. */
    if (TABLE_ROW.test(line) && isTableRule(lines[i + 1] ?? '')) {
      flushPara();
      const head = splitTableRow(line);
      const align = alignOf(lines[i + 1] ?? '');
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? '')) {
        rows.push(splitTableRow(lines[i] ?? ''));
        i += 1;
      }
      i -= 1;
      out.push({ type: 'table', align, head, rows });
      continue;
    }

    if (QUOTE.test(line)) {
      flushPara();
      const body: string[] = [];
      while (i < lines.length) {
        const q = QUOTE.exec(lines[i] ?? '');
        if (q) body.push(q[1] ?? '');
        else if (!isBlank(lines[i]) && body.length && !isBlank(body[body.length - 1])) body.push(lines[i] ?? ''); // lazy continuation
        else break;
        i += 1;
      }
      i -= 1;
      out.push({ type: 'quote', blocks: parseBlocks(body) });
      continue;
    }

    const image = IMAGE_LINE.exec(line);
    if (image && !para) {
      out.push({ type: 'image', alt: image[1] ?? '', src: image[2] ?? '' });
      continue;
    }

    const item = LIST.exec(line);
    if (item) {
      flushPara();
      i = parseList(lines, i, out);
      continue;
    }

    // Paragraph text, with a hard break where the line asks for one.
    const hard = / {2,}$/.test(line) || /\\$/.test(line);
    const text = line.trim().replace(/\\$/, '');
    if (!para) para = { lines: [], breaks: [] };
    para.lines.push(text);
    para.breaks.push(hard);
  }
  flushPara();
  // A trailing hard break means nothing.
  for (const b of out) if (b.type === 'paragraph') b.breaks[b.breaks.length - 1] = false;
  return out;
}

/**
 * A list starting at `start`, with its items' continuation lines and nested
 * lists. Returns the index of the last line it consumed.
 *
 * An item's content is every following line indented at least as far as the
 * item's text begins, plus blank lines between them. A blank line followed by
 * another marker of the same kind keeps the list open -- models write spaced
 * lists, and closing on every blank line turned four findings into four lists
 * that all said "1."
 */
function parseList(lines: string[], start: number, out: MdBlock[]): number {
  const first = LIST.exec(lines[start] ?? '')!;
  const baseIndent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const list: Extract<MdBlock, { type: 'list' }> = {
    type: 'list',
    ordered,
    start: ordered ? Number.parseInt(first[2]!, 10) || 1 : 1,
    items: [],
  };

  let i = start;
  while (i < lines.length) {
    const m = LIST.exec(lines[i] ?? '');
    if (!m || m[1]!.length !== baseIndent || /\d/.test(m[2]!) !== ordered) break;
    const contentIndent = baseIndent + m[2]!.length + 1;
    let text = m[3] ?? '';
    let checked: boolean | null = null;
    const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
    if (task) {
      checked = task[1] !== ' ';
      text = task[2] ?? '';
    }
    const body: string[] = [text];
    i += 1;
    while (i < lines.length) {
      const l = lines[i] ?? '';
      if (isBlank(l)) {
        // Blank: part of this item only if something indented follows.
        let j = i;
        while (j < lines.length && isBlank(lines[j])) j += 1;
        if (j < lines.length && indentOf(lines[j]!) >= contentIndent) {
          for (let k = i; k < j; k += 1) body.push('');
          i = j;
          continue;
        }
        break;
      }
      const ind = indentOf(l);
      if (ind >= contentIndent) {
        body.push(stripIndent(l, contentIndent));
      } else if (ind > baseIndent && LIST.test(l)) {
        // A nested marker indented less than our text but more than our own.
        body.push(stripIndent(l, baseIndent + 2));
      } else if (!LIST.test(l) && !isBlank(body[body.length - 1]) && !H.test(l) && !FENCE.test(l) && !QUOTE.test(l) && !HR.test(l)) {
        body.push(l.trim()); // lazy continuation of the item's paragraph
      } else break;
      i += 1;
    }
    list.items.push({ blocks: parseBlocks(body), checked });

    // Carry on past blank lines only into another item of this list.
    let j = i;
    while (j < lines.length && isBlank(lines[j])) j += 1;
    const next = LIST.exec(lines[j] ?? '');
    if (next && next[1]!.length === baseIndent && /\d/.test(next[2]!) === ordered) i = j;
    else break;
  }
  out.push(list);
  return i - 1;
}

/* ------------------------------------------------------------------ */
/* Inline                                                              */
/* ------------------------------------------------------------------ */

/** One run of text with its formatting, for renderers that are not HTML. */
export interface MdSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
}

const SAFE_HREF = /^(https?:|mailto:|#|\/)/i;

/** Whether a link target may become a real link, in any output. */
export function safeHref(url: string): string | null {
  const t = url.trim();
  return SAFE_HREF.test(t) ? t : null;
}

/**
 * Inline Markdown into formatted runs: code spans first (their contents are
 * literal), then links, then bold, italic and strikethrough. The HTML
 * renderer keeps its own regex pass over escaped text for byte-for-byte
 * compatibility; this is for DOCX and anything else that needs runs.
 */
export function parseInline(raw: string): MdSpan[] {
  const spans: MdSpan[] = [];
  /* Group 10, last: a backslash-escaped punctuation character, kept literal. */
  const re = /(`+)([\s\S]*?[^`])\1(?!`)|!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|(?<![\w*\\])\*(?=\S)((?:\\[\s\S]|[^*\\])*?[^\s\\])\*(?!\*)|(?<![\w_\\])_(?=\S)((?:\\[\s\S]|[^_\\])*?[^\s\\])_(?![\w_])|\\([!-\/:-@[-`{-~])/g;
  let at = 0;
  let m: RegExpExecArray | null;
  const plain = (text: string, style: Omit<MdSpan, 'text'> = {}): void => {
    if (text) spans.push({ text, ...style });
  };
  while ((m = re.exec(raw))) {
    plain(raw.slice(at, m.index));
    if (m[2] !== undefined) spans.push({ text: m[2].replace(/^ (.*) $/, '$1'), code: true });
    else if (m[4] !== undefined) {
      const href = safeHref(m[4]);
      const label = m[3] || m[4];
      if (href) for (const s of parseInline(label)) spans.push({ ...s, href });
      else plain(`${label} (${m[4]})`);
    } else if (m[5] !== undefined || m[6] !== undefined) {
      for (const s of parseInline((m[5] ?? m[6])!)) spans.push({ ...s, bold: true });
    } else if (m[7] !== undefined) {
      for (const s of parseInline(m[7])) spans.push({ ...s, strike: true });
    } else if (m[8] !== undefined || m[9] !== undefined) {
      for (const s of parseInline((m[8] ?? m[9])!)) spans.push({ ...s, italic: true });
    } else if (m[10] !== undefined) {
      plain(m[10]);
    }
    at = m.index + m[0].length;
  }
  plain(raw.slice(at));
  return spans;
}

/** The first heading's text, for a document's title when none is given. */
export function firstHeading(blocks: MdBlock[]): string | null {
  for (const b of blocks) if (b.type === 'heading') return b.text;
  return null;
}

/** Plain text of inline Markdown: what a reader sees, without the marks. */
export function inlineText(raw: string): string {
  return parseInline(raw)
    .map((s) => s.text)
    .join('');
}
