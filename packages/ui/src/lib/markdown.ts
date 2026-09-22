/**
 * A deliberately small Markdown renderer.
 *
 * This exists instead of a dependency for one reason: the input is model
 * output, and model output is untrusted. The whole source is HTML-escaped
 * *before* a single tag is emitted, so no branch below can ever produce markup
 * the model authored. Everything after escaping operates on text that provably
 * contains no `<`, `>` or `&` of its own.
 *
 * Supported, and nothing else: paragraphs, headings, bold, italic, strikethrough,
 * inline code, fenced code blocks (with a language label, a copy button and
 * light syntax colouring), block quotes, thematic breaks, tables, unordered and
 * ordered lists, links.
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
  out = out.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  out = out.replace(/(^|[\s(])\*(?=\S)([^*]*?\S)\*/g, '$1<em>$2</em>');
  out = out.replace(/(^|[\s(])_(?=\S)([^_]*?\S)_/g, '$1<em>$2</em>');

  const re = new RegExp(`${MARK}(\\d+)${MARK}`, 'g');
  return out.replace(re, (_m, i: string) => spans[Number(i)] ?? '');
}

/**
 * A copy-paste alias table, not a compiler's. `js`, `jsx`, `mjs` and
 * `javascript` are one language as far as a reader's eyes are concerned, and a
 * fence tagged any of them should light up the same way.
 */
const LANG_ALIAS: Record<string, string> = {
  javascript: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  typescript: 'ts',
  tsx: 'ts',
  python: 'py',
  py3: 'py',
  shell: 'sh',
  bash: 'sh',
  zsh: 'sh',
  console: 'sh',
  yml: 'yaml',
  golang: 'go',
};

const KEYWORDS: Record<string, string[]> = {
  js: [
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
    'case', 'break', 'continue', 'class', 'extends', 'new', 'this', 'super', 'import', 'export',
    'default', 'from', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof',
    'in', 'of', 'null', 'undefined', 'true', 'false', 'void', 'yield', 'delete', 'static', 'get', 'set',
  ],
  ts: [
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case',
    'break', 'continue', 'class', 'extends', 'implements', 'new', 'this', 'super', 'import', 'export',
    'default', 'from', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof',
    'in', 'of', 'null', 'undefined', 'true', 'false', 'void', 'yield', 'delete', 'static', 'get', 'set',
    'interface', 'type', 'enum', 'namespace', 'public', 'private', 'protected', 'readonly', 'abstract',
    'as', 'is', 'keyof', 'infer', 'satisfies', 'declare',
  ],
  py: [
    'def', 'return', 'import', 'from', 'class', 'if', 'elif', 'else', 'for', 'while', 'try', 'except',
    'finally', 'with', 'as', 'pass', 'break', 'continue', 'raise', 'None', 'True', 'False', 'lambda',
    'yield', 'async', 'await', 'self', 'not', 'and', 'or', 'in', 'is', 'global', 'nonlocal', 'assert', 'del',
  ],
  sh: [
    'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'case', 'esac', 'function',
    'return', 'export', 'local', 'echo', 'exit', 'set', 'unset', 'shift', 'break', 'continue',
  ],
  go: [
    'func', 'return', 'package', 'import', 'var', 'const', 'type', 'struct', 'interface', 'if', 'else',
    'for', 'range', 'switch', 'case', 'default', 'break', 'continue', 'go', 'chan', 'defer', 'map', 'nil',
    'true', 'false', 'select',
  ],
  rust: [
    'fn', 'let', 'mut', 'return', 'if', 'else', 'match', 'for', 'while', 'loop', 'struct', 'enum', 'impl',
    'trait', 'pub', 'use', 'mod', 'self', 'Self', 'true', 'false', 'None', 'Some', 'Ok', 'Err', 'async', 'await',
  ],
};

/** One matched token, so overlapping regex passes can be merged by position. */
interface Token {
  start: number;
  end: number;
  cls: string;
}

/**
 * Colours a fenced block's already-escaped text without ever unescaping it.
 *
 * The block was HTML-escaped before this function sees it, so a source string
 * literal like `"<b>"` arrives as `&quot;&lt;b&gt;&quot;`. Every pattern below
 * is written against that escaped alphabet on purpose -- matching a literal
 * `"` would silently match nothing, which is the safe failure mode, not a
 * missed one that reintroduces a raw angle bracket.
 */
function highlightCode(escaped: string, lang: string): string {
  const key = LANG_ALIAS[lang] ?? lang;
  const tokens: Token[] = [];
  const push = (re: RegExp, cls: string): void => {
    let m: RegExpExecArray | null;
    re.lastIndex = 0;
    while ((m = re.exec(escaped))) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      tokens.push({ start: m.index, end: m.index + m[0].length, cls });
    }
  };

  // Comments first: nothing inside one should later be read as a string or a keyword.
  if (key === 'py' || key === 'sh' || key === 'yaml') push(/#[^\n]*/g, 'tok-comment');
  if (key === 'js' || key === 'ts' || key === 'go' || key === 'rust' || key === 'json') {
    push(/\/\/[^\n]*/g, 'tok-comment');
    push(/\/\*[\s\S]*?\*\//g, 'tok-comment');
  }

  // Strings: the escaped forms of `"..."` and `'...'`, plus a literal backtick
  // template (escapeHtml never touches a backtick).
  push(/&quot;.*?&quot;/g, 'tok-string');
  push(/&#39;.*?&#39;/g, 'tok-string');
  push(/`[^`]*`/g, 'tok-string');

  push(/\b\d+(?:\.\d+)?\b/g, 'tok-number');

  const words = KEYWORDS[key];
  if (words) push(new RegExp(`\\b(?:${words.join('|')})\\b`, 'g'), 'tok-keyword');

  if (tokens.length === 0) return escaped;

  // Earliest match wins a span of text; a later one starting inside it (a
  // keyword the comment regex already claimed) is dropped rather than nested.
  tokens.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Token[] = [];
  let cursor = 0;
  for (const t of tokens) {
    if (t.start < cursor) continue;
    kept.push(t);
    cursor = t.end;
  }

  let out = '';
  let at = 0;
  for (const t of kept) {
    out += escaped.slice(at, t.start);
    out += `<span class="${t.cls}">${escaped.slice(t.start, t.end)}</span>`;
    at = t.end;
  }
  out += escaped.slice(at);
  return out;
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
const QUOTE = /^\s*&gt;\s?(.*)$/;
const HR = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const TABLE_RULE = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/;

/** Splits `| a | b |` into `['a', 'b']`, trimming each cell. */
function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').map((c) => c.trim());
}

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
      const safeLang = lang.replace(/[^a-zA-Z0-9_-]/g, '');
      const cls = safeLang ? ` class="lang-${safeLang}"` : '';
      const raw = body.join('\n');
      const code = safeLang ? highlightCode(raw, safeLang) : raw;
      /*
       * The bar names the language and offers one button: copy. Nothing else
       * belongs on a code block in a chat transcript -- not line numbers a
       * reader did not ask for, not a run button that would make "paste this
       * into your terminal" ambiguous with "this thread can execute code."
       * `data-copy` is read by one delegated listener in Thread.tsx, which
       * takes the text straight from the sibling `<code>`'s `textContent`
       * rather than a value stashed on the button -- so the button never
       * carries a second, escapable copy of the model's output.
       */
      out.push(
        `<div class="code-block"><div class="code-block__bar">` +
          `<span class="code-block__lang">${safeLang || 'text'}</span>` +
          `<button type="button" class="code-block__copy" data-copy>Copy</button>` +
          `</div><pre${cls}><code>${code}</code></pre></div>`,
      );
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

    if (HR.test(line)) {
      flushAll();
      out.push('<hr>');
      continue;
    }

    /*
     * A table needs its header row AND the very next line to be the `| --- |`
     * rule, or it is not a table -- it is prose that happens to contain a pipe,
     * which a bot's shell output does constantly (`ls -la | grep foo`). Only
     * committing once both lines are seen is what keeps that from becoming a
     * one-column table nobody asked for.
     */
    const headerRow = TABLE_ROW.exec(line);
    if (headerRow && TABLE_RULE.test(lines[i + 1] ?? '')) {
      flushAll();
      const headCells = splitRow(line);
      out.push('<table><thead><tr>');
      for (const cell of headCells) out.push(`<th>${renderInline(cell)}</th>`);
      out.push('</tr></thead><tbody>');
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? '')) {
        const cells = splitRow(lines[i] ?? '');
        out.push('<tr>');
        for (const cell of cells) out.push(`<td>${renderInline(cell)}</td>`);
        out.push('</tr>');
        i += 1;
      }
      out.push('</tbody></table>');
      i -= 1;
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      flushList();
      const body: string[] = [quote[1] ?? ''];
      let j = i + 1;
      while (j < lines.length) {
        const next = QUOTE.exec(lines[j] ?? '');
        if (!next) break;
        body.push(next[1] ?? '');
        j += 1;
      }
      flushPara();
      out.push(`<blockquote>${renderInline(body.join(' ').trim())}</blockquote>`);
      i = j - 1;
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
