#!/usr/bin/env node
/**
 * Photograph the rebuilt controls.
 *
 * The flow recorder walks the product; this walks the *furniture* -- the
 * dropdown open, the stepper, the marks at the sizes they are actually used --
 * in both themes, because that is what a control change has to be judged on
 * and none of it appears in a normal flow frame.
 *
 *   node scripts/shoot-controls.mjs            # dark
 *   node scripts/shoot-controls.mjs --light
 */

import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIGHT = process.argv.includes('--light');
const PORT = 8794;
const DATA = '/tmp/harness-controls';
const OUT = join(ROOT, 'docs', 'controls', LIGHT ? 'light' : 'dark');

const chromium = require('playwright-core').chromium;

const kids = [];
const stop = () => kids.forEach((c) => { try { c.kill('SIGKILL'); } catch { /* gone */ } });

async function waitFor(url, ms = 45_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

let page;
let n = 0;
async function shot(name) {
  n += 1;
  await page.waitForTimeout(300);
  const file = join(OUT, `${String(n).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file });
  console.log(`  ${String(n).padStart(2, '0')}. ${name}`);
}

async function main() {
  rmSync(DATA, { recursive: true, force: true });
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  kids.push(spawn('npx', [
    'tsx', 'src/main.ts',
    `--data-dir=${DATA}`, '--engine=mock', `--port=${PORT}`,
    `--ui-dir=${join(ROOT, 'packages/ui/dist')}`,
    // Development mode: the served page connects on loopback without the token.
    '--dev',
  ], { cwd: join(ROOT, 'packages/server'), stdio: 'ignore' }));

  if (!(await waitFor(`http://127.0.0.1:${PORT}/healthz`))) throw new Error('daemon did not start');

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: LIGHT ? 'light' : 'dark',
  });
  page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  console.log(`\n  ${LIGHT ? 'Light' : 'Dark'}`);

  // The rail: three marks side by side, at the size they are read.
  await shot('rail-marks');

  // Open a bot's editor. The rail row opens the *thread*; the bot's own
  // profile is behind its name in the thread header.
  await page.getByRole('button', { name: 'Triage' }).first().click();
  await page.waitForTimeout(500);
  await page.locator('.thread-head__bot').first().click();
  await page.waitForTimeout(500);
  const drawer = page.locator('.drawer');
  if (await drawer.count()) {
    await shot('drawer-identity');
    await drawer.locator('.drawer__body').evaluate((el) => el.scrollTo(0, 520)).catch(() => {});
    await shot('drawer-models-and-budget');

    // The dropdown, open, over a scrolling drawer.
    const sel = drawer.locator('.sel').first();
    if (await sel.count()) {
      await sel.click();
      await shot('select-open');
      // Walk it with the keyboard, which is the half a screenshot never shows.
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await shot('select-keyboard');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
    }

    // The stepper. It is at the very bottom of a long drawer.
    const field = drawer.locator('.num-field').first();
    await field.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(300);
    const up = drawer.locator('.num-field__step--up').first();
    for (let i = 0; i < 4; i += 1) await up.click().catch(() => {});
    await shot('stepper');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }

  // Connector tiles. Connectors sits behind the rail footer's "More" fold, so
  // open it first -- clicking a row that is not mounted shoots the last screen.
  const foot = page.locator('.rail-foot__toggle');
  if ((await foot.count()) && (await foot.getAttribute('aria-expanded')) !== 'true') {
    await foot.click();
    await page.waitForTimeout(200);
  }
  await page.getByRole('button', { name: 'Connectors' }).first().click();
  await page.waitForTimeout(500);
  await shot('connector-tiles');

  // A dropdown near the bottom of the window, to prove it flips upward.
  await page.getByRole('button', { name: 'Schedules' }).first().click();
  await page.waitForTimeout(400);
  const newRoutine = page.getByRole('button', { name: /new routine|add routine/i }).first();
  if (await newRoutine.count()) {
    await newRoutine.click();
    await page.waitForTimeout(500);
    const runsAs = page.locator('.drawer .sel').first();
    if (await runsAs.count()) {
      await runsAs.click();
      await shot('select-with-marks');
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(200);
    await page.locator('.drawer__body').evaluate((el) => el.scrollTo(0, 99_999)).catch(() => {});
    await page.waitForTimeout(300);
    // The weekday dropdown only exists on a weekly schedule, and it sits at
    // the bottom of the drawer -- which is the case that has to flip upward.
    await page.getByRole('radio', { name: /weekly on/i }).first().click().catch(() => {});
    await page.waitForTimeout(300);
    await page.locator('.drawer__body').evaluate((el) => el.scrollTo(0, 99_999)).catch(() => {});
    await page.waitForTimeout(300);
    const weekday = page.locator('.drawer .sel').last();
    if (await weekday.count()) {
      await weekday.click();
      await shot('select-flipped-up');
      await page.keyboard.press('Escape');
    }
  }

  console.log(errors.length ? `\n  ${errors.length} console errors:` : '\n  No console errors.');
  errors.slice(0, 6).forEach((e) => console.log(`    ${e}`));

  await browser.close();
}

main()
  .then(stop)
  .catch((err) => {
    stop();
    console.error(err);
    process.exit(1);
  });
