import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as Icons from './Icon.js';
import { CanvasIcon, ChevronRight, FilledIcons, GitHubMark, Home, SidebarIcon, Spinner } from './Icon.js';

const src = readFileSync(new URL('./Icon.tsx', import.meta.url), 'utf8');
const glyphs = Object.entries(Icons).filter(([name]) => name !== 'FilledIcons') as Array<
  [string, (p: { size?: number; className?: string }) => JSX.Element]
>;

describe('the icon set (Phosphor)', () => {
  it('draws every export at 14px by default, in currentColor, hidden from assistive tech', () => {
    expect(glyphs.length).toBeGreaterThan(80);
    for (const [name, Glyph] of glyphs) {
      const html = renderToStaticMarkup(<Glyph />);
      expect(html, name).toMatch(/^<svg[^>]* width="14" height="14"/);
      expect(html, name).toContain('fill="currentColor"');
      expect(html, name).toContain('aria-hidden="true"');
      expect(html, name).toContain('focusable="false"');
    }
  });

  it('keeps the size, className and style a call site passes', () => {
    const html = renderToStaticMarkup(<ChevronRight size={12} className="prow__chev" style={{ transform: 'scaleX(-1)' }} />);
    expect(html).toContain('width="12" height="12"');
    expect(html).toContain('class="prow__chev"');
    expect(html).toContain('transform:scaleX(-1)');
  });

  it('draws on the Phosphor grid, except GitHub’s own mark', () => {
    expect(renderToStaticMarkup(<Home />)).toContain('viewBox="0 0 256 256"');
    expect(renderToStaticMarkup(<GitHubMark />)).toContain('viewBox="0 0 16 16"');
  });

  it('is regular unless FilledIcons says the item is the selected one', () => {
    const regular = renderToStaticMarkup(<Home size={16} />);
    expect(renderToStaticMarkup(<FilledIcons on={false}><Home size={16} /></FilledIcons>)).toBe(regular);
    const filled = renderToStaticMarkup(<FilledIcons on><Home size={16} /></FilledIcons>);
    expect(filled).not.toBe(regular);
    expect(filled).toContain('width="16"');
  });

  it('keeps the spinner turning and the canvas glyph the sidebar’s mirror', () => {
    expect(renderToStaticMarkup(<Spinner className="btn__spin" />)).toContain('class="spin btn__spin"');
    expect(renderToStaticMarkup(<CanvasIcon />)).toContain('transform="scale(-1, 1)"');
    expect(renderToStaticMarkup(<SidebarIcon />)).not.toContain('transform=');
  });

  it('imports each glyph on its own, never the whole library', () => {
    const values = [...src.matchAll(/^import (?!type )[^;]*from '(@phosphor-icons\/[^']+)'/gm)].map((m) => m[1]);
    expect(values.length).toBeGreaterThan(80);
    for (const from of values) expect(from).toMatch(/^@phosphor-icons\/react\/dist\/(csr\/[A-Za-z]+|lib\/context)$/);
  });
});
