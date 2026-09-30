import { describe, expect, it } from 'vitest';
import { CODE_EXTENSIONS, FORMATS } from './formats.js';
import { highlightToHtml, isSafeHighlight, knowsLanguage, loadHighlighter, registeredLanguages } from './highlight.js';
import { renderMarkdown } from '../markdown.js';

/* The languages the app ships, by name. Changing this list is a product decision. */
const SHIPPED = [
  'bash', 'c', 'cpp', 'csharp', 'css', 'dart', 'diff', 'dockerfile', 'elixir', 'go', 'graphql', 'haskell',
  'ini', 'java', 'javascript', 'json', 'kotlin', 'less', 'lua', 'makefile', 'markdown', 'objectivec', 'perl',
  'php', 'plaintext', 'powershell', 'protobuf', 'python', 'r', 'ruby', 'rust', 'scala', 'scss', 'shell', 'sql',
  'swift', 'typescript', 'xml', 'yaml',
];

describe('syntax highlighting', () => {
  it('ships more than twenty languages, bundled', async () => {
    await loadHighlighter();
    const langs = registeredLanguages();
    expect(langs.sort()).toEqual([...SHIPPED].sort());
    expect(langs.filter((l) => l !== 'plaintext').length).toBeGreaterThanOrEqual(20);
  });

  it('knows every language a file extension or a format row points at', async () => {
    await loadHighlighter();
    for (const lang of new Set([...Object.values(CODE_EXTENSIONS), ...FORMATS.flatMap((f) => (f.language ? [f.language] : []))])) {
      expect(knowsLanguage(lang), lang).toBe(true);
    }
    for (const alias of ['ts', 'js', 'py', 'sh', 'yml', 'toml', 'html', 'rs', 'golang', 'jsonl']) {
      expect(knowsLanguage(alias), alias).toBe(true);
    }
  });

  it('escapes the source and emits nothing but its own spans', async () => {
    await loadHighlighter();
    const out = highlightToHtml('const s = "<img src=x onerror=alert(1)>"; // </span><script>', 'typescript')!;
    expect(out).toContain('hljs-keyword');
    expect(out).not.toMatch(/<img|<script|<\/span><script/);
    expect(out).toContain('&lt;img');
    expect(isSafeHighlight(out)).toBe(true);
  });

  it('refuses output that carries any other markup', () => {
    expect(isSafeHighlight('<span class="hljs-string">ok</span>')).toBe(true);
    expect(isSafeHighlight('<span class="hljs-string" onclick="x">ok</span>')).toBe(false);
    expect(isSafeHighlight('<b>bold</b>')).toBe(false);
    expect(isSafeHighlight('a & b')).toBe(false);
    expect(isSafeHighlight('a &amp; b')).toBe(true);
  });

  it('colours Markdown code blocks with the full grammar once loaded', async () => {
    await loadHighlighter();
    const html = renderMarkdown('```rust\nfn main() { let x = "<b>"; }\n```');
    expect(html).toContain('<span class="hljs-keyword">fn</span>');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<b>');
    /* Twenty-odd fence tags, each coloured. */
    for (const tag of ['python', 'go', 'java', 'kotlin', 'swift', 'cpp', 'csharp', 'php', 'ruby', 'sql', 'yaml', 'lua', 'dart', 'scala', 'elixir', 'haskell', 'powershell', 'graphql', 'dockerfile', 'bash']) {
      expect(renderMarkdown(`\`\`\`${tag}\nfunction if return class import 42 "s"\n\`\`\``), tag).toContain('hljs-');
    }
  });
});
