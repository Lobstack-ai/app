import { readable } from '@harness/core';
import { customSize, PALETTES, SIZES, toolkitHead, type CanvasSize, type Palette } from './toolkit.js';

/**
 * A bot's HTML, made safe to render and to hand to a person.
 *
 * The page a bot writes for `post_design` is rendered by a real browser and
 * then delivered as a file somebody will open in theirs. Two rules follow.
 *
 * NOTHING RUNS. Scripts, frames, embedded objects, `<base>`, meta refreshes and
 * inline event handlers are removed rather than refused: a design never needs
 * them, and a model that added one out of habit should still get its poster.
 * The renderer has script off anyway; this is for the delivered .html.
 *
 * NOTHING IS FETCHED. An image from the web in a delivered page is a request
 * to somebody else's server every time it is opened, and in the render it is
 * a blank box because the renderer is offline. So a remote image, font or
 * stylesheet is refused with the exact URLs named -- except the one thing
 * models do by reflex, a Google Fonts `@import` or `<link>`, which is simply
 * dropped: the page falls back to the embedded Geist, which is what the
 * toolkit wants anyway.
 *
 * Images come from the conversation: `src="attachment:logo.png"` becomes the
 * file's bytes, inline. That is the only door, and it opens only onto images
 * this thread already holds.
 */

export interface ThreadImage {
  name: string;
  mediaType: string;
  data: Buffer;
}

export type ImageLookup = (name: string) => ThreadImage | null;

export interface CleanResult {
  ok: true;
  /** The page's own CSS, gathered from every `<style>` it had. */
  css: string;
  /** The body, cleaned, with attachment images inlined. */
  body: string;
  /** What was taken out, to tell the model. */
  removed: string[];
}

export type CleanFailure = { ok: false; error: string };

const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;
/** One inlined image. A 20MB photo in a poster is a mistake, not a design. */
const MAX_INLINE_IMAGE = 8 * 1024 * 1024;

export function cleanDesignHtml(input: { html: string; css?: string }, images: ImageLookup): CleanResult | CleanFailure {
  let html = input.html;
  const removed = new Set<string>();

  // Whole elements that never belong in a design.
  const drop = (re: RegExp, what: string): void => {
    if (re.test(html)) {
      removed.add(what);
      html = html.replace(re, '');
    }
  };
  drop(/<script\b[\s\S]*?<\/script\s*>/gi, 'scripts');
  drop(/<script\b[^>]*\/?>/gi, 'scripts');
  drop(/<(iframe|object|embed|frame|frameset|applet|portal)\b[\s\S]*?<\/\1\s*>/gi, 'embedded frames');
  drop(/<(iframe|object|embed|frame|applet|portal|base|meta)\b[^>]*>/gi, 'embedded frames and meta tags');
  drop(/<link\b[^>]*>/gi, 'linked stylesheets and fonts (the embedded Geist is used)');
  html = html.replace(/<[a-z][a-z0-9-]*\b[^>]*>/gi, (tag) => {
    const bare = tag.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    if (bare !== tag) removed.add('event handlers');
    return bare;
  });
  drop(/<\/?(html|head|body|!doctype)\b[^>]*>/gi, 'page wrapper tags');
  drop(/<title\b[\s\S]*?<\/title\s*>/gi, 'page title tag');

  // Styles: gathered out of the body, plus whatever came separately.
  const styles: string[] = [];
  html = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_, css: string) => {
    styles.push(css);
    return '';
  });
  if (input.css) styles.push(input.css);
  // A `</style>` inside the CSS would end the block and let the rest out as markup.
  let css = styles.join('\n').replace(/<\s*\/?\s*style/gi, '');
  // Web font imports: dropped, quietly. See the header.
  if (/@import\b[^;]*;?/i.test(css)) {
    removed.add('font and stylesheet imports (the embedded Geist is used)');
    css = css.replace(/@import\b[^;]*;?/gi, '');
  }
  // `@font-face` pointing anywhere is the same fetch by another name.
  css = css.replace(/@font-face\s*\{[^}]*\}/gi, () => {
    removed.add('custom @font-face rules (only Geist and JetBrains Mono are available)');
    return '';
  });

  if (/javascript:/i.test(html) || /javascript:/i.test(css) || /expression\s*\(/i.test(css)) {
    return { ok: false, error: 'The page contains a javascript: link or a CSS expression. Remove it; designs are static.' };
  }

  // Remote resources: named, refused.
  const remote = new Set<string>();
  const REMOTE = /^\s*(https?:|\/\/|file:|ftp:)/i;
  const attrs = /\s(src|srcset|poster|xlink:href|background)\s*=\s*("([^"]*)"|'([^']*)')/gi;
  for (const m of html.matchAll(attrs)) {
    const value = (m[3] ?? m[4] ?? '').trim();
    for (const part of m[1]!.toLowerCase() === 'srcset' ? value.split(',').map((s) => s.trim().split(/\s+/)[0] ?? '') : [value]) {
      if (REMOTE.test(part)) remote.add(part);
    }
  }
  // `<image href>` and `<use href>` in inline SVG load resources; `<a href>` does not.
  for (const m of html.matchAll(/<(image|use|feImage)\b[^>]*\shref\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const value = (m[3] ?? m[4] ?? '').trim();
    if (REMOTE.test(value)) remote.add(value);
  }
  for (const source of [html, css]) {
    for (const m of source.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
      if (REMOTE.test(m[2]!)) remote.add(m[2]!.trim());
    }
  }
  if (remote.size > 0) {
    const list = [...remote].slice(0, 5).join(', ');
    return {
      ok: false,
      error:
        `The page loads files from the internet (${list}${remote.size > 5 ? ', …' : ''}). Designs cannot fetch ` +
        'anything. Use images attached to this conversation with src="attachment:<file name>", draw it with inline ' +
        'SVG or CSS, or leave it out.',
    };
  }

  // Attachment images, inlined.
  const missing = new Set<string>();
  const tooBig = new Set<string>();
  const inline = (raw: string): string => {
    const name = readable(raw.replace(/^attachment:/i, '').trim());
    const img = images(name);
    if (!img || !IMAGE_TYPES.test(img.mediaType)) {
      missing.add(name);
      return '';
    }
    if (img.data.length > MAX_INLINE_IMAGE) {
      tooBig.add(name);
      return '';
    }
    return `data:${img.mediaType};base64,${img.data.toString('base64')}`;
  };
  html = html.replace(/(\s(?:src|href|xlink:href)\s*=\s*)(["'])(attachment:[^"']+)\2/gi, (_, lead: string, q: string, ref: string) => `${lead}${q}${inline(ref)}${q}`);
  const inlineCss = (s: string): string => s.replace(/url\(\s*(['"]?)(attachment:[^'")]+)\1\s*\)/gi, (_, q: string, ref: string) => `url(${q}${inline(ref)}${q})`);
  html = inlineCss(html);
  css = inlineCss(css);
  if (missing.size > 0) {
    return {
      ok: false,
      error:
        `No image called ${[...missing].map((n) => `"${n}"`).join(', ')} is attached to this conversation. ` +
        'Use the exact file name of an image someone attached or you posted here, or leave the image out.',
    };
  }
  if (tooBig.size > 0) {
    return { ok: false, error: `${[...tooBig].join(', ')} is larger than 8MB, too big to put in a design.` };
  }

  if (!html.trim()) return { ok: false, error: 'The page is empty.' };
  return { ok: true, css, body: html.trim(), removed: [...removed] };
}

/**
 * A whole design page, as the renderer is given it when a PERSON wrote it.
 *
 * A person's saved `.html` is not put through `cleanDesignHtml`: that cleans
 * a bot's body fragment before it is wrapped, and run over a whole page it
 * would take out the page's own head. Nor is what they saved changed -- it is
 * their file. What makes rendering it safe is the renderer: script off, the
 * context offline, every request aborted (browser/src/render.ts). This takes
 * out the few things that could still reach past that -- a frame or a meta
 * refresh pointing at `file:`, a `<base>`, a linked stylesheet -- so the PNG
 * shows the design and nothing from the disk. Belt, not braces: the copy that
 * is rendered is the only one changed.
 */
export function renderablePage(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<(iframe|object|embed|frame|frameset|applet|portal)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(iframe|object|embed|frame|applet|portal|base|link)\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, '');
}

/** The `.page` elements a body declares; zero when it is one page left unwrapped. */
export function pageElements(body: string): number {
  return [...body.matchAll(/<(section|div|article|main)\b[^>]*\bclass\s*=\s*("|')(?:[^"']*\s)?page(?:\s[^"']*)?\2/gi)].length;
}

/** How many pages a design has: its `.page` elements, or one when it has none. */
export function countPages(body: string): number {
  return Math.max(1, pageElements(body));
}

export function resolveSize(size: unknown, width: unknown, height: unknown): CanvasSize | string {
  const name = typeof size === 'string' ? size.trim().toLowerCase() : '';
  if (!name || name === 'custom') {
    if (typeof width === 'number' || typeof height === 'number') {
      const c = customSize(Number(width), Number(height));
      return c ?? 'A custom size needs width and height in pixels, each between 200 and 4000.';
    }
    if (name === 'custom') return 'A custom size needs width and height in pixels, each between 200 and 4000.';
    return SIZES.a4!;
  }
  const preset = SIZES[name];
  return preset ?? `Unknown size "${name}". Use one of: ${Object.keys(SIZES).join(', ')}, or custom with width and height.`;
}

export function resolvePalette(name: unknown): Palette | string {
  const key = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (!key) return PALETTES.paper!;
  return PALETTES[key] ?? `Unknown palette "${key}". Use one of: ${Object.keys(PALETTES).join(', ')}.`;
}

/** The complete page: toolkit, the bot's CSS on top, its body, split into pages. */
export function designDocument(opts: {
  title: string;
  body: string;
  css: string;
  size: CanvasSize;
  palette: Palette;
}): string {
  const body = pageElements(opts.body) > 0 ? opts.body : `<section class="page"><div class="canvas">${opts.body}</div></section>`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=${opts.size.width}">` +
    `<title>${escapeHtml(opts.title)}</title>` +
    toolkitHead({ palette: opts.palette, size: opts.size }) +
    (opts.css.trim() ? `<style>${opts.css}</style>` : '') +
    `</head><body>${body}</body></html>`
  );
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
