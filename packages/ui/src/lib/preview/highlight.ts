import { useEffect, useSyncExternalStore } from 'react';

/**
 * Syntax highlighting, loaded when it is first needed.
 *
 * highlight.js and its grammars are a chunk of their own
 * (`highlightLanguages.ts`). The Markdown renderer asks for a highlight
 * synchronously; until the chunk is in, the answer is `null` and the caller
 * falls back to its small keyword colouring, and the first request starts the
 * load. When it lands, `useHighlighterVersion()` ticks and anything that
 * rendered code re-renders with the full grammar. In practice that is one
 * frame on the first code block of a session.
 *
 * SAFETY. highlight.js escapes every character of the source it emits and
 * wraps tokens in `<span class="hljs-…">`. That is its documented contract,
 * and this file does not take it on trust: `isSafeHighlight` checks that the
 * output contains no tag other than those spans, and anything else is thrown
 * away in favour of the caller's escape-first fallback. The colours are CSS
 * classes; the values live in tokens.css.
 */

type Hljs = (typeof import('./highlightLanguages.js'))['default'];

let hl: Hljs | null = null;
let registered: string[] = [];
let loading: Promise<Hljs> | null = null;
let version = 0;
const listeners = new Set<() => void>();

export function loadHighlighter(): Promise<Hljs> {
  if (hl) return Promise.resolve(hl);
  loading ??= import('./highlightLanguages.js').then((m) => {
    hl = m.default;
    registered = m.REGISTERED;
    version += 1;
    for (const l of listeners) l();
    return m.default;
  });
  return loading;
}

/** The grammars the app ships (after load). */
export function registeredLanguages(): string[] {
  return registered.slice();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Changes once, when the highlighter arrives. Put it in a memo's deps.
 * `want` starts the load -- pass whether the content has any code in it, so
 * a thread with none never fetches the chunk.
 */
export function useHighlighterVersion(want = true): number {
  useEffect(() => {
    if (want) void loadHighlighter();
  }, [want]);
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}

const SPAN_OPEN = /<span class="hljs-[a-z0-9_ -]+">/g;

/** True when `html` is escaped text plus highlight.js's own spans, nothing else. */
export function isSafeHighlight(html: string): boolean {
  const bare = html.replace(SPAN_OPEN, '').replace(/<\/span>/g, '');
  if (/[<>]/.test(bare)) return false;
  // Every ampersand starts an entity; a bare one would mean unescaped input.
  return !/&(?!(?:amp|lt|gt|quot|#x27|#39|#x2F);)/.test(bare);
}

/** Is `lang` one the loaded highlighter knows (by name or alias)? */
export function knowsLanguage(lang: string): boolean {
  return Boolean(hl?.getLanguage(lang));
}

/**
 * Highlighted HTML for `code`, or null when the highlighter is not loaded yet
 * or does not know `lang`. Pure: asking does not start the load (the hook
 * above does), so a render is the same every time it runs.
 */
export function highlightToHtml(code: string, lang: string): string | null {
  if (!hl) return null;
  const name = lang.trim().toLowerCase();
  if (!name || !hl.getLanguage(name)) return null;
  try {
    const out = hl.highlight(code, { language: name, ignoreIllegals: true }).value;
    return isSafeHighlight(out) ? out : null;
  } catch {
    return null;
  }
}

/** What to call a language on screen. */
const LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  bash: 'Shell',
  shell: 'Shell',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  kotlin: 'Kotlin',
  swift: 'Swift',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  php: 'PHP',
  ruby: 'Ruby',
  sql: 'SQL',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  xml: 'XML',
  json: 'JSON',
  yaml: 'YAML',
  ini: 'Config',
  markdown: 'Markdown',
  diff: 'Diff',
  dockerfile: 'Dockerfile',
  makefile: 'Makefile',
  lua: 'Lua',
  r: 'R',
  dart: 'Dart',
  scala: 'Scala',
  perl: 'Perl',
  elixir: 'Elixir',
  haskell: 'Haskell',
  powershell: 'PowerShell',
  graphql: 'GraphQL',
  protobuf: 'Protocol Buffers',
  objectivec: 'Objective-C',
  plaintext: 'Text',
};

export function languageLabel(lang: string): string {
  return LABELS[lang] ?? lang;
}
