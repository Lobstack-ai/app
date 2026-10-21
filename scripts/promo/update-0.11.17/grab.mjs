/*
 * 0.11.17 builder update: the screens, from the app in fixture mode.
 *
 *   cd packages/ui && npx vite --port 5179     # then, from this folder:
 *   node grab.mjs [part,…]                      # gate, home, eng, approvals, approve
 *
 * 1440×900 at 2×, light theme. Frame sequences (name-NN.png) catch the orb
 * moving; the film steps through them.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const only = process.argv[2]?.split(',');
const want = (n) => !only || only.includes(n);
mkdirSync('shots', { recursive: true });
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function page(q = '') {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  p.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 160)));
  await p.goto(`http://localhost:5179/?fixtures=1${q}`, { waitUntil: 'networkidle' });
  await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await p.waitForTimeout(2200);
  return p;
}
async function seq(p, name, n, gap = 110) {
  for (let i = 0; i < n; i++) { await p.screenshot({ path: `shots/${name}-${String(i).padStart(2, '0')}.png` }); await p.waitForTimeout(gap); }
  console.log(name, n);
}

if (want('gate')) {
  const p = await page('&gate=1&signin=hold');
  await seq(p, 'gate', 10);
  await p.getByRole('button', { name: 'Log In with Lobstack' }).click();
  await p.waitForTimeout(300);
  await seq(p, 'gatew', 14);
  await p.close();
}
if (want('home')) {
  const p = await page();
  await seq(p, 'home', 18);
  await p.close();
}
if (want('eng')) {
  const p = await page();
  await p.getByRole('button', { name: /^eng/ }).first().click(); await p.waitForTimeout(1000);
  const box = p.getByRole('textbox').last();
  await box.click();
  await box.pressSequentially('Can we ship the Fastify 5 bump today?', { delay: 18 });
  await p.waitForTimeout(150);
  await seq(p, 'engt', 1);
  await p.keyboard.press('Enter');
  await seq(p, 'eng', 30, 60);
  await p.close();
}
if (want('approvals')) {
  const p = await page();
  await p.getByRole('button', { name: /^Approvals/ }).first().click(); await p.waitForTimeout(1200);
  await seq(p, 'appr', 14);
  await p.getByRole('button', { name: 'Approve', exact: true }).first().click();
  await seq(p, 'approk', 24, 120);
  await p.close();
}
if (want('approve')) {
  const p = await page();
  await p.getByRole('button', { name: /Inbox Triage/ }).first().click(); await p.waitForTimeout(1300);
  await seq(p, 'apv0', 6);
  await p.getByRole('button', { name: /Approve, leave it off/ }).click();
  await seq(p, 'apv', 22, 120);
  await p.close();
}
await b.close();
