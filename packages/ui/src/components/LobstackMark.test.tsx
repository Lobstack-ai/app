import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LobstackMark } from './LobstackMark.js';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the in-app mark', () => {
  it('is the logo kit’s symbol: one flat path, no gradient', () => {
    const svg = read('../../public/desktop/drift.svg');
    expect(svg.match(/<path/g)?.length).toBe(1);
    expect(svg).not.toMatch(/gradient/i);
    expect(read('./lobstackmark.css')).toContain("url('/desktop/drift.svg')");
  });

  it('is named when it stands alone, and silent when it is decoration', () => {
    expect(renderToStaticMarkup(<LobstackMark title="Lobstack" />)).toContain('aria-label="Lobstack"');
    expect(renderToStaticMarkup(<LobstackMark />)).toContain('aria-hidden="true"');
  });
});
