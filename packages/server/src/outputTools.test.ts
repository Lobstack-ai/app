import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Bot, LocalToolSpec } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { createRenderer, type Renderer } from '@harness/browser/render';
import { mediaTypeFor } from './artifacts.js';
import { buildOutputTools } from './outputTools.js';
import { buildLocalTools, contentProblem } from './localTools.js';
import { cleanDesignHtml, countPages, designDocument, renderablePage, resolveSize } from './outputs/design.js';
import { diagramProblem, mermaidScript } from './outputs/diagram.js';
import { DRAFT_LIMITS, DraftStore } from './outputs/drafts.js';
import { buildSpreadsheet } from './outputs/xlsx.js';
import { deckHtml, deckPptx, deckTheme, layoutDeck } from './outputs/slides.js';
import { PALETTES, SIZES } from './outputs/toolkit.js';

/*
 * The delivery tools, checked the way a person would find them broken: a file
 * that will not open, a formula that shows #REF!, a design that fetched
 * something, a long document that could not be posted at all.
 *
 * The browser half runs when a Chromium is on this machine (the sandbox has
 * one at /opt/pw-browsers) and is skipped, not failed, when there is none --
 * the no-browser path has its own test with a renderer that says so.
 */

type Posted = { name: string; title: string; mediaType: string; data: Buffer };

/* ------------------------------------------------------------------ */
/* Helpers                                                               */
/* ------------------------------------------------------------------ */

/** A small XML well-formedness check: tags nest and close, attributes are quoted. */
function wellFormed(xml: string): string | null {
  const body = xml.replace(/^<\?xml[^>]*\?>/, '');
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const between = body.slice(last, m.index);
    if (/[<>]/.test(between)) return `stray < or > near "${between.slice(0, 40)}"`;
    if (/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-f]+;)/i.test(between)) return `bad entity near "${between.slice(0, 40)}"`;
    last = m.index + m[0].length;
    if (!m[2]) continue;
    if (m[1]) {
      if (stack.pop() !== m[2]) return `</${m[2]}> closes the wrong element`;
    } else if (!m[4]) stack.push(m[2]);
  }
  if (/[<>]/.test(body.slice(last))) return 'stray < or > at the end';
  return stack.length ? `unclosed <${stack[stack.length - 1]}>` : null;
}

function checkPackage(zip: Uint8Array, required: string[]): Record<string, string> {
  const files = unzipSync(zip);
  for (const r of required) expect(files[r], `missing part ${r}`).toBeDefined();
  const text: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) {
    if (!/\.(xml|rels)$/.test(name)) continue;
    text[name] = strFromU8(data);
    expect(wellFormed(text[name]!), name).toBeNull();
  }
  // Every part named in [Content_Types].xml exists, and every XML part is typed.
  const types = text['[Content_Types].xml']!;
  for (const m of types.matchAll(/PartName="\/([^"]+)"/g)) expect(files[m[1]!], `typed but missing: ${m[1]}`).toBeDefined();
  // Every relationship target resolves.
  for (const [name, rels] of Object.entries(text)) {
    if (!name.endsWith('.rels')) continue;
    const base = name.replace(/_rels\/[^/]*\.rels$/, '');
    for (const m of rels.matchAll(/Target="([^"]+)"/g)) {
      const parts = (base + m[1]).split('/');
      const out: string[] = [];
      for (const p of parts) (p === '..' ? out.pop() : p && p !== '.' && out.push(p));
      expect(files[out.join('/')], `${name} points at missing ${m[1]}`).toBeDefined();
    }
  }
  return text;
}

const CHROMIUM = ['/opt/pw-browsers/chromium', process.env.HARNESS_BROWSER_EXECUTABLE ?? ''].find((p) => p && existsSync(p));
const SOFFICE = ['/usr/bin/soffice', '/usr/bin/libreoffice'].find((p) => existsSync(p));

let store: Store;
let posted: Posted[];

function tools(opts: { renderer?: Renderer | null; images?: Record<string, { mediaType: string; data: Buffer }>; drafts?: DraftStore } = {}): LocalToolSpec[] {
  const bot = { id: 'bot_1', name: 'Designer', role: 'designs things' } as Bot;
  return buildOutputTools({
    store,
    bot,
    threadId: 'thread_1',
    renderer: opts.renderer ?? null,
    images: (name) => {
      const img = opts.images?.[name];
      return img ? { name, ...img } : null;
    },
    drafts: opts.drafts ?? new DraftStore(),
    publishArtifact: async (f) => {
      posted.push(f);
      return { ok: true, bytes: f.data.length };
    },
  });
}

async function run(list: LocalToolSpec[], name: string, args: unknown): Promise<Record<string, unknown>> {
  const t = list.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return (await t.handler(args, undefined)) as Record<string, unknown>;
}

beforeEach(() => {
  store = openStore({ file: ':memory:', workspaceName: 'Outputs' });
  posted = [];
});

/* A 1x1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/* ------------------------------------------------------------------ */

describe('formats', () => {
  /*
   * "Lobstack bots can render 20+ file formats." Counted, not claimed: each
   * of these is a format some tool delivers, with a real media type rather
   * than octet-stream.
   */
  it('delivers more than twenty formats, each with a real media type', () => {
    const byTool = ['md', 'docx', 'html', 'pdf', 'png', 'svg', 'pptx', 'xlsx', 'csv', 'mmd'];
    const asText = ['json', 'yaml', 'toml', 'xml', 'tsv', 'ics', 'vcf', 'ipynb', 'tex', 'txt', 'py', 'ts', 'js', 'sql', 'sh', 'go', 'rs', 'java', 'rb', 'css'];
    const all = [...new Set([...byTool, ...asText])];
    expect(all.length).toBeGreaterThanOrEqual(20);
    for (const ext of all) expect(mediaTypeFor(`f.${ext}`), ext).not.toBe('application/octet-stream');
    const languages = ['py', 'ts', 'tsx', 'js', 'sql', 'sh', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'cpp', 'cs', 'rb', 'php', 'r', 'lua', 'dart', 'scala', 'sol'];
    expect(languages.length).toBeGreaterThanOrEqual(20);
    for (const ext of languages) expect(mediaTypeFor(`f.${ext}`), ext).toMatch(/^(text|application)\//);
  });

  it('checks the text formats that fail in front of the person', () => {
    expect(contentProblem('a.json', '{"a":1}')).toBeNull();
    expect(contentProblem('a.json', '{a:1}')).toMatch(/not valid JSON/);
    expect(contentProblem('n.ipynb', '{"cells":[],"nbformat":4}')).toBeNull();
    expect(contentProblem('n.ipynb', '{"cells":[]}')).toMatch(/nbformat/);
    expect(contentProblem('e.ics', 'BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR\n')).toBeNull();
    expect(contentProblem('e.ics', 'hello')).toMatch(/VCALENDAR/);
    expect(contentProblem('c.vcf', 'BEGIN:VCARD\nFN:A\nEND:VCARD')).toBeNull();
    expect(contentProblem('i.svg', '<svg><script>alert(1)</script></svg>')).toMatch(/scripts/);
    expect(contentProblem('i.svg', '<svg viewBox="0 0 1 1"><rect/></svg>')).toBeNull();
    expect(contentProblem('x.py', 'print(1)\n')).toBeNull();
  });

  it('post_file writes any text file without a working directory', async () => {
    const bot = { id: 'bot_2', name: 'Coder', role: 'writes code' } as Bot;
    const list = buildLocalTools({
      store,
      bus: { emit: () => undefined } as never,
      bot,
      threadId: 't',
      runId: 'r',
      runMessageId: 'm',
      messageDepth: 0,
      startHandoffRun: async () => ({ threadId: 't2', runId: 'r2' }),
      publishArtifact: async (f) => (posted.push(f), { ok: true, bytes: f.data.length }),
    });
    const file = list.find((t) => t.name === 'post_file')!;
    expect(JSON.stringify(file.parameters)).not.toContain('"path"');
    expect(await file.handler({ filename: 'q.sql', content: 'select 1;' }, undefined)).toMatchObject({ ok: true });
    expect(posted[0]).toMatchObject({ name: 'q.sql', mediaType: 'application/sql' });
    expect(await file.handler({ filename: 'x.py', path: 'x.py' }, undefined)).toMatchObject({ ok: false });
    // Every delivery tool is offered beside it.
    for (const n of ['post_document', 'post_design', 'post_slides', 'post_spreadsheet', 'post_diagram', 'add_part']) {
      expect(list.some((t) => t.name === n), n).toBe(true);
    }
    expect(list.find((t) => t.name === 'add_part')!.readOnly).toBe(true);
    for (const n of ['post_design', 'post_slides', 'post_spreadsheet', 'post_diagram']) {
      expect(list.find((t) => t.name === n)!.kind, n).toBe('artifact');
    }
  });
});

/* ------------------------------------------------------------------ */

describe('designs', () => {
  const images = (name: string) => (name === 'logo.png' ? { name, mediaType: 'image/png', data: PNG } : null);

  it('refuses anything fetched from the internet, naming it', () => {
    const r = cleanDesignHtml({ html: '<img src="https://cdn.example.com/a.png"><div style="background:url(//x.io/b.jpg)"></div>' }, images);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/cdn\.example\.com\/a\.png/);
    expect(!r.ok && r.error).toMatch(/attachment:/);
  });

  it('strips scripts, handlers and web fonts, and keeps the design', () => {
    const r = cleanDesignHtml(
      {
        html: '<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=Inter"><script>x()</script><header onclick="x()" class="hero"><h1>Hi</h1></header>',
        css: '@import url("https://fonts.googleapis.com/css2?family=Inter"); h1{color:red}',
      },
      images,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.body).toBe('<header class="hero"><h1>Hi</h1></header>');
    expect(r.css).not.toMatch(/@import/);
    expect(r.removed.join(' ')).toMatch(/scripts/);
  });

  it('inlines images from this conversation and refuses names it does not have', () => {
    const ok = cleanDesignHtml({ html: '<img src="attachment:logo.png"><div style="background:url(attachment:logo.png)"></div>' }, images);
    expect(ok.ok && ok.body).toMatch(/src="data:image\/png;base64,/);
    expect(ok.ok && ok.body).toMatch(/url\(data:image\/png;base64,/);
    const missing = cleanDesignHtml({ html: '<img src="attachment:other.png">' }, images);
    expect(!missing.ok && missing.error).toMatch(/No image called "other.png"/);
  });

  it('cannot be broken out of its style block', () => {
    const r = cleanDesignHtml({ html: '<p>x</p>', css: 'p{}</style><script>alert(1)</script>' }, images);
    expect(r.ok && r.css).not.toMatch(/<\/style/i);
    const doc = designDocument({ title: 'T', body: '<p>x</p>', css: r.ok ? r.css : '', size: SIZES.a4!, palette: PALETTES.paper! });
    // What is left of the attempt is CSS text inside the one <style> it came in.
    expect(doc.split('<style>').length).toBe(doc.split('</style>').length);
    expect(doc.slice(doc.lastIndexOf('</style>'))).not.toMatch(/<script/);
  });

  it('wraps a single page, keeps several, and sizes the canvas', () => {
    expect(countPages('<p>one</p>')).toBe(1);
    expect(countPages('<section class="page">a</section><section class="page cover">b</section>')).toBe(2);
    const doc = designDocument({ title: 'T', body: '<p>x</p>', css: '', size: SIZES.square!, palette: PALETTES.ink! });
    expect(doc).toContain('<section class="page"><div class="canvas"><p>x</p>');
    expect(doc).toContain('@page{size:1080px 1080px;margin:0}');
    expect(doc).toContain('font-family:"Geist"');
    expect(resolveSize('custom', 300, 5000)).toMatch(/between 200 and 4000/);
    expect(resolveSize('banner', 0, 0)).toMatch(/Unknown size/);
    expect(resolveSize('custom', 1500, 500)).toMatchObject({ width: 1500, height: 500 });
  });

  it('says plainly when there is no browser, and still delivers the page', async () => {
    const noBrowser: Renderer = {
      available: async () => false,
      pdf: async () => ({ ok: false, reason: 'no-browser', error: 'none' }),
      png: async () => ({ ok: false, reason: 'no-browser', error: 'none' }),
      pngPages: async () => ({ ok: false, reason: 'no-browser', error: 'none' }),
      mermaid: async () => ({ ok: false, reason: 'no-browser', error: 'none' }),
      close: async () => undefined,
    };
    const list = tools({ renderer: noBrowser });
    const r = await run(list, 'post_design', { title: 'Poster', html: '<h1 class="display">Hi</h1>' });
    expect(r.ok).toBe(true);
    expect(r.posted).toEqual(['poster.html']);
    expect(String(r.note)).toMatch(/Chrome, Microsoft Edge or Chromium/);

    const doc = await run(list, 'post_document', { title: 'Memo', markdown: 'x', formats: ['md', 'pdf'] });
    expect(doc).toMatchObject({ ok: true, posted: ['memo.md'] });
    expect(String(doc.note)).toMatch(/No PDF was made/);

    const d = await run(list, 'post_diagram', { title: 'Flow', mermaid: 'flowchart LR\n a-->b' });
    expect(d).toMatchObject({ ok: true, posted: ['flow.mmd'] });
  });
});

/* ------------------------------------------------------------------ */

describe('spreadsheets', () => {
  const base = (rows: unknown[][], extra: Record<string, unknown> = {}) => ({
    title: 'Revenue',
    sheets: [{ name: 'Months', columns: [{ header: 'Month', format: 'date' }, { header: 'Amount', format: 'currency' }, { header: 'Share', format: 'percent' }], rows, ...extra }],
  });

  it('refuses a formula that points outside its sheet, naming the cell', () => {
    const r = buildSpreadsheet(base([['2026-01-01', 10, '=B2/B9']]));
    expect(!r.ok && r.error).toMatch(/Months!C2: B9 is outside "Months"/);
    const col = buildSpreadsheet(base([['2026-01-01', 10, '=Z2']]));
    expect(!col.ok && col.error).toMatch(/Z2 is outside/);
  });

  it('refuses unknown functions, missing sheets, circular formulas and broken brackets', () => {
    expect(buildSpreadsheet(base([['a', 1, '=FOOBAR(B2)']]))).toMatchObject({ ok: false, error: expect.stringMatching(/FOOBAR is not a function/) });
    expect(buildSpreadsheet(base([['a', 1, '=Other!A1']]))).toMatchObject({ ok: false, error: expect.stringMatching(/no sheet called "Other"/) });
    expect(buildSpreadsheet(base([['a', 1, '=SUM(C2:C3)'], ['b', 2, 3]]))).toMatchObject({ ok: false, error: expect.stringMatching(/circular/) });
    expect(buildSpreadsheet(base([['a', '=C2', '=B2']]))).toMatchObject({ ok: false, error: expect.stringMatching(/circle/) });
    expect(buildSpreadsheet(base([['a', 1, '=SUM(B2']]))).toMatchObject({ ok: false, error: expect.stringMatching(/brackets/) });
    expect(buildSpreadsheet(base([['a', 1, 2, 3]]))).toMatchObject({ ok: false, error: expect.stringMatching(/3 columns/) });
  });

  it('writes a workbook that opens: parts, frozen header, formats, formulas with values', () => {
    const r = buildSpreadsheet({
      title: 'Revenue',
      sheets: [
        { name: 'Months', totalRow: true, columns: [{ header: 'Month', format: 'date' }, { header: 'Amount', format: 'currency' }, { header: 'Share', format: 'percent' }],
          rows: [['2026-01-01', 100, '=B2/B$4'], ['2026-02-01', '1,300', '=B3/B$4'], ['Total', '=SUM(B2:B3)', '=SUM(C2:C3)']] },
        { name: 'Q&A <notes>', columns: ['Question', 'Answer'], rows: [['Total from other sheet', "=Months!B4"], ['"quoted" & <tag>', true]] },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = checkPackage(r.xlsx, ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
    const s1 = text['xl/worksheets/sheet1.xml']!;
    expect(s1).toContain('state="frozen"');
    expect(s1).toContain('<autoFilter ref="A1:C3"/>');
    expect(s1).toContain('<f>SUM(B2:B3)</f><v>1400</v>');
    expect(s1).toMatch(/<c r="A2" s="\d+"><v>46023<\/v><\/c>/); // 2026-01-01 as a date serial
    expect(text['xl/styles.xml']).toContain('formatCode="0.0%"');
    expect(text['xl/workbook.xml']).toContain('fullCalcOnLoad="1"');
    expect(text['xl/worksheets/sheet2.xml']).toContain('<f>Months!B4</f><v>1400</v>');
    expect(r.csv[0]!.text.split('\r\n')[2]).toBe('2026-02-01,1300,0.9285714286');
    expect(r.csv[1]!.text).toContain('"""quoted"" & <tag>",TRUE');
  });

  it('caps sheets and rows', () => {
    const many = Array.from({ length: 13 }, (_, i) => ({ name: `S${i}`, columns: ['a'], rows: [] }));
    expect(buildSpreadsheet({ title: 'x', sheets: many })).toMatchObject({ ok: false });
    expect(buildSpreadsheet({ title: 'x', sheets: [{ name: 'a', columns: ['a'], rows: Array.from({ length: 20_001 }, () => [1]) }] })).toMatchObject({ ok: false });
  });

  it('posts .xlsx and .csv through the tool', async () => {
    const r = await run(tools(), 'post_spreadsheet', base([['2026-01-01', 1, '=B2/B2']]));
    expect(r).toMatchObject({ ok: true, posted: ['revenue.xlsx', 'revenue.csv'] });
  });
});

/* ------------------------------------------------------------------ */

describe('slides', () => {
  const theme = deckTheme('paper')!;
  const deck = [
    { layout: 'title', title: 'Northwind', subtitle: 'Seed round', notes: 'Open with the story.' },
    { layout: 'bullets', title: 'Why now', bullets: ['One', '**Two** matters', 'Three'] },
    { layout: 'chart', title: 'Growth', chart: 'type: bar\nlabels: Q1, Q2\nseries: Revenue = 1, 2' },
    { layout: 'table', title: 'Plans', table: { columns: ['Plan', 'Price'], rows: [['Pro', '$20']] } },
    { layout: 'image', title: 'The roastery', image: 'attachment:logo.png' },
    { layout: 'stats', title: 'Numbers', stats: [{ value: '97%', label: 'retention' }] },
  ];
  const images = (name: string) => (name === 'logo.png' ? { name, mediaType: 'image/png', data: PNG } : null);

  it('validates each slide against its layout, by number', () => {
    expect(layoutDeck({ title: 'x', theme, slides: [{ layout: 'wat' }], images })).toMatchObject({ ok: false, error: expect.stringMatching(/Slide 1: "wat" is not a layout/) });
    expect(layoutDeck({ title: 'x', theme, slides: [{ layout: 'title', title: 'a' }, { layout: 'bullets', title: 'b' }], images })).toMatchObject({ ok: false, error: expect.stringMatching(/Slide 2 \(bullets\) needs bullets/) });
    expect(layoutDeck({ title: 'x', theme, slides: [{ layout: 'chart', title: 'c', chart: 'nonsense' }], images })).toMatchObject({ ok: false, error: expect.stringMatching(/did not parse/) });
    expect(layoutDeck({ title: 'x', theme, slides: [{ layout: 'image', image: 'https://x.io/a.png' }], images })).toMatchObject({ ok: false, error: expect.stringMatching(/attached to this conversation/) });
    expect(layoutDeck({ title: 'x', theme, slides: Array.from({ length: 41 }, () => ({ layout: 'title', title: 't' })), images })).toMatchObject({ ok: false });
    expect(layoutDeck({ title: 'x', theme, slides: [{ layout: 'bullets', title: 't', bullets: Array.from({ length: 8 }, () => 'b') }], images })).toMatchObject({ ok: false, error: expect.stringMatching(/at most 7/) });
  });

  it('writes an editable deck: title placeholders, notes, a native chart with its workbook, a table, a picture', () => {
    const laid = layoutDeck({ title: 'Northwind', theme, slides: deck, images });
    expect(laid.ok).toBe(true);
    if (!laid.ok) return;
    const zip = deckPptx({ title: 'Northwind', author: 'Bot', theme, slides: laid.slides });
    const text = checkPackage(zip, [
      'ppt/presentation.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml',
      'ppt/slides/slide1.xml', 'ppt/slides/slide6.xml', 'ppt/notesMasters/notesMaster1.xml', 'ppt/notesSlides/notesSlide1.xml',
      'ppt/charts/chart1.xml', 'ppt/embeddings/Workbook1.xlsx', 'ppt/media/image1.png', 'docProps/core.xml',
    ]);
    expect(text['ppt/slides/slide1.xml']).toContain('<p:ph type="title"/>');
    expect(text['ppt/slides/slide2.xml']).toMatch(/b="1"[^>]*>.*<a:t>Two<\/a:t>/);
    expect(text['ppt/slides/slide4.xml']).toContain('<a:tbl>');
    expect(text['ppt/notesSlides/notesSlide1.xml']).toContain('Open with the story.');
    expect(text['ppt/presentation.xml']!.match(/<p:sldId /g)).toHaveLength(6);

    // The PDF HTML and editable deck must resolve the same fallback faces.
    expect(text['ppt/theme/theme1.xml']).toContain('<a:majorFont><a:latin typeface="Arial"');
    expect(text['ppt/theme/theme1.xml']).toContain('<a:minorFont><a:latin typeface="Arial"');
    expect(text['ppt/theme/theme1.xml']).not.toContain('Aptos');
    const html = deckHtml('Northwind', theme, laid.slides);
    expect(html).toContain('--font-sans:"Arial",sans-serif');
    expect(html).toContain('--font-mono:"Consolas",monospace');
  });

  it.skipIf(!SOFFICE)('opens in LibreOffice (converted to PDF as a smoke test)', () => {
    const laid = layoutDeck({ title: 'Northwind', theme: deckTheme('ink')!, slides: deck, images });
    if (!laid.ok) throw new Error(laid.error);
    const dir = mkdtempSync(join(tmpdir(), 'deck-'));
    try {
      writeFileSync(join(dir, 'deck.pptx'), deckPptx({ title: 'Northwind', author: 'Bot', theme: deckTheme('ink')!, slides: laid.slides }));
      const sheet = buildSpreadsheet({ title: 'x', sheets: [{ name: 'A', columns: ['a', 'b'], rows: [[1, '=A2*2']] }] });
      if (sheet.ok) writeFileSync(join(dir, 'sheet.xlsx'), sheet.xlsx);
      spawnSync(SOFFICE!, ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, join(dir, 'deck.pptx'), join(dir, 'sheet.xlsx')], { timeout: 150_000 });
      expect(readFileSync(join(dir, 'deck.pdf')).subarray(0, 4).toString()).toBe('%PDF');
      expect(readFileSync(join(dir, 'sheet.pdf')).subarray(0, 4).toString()).toBe('%PDF');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});

/* ------------------------------------------------------------------ */

describe('diagrams', () => {
  it('knows Mermaid from not-Mermaid before any browser starts', () => {
    expect(diagramProblem('flowchart LR\n a-->b')).toBeNull();
    expect(diagramProblem('%% comment\nsequenceDiagram\n A->>B: hi')).toBeNull();
    expect(diagramProblem('a --> b')).toMatch(/starts with its kind/);
    expect(diagramProblem('flowchart LR\n click a call alert()')).toMatch(/click/);
    expect(diagramProblem('')).toMatch(/empty/);
  });

  it('ships the diagram library', () => {
    expect(mermaidScript()?.length ?? 0).toBeGreaterThan(1_000_000);
  });
});

/* ------------------------------------------------------------------ */

describe('long content in pieces', () => {
  it('joins held parts into one document, and shows the whole thing on the card', async () => {
    const drafts = new DraftStore();
    const list = tools({ drafts });
    expect(await run(list, 'add_part', { tool: 'post_document', title: 'Big report', text: '## Part one\n\nAlpha.' })).toMatchObject({ ok: true, held: 1 });
    expect(await run(list, 'add_part', { tool: 'post_document', title: 'Big  report', text: '## Part two\n\nBeta.' })).toMatchObject({ ok: true, held: 2 });
    const post = list.find((t) => t.name === 'post_document')!;
    expect(await post.detailFor!({ title: 'Big report', markdown: '## Part three\n\nGamma.' })).toBe(
      '# Big report\n\n## Part one\n\nAlpha.\n\n## Part two\n\nBeta.\n\n## Part three\n\nGamma.',
    );
    const r = await run(list, 'post_document', { title: 'Big report', markdown: '## Part three\n\nGamma.', formats: ['md'] });
    expect(r).toMatchObject({ ok: true, posted: ['big-report.md'], joinedParts: 3 });
    expect(posted[0]!.data.toString()).toContain('Alpha.\n\n## Part two\n\nBeta.\n\n## Part three');
    // Posted, so the draft is gone: the next document with that title starts clean.
    await run(list, 'post_document', { title: 'Big report', markdown: 'Only this.', formats: ['md'] });
    expect(posted[1]!.data.toString()).toBe('# Big report\n\nOnly this.');
  });

  it('joins slides and rows as items', async () => {
    const list = tools();
    await run(list, 'add_part', { tool: 'post_slides', title: 'Deck', items: [{ layout: 'title', title: 'One' }] });
    const deck = await run(list, 'post_slides', { title: 'Deck', slides: [{ layout: 'bullets', title: 'Two', bullets: ['b'] }], formats: ['pptx'] });
    expect(deck).toMatchObject({ ok: true, slides: 2 });

    await run(list, 'add_part', { tool: 'post_spreadsheet', title: 'Sheet', sheet: 'Data', items: [[1], [2]] });
    const sheet = await run(list, 'post_spreadsheet', { title: 'Sheet', sheets: [{ name: 'Data', columns: ['n'], rows: [[3], ['=SUM(A2:A4)']] }], formats: ['csv'] });
    expect(sheet).toMatchObject({ ok: true });
    expect(posted.at(-1)!.data.toString()).toBe('n\r\n1\r\n2\r\n3\r\n6\r\n');
    expect(await run(list, 'add_part', { tool: 'post_slides', title: 'X', text: 'no' })).toMatchObject({ ok: false });
  });

  it('keeps a draft when the final call fails, so it can be fixed and sent again', async () => {
    const list = tools();
    await run(list, 'add_part', { tool: 'post_design', title: 'Poster', text: '<h1>Top</h1>' });
    expect(await run(list, 'post_design', { title: 'Poster', html: '<img src="https://x.io/a.png">' })).toMatchObject({ ok: false });
    const r = await run(list, 'post_design', { title: 'Poster', html: '<p>Bottom</p>', formats: ['html'] });
    expect(r).toMatchObject({ ok: true, joinedParts: 2 });
    expect(posted[0]!.data.toString()).toContain('<h1>Top</h1>\n<p>Bottom</p>');
  });

  it('is bounded: parts per draft, drafts per bot, and an hour', () => {
    let now = 0;
    const d = new DraftStore(() => now);
    for (let i = 0; i < DRAFT_LIMITS.parts; i++) expect(d.add('o', 'post_document', 't', { text: 'x' }).ok).toBe(true);
    expect(d.add('o', 'post_document', 't', { text: 'x' })).toMatchObject({ ok: false, error: expect.stringMatching(/most/) });
    for (let i = 1; i < DRAFT_LIMITS.draftsPerOwner; i++) d.add('o', 'post_document', `t${i}`, { text: 'x' });
    expect(d.add('o', 'post_document', 'one-more', { text: 'x' })).toMatchObject({ ok: false, error: expect.stringMatching(/unfinished drafts/) });
    expect(d.add('o', 'post_document', 'big', { text: 'x'.repeat(DRAFT_LIMITS.chars + 1) }).ok).toBe(false);
    now += DRAFT_LIMITS.ttlMs + 1;
    expect(d.peek('o', 'post_document', 't')).toEqual([]);
    // Another bot's drafts are its own.
    d.add('a', 'post_document', 'same', { text: '1' });
    expect(d.peek('b', 'post_document', 'same')).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */

describe.skipIf(!CHROMIUM)('rendering with a real browser', () => {
  const renderer = createRenderer({ targets: () => [{ kind: 'executable', executablePath: CHROMIUM!, label: 'test chromium' }] });
  afterAll(() => renderer.close());

  it('prints documents, designs and decks to PDF, and designs to one PNG per page', async () => {
    const list = tools({ renderer });
    const doc = await run(list, 'post_document', { title: 'Report', markdown: '## A\n\n```chart\ntype: bar\nlabels: a, b\nseries: s = 1, 2\n```', formats: ['html', 'pdf'], theme: 'report' });
    expect(doc).toMatchObject({ ok: true, posted: ['report.html', 'report.pdf'] });
    expect(posted[1]!.data.subarray(0, 5).toString()).toBe('%PDF-');

    posted = [];
    const design = await run(list, 'post_design', {
      title: 'Kit',
      size: 'og',
      html: '<section class="page"><div class="canvas"><h1 class="display">One</h1></div></section><section class="page"><div class="canvas">Two</div></section>',
    });
    expect(design).toMatchObject({ ok: true, pages: 2 });
    expect(posted.map((p) => p.name)).toEqual(['kit-1.png', 'kit-2.png', 'kit.pdf', 'kit.html']);
    const png = posted[0]!.data;
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    // 1200×630 at 2x.
    expect(png.readUInt32BE(16)).toBe(2400);
    expect(png.readUInt32BE(20)).toBe(1260);

    posted = [];
    const deck = await run(list, 'post_slides', { title: 'Deck', theme: 'ocean', slides: [{ layout: 'title', title: 'Hello' }, { layout: 'quote', quote: 'Short and true.' }] });
    expect(deck).toMatchObject({ ok: true, posted: ['deck.pptx', 'deck.pdf'] });
  }, 120_000);

  it('draws Mermaid to a standalone SVG and a PNG, and passes its parse errors back', async () => {
    const list = tools({ renderer });
    const ok = await run(list, 'post_diagram', { title: 'Flow', mermaid: 'flowchart LR\n  a[Start] --> b[Finish]' });
    expect(ok).toMatchObject({ ok: true, posted: ['flow.mmd', 'flow.svg', 'flow.png'] });
    const svg = posted[1]!.data.toString();
    expect(svg).toMatch(/^<\?xml/);
    expect(svg).toMatch(/<svg[^>]* width="\d+" height="\d+"/);
    expect(svg).not.toMatch(/<foreignObject/);
    expect(svg).toContain('Finish');
    const bad = await run(list, 'post_diagram', { title: 'Bad', mermaid: 'flowchart LR\n a -->' });
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/Mermaid could not draw it/) });
  }, 120_000);

  it('renders a preview of each option, and a person’s resized page at its new size', async () => {
    const list = tools({ renderer });
    const r = await run(list, 'post_design', {
      title: 'Card',
      size: 'square',
      options: [
        { label: 'Bold', html: '<h1 class="display">Bold</h1>', palette: 'ink' },
        { label: 'Quiet', html: '<p class="lede">Quiet</p>' },
      ],
    });
    expect(r).toMatchObject({ ok: true, options: ['Bold', 'Quiet'] });
    expect(posted.map((p) => p.name)).toEqual(['card.png', 'card.html', 'card.png', 'card.html']);
    const [bold, quiet] = [posted[0]!.data, posted[2]!.data];
    expect(bold.readUInt32BE(16)).toBe(2160); // 1080 at 2x
    expect(bold.equals(quiet)).toBe(false);

    // What a person's edit is rendered from: their whole page, resized in place.
    const page = posted[1]!.data.toString('utf8').replace('--w:1080px;--h:1080px', '--w:1080px;--h:1920px').replace('@page{size:1080px 1080px', '@page{size:1080px 1920px');
    const made = await renderer.pngPages(renderablePage(page), { width: 1080, height: 1920, scale: 1, pages: 1 });
    expect(made.ok && made.value[0]!.readUInt32BE(20)).toBe(1920);
  }, 120_000);

  it('never lets a page reach the network', async () => {
    const r = await renderer.png('<!doctype html><body style="margin:0"><img src="http://127.0.0.1:9/x.png" style="width:10px;height:10px"></body>', { width: 50, height: 50, scale: 1 });
    expect(r.ok).toBe(true);
  }, 60_000);
});
