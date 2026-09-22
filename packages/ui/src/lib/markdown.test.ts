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

  it('renders fenced code in a labelled, copyable block without corrupting its contents', () => {
    const out = renderMarkdown('```ts\nconst a = 1 < 2;\n```');
    expect(out).toContain('<div class="code-block">');
    expect(out).toContain('<span class="code-block__lang">ts</span>');
    expect(out).toContain('<button type="button" class="code-block__copy" data-copy>Copy</button>');
    expect(out).toContain('<pre class="lang-ts"><code>');
    expect(out).toContain('&lt;');
    expect(out).not.toContain('< 2');
  });

  it('highlights keywords, strings and numbers in a fenced block by language', () => {
    const out = renderMarkdown('```js\nconst n = 2; // two\nconst s = "hi";\n```');
    expect(out).toContain('<span class="tok-keyword">const</span>');
    expect(out).toContain('<span class="tok-number">2</span>');
    expect(out).toContain('<span class="tok-comment">// two</span>');
    expect(out).toContain('<span class="tok-string">&quot;hi&quot;</span>');
  });

  it('falls back to plain, unhighlighted code for an unknown or missing language', () => {
    const out = renderMarkdown('```\nsome text\n```');
    expect(out).toContain('<span class="code-block__lang">text</span>');
    expect(out).toContain('<pre><code>some text</code></pre>');
  });

  it('renders a block quote', () => {
    expect(renderMarkdown('> a wise bot once said')).toBe(
      '<blockquote>a wise bot once said</blockquote>',
    );
  });

  it('joins a multi-line block quote into one', () => {
    expect(renderMarkdown('> line one\n> line two')).toBe(
      '<blockquote>line one line two</blockquote>',
    );
  });

  it('renders a thematic break', () => {
    expect(renderMarkdown('above\n\n---\n\nbelow')).toBe(
      '<p>above</p><hr><p>below</p>',
    );
  });

  it('renders strikethrough', () => {
    expect(renderMarkdown('~~wrong~~ right')).toBe('<p><del>wrong</del> right</p>');
  });

  it('renders a GFM table only once the separator row confirms it is one', () => {
    const out = renderMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(out).toBe(
      '<table><thead><tr><th>a</th><th>b</th></tr></thead>' +
        '<tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
    );
  });

  it('leaves a piped shell line alone when there is no separator row beneath it', () => {
    const out = renderMarkdown('ls -la | grep foo');
    expect(out).toBe('<p>ls -la | grep foo</p>');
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

/**
 * Spaced lists, which is how models actually write them.
 *
 * This was a live bug with a very visible symptom: a bot returned four
 * numbered findings and the transcript rendered all four as "1.", because a
 * blank line between items closed the <ol> and the next item opened a fresh
 * one. It reads as the model being unable to count.
 */
describe('a blank line between items does not restart the numbering', () => {
  it('keeps one ordered list across blank lines', () => {
    const html = renderMarkdown('1. first\n\n2. second\n\n3. third');
    expect(html.match(/<ol/g)?.length).toBe(1);
    expect(html).toContain('<li>first</li>');
    expect(html).toContain('<li>second</li>');
    expect(html).toContain('<li>third</li>');
  });

  it('keeps one bulleted list across blank lines', () => {
    const html = renderMarkdown('- one\n\n- two');
    expect(html.match(/<ul/g)?.length).toBe(1);
    expect(html.match(/<li>/g)?.length).toBe(2);
  });

  /* The blank line still ends the list when what follows is not a list. */
  it('ends the list when prose follows', () => {
    const html = renderMarkdown('1. first\n\nSome prose.');
    expect(html.match(/<ol/g)?.length).toBe(1);
    expect(html).toContain('<p>Some prose.</p>');
    expect(html.match(/<li>/g)?.length).toBe(1);
  });

  /* Same kind matters — merging these would renumber somebody's content. */
  it('does not merge a bulleted list into a numbered one', () => {
    const html = renderMarkdown('1. numbered\n\n- bulleted');
    expect(html.match(/<ol/g)?.length).toBe(1);
    expect(html.match(/<ul/g)?.length).toBe(1);
  });

  it('carries on across several blank lines', () => {
    const html = renderMarkdown('1. first\n\n\n\n2. second');
    expect(html.match(/<ol/g)?.length).toBe(1);
    expect(html.match(/<li>/g)?.length).toBe(2);
  });
});

describe('a list that does not start at one says so', () => {
  it('emits start when the first marker is not 1', () => {
    expect(renderMarkdown('3. third\n4. fourth')).toContain('<ol start="3">');
  });

  it('emits no start attribute for an ordinary list', () => {
    const html = renderMarkdown('1. first\n2. second');
    expect(html).toContain('<ol>');
    expect(html).not.toContain('start=');
  });
});
