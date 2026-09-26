/*
 * The product frames for the promo film.
 *
 *   pnpm --filter @harness/ui build
 *   node scripts/promo/grab-shots.mjs
 *
 * Serves the built client, opens it in fixtures mode, and screenshots the
 * surfaces the film uses at 2x. Re-run it when the UI changes; the film is a
 * record of a product and a film cut against last month's screens is a lie
 * with good typography.
 *
 * These are REAL SCREENS. The reference this film was cut against draws its
 * product shots and watermarks every one of them "Illustrative example", which
 * is the honest way to ship a drawn mockup. This repo's rule is that no
 * invented UI goes on screen at all, so there is nothing here to watermark.
 */
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';

const HERE = import.meta.dirname;
const DIST = join(HERE, '../../packages/ui/dist');
const OUT = join(HERE, 'shots');
const PORT = 4610;

if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`No build at ${DIST}. Run: pnpm --filter @harness/ui build`);
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.map': 'application/json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg',
};
const srv = createServer((q, r) => {
  const u = q.url.split('?')[0];
  let p = join(DIST, u === '/' ? 'index.html' : u);
  if (!existsSync(p) || u === '/') p = join(DIST, 'index.html');
  try {
    r.writeHead(200, { 'Content-Type': TYPES[extname(p)] ?? 'application/octet-stream' });
    r.end(readFileSync(p));
  } catch { r.writeHead(404); r.end(''); }
});
await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? undefined });
/* 2x, so a shot can be rendered at most of a 1920 frame without upscaling. */
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:${PORT}/?fixtures=1`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2200);

/* The bottom menu folds, and everything below Approvals is unmounted when it
   is closed -- the same trap the film and flow recorders hit. */
async function nav(label) {
  const t = page.locator('.rail-foot__toggle');
  if ((await t.count()) && (await t.getAttribute('aria-expanded')) !== 'true') {
    await t.click();
    await page.waitForTimeout(250);
  }
  const row = page.getByRole('button', { name: label }).first();
  if (!(await row.count())) throw new Error(`no rail row named ${label}`);
  await row.click();
  await page.waitForTimeout(800);
}
async function shot(name, sel) {
  const target = sel ? page.locator(sel).first() : page;
  if (sel && !(await target.count())) throw new Error(`nothing matched ${sel} for ${name}`);
  await target.screenshot({ path: join(OUT, `${name}.png`) });
  console.log(`  ✓ ${name}`);
}

await shot('workspace');
await nav('Approvals');
await shot('approvals');
/* Each pending approval as its own card: the diff one and the command one. */
const cards = page.locator('.apr');
const n = await cards.count();
if (n < 2) throw new Error(`expected 2 pending approvals in fixtures, found ${n}`);
for (let i = 0; i < n; i++) await cards.nth(i).screenshot({ path: join(OUT, `apr-${i}.png`) });
console.log(`  ✓ apr-0 … apr-${n - 1}`);
await nav('Skills');
await shot('skills');
await nav('Spend');
await shot('spend');

if (errors.length) { console.error('  page errors:', errors); process.exit(1); }
await browser.close();
srv.close();
console.log(`\n  shots → ${OUT}`);
