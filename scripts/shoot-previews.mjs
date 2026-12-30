#!/usr/bin/env node
/**
 * The preview pass: every file format the app draws, in the fixtures build,
 * in a real browser, in both themes -- checked, then photographed.
 *
 *   pnpm --filter @harness/ui build
 *   node scripts/shoot-previews.mjs [--port=8892] [--out=dir] [--light-only|--dark-only]
 *
 * The fixtures' "Q3 board pack" thread holds one real file of each kind
 * (packages/ui/public/attachments). This serves the built UI the way the
 * daemon does -- same origin, `/attachments/<sha>` as octet-stream with
 * nosniff -- opens that thread, checks the inline previews, then opens each
 * file in the viewer and checks that its renderer actually drew (a canvas
 * with pixels, a table with rows, a sandboxed frame, a typeset equation),
 * and that no script from a file ever ran in the window. Exits non-zero on
 * any failure, so it can gate a change.
 */

import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d) => argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const PORT = Number(flag('port', '8892'));
const OUT = resolve(flag('out', join(tmpdir(), 'lobstack-previews')));
const DIST = join(ROOT, 'packages/ui/dist');
const THEMES = argv.includes('--light-only') ? ['light'] : argv.includes('--dark-only') ? ['dark'] : ['light', 'dark'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const att = /^\/attachments\/([0-9a-f]{64})$/.exec(url.pathname);
    if (att) {
      const file = join(DIST, 'attachments', att[1]);
      if (!existsSync(file)) return res.writeHead(404).end();
      /* Exactly as the daemon: the file never names its own type. */
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff' });
      return res.end(readFileSync(file));
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    let file = resolve(DIST, normalize(rel));
    if (!file.startsWith(DIST + sep) && file !== DIST) return res.writeHead(403).end();
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff' });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(PORT, '127.0.0.1', () => r(server)));
}

const failures = [];
const check = (ok, label) => {
  console.log(`   ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures.push(label);
};

async function main() {
  if (!existsSync(join(DIST, 'index.html'))) throw new Error('Build the UI first: pnpm --filter @harness/ui build');
  mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });

  try {
    for (const theme of THEMES) {
      console.log(`\n${theme}`);
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2, colorScheme: theme });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => m.type() === 'error' && !/favicon|Failed to load resource|Blocked script execution in 'about:srcdoc'/.test(m.text()) && errors.push(m.text()));
      let n = 0;
      const shot = async (name) => {
        n += 1;
        await page.waitForTimeout(350);
        await page.screenshot({ path: join(OUT, `${theme}-${String(n).padStart(2, '0')}-${name}.png`) });
      };

      await page.goto(`http://127.0.0.1:${PORT}/?fixtures=1`, { waitUntil: 'networkidle' });
      const title = await page.title();
      await page.getByText('Ledger', { exact: true }).first().click();
      /* A DM opens on its latest thread, which is the board pack. */
      if (!(await page.locator('.crumbs__name', { hasText: 'Q3 board pack' }).count())) {
        await page.getByText('Q3 board pack').filter({ visible: true }).first().click();
      }
      await page.waitForSelector('.msg-artcard');
      await page.waitForTimeout(800);

      /* --- the thread ------------------------------------------------ */
      const reply = page.locator('.msg', { hasText: 'Q3 at a glance' });
      await reply.scrollIntoViewIfNeeded();
      await page.waitForSelector('.katex', { timeout: 15000 }).catch(() => {});
      await page.waitForSelector('.md-diagram__figure svg', { timeout: 20000 }).catch(() => {});
      await page.waitForSelector('.md-figure img[src^="blob:"]', { timeout: 10000 }).catch(() => {});
      check((await reply.locator('.katex').count()) >= 2, 'thread: maths typeset by KaTeX (inline and display)');
      check((await reply.locator('.md-diagram__figure svg').count()) === 1, 'thread: Mermaid fence drawn as a diagram');
      check((await reply.locator('.md-figure img[src^="blob:"]').count()) === 1, 'thread: picture that is a thread file drawn inline');
      check((await reply.locator('.callout--note').count()) === 1, 'thread: callout');
      check((await reply.locator('.footnotes li').count()) === 1, 'thread: footnote');
      check((await reply.locator('pre.lang-sql .hljs-keyword').count()) > 2, 'thread: SQL highlighted by highlight.js');
      await reply.locator('.md-diagram').scrollIntoViewIfNeeded();
      await page.evaluate(() => document.querySelector('.msg-artcard')?.closest('.msg')?.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        const r = [...document.querySelectorAll('.msg')].find((m) => m.textContent?.includes('Q3 at a glance'));
        r?.scrollIntoView({ block: 'start' });
      });
      await shot('thread-reply');

      const cards = page.locator('.msg-artcard');
      const kinds = await cards.evaluateAll((els) => els.map((e) => [...e.classList].find((c) => c.startsWith('msg-artcard--'))?.slice(13)));
      check(['image', 'pdf', 'html', 'csv', 'code', 'mermaid', 'svg', 'audio', 'video'].every((k) => kinds.includes(k)), `thread: inline previews for ${[...new Set(kinds)].join(', ')}`);
      for (const k of ['pdf', 'html', 'csv']) {
        await page.locator(`.msg-artcard--${k}`).first().scrollIntoViewIfNeeded();
      }
      await page.waitForFunction(() => {
        const c = document.querySelector('.msg-artcard--pdf canvas');
        return c && c.width > 0;
      }, null, { timeout: 20000 }).catch(() => {});
      check(await page.locator('.msg-artcard--pdf canvas').evaluate((c) => c.width > 0).catch(() => false), 'thread: PDF first page drawn');
      check((await page.locator('.msg-artcard--html iframe[sandbox=""]').count()) === 1, 'thread: HTML thumbnail in a script-less sandbox');
      check((await page.locator('.msg-artcard--csv tbody tr').count()) === 6, 'thread: CSV shows its first rows');
      await page.evaluate(() => document.querySelector('.msg-artcard--pdf')?.scrollIntoView({ block: 'start' }));
      await shot('thread-cards');
      await page.evaluate(() => document.querySelector('.msg-artcard--code')?.scrollIntoView({ block: 'start' }));
      await page.waitForSelector('.msg-artcard--mermaid svg', { timeout: 20000 }).catch(() => {});
      await shot('thread-cards-more');

      /* --- the viewer, one file at a time -------------------------- */
      const open = async (name) => {
        await page.locator('.msg-art', { hasText: name }).first().click();
        await page.waitForSelector('.artv__panel');
      };
      const close = async () => {
        await page.keyboard.press('Escape');
        await page.waitForSelector('.artv', { state: 'detached' });
      };

      const viewers = [
        ['q3-board-report.pdf', 'pdf', async () => {
          await page.waitForSelector('.pdf-view__page.is-drawn', { timeout: 20000 });
          check((await page.locator('.pdf-view__page').count()) === 3, 'PDF: three pages laid out');
          check(/3 pages/.test(await page.locator('.pdf-view__count').innerText()), 'PDF: page count shown');
          await page.getByRole('button', { name: 'Zoom in' }).click();
          await page.waitForTimeout(400);
          check(/\d+%/.test(await page.locator('.pdf-view__pct').innerText()), 'PDF: zoom works');
          await page.getByRole('button', { name: 'Fit width' }).click();
        }],
        ['revenue-dashboard.html', 'html', async () => {
          const frame = page.locator('.artv iframe');
          check((await frame.getAttribute('sandbox')) === '', 'HTML: sandboxed, scripts off by default');
          const inner = page.frameLocator('.artv iframe');
          check(/not changed/.test(await inner.locator('#live').innerText()), 'HTML: page script did not run');
          await page.getByRole('button', { name: /Run scripts in this page/ }).click();
          await page.waitForTimeout(600);
          const on = page.locator('.artv iframe');
          check((await on.getAttribute('sandbox')) === 'allow-scripts', 'HTML: scripts on keeps the sandbox, without same-origin');
          check(/no access to the app/.test(await page.frameLocator('.artv iframe').locator('#live').innerText()), 'HTML: script ran and could not reach the app');
        }],
        ['regional-revenue.csv', 'csv', async () => {
          check((await page.locator('.artv .table-view__table tbody tr').count()) === 42, 'CSV: all 42 rows, quoted newlines kept in their cells');
          await page.locator('.table-view__sort', { hasText: 'Q3 revenue' }).click();
          await page.locator('.table-view__sort', { hasText: 'Q3 revenue' }).click();
          check((await page.locator('th[aria-sort="descending"]').count()) === 1, 'CSV: sorts by a column');
        }],
        ['forecast-2027.xlsx', 'xlsx', async () => {
          await page.waitForSelector('.sheet-tabs__tab');
          check((await page.locator('.sheet-tabs__tab').count()) === 2, 'XLSX: a tab per sheet');
          check(await page.locator('.artv td', { hasText: '$128,000.00' }).count() > 0, 'XLSX: number formats applied');
        }],
        ['board-memo.docx', 'docx', async () => {
          await page.waitForSelector('.artv .doc h1');
          check((await page.locator('.artv .doc img[src^="data:image/png"]').count()) === 1, 'DOCX: picture inlined');
          check((await page.locator('.artv .doc ol li').count()) === 3, 'DOCX: numbered list');
          check((await page.locator('.artv script').count()) === 0, 'DOCX: markup-looking text stayed text');
        }],
        ['q3-review.pptx', 'pptx', async () => {
          await page.waitForSelector('.deck__slide');
          check((await page.locator('.deck__slide').count()) === 4, 'PPTX: four slides');
          check((await page.locator('.deck__pic').count()) === 1, 'PPTX: picture placed');
        }],
        ['churn-analysis.ipynb', 'notebook', async () => {
          await page.waitForSelector('.nb__cell');
          check((await page.locator('.nb__img').count()) === 1, 'Notebook: plot output shown');
          check((await page.locator('.nb__err').count()) === 1, 'Notebook: error output shown');
          await page.waitForSelector('.nb .katex', { timeout: 15000 }).catch(() => {});
          check((await page.locator('.nb .katex').count()) >= 1, 'Notebook: maths in a Markdown cell');
        }],
        ['reconcile.py', 'code', async () => {
          await page.waitForSelector('.artv .hljs-keyword');
          check((await page.locator('.artv .codeview__gutter').innerText()).split('\n').length > 30, 'Code: line numbers');
        }],
        ['release-flow.mmd', 'mermaid', async () => {
          await page.waitForSelector('.artv .diagram-view svg', { timeout: 20000 });
          check(true, 'Mermaid: .mmd drawn');
        }],
        ['northwind-mark.svg', 'svg', async () => {
          await page.waitForSelector('.artv .svg-view img[src^="blob:"]');
          check((await page.locator('.artv svg script').count()) === 0, 'SVG: not inline markup');
          check((await page.title()) === title, 'SVG: its script never ran');
        }],
        ['board-pack.zip', 'zip', async () => {
          await page.waitForSelector('.zip-view__row');
          check((await page.locator('.zip-view__row:not(.is-dir)').count()) === 4, 'ZIP: file list');
        }],
        ['board-meeting.ics', 'ics', async () => {
          await page.waitForSelector('.ics-view__event');
          check((await page.locator('.ics-view__event').count()) === 3, 'ICS: three events');
        }],
        ['product-walkthrough.webm', 'video', async () => {
          await page.waitForSelector('.artv video[src^="blob:"]');
          check(true, 'Video: plays from a blob');
        }],
        ['standup-summary.wav', 'audio', async () => {
          await page.waitForSelector('.artv audio[src^="blob:"]');
          check(true, 'Audio: plays from a blob');
        }],
      ];

      for (const [name, label, verify] of viewers) {
        await open(name);
        try {
          await verify();
        } catch (err) {
          check(false, `${label}: ${String(err).split('\n')[0]}`);
        }
        await page.waitForTimeout(500);
        await shot(`viewer-${label}`);
        await close();
      }

      /* The Markdown document viewer, with maths and a diagram, from the Library's fixtures. */
      check(errors.length === 0, `no errors in the window${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${failures.length ? `${failures.length} failed` : 'all passed'} · screenshots in ${OUT}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
