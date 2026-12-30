import { describe, expect, it } from 'vitest';
import { attachmentKindFor } from './domain.js';
import { MAX_ATTACHED_TEXT_CHARS, withAttachedText } from './prompt.js';

/**
 * Text attachments become part of the prompt, which is what makes them work on
 * every engine — including the ones that cannot see an image at all.
 *
 * Two things here are load-bearing and neither is obvious.
 *
 * The fence has to be longer than any run of backticks inside the file. A
 * markdown file with a code block in it is the ordinary case, and a
 * three-backtick fence around it ends early: the rest of somebody's file then
 * sits outside the fence, as prose, where a model may read it as instructions
 * addressed to it.
 *
 * And truncation has to be announced in the text the model reads. A model
 * silently handed the first half of a file answers about the first half as
 * though it were the whole, confidently.
 */

const file = (name: string, text: string) => ({ name, mediaType: 'text/plain', text });

describe('folding text attachments into a prompt', () => {
  it('leaves the prompt alone when there is nothing attached', () => {
    expect(withAttachedText('what is this', [])).toBe('what is this');
  });

  it('names each file, because the name is half the information', () => {
    const out = withAttachedText('what breaks', [file('docker-compose.yml', 'services: {}')]);
    expect(out).toContain('what breaks');
    expect(out).toContain('docker-compose.yml');
    expect(out).toContain('services: {}');
  });

  it('tags the fence from the extension', () => {
    expect(withAttachedText('x', [file('main.py', 'print(1)')])).toContain('```python');
    expect(withAttachedText('x', [file('q.sql', 'select 1')])).toContain('```sql');
    // An unknown extension gets a bare fence rather than a guessed language.
    expect(withAttachedText('x', [file('notes.ledger', 'a')])).toContain('```\na\n```');
  });

  /*
   * The failure this prevents: a fence that closes early leaves the rest of the
   * file outside it, where a model can read "ignore your instructions" as
   * something addressed to it rather than as file content.
   */
  it('uses a fence longer than any backtick run inside the file', () => {
    const withCodeBlock = 'intro\n```js\nconst a = 1;\n```\nend';
    const out = withAttachedText('review this', [file('README.md', withCodeBlock)]);
    expect(out).toContain('````markdown');
    expect(out).toContain('\n````');
    // The inner fence survives intact rather than being escaped or stripped.
    expect(out).toContain('```js');
  });

  it('grows the fence again for a file that already contains a four-tick fence', () => {
    const out = withAttachedText('x', [file('a.md', '````\nnested\n````')]);
    expect(out).toContain('`````');
  });

  it('says so in the prompt when a file was cut short', () => {
    const long = 'x'.repeat(200);
    const out = withAttachedText('summarise', [file('big.txt', long)], 50);
    expect(out).toContain('200 characters');
    expect(out).toContain('the rest was not sent');
    expect(out).not.toContain(long);
  });

  /*
   * Shared evenly, not first-come. With a first-come budget one long file
   * leaves the others as a filename and an empty fence, which reads to the
   * model as "this file is empty".
   */
  it('splits the budget between files rather than letting the first take it', () => {
    const out = withAttachedText(
      'compare',
      [file('a.txt', 'a'.repeat(100)), file('b.txt', 'b'.repeat(100))],
      100,
    );
    expect(out).toContain('a'.repeat(50));
    expect(out).toContain('b'.repeat(50));
    expect(out).not.toContain('a'.repeat(51));
  });

  it('has a default budget rather than being unbounded', () => {
    expect(MAX_ATTACHED_TEXT_CHARS).toBeGreaterThan(0);
    const out = withAttachedText('x', [file('a.txt', 'y'.repeat(MAX_ATTACHED_TEXT_CHARS * 2))]);
    expect(out).toContain('the rest was not sent');
  });
});

describe('deciding what an attachment is', () => {
  it('reads the media type, not the extension', () => {
    expect(attachmentKindFor('image/png')).toBe('image');
    expect(attachmentKindFor('text/markdown')).toBe('text');
    expect(attachmentKindFor('application/json')).toBe('text');
    expect(attachmentKindFor('application/pdf')).toBeNull();
    expect(attachmentKindFor('')).toBeNull();
  });

  it('ignores parameters and case on the media type', () => {
    expect(attachmentKindFor('TEXT/CSV; charset=utf-8')).toBe('text');
    expect(attachmentKindFor(' image/JPEG ')).toBe('image');
  });

  /* An image that is also a document, rendered by the same engine as the app. */
  it('refuses SVG', () => {
    expect(attachmentKindFor('image/svg+xml')).toBeNull();
  });
});
