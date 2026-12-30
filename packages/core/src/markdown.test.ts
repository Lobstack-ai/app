import { describe, expect, it } from 'vitest';
import { firstHeading, inlineText, parseInline, parseMarkdown } from './markdown.js';

describe('parseMarkdown', () => {
  it('keeps source text unescaped: escaping belongs to each renderer', () => {
    const [p] = parseMarkdown('a < b & c');
    expect(p).toEqual({ type: 'paragraph', lines: ['a < b & c'], breaks: [false] });
  });

  it('builds the document outline', () => {
    const blocks = parseMarkdown('# Report\n\nIntro.\n\n## Findings\n\n1. one\n2. two\n\n---\n\n```ts\nconst x = 1;\n```');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'heading', 'list', 'hr', 'code']);
    expect(firstHeading(blocks)).toBe('Report');
  });

  it('does not end a code block on a fence of a different kind', () => {
    const [code] = parseMarkdown('~~~\n```\nstill code\n~~~');
    expect(code).toEqual({ type: 'code', lang: '', text: '```\nstill code' });
  });

  it('reads \\| inside a table cell as a pipe', () => {
    const [t] = parseMarkdown('| cmd |\n|---|\n| a \\| b |');
    expect(t).toMatchObject({ type: 'table', rows: [['a | b']] });
  });
});

describe('parseInline', () => {
  it('splits formatted runs', () => {
    expect(parseInline('plain **bold** and *it* and `code` and ~~gone~~')).toEqual([
      { text: 'plain ' },
      { text: 'bold', bold: true },
      { text: ' and ' },
      { text: 'it', italic: true },
      { text: ' and ' },
      { text: 'code', code: true },
      { text: ' and ' },
      { text: 'gone', strike: true },
    ]);
  });

  it('keeps code literal and links safe', () => {
    expect(parseInline('`**x**`')).toEqual([{ text: '**x**', code: true }]);
    expect(parseInline('[docs](https://e.com)')).toEqual([{ text: 'docs', href: 'https://e.com' }]);
    expect(parseInline('[x](javascript:alert(1))')[0]).not.toHaveProperty('href');
  });

  it('nests bold inside a link', () => {
    expect(parseInline('[**big** docs](https://e.com)')).toEqual([
      { text: 'big', bold: true, href: 'https://e.com' },
      { text: ' docs', href: 'https://e.com' },
    ]);
  });

  it('leaves snake_case alone', () => {
    expect(inlineText('call create_issue_now')).toBe('call create_issue_now');
  });
});

describe('parseInline: a backslash makes the next character literal', () => {
  it('keeps an escaped underscore inside italics, for DOCX as for the thread', () => {
    const text = '_Could not finish: browser\\_back failed_';
    expect(parseInline(text).every((s) => s.italic)).toBe(true);
    expect(inlineText(text)).toBe('Could not finish: browser_back failed');
    expect(inlineText('2 \\* 3 is not \\*bold\\*')).toBe('2 * 3 is not *bold*');
  });
});
