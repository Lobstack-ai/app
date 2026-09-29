import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LobstackMark, MARK_FRONT, MARK_SILHOUETTE } from './LobstackMark.js';

const SOURCE = fileURLToPath(
  new URL('../../../../apps/desktop/src-tauri/icons/source/lobstack-mark.svg', import.meta.url),
);

describe('the in-app mark', () => {
  it('draws the same paths every app icon is generated from', () => {
    const svg = readFileSync(SOURCE, 'utf8');
    const d = (id: string): string | undefined => new RegExp(`id="${id}"[^>]*\\sd="([^"]+)"`).exec(svg)?.[1];
    expect(d('silhouette')).toBe(MARK_SILHOUETTE);
    expect(d('front')).toBe(MARK_FRONT);
  });

  it('is named when it stands alone, and gives two marks their own gradients', () => {
    const html = renderToStaticMarkup(
      <>
        <LobstackMark title="Lobstack" />
        <LobstackMark />
      </>,
    );
    expect(html).toContain('aria-label="Lobstack"');
    expect(html).toContain('aria-hidden="true"');
    const ids = [...html.matchAll(/linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(4);
  });
});
