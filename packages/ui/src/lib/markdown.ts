/**
 * A deliberately small Markdown renderer.
 *
 * This exists instead of a dependency for one reason: the input is model
 * output, and model output is untrusted. The whole source is HTML-escaped
 * *before* a single tag is emitted, so no branch below can ever produce markup
 * the model authored. Everything after escaping operates on text that provably
 * contains no `<`, `>` or `&` of its own.
 *
 * Supported, and nothing else: paragraphs, headings, bold, italic, inline code,
 * fenced code blocks, unordered and ordered lists, links.
 */

const SAFE_SCHEME = /^(https?:|mailto:|#|\/)/i;

/** Placeholder wrapper for extracted code spans. Cannot survive escapeHtml. */
const MARK = String.fromCharCode(0);

export function escapeHtml(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Anything we would not put in an href gets rendered as plain text instead. */
function safeHref(escapedUrl: string): string | null {
  const trimmed = escapedUrl.trim();
  if (!SAFE_SCHEME.test(trimmed)) return null;
  return trimmed;
}

/**
 * Inline rules, applied to already-escaped text.
 *
 * Code spans are extracted first and re-inserted last so that emphasis and link
 * syntax inside `like this` stays literal.
 */
export function renderInline(escaped: string): string {
  const spans: string[] = [];
  let out = escaped.replace(/`([^`]+)`/g, (_m, code: string) => {
    spans.push(`<code>${code}</code>`);
    return `${MARK}${spans.length - 1}${MARK}`;
  });

  out = out.replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, text: string, url: string) => {
    const href = safeHref(url);
    if (!href) return `${text} (${url})`;
    return `<a href="${href}" target="_blank" rel="noreferrer noopener">${text || href}</a>`;
  });

  out = out.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[\s(])\*(?=\S)([^*]*?\S)\*/g, '$1<em>$2</em>');
  out = out.replace(/(^|[\s(])_(?=\S)([^_]*?\S)_/g, '$1<em>$2</em>');

  const re = new RegExp(`${MARK}(\\d+)${MARK}`, 'g');
  return out.replace(re, (_m, i: string) => spans[Number(i)] ?? '');
}

interface ListState {
  ordered: boolean;
  items: string[];
  /**
   * The number the first item carried, so a list that starts at 3 renders as
   * 3. Without it every `<ol>` restarts at 1, which is how a list split across
   * a page break silently renumbers itself.
   */
  start: number;
}

const H = /^(#{1,6})\s+(.*)$/;
const UL = /^\s*[-*+]\s+(.*)$/;
const OL = /^\s*(\d+)[.)]\s+(.*)$/;
const FENCE = /^\s*```(\S*)\s*$/;

/**
 * Does the list carry on after this run of blank lines?
 *
 * Looks past any number of blank lines for the next line with content, and
 * answers whether it is a marker of the same kind. Same kind matters: a
 * bulleted list under a numbered one is a new list, not a continuation, and
 * merging them would renumber somebody's content.
 */
function continuesList(lines: string[], from: number, ordered: boolean): boolean {
  for (let i = from; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim() === '') continue;
    return ordered ? OL.test(line) : UL.test(line);
  }
  return false;
}

/** Markdown -> HTML string. The caller may set the result as innerHTML. */
export function renderMarkdown(source: string): string {
  const lines = escapeHtml(source ?? '').split('\n');
  const out: string[] = [];
  let para: string[] = [];
  let list: ListState | null = null;

  const flushPara = (): void => {
    if (para.length === 0) return;
    out.push(`<p>${renderInline(para.join(' '))}</p>`);
    para = [];
  };
  const flushList = (): void => {
    if (!list) return;
    const tag = list.ordered ? 'ol' : 'ul';
    const attr = list.ordered && list.start !== 1 ? ` start="${list.start}"` : '';
    out.push(
      `<${tag}${attr}>${list.items.map((i) => `<li>${renderInline(i)}</li>`).join('')}</${tag}>`,
    );
    list = null;
  };
  const flushAll = (): void => {
    flushPara();
    flushList();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    const fence = FENCE.exec(line);
    if (fence) {
      flushAll();
      const lang = fence[1] ?? '';
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '');
        i += 1;
      }
      const cls = lang ? ` class="lang-${lang.replace(/[^a-zA-Z0-9_-]/g, '')}"` : '';
      out.push(`<pre${cls}><code>${body.join('\n')}</code></pre>`);
      continue;
    }

    if (line.trim() === '') {
      /*
       * A BLANK LINE DOES NOT NECESSARILY END A LIST.
       *
       * This used to call `flushAll()`, and models write spaced lists — a
       * blank line between every item. So a four-item numbered list closed and
       * reopened four times, producing four separate <ol> elements of one item
       * each, and every one of them rendered "1.".
       *
       * That is what a bot's answer looked like in the transcript: four
       * findings, all numbered 1. It reads as the model being unable to count.
       *
       * Markdown calls this a loose list and keeps it open. The test is what
       * comes NEXT: if the following non-blank line continues the same kind of
       * list, the blank line was spacing; otherwise it was a separator and the
       * list really is over.
       */
      flushPara();
      if (list && !continuesList(lines, i + 1, list.ordered)) flushList();
      continue;
    }

    const heading = H.exec(line);
    if (heading) {
      flushAll();
      const level = (heading[1] ?? '#').length;
      out.push(`<h${level}>${renderInline(heading[2] ?? '')}</h${level}>`);
      continue;
    }

    const ul = UL.exec(line);
    if (ul) {
      flushPara();
      if (list && list.ordered) flushList();
      if (!list) list = { ordered: false, items: [], start: 1 };
      list.items.push(ul[1] ?? '');
      continue;
    }

    const ol = OL.exec(line);
    if (ol) {
      flushPara();
      if (list && !list.ordered) flushList();
      if (!list) list = { ordered: true, items: [], start: Number(ol[1] ?? 1) || 1 };
      list.items.push(ol[2] ?? '');
      continue;
    }

    flushList();
    para.push(line.trim());
  }

  flushAll();
  return out.join('');
}
