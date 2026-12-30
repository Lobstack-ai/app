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

  /* 2026-10-04: a bot's "your image is ready: https://cdn…/x.png" was plain text nobody could click. */
  it('links a bare address and one in angle brackets, leaving sentence punctuation outside', () => {
    expect(renderMarkdown('Ready: https://cdn.example.com/u_1/unicorn_page.png.')).toBe(
      '<p>Ready: <a href="https://cdn.example.com/u_1/unicorn_page.png" target="_blank" rel="noreferrer noopener">https://cdn.example.com/u_1/unicorn_page.png</a>.</p>',
    );
    expect(renderMarkdown('See <https://x.test/a?b=1&c=2>')).toBe(
      '<p>See <a href="https://x.test/a?b=1&amp;c=2" target="_blank" rel="noreferrer noopener">https://x.test/a?b=1&amp;c=2</a></p>',
    );
    expect(renderMarkdown('(see https://en.wikipedia.org/wiki/Unicorn_(heraldry))')).toContain(
      'href="https://en.wikipedia.org/wiki/Unicorn_(heraldry)"',
    );
  });

  it('does not link an address twice, in code, or anything that is not http(s)', () => {
    const out = renderMarkdown('[the file](https://x.test/a.png) and `https://x.test/b` and javascript:alert(1) and ftp://x.test');
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain('<code>https://x.test/b</code>');
    expect(renderMarkdown('https://x.test/"onmouseover="alert(1)')).not.toContain('onmouseover="');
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

/*
 * What documents need that chat got away without. Each of these rendered
 * wrong before the parser moved to core: a nested list came out flat, a
 * second paragraph in a list item ended the list, and alignment in a table
 * rule was ignored.
 */
describe('document structure', () => {
  it('nests lists by indentation', () => {
    const html = renderMarkdown('- one\n  - one.a\n  - one.b\n- two');
    expect(html).toBe('<ul><li>one<ul><li>one.a</li><li>one.b</li></ul></li><li>two</li></ul>');
  });

  it('nests a numbered list under a bullet', () => {
    expect(renderMarkdown('- steps\n   1. first\n   2. second')).toBe(
      '<ul><li>steps<ol><li>first</li><li>second</li></ol></li></ul>',
    );
  });

  it('keeps a second paragraph inside its list item', () => {
    const html = renderMarkdown('1. Title\n\n   More about it.\n\n2. Next');
    expect(html.match(/<ol/g)?.length).toBe(1);
    expect(html).toContain('<li>Title<p>More about it.</p></li>');
  });

  it('aligns table columns from the rule', () => {
    const html = renderMarkdown('| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |');
    expect(html).toContain('<th class="al-left">a</th><th class="al-center">b</th><th class="al-right">c</th>');
    expect(html).toContain('<td class="al-right">3</td>');
  });

  it('pads a short row rather than shifting cells', () => {
    expect(renderMarkdown('| a | b |\n|---|---|\n| 1 |')).toContain('<tr><td>1</td><td></td></tr>');
  });

  it('breaks a line where two trailing spaces or a backslash ask', () => {
    expect(renderMarkdown('one  \ntwo\\\nthree')).toBe('<p>one<br>two<br>three</p>');
  });

  it('holds several paragraphs and a list inside one quote', () => {
    expect(renderMarkdown('> first\n>\n> - a\n> - b')).toBe(
      '<blockquote><p>first</p><ul><li>a</li><li>b</li></ul></blockquote>',
    );
  });

  it('renders task items as boxes, not as bracket soup', () => {
    const html = renderMarkdown('- [x] done\n- [ ] todo');
    expect(html).toContain('<ul class="tasks">');
    expect(html).toContain('class="task is-done"');
    expect(html).not.toContain('[x]');
  });

  it('shows an image as a link to it, never as a remote <img>', () => {
    const html = renderMarkdown('![Chart of revenue](https://example.com/c.png)');
    expect(html).not.toContain('<img');
    expect(html).toContain('href="https://example.com/c.png"');
    expect(html).toContain('Chart of revenue');
    expect(renderMarkdown('![x](javascript:alert(1))')).not.toContain('href');
  });

  it('escapes model text on every new path', () => {
    const evil = '<script>alert(1)</script>';
    for (const src of [
      `- a\n  - ${evil}`,
      `| h |\n|:-:|\n| ${evil} |`,
      `> x\n>\n> ${evil}`,
      `- [ ] ${evil}`,
      `![${evil}](https://e.com/a.png)`,
      `a  \n${evil}`,
    ]) {
      const html = renderMarkdown(src);
      expect(html, src).not.toContain('<script');
      expect(html, src).toContain('&lt;script&gt;');
    }
  });
});

describe('a backslash makes the next character literal', () => {
  /* The bug: an engine error naming `browser_back` lost its underscore and the rest went bold-italic. */
  it('keeps an escaped underscore inside emphasis', () => {
    const html = renderMarkdown(
      "_Could not finish: Function 'browser.browser-browser\\_back' is not allowed in reserved namespace 'browser'._",
      {},
    );
    expect(html).toContain('browser.browser-browser_back');
    expect(html.startsWith('<p><em>Could not finish')).toBe(true);
    expect(html).not.toMatch(/_<\/p>/);
  });

  it('keeps stars literal, and leaves code spans alone', () => {
    const html = renderMarkdown('a \\*literal\\* star and `x\\_y`', {});
    expect(html).toContain('a *literal* star');
    expect(html).toContain('<code>x\\_y</code>');
  });
});
