import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CodeText } from './CodeText.js';

describe('CodeText', () => {
  it('reads backticked spans as code', () => {
    expect(renderToStaticMarkup(<CodeText text="Edit `notes/draft.md` now" />)).toBe('Edit <code>notes/draft.md</code> now');
  });
  it('leaves plain text and an unpaired backtick as typed', () => {
    expect(renderToStaticMarkup(<CodeText text="no code" />)).toBe('no code');
    expect(renderToStaticMarkup(<CodeText text="a `b` c `d" />)).toBe('a <code>b</code> c `d');
  });
});
