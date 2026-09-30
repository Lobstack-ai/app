import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FRAME_CSP, frameSandbox, frameSrcdoc } from './htmlFrame.js';
import { HtmlFrame } from '../../components/preview/HtmlFrame.js';
import { renderMarkdown } from '../markdown.js';

const src = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/*
 * The three places a file's own markup gets near the window, and the rule
 * each one is held to.
 */
describe('an HTML file is never this origin', () => {
  it('builds a sandbox without same-origin, with scripts off or on', () => {
    expect(frameSandbox(false)).toBe('');
    expect(frameSandbox(true)).toBe('allow-scripts');
    for (const s of [frameSandbox(false), frameSandbox(true)]) {
      expect(s).not.toMatch(/same-origin|top-navigation|popups|forms|modals|downloads/);
    }
  });

  it('puts a no-script, no-network CSP first in the page', () => {
    const doc = frameSrcdoc('<!DOCTYPE html><html><head><script>alert(1)</script></head></html>', false);
    expect(doc.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<script>'));
    expect(FRAME_CSP).toContain("default-src 'none'");
    expect(FRAME_CSP).not.toContain('script-src');
    expect(doc).toContain('<base target="_blank">');
    /* No doctype: still first. */
    expect(frameSrcdoc('<p>hi</p>', false).startsWith('<meta http-equiv')).toBe(true);
  });

  it('renders the frame sandboxed, in the viewer and in the thread', () => {
    for (const [scripts, compact] of [
      [false, false],
      [true, false],
      [false, true],
    ] as const) {
      const html = renderToStaticMarkup(
        <HtmlFrame text="<p>hello</p>" sha256={'a'.repeat(64)} title="page" scripts={scripts} compact={compact} />,
      );
      expect(html).toMatch(/<iframe[^>]*sandbox="(allow-scripts)?"/);
      expect(html).not.toContain('allow-same-origin');
      if (scripts) expect(html).toContain(`/attachments/${'a'.repeat(64)}/page`);
      else expect(html).toContain('srcDoc=');
    }
  });

  it('is only ever framed through HtmlFrame', () => {
    /* Nothing else in the viewer builds an iframe or sets a sandbox of its own. */
    for (const f of ['../../components/ArtifactViewer.tsx', '../../components/preview/InlinePreview.tsx', '../../components/MessageRow.tsx']) {
      expect(src(f), f).not.toMatch(/<iframe|sandbox=/);
    }
  });
});

describe('an SVG file is never inline markup', () => {
  it('goes to an <img> from a sanitised blob, and nowhere else', () => {
    const view = src('../../components/preview/SvgView.tsx');
    expect(view).toContain('<img src={url}');
    expect(view).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    const lib = src('./svg.ts');
    expect(lib).toContain("type: 'image/svg+xml'");
    expect(lib).toContain('foreignObject');
    /* The viewer's SVG branch is SvgView (or its source as text). */
    expect(src('../../components/ArtifactViewer.tsx')).toMatch(/case 'svg':[\s\S]{0,200}<SvgView/);
  });
});

describe('Markdown stays escape-first with the new features', () => {
  it('escapes maths, keeping the source only as text content', () => {
    const html = renderMarkdown('Inline $a<b & "c"$ and\n\n$$\\frac{<script>}{2}$$');
    expect(html).toContain('<span class="md-math">a&lt;b &amp; &quot;c&quot;</span>');
    expect(html).toContain('<div class="md-math md-math--display">\\frac{&lt;script&gt;}{2}</div>');
    expect(html).not.toContain('<script>');
  });

  it('does not read prices as maths', () => {
    expect(renderMarkdown('It costs $5 and $10 later.')).not.toContain('md-math');
    expect(renderMarkdown('Between $5, and $6')).not.toContain('md-math');
  });

  it('escapes a Mermaid fence and keeps it as text until drawn', () => {
    const html = renderMarkdown('```mermaid\ngraph TD; A["<img src=x onerror=alert(1)>"]-->B\n```');
    expect(html).toContain('<pre class="md-mermaid"><code>graph TD; A[&quot;&lt;img');
    expect(html).not.toContain('<img src=x');
  });

  it('draws a picture only when it is a file in this thread, and escapes its alt', () => {
    const sha = 'b'.repeat(64);
    const resolveImage = (s: string) => (s === 'chart.png' ? { sha256: sha, mediaType: 'image/png' } : null);
    const html = renderMarkdown('![a "quoted" <alt>](chart.png)', { resolveImage });
    expect(html).toContain(`<img class="md-img" data-att="${sha}" data-type="image/png" alt="a &quot;quoted&quot; &lt;alt&gt;">`);
    expect(html).not.toContain('src=');
    /* Remote pictures stay links: the window never fetches them. */
    const remote = renderMarkdown('![x](https://tracker.example/p.gif)', { resolveImage });
    expect(remote).not.toContain('<img');
    expect(renderMarkdown('![x](javascript:alert(1))', { resolveImage })).not.toMatch(/<img|href="javascript/);
    /* A resolver cannot smuggle markup through the media type or the hash. */
    const evil = renderMarkdown('![x](y)', { resolveImage: () => ({ sha256: sha, mediaType: 'image/png" onerror="x' }) });
    expect(evil).not.toContain('onerror="');
    expect(renderMarkdown('![x](y)', { resolveImage: () => ({ sha256: '"><b>', mediaType: '' }) })).not.toContain('<img');
  });

  it('renders callouts and footnotes without letting their text become markup', () => {
    const html = renderMarkdown('> [!WARNING]\n> Do not <b>do</b> this.[^n]\n\n[^n]: A <i>note</i>.');
    expect(html).toContain('<div class="callout callout--warning" role="note"><p class="callout__title">Warning</p>');
    expect(html).toContain('&lt;b&gt;do&lt;/b&gt;');
    expect(html).toContain('<sup class="fn-ref">1</sup>');
    expect(html).toContain('<section class="footnotes"><ol><li>A &lt;i&gt;note&lt;/i&gt;.</li></ol></section>');
    /* An ordinary quote is still a quote. */
    expect(renderMarkdown('> just a quote')).toBe('<blockquote>just a quote</blockquote>');
  });
});
