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
 * syntax colouring), block quotes and callouts, thematic breaks, tables,
 * unordered and ordered lists, links, footnotes, charts, maths and Mermaid
 * diagrams, and pictures that are files in this thread.
 *
 * MATHS, DIAGRAMS AND PICTURES ARE PLACEHOLDERS HERE. KaTeX and Mermaid are
 * large and load on demand, and a picture's bytes come from the daemon, so this
 * function stays synchronous and emits inert elements whose *text content*
 * is the escaped source -- `<span class="md-math">a &lt; b</span>`. After the
 * HTML is on the page, `enhance.ts` reads each one's `textContent` (which the
 * browser has decoded back to the source) and draws it. Nothing is ever read
 * back out of an attribute a model wrote, and a window that never loads the
 * chunks still shows the source, escaped, which is the right fallback.
 */

import '../components/chart.css';
import { chartSvg, parseMarkdown, safeHref as safeTarget, type MdAlign, type MdBlock } from '@harness/core';
import { highlightToHtml } from './preview/highlight.js';

/** A file in this thread that a Markdown picture points at. */
export interface ImageRef {
  sha256: string;
  mediaType: string;
}

export interface RenderOptions {
  /**
   * Resolve a picture's address to a file in this thread -- by name, or by
   * `attachment:<sha256>`. Anything it does not resolve stays a link.
   */
  resolveImage?: (src: string) => ImageRef | null;
}

/* Per-render state: footnote numbers and the image resolver. A render is
   synchronous, so a module-level slot set and cleared around it is safe. */
let footnotes: Map<string, number> | null = null;
let resolveImage: RenderOptions['resolveImage'] | null = null;

const SHA = /^(?:attachment:|\/attachments\/)?([0-9a-f]{64})$/;

function imageTag(src: string, escapedAlt: string): string | null {
  const direct = SHA.exec(src.trim());
  const ref = resolveImage?.(src.trim()) ?? (direct ? { sha256: direct[1]!, mediaType: '' } : null);
  if (!ref || !/^[0-9a-f]{64}$/.test(ref.sha256)) return null;
  const type = ref.mediaType.replace(/[^a-z0-9.+/-]/gi, '');
  return `<img class="md-img" data-att="${ref.sha256}" data-type="${type}" alt="${escapedAlt}">`;
}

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
  const hold = (html: string): string => {
    spans.push(html);
    return `${MARK}${spans.length - 1}${MARK}`;
  };
  let out = escaped.replace(/`([^`]+)`/g, (_m, code: string) => hold(`<code>${code}</code>`));

  /*
   * A backslash before punctuation means that character, literally -- the
   * CommonMark rule, which this renderer did not have. Without it nothing
   * could put `snake_case` or a `*` inside emphasis: an engine error naming
   * `browser_back` rendered as "browser-browser<em>back…" with its last
   * underscore left hanging. Held, so no later rule sees the character.
   * The text is already escaped, so `\<` arrives as `\&lt;`.
   */
  out = out.replace(/\\(&(?:lt|gt|amp|quot|#39);|[!-\/:-@[-`{-~])/g, (_m, ch: string) => hold(ch));

  /*
   * Inline maths, `$x^2$`, by Pandoc's rule so prices survive: the opening `$`
   * is followed by a non-space, the closing one preceded by a non-space and
   * not followed by a digit. "$5 and $10" is two prices, not an equation.
   * Held like a code span so emphasis rules never see its underscores.
   */
  out = out.replace(/(^|[^\\$])\$(?=\S)([^$\n]*?\S)\$(?!\d)/g, (_m, pre: string, tex: string) =>
    `${pre}${hold(`<span class="md-math">${tex}</span>`)}`,
  );

  /* A picture inside a sentence: drawn when it is a file in this thread. */
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt: string, url: string) => {
    const tag = imageTag(decodeEscaped(url), alt);
    return tag ? hold(tag) : m.slice(1);
  });

  /* Footnote references, numbered by their definitions. */
  if (footnotes?.size) {
    out = out.replace(/\[\^([^\]\s]+)\]/g, (m, id: string) => {
      const n = footnotes?.get(id);
      return n ? hold(`<sup class="fn-ref">${n}</sup>`) : m;
    });
  }

  out = out.replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, text: string, url: string) => {
    const href = safeHref(url);
    if (!href) return `${text} (${url})`;
    return `<a href="${href}" target="_blank" rel="noreferrer noopener">${text || href}</a>`;
  });

  out = autolink(out, hold);

  out = out.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>');
  out = out.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  out = out.replace(/(^|[\s(])\*(?=\S)([^*]*?\S)\*/g, '$1<em>$2</em>');
  out = out.replace(/(^|[\s(])_(?=\S)([^_]*?\S)_/g, '$1<em>$2</em>');

  const re = new RegExp(`${MARK}(\\d+)${MARK}`, 'g');
  return out.replace(re, (_m, i: string) => spans[Number(i)] ?? '');
}

/* An address in already-escaped text: no whitespace, and none of the entities escaping produced for quotes and angle brackets. */
const BARE_URL = /(^|[\s(])(https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<\u0000])+)/gi;
const ANGLE_URL = /&lt;(https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<\u0000])+)&gt;/gi;

/**
 * A web address written bare, or in <angle brackets>, is a link -- the way a
 * bot most often hands one over ("Your image is ready: https://cdn…/x.png").
 * Before this it was inert text the person had to select and copy. Only
 * outside links already made, and held so emphasis rules cannot rewrite the
 * underscores in an address. The trailing punctuation of a sentence stays
 * out of the link.
 */
function autolink(html: string, hold: (html: string) => string): string {
  const anchor = (url: string): string => `<a href="${url}" target="_blank" rel="noreferrer noopener">${url}</a>`;
  return html
    .split(/(<a\b[^>]*>[\s\S]*?<\/a>)/)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return part
        .replace(ANGLE_URL, (_m, url: string) => hold(anchor(url)))
        .replace(BARE_URL, (_m, pre: string, raw: string) => {
          let url = raw;
          let tail = '';
          for (;;) {
            const m = /([.,;:!?*_~]|\))$/.exec(url);
            if (!m) break;
            /* A closing parenthesis that closes one inside the address stays: Wikipedia's links have them. */
            if (m[1] === ')' && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break;
            tail = m[1] + tail;
            url = url.slice(0, -1);
          }
          return `${pre}${hold(anchor(url))}${tail}`;
        });
    })
    .join('');
}

/** The escaped form of a URL back to what was written, for matching only. */
function decodeEscaped(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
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

/*
 * THE BLOCKS COME FROM CORE.
 *
 * This file used to decide structure and markup in one pass over escaped
 * lines. The structure is `parseMarkdown` in core now -- shared with the Word
 * export, so a document looks the same on screen and in the file -- and this
 * renders it. The escape-first rule holds at the leaves: every piece of
 * source text goes through `escapeHtml` before `renderInline` sees it, and no
 * branch below emits a tag containing anything that was not escaped first.
 */

/** A hard line break, marked before escaping and swapped for <br> after. */
const BREAK = String.fromCharCode(1);

function inline(text: string): string {
  return renderInline(escapeHtml(text)).split(BREAK).join('<br>');
}

function paragraphText(lines: string[], breaks: boolean[]): string {
  return lines.map((l, i) => l + (i < lines.length - 1 ? (breaks[i] ? BREAK : ' ') : '')).join('');
}

const ALIGN_CLASS: Record<string, string> = { left: 'al-left', center: 'al-center', right: 'al-right' };

function cellTag(tag: 'th' | 'td', text: string, align: MdAlign): string {
  const cls = align ? ` class="${ALIGN_CLASS[align]}"` : '';
  return `<${tag}${cls}>${inline(text)}</${tag}>`;
}

/** A block's content where one paragraph renders bare, as in a tight list or a one-line quote. */
function renderContent(blocks: MdBlock[]): string {
  const [first, ...rest] = blocks;
  if (first?.type === 'paragraph') {
    return inline(paragraphText(first.lines, first.breaks)) + renderBlocks(rest);
  }
  return renderBlocks(blocks);
}

function renderBlocks(blocks: MdBlock[]): string {
  let out = '';
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        out += `<h${b.level}>${inline(b.text)}</h${b.level}>`;
        break;
      case 'paragraph': {
        const joined = b.lines.join('\n').trim();
        if (/^\$\$[\s\S]+\$\$$/.test(joined) && joined.length > 4) {
          out += `<div class="md-math md-math--display">${escapeHtml(joined.slice(2, -2).trim())}</div>`;
          break;
        }
        if (footnotes?.size && FOOTNOTE_DEF.test(b.lines[0] ?? '')) break;
        out += `<p>${inline(paragraphText(b.lines, b.breaks))}</p>`;
        break;
      }
      case 'hr':
        out += '<hr>';
        break;
      case 'code': {
        const safeLang = b.lang.trim().split(/\s+/)[0]!.replace(/[^a-zA-Z0-9_+#-]/g, '').replace(/[+#]/g, (c) => (c === '+' ? 'p' : 's'));
        const key = safeLang.toLowerCase();
        if (key === 'mermaid') {
          /* Drawn by enhance.ts; until then (or without it) the source shows. */
          out +=
            `<div class="md-diagram"><div class="code-block"><div class="code-block__bar">` +
            `<span class="code-block__lang">mermaid</span>` +
            `<button type="button" class="code-block__copy" data-copy>Copy</button>` +
            `</div><pre class="md-mermaid"><code>${escapeHtml(b.text)}</code></pre></div></div>`;
          break;
        }
        if (key === 'math') {
          out += `<div class="md-math md-math--display">${escapeHtml(b.text)}</div>`;
          break;
        }
        const cls = safeLang ? ` class="lang-${safeLang}"` : '';
        const escaped = escapeHtml(b.text);
        /* The full grammar once it has loaded; the small keyword pass until then. */
        const code = (safeLang ? highlightToHtml(b.text, LANG_FULL[key] ?? key) : null) ?? (safeLang ? highlightCode(escaped, safeLang) : escaped);
        /*
         * The bar names the language and offers one button: copy. `data-copy`
         * is read by one delegated listener in Thread.tsx, which takes the
         * text from the sibling `<code>`'s `textContent` -- so the button
         * never carries a second, escapable copy of the model's output.
         */
        out +=
          `<div class="code-block"><div class="code-block__bar">` +
          `<span class="code-block__lang">${safeLang || 'text'}</span>` +
          `<button type="button" class="code-block__copy" data-copy>Copy</button>` +
          `</div><pre${cls}><code>${code}</code></pre></div>`;
        break;
      }
      case 'quote': {
        const callout = calloutOf(b.blocks);
        if (callout) {
          out +=
            `<div class="callout callout--${callout.kind}" role="note">` +
            `<p class="callout__title">${inline(callout.title)}</p>${renderBlocks(callout.rest)}</div>`;
          break;
        }
        out +=
          b.blocks.length === 1 && b.blocks[0]!.type === 'paragraph'
            ? `<blockquote>${renderContent(b.blocks)}</blockquote>`
            : `<blockquote>${renderBlocks(b.blocks)}</blockquote>`;
        break;
      }
      case 'table': {
        const width = Math.max(b.head.length, ...b.rows.map((r) => r.length));
        out += '<table><thead><tr>';
        for (let c = 0; c < width; c += 1) out += cellTag('th', b.head[c] ?? '', b.align[c] ?? null);
        out += '</tr></thead><tbody>';
        for (const row of b.rows) {
          out += '<tr>';
          for (let c = 0; c < width; c += 1) out += cellTag('td', row[c] ?? '', b.align[c] ?? null);
          out += '</tr>';
        }
        out += '</tbody></table>';
        break;
      }
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        const attr = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
        const task = b.items.some((i) => i.checked !== null);
        out += `<${tag}${attr}${task ? ' class="tasks"' : ''}>`;
        for (const item of b.items) {
          if (item.checked === null) {
            out += `<li>${renderContent(item.blocks)}</li>`;
          } else {
            out +=
              `<li class="task${item.checked ? ' is-done' : ''}">` +
              `<span class="task__box" aria-hidden="true"></span>` +
              `<span class="task__text">${renderContent(item.blocks)}</span></li>`;
          }
        }
        out += `</${tag}>`;
        break;
      }
      case 'chart':
        // Built as a string in core with every text node escaped; the same
        // SVG prints into the PDF.
        out += chartSvg(b.spec);
        break;
      case 'image': {
        /*
         * A link, not an <img>. The app's CSP loads images only from itself,
         * so a remote picture would render as a broken icon -- and a model
         * that can make the window fetch a URL can make it report on the
         * reader. The alt text and the address are both kept.
         */
        const tag = imageTag(b.src, escapeHtml(b.alt));
        if (tag) {
          out += b.alt
            ? `<figure class="md-figure">${tag}<figcaption>${inline(b.alt)}</figcaption></figure>`
            : `<figure class="md-figure">${tag}</figure>`;
          break;
        }
        const href = safeTarget(b.src);
        const label = inline(b.alt || 'Image');
        out += href
          ? `<p class="md-image"><a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">${label}</a></p>`
          : `<p class="md-image">${label}</p>`;
        break;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* callouts and footnotes                                              */
/* ------------------------------------------------------------------ */

const CALLOUT = /^\[!(note|tip|important|warning|caution)\][ \t]*(.*)$/i;
const CALLOUT_TITLE: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

/** `> [!NOTE]` -- GitHub's callout syntax -- or null for an ordinary quote. */
function calloutOf(blocks: MdBlock[]): { kind: string; title: string; rest: MdBlock[] } | null {
  const [head, ...tail] = blocks;
  if (head?.type !== 'paragraph') return null;
  const m = CALLOUT.exec(head.lines[0] ?? '');
  if (!m) return null;
  const kind = m[1]!.toLowerCase();
  const lines = head.lines.slice(1);
  const rest: MdBlock[] = lines.length
    ? [{ type: 'paragraph', lines, breaks: head.breaks.slice(1) }, ...tail]
    : tail;
  return { kind, title: m[2]?.trim() || CALLOUT_TITLE[kind]!, rest };
}

const FOOTNOTE_DEF = /^\[\^([^\]\s]+)\]:\s*/;

/** Top-level `[^id]: text` paragraphs, in order. */
function footnoteDefs(blocks: MdBlock[]): Array<{ id: string; text: string }> {
  const out: Array<{ id: string; text: string }> = [];
  for (const b of blocks) {
    if (b.type !== 'paragraph') continue;
    const m = FOOTNOTE_DEF.exec(b.lines[0] ?? '');
    if (!m) continue;
    out.push({ id: m[1]!, text: [b.lines[0]!.slice(m[0].length), ...b.lines.slice(1)].join(' ') });
  }
  return out;
}

/** Fence tags to the grammar name the highlighter registers them under. */
const LANG_FULL: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  sh: 'bash',
  zsh: 'bash',
  console: 'bash',
  rs: 'rust',
  golang: 'go',
  yml: 'yaml',
  cpp: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  kt: 'kotlin',
  ps: 'powershell',
  ps1: 'powershell',
  docker: 'dockerfile',
  hs: 'haskell',
  ex: 'elixir',
};

/** Markdown -> HTML string. The caller may set the result as innerHTML. */
export function renderMarkdown(source: string, options: RenderOptions = {}): string {
  const blocks = parseMarkdown((source ?? '').replace(/\u0001/g, ''));
  const defs = footnoteDefs(blocks);
  footnotes = new Map(defs.map((d, i) => [d.id, i + 1]));
  resolveImage = options.resolveImage ?? null;
  try {
    let html = renderBlocks(blocks);
    if (defs.length) {
      html +=
        '<section class="footnotes"><ol>' +
        defs.map((d) => `<li>${inline(d.text)}</li>`).join('') +
        '</ol></section>';
    }
    return html;
  } finally {
    footnotes = null;
    resolveImage = null;
  }
}
