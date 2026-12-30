#!/usr/bin/env node
/**
 * Live smoke test.
 *
 * Drives the built UI against a running daemon and asserts the four things
 * that matter most: it connects, a run streams, an approval suspends the run,
 * and approving it lets the run finish. Unit tests cover the pieces; this
 * covers the wiring between them.
 *
 * Needs `playwright` available and a browser installed, then:
 *
 *   pnpm --filter @harness/server start --data-dir=/tmp/smoke --engine=mock --dev &
 *   pnpm --filter @harness/ui build && pnpm --filter @harness/ui exec vite preview --port 4173 &
 *   node scripts/smoke.mjs
 *
 * Exits non-zero if any check fails, so it can gate a release.
 */

import { chromium } from 'playwright-core';

const failures = [];
const check = (label, ok) => {
  console.log(`   ${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};
const log = (...a) => console.log('  ', ...a);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto('http://localhost:4173/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

// 1. connected and bootstrapped
const railBots = await page.locator('text=Research').count();
check('rail shows the seeded agents', railBots > 0);

// 2. open Research and send a normal message
await page.getByText('Research', { exact: true }).first().click();
await page.waitForTimeout(700);
const composer = page.locator('textarea').first();
await composer.click();
await composer.fill('Look up when the next release ships');
await composer.press('Enter');
await page.waitForTimeout(2500);
const streamed = await page.locator('text=/Mock engine/').count();
check('assistant reply streamed in', streamed > 0);

// 3. trigger an approval
await composer.click();
await composer.fill('write the summary to notes.md');
await composer.press('Enter');
await page.waitForTimeout(2500);
const approveBtn = page.getByRole('button', { name: /^Approve$/ }).first();
const hasApproval = await approveBtn.count();
check('a write suspends the run and renders an approval', hasApproval > 0);

await page.screenshot({ path: 'docs/verify-approval.png', fullPage: false });

if (hasApproval > 0) {
  await approveBtn.click();
  await page.waitForTimeout(2500);
  const stillPending = await page.getByRole('button', { name: /^Approve$/ }).count();
  check('approving releases the call and the run continues', stillPending === 0);
}

await page.screenshot({ path: 'docs/verify-thread.png' });
check('no page or console errors', errors.length === 0);
if (errors.length) console.log('    ', errors.slice(0, 3));

await browser.close();

if (failures.length > 0) {
  console.error('\n  FAILED:', failures.join(', '));
  process.exit(1);
}
console.log('\n  All checks passed.');
