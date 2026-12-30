import type { Bot, Id, LocalToolSpec } from '@harness/core';
import type { Renderer } from '@harness/browser/render';
import { mediaTypeFor } from './artifacts.js';
import { documentSlug, docxLogo, markdownToDocx } from './docx.js';
import { randomUUID } from 'node:crypto';
import { cleanDesignHtml, countPages, designDocument, resolvePalette, resolveSize, type ImageLookup } from './outputs/design.js';
import { MAX_DESIGN_OPTIONS, presetFor, type DesignFileMeta, type DesignFormat, type DesignMeta } from './outputs/designInfo.js';
import { diagramPage, diagramProblem, mermaidConfig, mermaidScript, standaloneSvg } from './outputs/diagram.js';
import { drafts, type DraftPiece, type DraftStore } from './outputs/drafts.js';
import { DOC_THEMES, markdownToHtmlPage, type DocTheme, type Paper } from './outputs/htmlDoc.js';
import { deckHtml, deckPptx, deckTheme, layoutDeck, SLIDE_LAYOUTS, type SlideInput } from './outputs/slides.js';
import { PALETTE_NAMES, PALETTES, SIZE_NAMES, TOOLKIT_GUIDE } from './outputs/toolkit.js';
import { buildSpreadsheet, COLUMN_FORMATS, type SheetInput } from './outputs/xlsx.js';
import { appDocument } from './outputs/app.js';
import type { Store } from '@harness/store';

/**
 * The tools a bot delivers work with: documents, designs, spreadsheets, decks
 * and diagrams, each as the files a person would actually open.
 *
 * WHY FIVE TOOLS AND NOT ONE `post_file`. A model can write any file as text,
 * and every one of these could in principle be "write the XML yourself". It
 * cannot do it well: an .xlsx is a zip, a .pptx is forty XML parts in a strict
 * order, a PDF needs a layout engine. So each tool takes the shape of the work
 * -- Markdown for a document, HTML for a design, rows for a sheet, slides for a
 * deck, Mermaid for a diagram -- and builds the real files from it, with the
 * design decisions (type, spacing, themes, palettes) already made.
 *
 * THE RULES THEY SHARE:
 *  - Approval kind `artifact`, and a target per title, exactly like
 *    `post_document` before them: "always allow" means "this report", not
 *    "anything this bot ever posts". See `post_file` for the argument.
 *  - Long content can arrive in pieces (`add_part`), because the loop of
 *    2026-09-29 was a document too long for one call. See outputs/drafts.ts.
 *  - PDF and PNG need a browser on the machine. When there is none, the tool
 *    still delivers every file that does not need one and says, in a sentence,
 *    what is missing and why. It never fails the whole call for a missing PDF.
 *  - Nothing fetches. Images come only from files already in the thread.
 */

export interface OutputToolContext {
  store: Store;
  bot: Bot;
  threadId: Id;
  publishArtifact: (input: {
    name: string;
    title: string;
    mediaType: string;
    data: Buffer;
    kind?: 'file' | 'app';
    /** Stored on the artifact (`meta_json`): what post_design made, so the canvas can read it back. */
    meta?: Record<string, unknown>;
  }) => Promise<{ ok: true; bytes: number } | { ok: false; error: string }>;
  /** The headless renderer. Absent or null: PDF and PNG are skipped with a note. */
  renderer?: Renderer | null;
  /** Images in this thread, by file name. */
  images?: ImageLookup;
  /** Override for tests. */
  drafts?: DraftStore;
}

const asString = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

/** A document without its own title reads as a fragment; give it one. */
export function documentBody(title: string, markdown: string): string {
  return /^\s*#\s/.test(markdown) ? markdown : `# ${title}\n\n${markdown}`;
}

const NO_ARGS =
  'No arguments arrived, so nothing was posted. Send the call again; if the content is long, send it in pieces with add_part first.';

const today = (): string => new Date().toISOString().slice(0, 10);

type OutFile = { name: string; title: string; data: Buffer; meta?: Record<string, unknown> };

/** Tools this module provides, in the order they are offered. */
export const OUTPUT_TOOL_NAMES = ['post_document', 'post_design', 'post_slides', 'post_spreadsheet', 'post_diagram', 'post_app'] as const;

export function buildOutputTools(ctx: OutputToolContext): LocalToolSpec[] {
  const store = ctx.drafts ?? drafts;
  const owner = `${ctx.threadId}\u0000${ctx.bot.id}`;
  const images: ImageLookup = ctx.images ?? (() => null);
  const renderer = ctx.renderer ?? null;
  const logo = (): ReturnType<typeof docxLogo> => docxLogo(ctx.store.workspace.get().logo);

  const held = (tool: string, title: string): DraftPiece[] => store.peek(owner, tool, title);
  const heldText = (tool: string, title: string, sep: string, last: string): string =>
    [...held(tool, title).map((p) => p.text ?? ''), last].filter((s) => s !== '').join(sep);

  async function publish(files: OutFile[]): Promise<{ ok: true; posted: string[] } | { ok: false; error: string; posted: string[] }> {
    const posted: string[] = [];
    for (const f of files) {
      const out = await ctx.publishArtifact({
        name: f.name,
        title: f.title,
        mediaType: mediaTypeFor(f.name),
        data: f.data,
        ...(f.meta ? { meta: f.meta } : {}),
      });
      if (!out.ok) return { ok: false, error: out.error, posted };
      posted.push(f.name);
    }
    return { ok: true, posted };
  }

  /** The sentence for a PDF or PNG that could not be made. */
  function renderNote(what: string, r: { reason: 'no-browser' | 'failed'; error: string } | null): string {
    if (!r) return `No ${what} was made: this app has no renderer here.`;
    if (r.reason === 'no-browser') {
      return `No ${what} was made: that needs Google Chrome, Microsoft Edge or Chromium on this computer, and none could be started. Everything else was posted.`;
    }
    return `The ${what} could not be made (${r.error}). Everything else was posted.`;
  }

  const tools: LocalToolSpec[] = [];

  /* ---------------------------------------------------------------- */
  /* post_document                                                     */
  /* ---------------------------------------------------------------- */
  /*
   * A deliverable, formatted: the same Markdown as a readable page in the
   * app, a styled Word file, and on request a standalone web page and a PDF.
   *
   * WHY A TOOL AND NOT "post_file a .md". A model asked for a report wrote a
   * few sentences in chat (the prompt told it to) or posted raw Markdown that
   * opened as source. The .docx is the part people send to a colleague, and
   * building one needs no shell, no library and no network -- which matters
   * most for the routines that write reports at 6am with nobody watching,
   * where every shell call is denied.
   */
  tools.push({
    name: 'post_document',
    description:
      'Deliver a document -- a report, brief, plan, summary, write-up, anything someone will read properly or send on -- ' +
      'into this conversation as a formatted page and a Word file, and on request as a styled web page (html) and a PDF. ' +
      'Write it in Markdown: one # title, a short opening summary, ## sections, tables for comparisons, numbered lists ' +
      'for steps, ```chart blocks for numbers. Use this instead of a long chat reply whenever the answer is a deliverable; ' +
      'then say in one or two sentences what it covers. Long document (over about 2,000 words)? Send the first sections ' +
      'with add_part (tool "post_document", same title), then call this with the last section: it is all joined into one document.',
    readOnly: false,
    kind: 'artifact',
    targetFor: (args) => `post_document ${asString((args as { title?: unknown } | null)?.title).trim() || 'a document'}`,
    /*
     * The card says what is being posted and shows the page itself, not a
     * JSON dump of `{title, markdown}` under "Run post_document". The body is
     * the Markdown exactly as the .md file will hold it, title, held parts and
     * all -- so the person approves the whole document, not its last section.
     */
    intentionFor: (args) => {
      const title = asString((args as { title?: unknown } | null)?.title).replace(/\s+/g, ' ').trim();
      return title ? `Post “${title}” as a document` : 'Post a document';
    },
    detailFor: (args) => {
      const a = (args ?? {}) as { title?: unknown; markdown?: unknown };
      const title = asString(a.title).trim();
      const markdown = heldText('post_document', title, '\n\n', typeof a.markdown === 'string' ? a.markdown : '');
      return markdown.trim() ? documentBody(title, markdown) : '';
    },
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'The document title, e.g. "Q3 competitor review".' },
        markdown: { type: 'string', description: 'The whole document in Markdown -- or, after add_part, the last part.' },
        formats: {
          type: 'array',
          items: { type: 'string', enum: ['md', 'docx', 'html', 'pdf'] },
          description:
            'Which files to attach. Default md and docx. Add "pdf" when it will be printed, sent as a PDF or asked for; ' +
            '"html" for a standalone web page.',
        },
        theme: {
          type: 'string',
          enum: [...DOC_THEMES],
          description:
            'Look of the html and pdf. clean (default, most things), editorial (feature or essay), report (numbered ' +
            'sections, dark title band), brief (dense one or two page memo).',
        },
        paper: { type: 'string', enum: ['a4', 'letter'], description: 'PDF paper size. Default a4.' },
      },
      required: ['title', 'markdown'],
    },
    handler: async (args) => {
      if (args === null || typeof args !== 'object') {
        // "title was empty" here sent a model round in circles: the title was
        // never the problem, the arguments never arrived (see wire.ts, "THE
        // LOOP THIS SECTION ENDS"). Say what actually happened.
        return { ok: false, error: NO_ARGS };
      }
      const a = args as { title?: unknown; markdown?: unknown; formats?: unknown; theme?: unknown; paper?: unknown };
      const title = asString(a.title).trim();
      if (!title) return { ok: false, error: 'title was empty' };
      const parts = held('post_document', title).length;
      const markdown = heldText('post_document', title, '\n\n', typeof a.markdown === 'string' ? a.markdown : '');
      if (!markdown.trim()) return { ok: false, error: 'markdown was empty' };
      const known = ['md', 'docx', 'html', 'pdf'] as const;
      const wanted = Array.isArray(a.formats)
        ? a.formats.filter((f): f is (typeof known)[number] => (known as readonly string[]).includes(f as string))
        : [];
      const formats = wanted.length ? [...new Set(wanted)] : (['md', 'docx'] as const);
      const theme = (DOC_THEMES as readonly string[]).includes(asString(a.theme)) ? (a.theme as DocTheme) : 'clean';
      const paper: Paper = a.paper === 'letter' ? 'letter' : 'a4';

      const body = documentBody(title, markdown);
      const slug = documentSlug(title);
      const notes: string[] = [];
      const files: OutFile[] = [];
      let page: string | null = null;
      const pageHtml = (): string =>
        (page ??= markdownToHtmlPage({ markdown: body, title, author: ctx.bot.name, date: today(), theme, paper, logo: logo(), images }));

      for (const format of formats) {
        const name = `${slug}.${format}`;
        if (format === 'md') files.push({ name, title, data: Buffer.from(body, 'utf8') });
        else if (format === 'docx') {
          files.push({ name, title: '', data: Buffer.from(markdownToDocx({ markdown: body, title, author: ctx.bot.name, logo: logo() })) });
        } else if (format === 'html') files.push({ name, title: formats.includes('md') ? '' : title, data: Buffer.from(pageHtml(), 'utf8') });
        else {
          const r = renderer ? await renderer.pdf(pageHtml()) : null;
          if (r?.ok) files.push({ name, title: formats.length === 1 ? title : '', data: r.value });
          else notes.push(renderNote('PDF', r && !r.ok ? r : null));
        }
      }
      if (files.length === 0) return { ok: false, error: notes.join(' ') || 'Nothing to post.' };
      const out = await publish(files);
      if (!out.ok) return out;
      store.clear(owner, 'post_document', title);
      return { ok: true, posted: out.posted, ...(parts ? { joinedParts: parts + 1 } : {}), ...(notes.length ? { note: notes.join(' ') } : {}) };
    },
  });

  /* ---------------------------------------------------------------- */
  /* post_design                                                       */
  /* ---------------------------------------------------------------- */
  /*
   * WHAT IS RECORDED. Every file this posts carries `meta.design` (size,
   * preset, palette name, pages, the formats asked for), and a PNG or PDF
   * also `meta.export`. The canvas reads it back through `artifact.design`,
   * and a person's edit of the .html uses `formats` to know which renderings
   * to make again (rpcDesign.ts). See outputs/designInfo.ts.
   *
   * OPTIONS. "Show me a few" is one call with `options` instead of `html`.
   * Every option is posted as a version of ONE file -- same name -- so the
   * canvas can lay them side by side from the version list and picking one
   * is an ordinary restore. Each gets a PNG of its first page as its preview;
   * the PDF and the other pages are made for the one picked, not for three
   * that will be thrown away.
   */
  tools.push({
    name: 'post_design',
    description:
      'Make a visual design -- a poster, one-pager, brand kit, social post or card, landing page mockup, certificate, ' +
      'menu, invitation, flyer -- by writing HTML and CSS (inline SVG is fine). It is delivered as the .html plus a PNG ' +
      'and/or PDF rendered at the size you choose. Nothing loads from the internet: no web fonts, no remote images, no ' +
      'scripts. Images must be files attached to this conversation: <img src="attachment:logo.png">. For several pages ' +
      '(a brand kit, a menu), put each in its own <section class="page">. ' +
      'When the person asks for options, variations, a few ideas or directions ("show me a few", "give me three"), send ' +
      `options instead of html: 2 to ${MAX_DESIGN_OPTIONS} genuinely different takes, each {label, html, css?, palette?}, ` +
      'at one size. They are shown side by side and the person picks one; then ask which they want rather than ' +
      'choosing for them. ' +
      TOOLKIT_GUIDE +
      ' Palettes: ' +
      PALETTE_NAMES.map((n) => `${n} (${PALETTES[n]!.label})`).join('; ') +
      '. Long page? Send the first sections with add_part (tool "post_design", same title), then call this with the rest.',
    readOnly: false,
    kind: 'artifact',
    targetFor: (args) => `post_design ${asString((args as { title?: unknown } | null)?.title).trim() || 'a design'}`,
    intentionFor: (args) => {
      const a = (args ?? {}) as { title?: unknown; options?: unknown };
      const title = asString(a.title).replace(/\s+/g, ' ').trim();
      const n = Array.isArray(a.options) ? a.options.length : 0;
      if (n > 0) return title ? `Post ${n} options for the design “${title}”` : `Post ${n} design options`;
      return title ? `Post the design “${title}”` : 'Post a design';
    },
    detailFor: (args) => {
      const a = (args ?? {}) as { title?: unknown; size?: unknown; palette?: unknown; html?: unknown; options?: unknown };
      const title = asString(a.title).trim();
      const head = `**${title || 'Design'}** — ${asString(a.size) || 'a4'}, ${asString(a.palette) || 'paper'} palette`;
      if (Array.isArray(a.options)) {
        const labels = a.options.map((o, i) => asString((o as { label?: unknown } | null)?.label).trim() || `Option ${i + 1}`);
        return `${head}, ${labels.length} options: ${labels.join(', ')}.`;
      }
      const html = heldText('post_design', title, '\n', asString(a.html));
      return `${head}, ${countPages(html)} page(s), ${html.length.toLocaleString('en-US')} characters of HTML.`;
    },
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What it is, e.g. "Northwind brand kit". Also the file name.' },
        html: {
          type: 'string',
          description: 'The design: HTML for the body (no <html>/<head> needed). <style> blocks allowed. Leave out when sending options.',
        },
        css: { type: 'string', description: 'Extra CSS, if you prefer it separate from the HTML. Optional. With options, shared by all of them.' },
        size: {
          type: 'string',
          enum: [...SIZE_NAMES, 'custom'],
          description:
            'Canvas: a4, a4-landscape, letter, letter-landscape (print); square 1080×1080, story 1080×1920, og 1200×630 ' +
            '(social); slide 1920×1080; or custom with width and height. Default a4.',
        },
        width: { type: 'number', description: 'Pixels, for size "custom" (200-4000).' },
        height: { type: 'number', description: 'Pixels, for size "custom" (200-4000).' },
        palette: { type: 'string', enum: [...PALETTE_NAMES], description: 'Colour palette for the toolkit tokens. Default paper.' },
        formats: {
          type: 'array',
          items: { type: 'string', enum: ['png', 'pdf', 'html'] },
          description: 'Default: html and png, plus pdf for print sizes and multi-page designs.',
        },
        options: {
          type: 'array',
          minItems: 2,
          maxItems: MAX_DESIGN_OPTIONS,
          description: `Instead of html: 2 to ${MAX_DESIGN_OPTIONS} different takes to choose between, side by side.`,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'A word or two for the take: "Bold", "Quiet", "Photo-led".' },
              html: { type: 'string', description: 'This option\'s design, as for html.' },
              css: { type: 'string', description: 'CSS for this option only. Optional.' },
              palette: { type: 'string', enum: [...PALETTE_NAMES], description: 'This option\'s palette, when it differs. Optional.' },
            },
            required: ['label', 'html'],
          },
        },
      },
      required: ['title'],
    },
    handler: async (args) => {
      if (args === null || typeof args !== 'object') return { ok: false, error: NO_ARGS };
      const a = args as Record<string, unknown>;
      const title = asString(a.title).trim();
      if (!title) return { ok: false, error: 'title was empty' };
      const size = resolveSize(a.size, a.width, a.height);
      if (typeof size === 'string') return { ok: false, error: size };
      const palette = resolvePalette(a.palette);
      if (typeof palette === 'string') return { ok: false, error: palette };
      const paletteName = asString(a.palette).trim().toLowerCase() || 'paper';

      const print = /^(a4|letter)/.test(asString(a.size).toLowerCase()) || !asString(a.size);
      const wanted = Array.isArray(a.formats) ? a.formats.filter((f): f is DesignFormat => f === 'png' || f === 'pdf' || f === 'html') : [];
      const formatsFor = (pages: number): Set<DesignFormat> =>
        new Set<DesignFormat>(wanted.length ? wanted : ['html', 'png', ...(print || pages > 1 ? (['pdf'] as const) : [])]);
      const designMeta = (pages: number, formats: Set<DesignFormat>, paletteKey = paletteName): DesignMeta => ({
        width: size.width,
        height: size.height,
        preset: presetFor(size.width, size.height),
        palette: paletteKey,
        pages,
        formats: [...formats],
      });
      const scale = size.width >= 1600 ? 1 : 2;
      const slug = documentSlug(title);
      const pngName = (page: number, of: number): string => (of > 1 ? `${slug}-${page}.png` : `${slug}.png`);

      if (a.options !== undefined && a.options !== null) {
        return postOptions({ a, title, size, palette, paletteName, formatsFor, designMeta, scale, slug, pngName });
      }

      const parts = held('post_design', title).length;
      const html = heldText('post_design', title, '\n', asString(a.html));
      if (!html.trim()) return { ok: false, error: 'html was empty' };

      const clean = cleanDesignHtml({ html, css: asString(a.css) }, images);
      if (!clean.ok) return { ok: false, error: clean.error };
      const pages = countPages(clean.body);
      const doc = designDocument({ title, body: clean.body, css: clean.css, size, palette });
      const formats = formatsFor(pages);
      const design = designMeta(pages, formats);

      const files: OutFile[] = [];
      const notes: string[] = [];
      if (clean.removed.length) notes.push(`Removed: ${clean.removed.join('; ')}.`);
      if (formats.has('png')) {
        const shown = Math.min(pages, 6);
        const r = renderer ? await renderer.pngPages(doc, { width: size.width, height: size.height, scale, pages: shown }) : null;
        if (r?.ok) {
          r.value.forEach((png, i) => {
            const meta: DesignFileMeta = { design, export: { format: 'png', page: i + 1 } };
            files.push({ name: pngName(i + 1, shown), title: i === 0 ? title : '', data: png, meta: { ...meta } });
          });
          if (pages > shown) notes.push(`PNGs were made for the first ${shown} of ${pages} pages; the PDF has them all.`);
        } else notes.push(renderNote('PNG', r && !r.ok ? r : null));
      }
      if (formats.has('pdf')) {
        const r = renderer ? await renderer.pdf(doc) : null;
        const meta: DesignFileMeta = { design, export: { format: 'pdf', page: null } };
        if (r?.ok) files.push({ name: `${slug}.pdf`, title: files.length ? '' : title, data: r.value, meta: { ...meta } });
        else notes.push(renderNote('PDF', r && !r.ok ? r : null));
      }
      if (formats.has('html')) {
        const meta: DesignFileMeta = { design };
        files.push({ name: `${slug}.html`, title: files.length ? '' : title, data: Buffer.from(doc, 'utf8'), meta: { ...meta } });
      }
      if (files.length === 0) return { ok: false, error: notes.join(' ') };

      const out = await publish(files);
      if (!out.ok) return out;
      store.clear(owner, 'post_design', title);
      return {
        ok: true,
        posted: out.posted,
        pages,
        size: size.label,
        ...(parts ? { joinedParts: parts + 1 } : {}),
        ...(notes.length ? { note: notes.join(' ') } : {}),
      };
    },
  });

  /** post_design with `options`: validated whole, then rendered and posted as versions of one file. */
  async function postOptions(o: {
    a: Record<string, unknown>;
    title: string;
    size: Exclude<ReturnType<typeof resolveSize>, string>;
    palette: Exclude<ReturnType<typeof resolvePalette>, string>;
    paletteName: string;
    formatsFor: (pages: number) => Set<DesignFormat>;
    designMeta: (pages: number, formats: Set<DesignFormat>, paletteKey?: string) => DesignMeta;
    scale: number;
    slug: string;
    pngName: (page: number, of: number) => string;
  }): Promise<Record<string, unknown>> {
    const { a, title, size } = o;
    const raw = a.options;
    if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_DESIGN_OPTIONS) {
      return { ok: false, error: `options takes 2 to ${MAX_DESIGN_OPTIONS} options, each {label, html}. For one design, send html instead.` };
    }
    if (asString(a.html).trim()) return { ok: false, error: 'Send html for one design or options for several, not both.' };
    if (held('post_design', title).length) {
      return { ok: false, error: 'add_part is for one long design. Send each option whole in options, or post them one at a time.' };
    }

    /* Everything is checked before anything renders: one bad option fails the call, not the third of four. */
    const made: Array<{ label: string; doc: string; pages: number; design: DesignMeta }> = [];
    const removed = new Set<string>();
    for (const [i, item] of raw.entries()) {
      const opt = (item ?? {}) as Record<string, unknown>;
      let label = asString(opt.label).replace(/\s+/g, ' ').trim().slice(0, 40) || `Option ${i + 1}`;
      // Two options called "Bold" cannot be told apart in the grid.
      if (made.some((m) => m.label.toLowerCase() === label.toLowerCase())) label = `${label} ${i + 1}`;
      const html = asString(opt.html);
      if (!html.trim()) return { ok: false, error: `Option ${i + 1} (${label}) has no html.` };
      const paletteKey = asString(opt.palette).trim().toLowerCase();
      const pal = paletteKey ? resolvePalette(paletteKey) : o.palette;
      if (typeof pal === 'string') return { ok: false, error: `Option “${label}”: ${pal}` };
      const css = [asString(a.css), asString(opt.css)].filter((c) => c.trim()).join('\n');
      const clean = cleanDesignHtml({ html, css }, images);
      if (!clean.ok) return { ok: false, error: `Option “${label}”: ${clean.error}` };
      clean.removed.forEach((r) => removed.add(r));
      const pages = countPages(clean.body);
      made.push({
        label,
        pages,
        doc: designDocument({ title, body: clean.body, css: clean.css, size, palette: pal }),
        design: o.designMeta(pages, o.formatsFor(pages), paletteKey || o.paletteName),
      });
    }

    const group = randomUUID();
    const files: OutFile[] = [];
    const notes: string[] = [];
    if (removed.size) notes.push(`Removed: ${[...removed].join('; ')}.`);
    let missing: string | null = null;
    for (const [index, m] of made.entries()) {
      const option = { label: m.label, group, index, of: made.length };
      const r = renderer ? await renderer.pngPages(m.doc, { width: size.width, height: size.height, scale: o.scale, pages: 1 }) : null;
      if (r?.ok && r.value[0]) {
        const meta: DesignFileMeta = { design: m.design, option, export: { format: 'png', page: 1 } };
        files.push({ name: o.pngName(1, m.pages), title: '', data: r.value[0], meta: { ...meta } });
      } else missing ??= renderNote('PNG preview', r && !r.ok ? r : null);
      const meta: DesignFileMeta = { design: m.design, option };
      files.push({ name: `${o.slug}.html`, title, data: Buffer.from(m.doc, 'utf8'), meta: { ...meta } });
    }
    if (missing) notes.push(missing);

    const out = await publish(files);
    if (!out.ok) return out;
    const more = made.some((m) => m.design.formats.includes('pdf') || m.pages > 1) ? ', with its PDF and a PNG of every page' : '';
    notes.push(
      `Posted ${made.length} options of ${o.slug}.html side by side. Ask the person which one they want; the one they ` +
        `pick becomes the current version${more}.`,
    );
    return { ok: true, posted: out.posted, options: made.map((m) => m.label), size: size.label, note: notes.join(' ') };
  }

  /* ---------------------------------------------------------------- */
  /* post_slides                                                       */
  /* ---------------------------------------------------------------- */
  tools.push({
    name: 'post_slides',
    description:
      'Make a slide deck: an editable PowerPoint file (.pptx, opens in PowerPoint, Keynote and Google Slides) and a PDF. ' +
      'You write the content; each slide picks a layout that handles the design. Layouts and their fields: ' +
      'title (title, subtitle, kicker, body=footer line); section (title, subtitle, number); bullets (title, bullets); ' +
      'two-column (title, left{title,bullets}, right{title,bullets}); big-number (number, label, body, kicker); ' +
      'stats (title, stats[{value,label}] up to 4); quote (quote, attribution); image (image "attachment:<file>", ' +
      'optional title/body/bullets/caption); chart (title, chart = the lines of a ```chart block, optional body as the ' +
      'takeaway); table (title, table{columns, rows}); steps (title, steps[{title, body}] up to 5); closing (title, subtitle). ' +
      'Every slide can have notes (speaker notes) and kicker (a small label above the title). One idea per slide, at most ' +
      '5 short bullets, titles that state the point ("Churn halved in Q3", not "Churn"). ' +
      'Many slides? Send the first ones with add_part (tool "post_slides", items = slides, same title), then call this with the rest.',
    readOnly: false,
    kind: 'artifact',
    targetFor: (args) => `post_slides ${asString((args as { title?: unknown } | null)?.title).trim() || 'a deck'}`,
    intentionFor: (args) => {
      const title = asString((args as { title?: unknown } | null)?.title).replace(/\s+/g, ' ').trim();
      return title ? `Post the deck “${title}”` : 'Post a slide deck';
    },
    detailFor: (args) => {
      const a = (args ?? {}) as { title?: unknown; slides?: unknown };
      const title = asString(a.title).trim();
      const slides = [...held('post_slides', title).flatMap((p) => p.items ?? []), ...(Array.isArray(a.slides) ? a.slides : [])] as SlideInput[];
      const lines = slides.map((s, i) => `${i + 1}. ${s?.title ?? s?.quote ?? s?.number ?? '(untitled)'} _(${s?.layout ?? (i === 0 ? 'title' : 'bullets')})_`);
      return `**${title || 'Deck'}** — ${slides.length} slides\n\n${lines.join('\n')}`;
    },
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'The deck title. Also the file name and the footer.' },
        theme: { type: 'string', enum: [...PALETTE_NAMES], description: 'Colour theme. Default paper (light); ink, ocean and plum are dark.' },
        slides: {
          type: 'array',
          description: 'The slides, in order -- or, after add_part, the last ones.',
          items: {
            type: 'object',
            properties: {
              layout: { type: 'string', enum: [...SLIDE_LAYOUTS] },
              title: { type: 'string' },
              subtitle: { type: 'string' },
              kicker: { type: 'string' },
              bullets: { type: 'array', items: { type: 'string' } },
              left: { type: 'object', properties: { title: { type: 'string' }, bullets: { type: 'array', items: { type: 'string' } } } },
              right: { type: 'object', properties: { title: { type: 'string' }, bullets: { type: 'array', items: { type: 'string' } } } },
              number: { type: 'string' },
              label: { type: 'string' },
              body: { type: 'string' },
              quote: { type: 'string' },
              attribution: { type: 'string' },
              image: { type: 'string' },
              caption: { type: 'string' },
              chart: { type: 'string' },
              table: {
                type: 'object',
                properties: { columns: { type: 'array', items: { type: 'string' } }, rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } } },
              },
              stats: { type: 'array', items: { type: 'object', properties: { value: { type: 'string' }, label: { type: 'string' } } } },
              steps: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } } } },
              notes: { type: 'string' },
            },
          },
        },
        formats: { type: 'array', items: { type: 'string', enum: ['pptx', 'pdf'] }, description: 'Default both.' },
      },
      required: ['title', 'slides'],
    },
    handler: async (args) => {
      if (args === null || typeof args !== 'object') return { ok: false, error: NO_ARGS };
      const a = args as Record<string, unknown>;
      const title = asString(a.title).trim();
      if (!title) return { ok: false, error: 'title was empty' };
      const parts = held('post_slides', title).length;
      const slides = [...held('post_slides', title).flatMap((p) => p.items ?? []), ...(Array.isArray(a.slides) ? a.slides : [])] as SlideInput[];
      const theme = deckTheme(asString(a.theme));
      if (!theme) return { ok: false, error: `Unknown theme "${asString(a.theme)}". Use one of: ${PALETTE_NAMES.join(', ')}.` };
      const laid = layoutDeck({ title, theme, slides: slides.map((s) => (s && typeof s === 'object' ? s : {})), images });
      if (!laid.ok) return { ok: false, error: laid.error };

      const wanted = Array.isArray(a.formats) ? a.formats.filter((f) => f === 'pptx' || f === 'pdf') : [];
      const formats = new Set<string>(wanted.length ? wanted : ['pptx', 'pdf']);
      const slug = documentSlug(title);
      const files: OutFile[] = [];
      const notes: string[] = [];
      if (formats.has('pptx')) files.push({ name: `${slug}.pptx`, title, data: Buffer.from(deckPptx({ title, author: ctx.bot.name, theme, slides: laid.slides })) });
      if (formats.has('pdf')) {
        const r = renderer ? await renderer.pdf(deckHtml(title, theme, laid.slides)) : null;
        if (r?.ok) files.push({ name: `${slug}.pdf`, title: files.length ? '' : title, data: r.value });
        else notes.push(renderNote('PDF', r && !r.ok ? r : null));
      }
      if (files.length === 0) return { ok: false, error: notes.join(' ') };
      const out = await publish(files);
      if (!out.ok) return out;
      store.clear(owner, 'post_slides', title);
      return { ok: true, posted: out.posted, slides: laid.slides.length, ...(parts ? { joinedParts: parts + 1 } : {}), ...(notes.length ? { note: notes.join(' ') } : {}) };
    },
  });

  /* ---------------------------------------------------------------- */
  /* post_spreadsheet                                                  */
  /* ---------------------------------------------------------------- */
  tools.push({
    name: 'post_spreadsheet',
    description:
      'Deliver a spreadsheet: an Excel file (.xlsx, opens in Excel, Numbers, Google Sheets, LibreOffice) and a .csv per ' +
      'sheet. Give each sheet named columns and rows of cells. Cells are text, numbers, true/false or empty; a text cell ' +
      'starting with "=" is a formula (=SUM(B2:B13), =B2*C2, =IF(D2>0,"up","down"), =Sheet2!B4). Row 1 is the header, so ' +
      'data starts on row 2. Formulas are checked before anything is posted: every reference must be inside its sheet, ' +
      'and only common functions are allowed. Column formats: ' +
      COLUMN_FORMATS.join(', ') +
      ' (percent cells hold fractions: 0.25 shows 25%; dates as "2026-09-30"), or an Excel format code like "€#,##0". ' +
      'The header is bold and stays in view, columns are sized to fit. Use total_row for a bold totals row at the end. ' +
      'Many rows? Send them in batches with add_part (tool "post_spreadsheet", items = rows, sheet = its name, same title), then call this.',
    readOnly: false,
    kind: 'artifact',
    targetFor: (args) => `post_spreadsheet ${asString((args as { title?: unknown } | null)?.title).trim() || 'a spreadsheet'}`,
    intentionFor: (args) => {
      const title = asString((args as { title?: unknown } | null)?.title).replace(/\s+/g, ' ').trim();
      return title ? `Post the spreadsheet “${title}”` : 'Post a spreadsheet';
    },
    detailFor: (args) => {
      const a = (args ?? {}) as { title?: unknown; sheets?: unknown };
      const sheets = Array.isArray(a.sheets) ? (a.sheets as SheetInput[]) : [];
      const lines = sheets.map((s) => {
        const cols = Array.isArray(s?.columns) ? s.columns.map((c) => (typeof c === 'string' ? c : c?.header)).join(', ') : '';
        return `- **${s?.name ?? 'Sheet'}**: ${Array.isArray(s?.rows) ? s.rows.length : 0} rows — ${cols}`;
      });
      return `**${asString(a.title) || 'Spreadsheet'}**\n\n${lines.join('\n')}`;
    },
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'The workbook title. Also the file name.' },
        sheets: {
          type: 'array',
          description: 'One or more sheets.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Sheet name, up to 31 characters.' },
              columns: {
                type: 'array',
                description: 'The columns, in order.',
                items: {
                  type: 'object',
                  properties: {
                    header: { type: 'string' },
                    format: { type: 'string', description: `${COLUMN_FORMATS.join(', ')}, or an Excel format code.` },
                    width: { type: 'number', description: 'Optional width in characters.' },
                  },
                  required: ['header'],
                },
              },
              rows: {
                type: 'array',
                description: 'Data rows, each a list of cells in column order.',
                items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } },
              },
              total_row: { type: 'boolean', description: 'Style the last row as totals.' },
            },
            required: ['name', 'columns', 'rows'],
          },
        },
        formats: { type: 'array', items: { type: 'string', enum: ['xlsx', 'csv'] }, description: 'Default both.' },
      },
      required: ['title', 'sheets'],
    },
    handler: async (args) => {
      if (args === null || typeof args !== 'object') return { ok: false, error: NO_ARGS };
      const a = args as Record<string, unknown>;
      const title = asString(a.title).trim();
      if (!title) return { ok: false, error: 'title was empty' };
      const raw = Array.isArray(a.sheets) ? (a.sheets as Array<Record<string, unknown>>) : [];
      const pieces = held('post_spreadsheet', title);
      const sheets: SheetInput[] = raw.map((s) => ({
        name: asString(s?.name),
        columns: (Array.isArray(s?.columns) ? s.columns : []) as SheetInput['columns'],
        rows: [] as unknown[][],
        totalRow: s?.total_row === true || s?.totalRow === true,
      }));
      // Held rows go first, onto the sheet they name (or the first one).
      for (const piece of pieces) {
        const target = sheets.find((s) => s.name.toLowerCase() === asString((piece as { sheet?: unknown }).sheet).toLowerCase()) ?? sheets[0];
        if (!target) return { ok: false, error: 'Rows were held with add_part, but this call has no sheets to put them on.' };
        target.rows.push(...((piece.items ?? []) as unknown[][]));
      }
      raw.forEach((s, i) => sheets[i]!.rows.push(...((Array.isArray(s?.rows) ? s.rows : []) as unknown[][])));

      const built = buildSpreadsheet({ title, author: ctx.bot.name, sheets });
      if (!built.ok) return { ok: false, error: built.error };
      const wanted = Array.isArray(a.formats) ? a.formats.filter((f) => f === 'xlsx' || f === 'csv') : [];
      const formats = new Set<string>(wanted.length ? wanted : ['xlsx', 'csv']);
      const slug = documentSlug(title);
      const files: OutFile[] = [];
      const notes: string[] = [];
      if (formats.has('xlsx')) files.push({ name: `${slug}.xlsx`, title, data: Buffer.from(built.xlsx) });
      if (formats.has('csv')) {
        const csvs = built.csv.slice(0, 3);
        for (const c of csvs) {
          files.push({ name: built.csv.length > 1 ? `${slug}-${documentSlug(c.sheet)}.csv` : `${slug}.csv`, title: files.length ? '' : title, data: Buffer.from(c.text, 'utf8') });
        }
        if (built.csv.length > csvs.length) notes.push(`CSV files were made for the first ${csvs.length} sheets; the .xlsx has all ${built.csv.length}.`);
      }
      const out = await publish(files);
      if (!out.ok) return out;
      store.clear(owner, 'post_spreadsheet', title);
      return {
        ok: true,
        posted: out.posted,
        sheets: sheets.map((s) => ({ name: s.name, rows: s.rows.length })),
        ...(notes.length ? { note: notes.join(' ') } : {}),
      };
    },
  });

  /* ---------------------------------------------------------------- */
  /* post_diagram                                                      */
  /* ---------------------------------------------------------------- */
  tools.push({
    name: 'post_diagram',
    description:
      'Draw a diagram from Mermaid source -- a flowchart, sequence, architecture or ER diagram, state machine, Gantt ' +
      'chart, mind map, timeline, journey -- delivered as the .mmd source plus an .svg and a .png. Start with the kind ' +
      '("flowchart LR", "sequenceDiagram", "erDiagram", …). Keep labels short, group related nodes with subgraph, and ' +
      'prefer left-to-right (LR) for pipelines and top-down (TD) for hierarchies.',
    readOnly: false,
    kind: 'artifact',
    targetFor: (args) => `post_diagram ${asString((args as { title?: unknown } | null)?.title).trim() || 'a diagram'}`,
    intentionFor: (args) => {
      const title = asString((args as { title?: unknown } | null)?.title).replace(/\s+/g, ' ').trim();
      return title ? `Post the diagram “${title}”` : 'Post a diagram';
    },
    detailFor: (args) => {
      const a = (args ?? {}) as { title?: unknown; mermaid?: unknown };
      const title = asString(a.title).trim();
      return '```mermaid\n' + heldText('post_diagram', title, '\n', asString(a.mermaid)) + '\n```';
    },
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What it shows, e.g. "Checkout architecture". Also the file name.' },
        mermaid: { type: 'string', description: 'The Mermaid source.' },
        palette: { type: 'string', enum: [...PALETTE_NAMES], description: 'Colours. Default paper.' },
        formats: { type: 'array', items: { type: 'string', enum: ['mmd', 'svg', 'png'] }, description: 'Default all three.' },
      },
      required: ['title', 'mermaid'],
    },
    handler: async (args) => {
      if (args === null || typeof args !== 'object') return { ok: false, error: NO_ARGS };
      const a = args as Record<string, unknown>;
      const title = asString(a.title).trim();
      if (!title) return { ok: false, error: 'title was empty' };
      const source = heldText('post_diagram', title, '\n', asString(a.mermaid)).trim();
      const problem = diagramProblem(source);
      if (problem) return { ok: false, error: problem };
      const palette = resolvePalette(a.palette);
      if (typeof palette === 'string') return { ok: false, error: palette };
      const wanted = Array.isArray(a.formats) ? a.formats.filter((f) => f === 'mmd' || f === 'svg' || f === 'png') : [];
      const formats = new Set<string>(wanted.length ? wanted : ['mmd', 'svg', 'png']);

      const slug = documentSlug(title);
      const notes: string[] = [];
      const drawn: OutFile[] = [];
      if (formats.has('svg') || formats.has('png')) {
        const script = mermaidScript();
        const dark = deckTheme(asString(a.palette))?.dark ?? false;
        const r = renderer && script ? await renderer.mermaid(source, { script, config: mermaidConfig(palette, dark) }) : null;
        if (r && !r.ok && r.reason === 'failed') {
          // Mermaid's own parse error, which names the line: the model can fix it.
          return { ok: false, error: `Mermaid could not draw it: ${r.error}` };
        }
        if (r?.ok) {
          const svg = standaloneSvg(r.value, palette.bg);
          if (formats.has('svg')) drawn.push({ name: `${slug}.svg`, title: '', data: Buffer.from(svg.svg, 'utf8') });
          if (formats.has('png')) {
            const pageFor = diagramPage(svg.svg, svg.width, svg.height, palette.bg);
            const png = await renderer!.png(pageFor.html, { width: pageFor.width, height: pageFor.height, scale: 2 });
            if (png.ok) drawn.push({ name: `${slug}.png`, title: '', data: png.value });
            else notes.push(renderNote('PNG', png));
          }
        } else if (!script) notes.push('No SVG or PNG was made: the diagram library is missing from this install. The source was posted.');
        else notes.push(renderNote('SVG or PNG', r && !r.ok ? r : null));
      }
      const files: OutFile[] = [];
      if (formats.has('mmd')) files.push({ name: `${slug}.mmd`, title, data: Buffer.from(`${source}\n`, 'utf8') });
      files.push(...drawn);
      if (files.length === 0) return { ok: false, error: notes.join(' ') };
      if (!files[0]!.title) files[0]!.title = title;
      const out = await publish(files);
      if (!out.ok) return out;
      store.clear(owner, 'post_diagram', title);
      return { ok: true, posted: out.posted, ...(notes.length ? { note: notes.join(' ') } : {}) };
    },
  });

  /* ---------------------------------------------------------------- */
  /* post_app                                                          */
  /* ---------------------------------------------------------------- */
  /*
   * A small interactive page: a calculator, a checklist, a chart you can
   * filter. It opens in the canvas and runs there in a sandboxed frame -- an
   * opaque origin with no network -- so the most it can do is draw itself and
   * talk to the canvas by postMessage. See outputs/app.ts.
   */
  tools.push({
    name: 'post_app',
    description:
      'Make a small interactive app the person can use right here -- a calculator, a checklist, a filterable table, a ' +
      'chart with controls, a quiz. Write the HTML for the body, plus optional CSS and JavaScript. It runs in a sandbox ' +
      'with no network: no fetch, no remote scripts, fonts or images, no storage shared with the app. Put any data it ' +
      'needs inline in the JavaScript. It opens beside the conversation. To revise it, post again with the same title. ' +
      'Long app? Send the first part of the HTML with add_part (tool "post_app", same title), then call this with the rest.',
    readOnly: false,
    kind: 'artifact',
    targetFor: (args) => `post_app ${asString((args as { title?: unknown } | null)?.title).trim() || 'an app'}`,
    intentionFor: (args) => {
      const title = asString((args as { title?: unknown } | null)?.title).replace(/\s+/g, ' ').trim();
      return title ? `Post the app “${title}”` : 'Post an app';
    },
    detailFor: (args) => {
      const a = (args ?? {}) as { title?: unknown; html?: unknown; css?: unknown; js?: unknown };
      const title = asString(a.title).trim();
      const n = heldText('post_app', title, '\n', asString(a.html)).length + asString(a.css).length + asString(a.js).length;
      return `**${title || 'App'}** — ${n.toLocaleString('en-US')} characters of HTML, CSS and JavaScript, run sandboxed with no network.`;
    },
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What it is, e.g. "Loan calculator". Also the file name.' },
        html: { type: 'string', description: 'The body markup. No <html> or <head> needed.' },
        css: { type: 'string', description: 'Styles. Optional.' },
        js: { type: 'string', description: 'Script, run after the body. Optional. No imports, no network.' },
      },
      required: ['title', 'html'],
    },
    handler: async (args) => {
      if (args === null || typeof args !== 'object') return { ok: false, error: NO_ARGS };
      const a = args as Record<string, unknown>;
      const title = asString(a.title).trim();
      if (!title) return { ok: false, error: 'title was empty' };
      const parts = held('post_app', title).length;
      const html = heldText('post_app', title, '\n', asString(a.html));
      if (!html.trim()) return { ok: false, error: 'html was empty' };
      const built = appDocument({ title, html, css: asString(a.css), js: asString(a.js) });
      if (!built.ok) return { ok: false, error: built.error };
      const name = `${documentSlug(title)}.html`;
      const out = await ctx.publishArtifact({ name, title, mediaType: 'text/html', data: Buffer.from(built.page, 'utf8'), kind: 'app' });
      if (!out.ok) return out;
      store.clear(owner, 'post_app', title);
      return {
        ok: true,
        posted: [name],
        ...(parts ? { joinedParts: parts + 1 } : {}),
        ...(built.removed.length ? { note: `Removed: ${built.removed.join('; ')}. Nothing loads from the network in an app.` } : {}),
      };
    },
  });

  /* ---------------------------------------------------------------- */
  /* add_part                                                          */
  /* ---------------------------------------------------------------- */
  /*
   * READ-ONLY, AND WHY THAT IS HONEST. It posts nothing and changes nothing a
   * person can see: it holds text in memory until the real tool is called, and
   * THAT call is the one that asks, with the whole joined content on its card.
   * Asking for every piece would put six approval cards in front of somebody
   * for one document, each showing a fragment they cannot judge on its own.
   */
  const finishers = [...OUTPUT_TOOL_NAMES, 'post_file'];
  tools.push({
    name: 'add_part',
    description:
      'Hold one piece of a long deliverable, to be joined with the rest when you call the tool that posts it. Use it ' +
      'whenever the whole thing would not fit comfortably in one call (a document over about 2,000 words, a design with ' +
      'many sections, a deck of more than about 10 slides, hundreds of rows). Call it once per piece, in order, with the ' +
      'same tool and title each time; nothing is posted yet. Then call the tool itself with the same title and the last ' +
      'piece. Text pieces (post_document markdown, post_design html, post_diagram mermaid, post_file content) go in text; ' +
      'slides (post_slides) and rows (post_spreadsheet, with sheet) go in items.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        tool: { type: 'string', enum: finishers, description: 'The tool that will post it.' },
        title: { type: 'string', description: 'Exactly the title (for post_file, the filename) you will give that tool.' },
        text: { type: 'string', description: 'A text piece.' },
        items: { type: 'array', items: { type: ['object', 'array'] }, description: 'Slides (objects) or rows (lists of cells).' },
        sheet: { type: 'string', description: 'post_spreadsheet: which sheet these rows belong to.' },
      },
      required: ['tool', 'title'],
    },
    handler: async (args) => {
      if (args === null || typeof args !== 'object') return { ok: false, error: 'No arguments arrived. Send tool, title and the piece.' };
      const a = args as Record<string, unknown>;
      const tool = asString(a.tool);
      if (!finishers.includes(tool)) return { ok: false, error: `tool must be one of: ${finishers.join(', ')}.` };
      const title = asString(a.title).trim();
      if (!title) return { ok: false, error: 'title was empty' };
      const text = typeof a.text === 'string' ? a.text : undefined;
      const items = Array.isArray(a.items) ? a.items : undefined;
      const wantsItems = tool === 'post_slides' || tool === 'post_spreadsheet';
      if (wantsItems && !items?.length) return { ok: false, error: `${tool} pieces go in items (${tool === 'post_slides' ? 'slides' : 'rows'}).` };
      if (!wantsItems && !text?.trim()) return { ok: false, error: 'text was empty.' };
      const piece: DraftPiece & { sheet?: string } = wantsItems ? { items } : { text };
      if (tool === 'post_spreadsheet' && typeof a.sheet === 'string') piece.sheet = a.sheet;
      const out = store.add(owner, tool, title, piece);
      if (!out.ok) return out;
      return {
        ok: true,
        held: out.parts,
        note: `Held piece ${out.parts} for ${tool} “${title}”. Nothing is posted yet. Send the next piece, or call ${tool} with the same title and the last piece to post it all as one.`,
      };
    },
  });

  return tools;
}
