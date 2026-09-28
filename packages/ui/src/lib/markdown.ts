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

import '../components/chart.css';
import { chartSvg, parseMarkdown, safeHref as safeTarget, type MdAlign, type MdBlock } from '@harness/core';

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
      case 'paragraph':
        out += `<p>${inline(paragraphText(b.lines, b.breaks))}</p>`;
        break;
      case 'hr':
        out += '<hr>';
        break;
      case 'code': {
        const safeLang = b.lang.replace(/[^a-zA-Z0-9_-]/g, '');
        const cls = safeLang ? ` class="lang-${safeLang}"` : '';
        const escaped = escapeHtml(b.text);
        const code = safeLang ? highlightCode(escaped, safeLang) : escaped;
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
      case 'quote':
        out +=
          b.blocks.length === 1 && b.blocks[0]!.type === 'paragraph'
            ? `<blockquote>${renderContent(b.blocks)}</blockquote>`
            : `<blockquote>${renderBlocks(b.blocks)}</blockquote>`;
        break;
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

/** Markdown -> HTML string. The caller may set the result as innerHTML. */
export function renderMarkdown(source: string): string {
  return renderBlocks(parseMarkdown((source ?? '').replace(/\u0001/g, '')));
}
