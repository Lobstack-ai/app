import { chromium } from '/home/claude/lob-bot/node_modules/playwright-core/index.mjs';
import { writeFileSync } from 'node:fs';
const T = {
  story: { sha256: 'affe0603068863dda9313f9d628d664e39a20c6d97a7f9e581b32eb3bd874eff', name: 'q3-in-numbers.html', mediaType: 'text/html', bytes: 101321, title: 'Q3 in numbers', artifactId: 'art_bp_story', kind: 'file', seriesId: 'art_bp_story', version: 1, author: 'bot' },
  card: { sha256: '5ce74fe630f916a66904eeb4ce92371058040ae99496d89743e1e7bed68ab791', name: 'launch-card.html', mediaType: 'text/html', bytes: 98822, title: 'Launch card', artifactId: 'art_bp_card_3', kind: 'file', seriesId: 'art_bp_card_1', version: 3, author: 'bot' },
};
const only = process.argv[2];
const boxes = {};
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
async function page(q = '', where = '') {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  p.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 120)));
  await p.goto(`http://localhost:5179/?fixtures=1${q}`, { waitUntil: 'networkidle' }); await p.waitForTimeout(1000);
  await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  if (q === '&home') return p;
  await p.getByRole('button', { name: /Ledger/ }).first().click(); await p.waitForTimeout(700);
  if (where === 'payout') {
    await p.getByRole('button', { name: 'Conversations' }).first().click(); await p.waitForTimeout(600);
    await p.getByText('Tuesday payout reconciliation').first().click(); await p.waitForTimeout(900);
  }
  if (where === 'auto') { await p.getByRole('button', { name: /^Automations/ }).first().click(); await p.waitForTimeout(900); }
  return p;
}
const cv = (p, fn, arg) => p.evaluate(([f, a]) => new Function('c', 'a', f)(window.__canvas, a), [fn, arg]);
async function shot(p, name) {
  await p.waitForTimeout(450);
  await p.screenshot({ path: `/home/claude/update2/shots/${name}.png` });
  const box = await p.locator('aside.canvas, .canvas').first().boundingBox().catch(() => null);
  boxes[name] = box;
  console.log(name, box && Math.round(box.x));
}
const want = (n) => !only || only.split(',').includes(n);

if (want('home')) {
  const p = await page('&home');
  await p.waitForTimeout(800); await shot(p, 'home');
  await p.close();
}
if (want('design')) {
  const p = await page();
  await cv(p, 'c.open(a, true)', T.story); await p.waitForTimeout(1500);
  await shot(p, 'design');
  await p.getByRole('button', { name: 'Palette' }).click(); await shot(p, 'palette'); await p.keyboard.press('Escape');
  await p.locator('.stagebar').getByRole('button', { name: 'Point' }).click(); await p.waitForTimeout(1200);
  const fb = await p.locator('.cframe__frame').boundingBox();
  const cf = await (await p.locator('.cframe__frame').elementHandle()).contentFrame();
  const r = await cf.evaluate(() => { const e = document.querySelector('a.cta') ?? document.querySelector('a,button'); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, W: document.documentElement.clientWidth }; });
  const s = fb.width / r.W; const x = fb.x + r.x * s, y = fb.y + r.y * s;
  await p.mouse.move(x - 120, y - 200); await p.waitForTimeout(200);
  await p.mouse.move(x, y, { steps: 8 }); await shot(p, 'point-hover');
  await p.mouse.click(x, y); await p.waitForTimeout(600);
  const ask = p.getByRole('textbox', { name: /What should change/ });
  if (await ask.count()) { await ask.click(); await ask.pressSequentially('Make this button bigger and say “Read the letter”', { delay: 20 }); }
  await shot(p, 'point-ask');
  // tabs: four kinds open, the design in front
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  await cv(p, "c.openRoutine('rtn_leads'); c.openWorkflowRun('wf_live'); c.openBrowser('bot_ledger'); c.open(a, true)", T.story);
  await p.waitForTimeout(1500); await shot(p, 'tabs');
  await cv(p, 'c.close(); c.open(a, true)', T.card); await p.waitForTimeout(1800); await shot(p, 'options');
  await p.close();
}
if (want('browser')) {
  const p = await page();
  await cv(p, "c.openBrowser('bot_ledger')"); 
  for (let i = 0; i < 28; i++) { await p.waitForTimeout(250); await p.screenshot({ path: `/home/claude/update2/shots/br-${String(i).padStart(2, '0')}.png` }); }
  boxes.br = await p.locator('.canvas').first().boundingBox();
  await p.close();
}
if (want('help')) {
  const p = await page('&help=1');
  await p.waitForTimeout(2500); await shot(p, 'help');
  await p.getByRole('button', { name: 'Take Over' }).first().click().catch(() => {}); await p.waitForTimeout(900);
  await p.locator('.btab__addr, [aria-label*="ddress"]').first().click().catch(() => {}); await shot(p, 'driving');
  await p.close();
}
if (want('replay')) {
  const p = await page();
  await cv(p, "c.openRun('run_browse_payouts')"); await p.waitForTimeout(1500); await shot(p, 'replay-0');
  await p.keyboard.press('ArrowRight'); await shot(p, 'replay-1');
  await p.keyboard.press('ArrowRight'); await shot(p, 'replay-2');
  await p.close();
}
if (want('auto')) {
  const p = await page('', 'auto');
  await cv(p, "c.openRoutine('rtn_leads')"); await p.waitForTimeout(1200); await shot(p, 'recipe');
  await p.locator('.canvas').getByRole('button', { name: 'Edit', exact: true }).click(); await p.waitForTimeout(800); await shot(p, 'edit');
  const chip = p.locator('.canvas').getByRole('button', { name: /Approval|Asks/ }).first();
  if (await chip.count()) { await chip.click(); await p.waitForTimeout(500); }
  await shot(p, 'edit-pop');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  await p.locator('.canvas').getByRole('button', { name: 'Cancel' }).click().catch(() => {});
  await cv(p, "c.close(); c.openWorkflowRun('wf_live')");
  for (let i = 0; i < 16; i++) { await p.waitForTimeout(400); await p.screenshot({ path: `/home/claude/update2/shots/wf-${String(i).padStart(2, '0')}.png` }); }
  await cv(p, "c.close(); c.openWorkflowRun('wf_dry')"); await p.waitForTimeout(1200); await shot(p, 'dry');
  await p.close();
}
if (want('term')) {
  const p = await page();
  await p.keyboard.press('Control+Backquote'); await p.waitForTimeout(1200);
  await p.getByRole('button', { name: 'Maximize the terminal' }).click(); await p.waitForTimeout(800);
  await shot(p, 'term-bots');
  await p.getByRole('button', { name: /New terminal/ }).click(); await p.waitForTimeout(1200);
  await p.locator('.term__xterm:not([hidden]) .xterm-helper-textarea').focus();
  await p.keyboard.type('node -v', { delay: 40 }); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
  await p.keyboard.type('ls', { delay: 40 }); await p.keyboard.press('Enter'); await p.waitForTimeout(900);
  await shot(p, 'term-shell');
  await p.close();
}
writeFileSync(`/home/claude/update2/boxes-${only ?? 'all'}.json`, JSON.stringify(boxes, null, 1));
await b.close();
