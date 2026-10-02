import { describe, expect, it } from 'vitest';
import { designDocument, renderablePage } from './design.js';
import { parseDesignHtml, presetFor, readDesignMeta } from './designInfo.js';
import { markdownToHtmlPage } from './htmlDoc.js';
import { PALETTES, SIZES, customSize } from './toolkit.js';

/*
 * Reading a design back from its own page. The page is the source of truth
 * for anything a person can edit, so these run on real `designDocument`
 * output -- the same bytes post_design has always posted, which is also what
 * a design from before the meta looks like.
 */

const page = (body: string, css = '', size = SIZES.square!, palette = PALETTES.ocean!): string =>
  designDocument({ title: 'Poster', body, css, size, palette });

describe('parseDesignHtml', () => {
  it('reads size, preset, pages, the palette in order and the palette it started from', () => {
    const d = parseDesignHtml(page('<section class="page"><h1>One</h1></section><section class="page"><h1>Two</h1></section>'))!;
    expect(d).toMatchObject({ width: 1080, height: 1080, preset: 'square', pages: 2, paletteName: 'ocean' });
    expect(d.palette.map((p) => p.name)).toEqual(['--bg', '--surface', '--ink', '--muted', '--line', '--accent', '--accent-2', '--on-accent']);
    expect(d.palette[0]).toEqual({ name: '--bg', value: PALETTES.ocean!.bg });
    // Sizes on :root are not colours.
    expect(d.palette.some((p) => p.name === '--w' || p.name === '--pad')).toBe(false);
  });

  it('a later :root declaration recolours in place and keeps where the palette started', () => {
    const d = parseDesignHtml(page('<h1>Hi</h1>', ':root{--accent:#123456;--brand:rgb(1, 2, 3);--gap:2rem}'))!;
    expect(d.palette.find((p) => p.name === '--accent')).toEqual({ name: '--accent', value: '#123456' });
    expect(d.palette.findIndex((p) => p.name === '--accent')).toBe(5);
    // A colour the design added comes after the toolkit's; a spacing token does not count.
    expect(d.palette.at(-1)).toEqual({ name: '--brand', value: 'rgb(1, 2, 3)' });
    expect(d.palette.some((p) => p.name === '--gap')).toBe(false);
    expect(d.paletteName).toBe('ocean');
  });

  it('a custom size has no preset; a size edited on the page is what counts', () => {
    const custom = parseDesignHtml(designDocument({ title: 'x', body: '<p>x</p>', css: '', size: customSize(900, 500)!, palette: PALETTES.paper! }))!;
    expect(custom).toMatchObject({ width: 900, height: 500, preset: null, paletteName: 'paper' });
    const edited = page('<p>x</p>').replace('--w:1080px;--h:1080px', '--w:1080px;--h:1920px');
    expect(parseDesignHtml(edited)).toMatchObject({ width: 1080, height: 1920, preset: 'story' });
    expect(presetFor(794, 1123)).toBe('a4');
  });

  it('falls back to a pixel @page size when :root has no --w', () => {
    const html = '<html><head><style>@page{size:1200px 630px;margin:0}</style></head><body><p>x</p></body></html>';
    expect(parseDesignHtml(html)).toMatchObject({ width: 1200, height: 630, preset: 'og', pages: 1, palette: [], paletteName: null });
  });

  it('a document page or any other .html is not a design', () => {
    const doc = markdownToHtmlPage({ markdown: '# Plan\n\nShip.', title: 'Plan', author: 'Ada', date: '2026-10-02', theme: 'clean', paper: 'a4', logo: null, images: () => null });
    expect(parseDesignHtml(doc)).toBeNull();
    expect(parseDesignHtml('<p>hello</p>')).toBeNull();
  });

  it('fonts: the body font, mono only when used, and the families the design itself names', () => {
    expect(parseDesignHtml(page('<h1>Hi</h1>'))!.fonts).toEqual(['Geist']);
    expect(parseDesignHtml(page('<p class="eyebrow">Q3</p><h1>Hi</h1>'))!.fonts).toEqual(['Geist', 'JetBrains Mono']);
    const own = parseDesignHtml(page(`<h1 style="font-family: 'Inter Display', sans-serif">Hi</h1>`, 'h2{font-family:Georgia,serif}.x{font-family:var(--font-mono)}'))!;
    expect(own.fonts).toEqual(['Geist', 'Georgia', 'JetBrains Mono', 'Inter Display']);
  });
});

describe('readDesignMeta', () => {
  it('reads what post_design records and ignores anything else', () => {
    const meta = readDesignMeta(
      JSON.stringify({
        design: { width: 1080, height: 1080, preset: 'square', palette: 'ink', pages: 1, formats: ['html', 'png', 'gif'] },
        option: { label: 'Bold', group: 'g', index: 1, of: 3 },
        export: { format: 'png', page: 1 },
      }),
    );
    expect(meta).toEqual({
      design: { width: 1080, height: 1080, preset: 'square', palette: 'ink', pages: 1, formats: ['html', 'png'] },
      option: { label: 'Bold', group: 'g', index: 1, of: 3 },
      export: { format: 'png', page: 1 },
    });
    expect(readDesignMeta('{}')).toBeNull();
    expect(readDesignMeta('not json')).toBeNull();
    expect(readDesignMeta(JSON.stringify({ design: { width: 'wide' } }))).toBeNull();
  });
});

describe('renderablePage', () => {
  it('takes out what could reach past an offline, script-off renderer and leaves the design', () => {
    const html = page('<h1>Keep</h1>').replace(
      '</body>',
      '<script>alert(1)</script><iframe src="file:///etc/passwd"></iframe><meta http-equiv="refresh" content="0;url=file:///etc/passwd"><base href="file:///"><link rel="stylesheet" href="file:///x.css"></body>',
    );
    const out = renderablePage(html);
    for (const gone of ['<script', '<iframe', 'http-equiv', '<base', '<link', 'file:']) expect(out).not.toContain(gone);
    expect(out).toContain('<h1>Keep</h1>');
    expect(out).toContain('--w:1080px');
  });
});
