import { describe, expect, it } from 'vitest';
import { escapeHtml, renderMarkdown } from './markdown.js';

describe('escapeHtml', () => {
  it('neutralises every character that could open a tag', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;',
    );
  });
});

describe('renderMarkdown', () => {
  it('never emits markup the source asked for', () => {
    const out = renderMarkdown('Here is <script>alert(1)</script> for you');
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });

  it('renders a paragraph', () => {
    expect(renderMarkdown('hello there')).toBe('<p>hello there</p>');
  });

  it('joins wrapped lines into one paragraph and splits on a blank line', () => {
    expect(renderMarkdown('one\ntwo\n\nthree')).toBe('<p>one two</p><p>three</p>');
  });

  it('renders headings at the right level', () => {
    expect(renderMarkdown('### Findings')).toBe('<h3>Findings</h3>');
  });

  it('renders bold, italic and inline code', () => {
    expect(renderMarkdown('**a** and *b* and `c`')).toBe(
      '<p><strong>a</strong> and <em>b</em> and <code>c</code></p>',
    );
  });

  it('leaves markdown inside a code span alone', () => {
    expect(renderMarkdown('use `**not bold**` here')).toBe(
      '<p>use <code>**not bold**</code> here</p>',
    );
  });

  it('renders unordered and ordered lists separately', () => {
    expect(renderMarkdown('- a\n- b')).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(renderMarkdown('1. a\n2. b')).toBe('<ol><li>a</li><li>b</li></ol>');
    expect(renderMarkdown('- a\n1. b')).toBe('<ul><li>a</li></ul><ol><li>b</li></ol>');
  });

  it('renders fenced code without touching its contents', () => {
    const out = renderMarkdown('```ts\nconst a = 1 < 2;\n```');
    expect(out).toBe('<pre class="lang-ts"><code>const a = 1 &lt; 2;</code></pre>');
  });

  it('renders http links and refuses javascript ones', () => {
    expect(renderMarkdown('[docs](https://example.com/a?b=1&c=2)')).toContain(
      '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noreferrer noopener">docs</a>',
    );
    const bad = renderMarkdown('[click](javascript:alert(1))');
    expect(bad).not.toContain('<a ');
    expect(bad).toContain('click');
  });

  it('survives an empty body, which is what a streaming message starts as', () => {
    expect(renderMarkdown('')).toBe('');
  });
});
