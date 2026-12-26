#!/usr/bin/env node
/**
 * Screenshots of the phone screens (packages/ui/phone.html) in fixture mode,
 * light and dark, at an iPhone 15's size.
 *
 * Review artefacts, like record-flows.mjs: attach them to the pull request
 * rather than committing them (docs/phone/ is ignored).
 *
 *   node scripts/phone-shots.mjs                    # 393x852 at 3x, into docs/phone/
 *   node scripts/phone-shots.mjs --out=/some/dir
 *   node scripts/phone-shots.mjs --width=430 --height=932
 *   node scripts/phone-shots.mjs --stills --out=/some/dir
 *
 * --stills takes the website's three "Coming to iPhone" pictures instead
 * (03-agent-conversation-light, 05-approval-payment-light with the clean
 * Fly.io payment of `?pay=flyio`, 06-lock-screen-dark) and the lock-screen
 * notification arriving, frame by frame, into <out>/lock-frames/ as
 * enter-00.png … enter-14.png -- the same frames and the same spring as the
 * website's scripts/iphone-lock-frames.mjs, from the same fixture.
 *
 * WebKit when Playwright has it (the engine the iPhone runs), else Chromium
 * with an iPhone profile, and the run says which. It starts its own Vite dev
 * server for the UI and stops it when done. The clock is pinned, so relative
 * times ("1 min ago") and the lock screen read the same on every run.
 */

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d) => {
  const hit = argv.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : d;
};

const OUT = resolve(flag('out', join(ROOT, 'docs/phone')));
const WIDTH = Number(flag('width', '393'));
const HEIGHT = Number(flag('height', '852'));
const PORT = Number(flag('port', '5199'));
/* Wednesday 2 December 2026, 10:12, as on the design canvas. */
const CLOCK = new Date(flag('clock', '2026-12-02T10:12:00'));

export const SCREENS = [
  ['01-log-in', '#/login'],
  ['02-today', '#/today'],
  // A plain-language conversation (Ledger's monthly budget, waiting on a yes): these double as the site's pictures.
  ['03-agent-conversation', '#/thread/th_budget_asking'],
  ['04-agent', '#/agent/bot_ledger'],
  ['05-approval-payment', '#/approval/apr_cr_card'],
  ['06-lock-screen', '#/lock'],
  ['07-agents', '#/agents'],
  ['08-receipts', '#/receipts'],
  ['09-computers', '#/computers'],
  ['10-receipt', '#/receipt/run_receipt_budget'],
  ['11-new-agent', '#/new'],
  ['12-store', '#/store'],
  ['13-wallet', '#/wallet'],
];

/*
 * Fixture switches for every shot: the workspace on Lobstack's own runtime
 * (as the design draws it), Ledger's monthly limit with room under it
 * (so the payment shows its limit bar, not the near-limit warning), and three
 * agents on outside agent programs (they wear their own marks).
 */
const FIXTURE_QUERY = 'fixtures=1&frame=iphone&engine=lobstack&spend=room&agents=outside';

const STILLS = argv.includes('--stills');
/* The website's pictures: a plain-language conversation, a clean payment, the lock screen. `?pay=flyio` is fixtures/flyInvoice.ts. */
const STILL_SHOTS = [
  ['03-agent-conversation', '#/thread/th_budget_asking', 'light'],
  ['05-approval-payment', '#/approval/apr_fly_invoice', 'light'],
  ['06-lock-screen', '#/lock', 'dark'],
];
const STILL_QUERY = `${FIXTURE_QUERY}&pay=flyio`;
/* Frames of the notification coming in, after the first enter-00 (not yet in). */
const LOCK_STEPS = Number(flag('steps', '14'));

function loadPlaywright() {
  for (const id of ['playwright', '/opt/node-tools/node_modules/playwright/index.js', '/home/claude/.npm-global/lib/node_modules/playwright/index.js']) {
    try {
      const mod = require(id);
      if (mod?.chromium) return mod;
    } catch {
      // try the next
    }
  }
  throw new Error('playwright is not installed. `pnpm add -D playwright` (and a browser) to take the shots.');
}

async function pickBrowser(pw) {
  try {
    const browser = await pw.webkit.launch();
    return { browser, engine: 'webkit' };
  } catch {
    const executablePath = ['/opt/pw-browsers/chromium'].find((p) => {
      try {
        require('node:fs').accessSync(p);
        return true;
      } catch {
        return false;
      }
    });
    const browser = await pw.chromium.launch(executablePath ? { executablePath } : {});
    return { browser, engine: 'chromium' };
  }
}

async function waitForHttp(url, ms = 30_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} did not answer in ${ms / 1000}s`);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const ui = join(ROOT, 'packages/ui');
  const viteBin = join(dirname(require.resolve('vite/package.json', { paths: [ui] })), 'bin/vite.js');
  const vite = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ui,
    stdio: 'ignore',
  });
  const stop = () => {
    if (vite.exitCode === null) vite.kill('SIGTERM');
  };
  process.on('exit', stop);
  process.on('SIGINT', () => {
    stop();
    process.exit(130);
  });

  const pw = loadPlaywright();
  const { browser, engine } = await pickBrowser(pw);
  const iphone = pw.devices['iPhone 15'] ?? pw.devices['iPhone 14'];
  console.log(
    engine === 'webkit'
      ? `WebKit, ${WIDTH}x${HEIGHT} at 3x`
      : `WebKit is not installed here, so Chromium with the iPhone profile (user agent, touch, 3x), ${WIDTH}x${HEIGHT}`,
  );

  try {
    await waitForHttp(`http://127.0.0.1:${PORT}/phone.html`);
    const written = [];
    const open = async (scheme) => {
      const context = await browser.newContext({
        ...(engine === 'webkit' ? iphone : { userAgent: iphone.userAgent }),
        viewport: { width: WIDTH, height: HEIGHT },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        colorScheme: scheme,
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      await page.clock.setFixedTime(CLOCK);
      return { context, page };
    };
    const load = async (page, query, hash) => {
      // A fresh load for each screen, so one screen's state never leaks into the next.
      await page.goto('about:blank');
      await page.goto(`http://127.0.0.1:${PORT}/phone.html?${query}${hash}`, { waitUntil: 'load' });
      await page.waitForSelector('.mob');
      await page.evaluate(() => document.fonts.ready);
      // The fixtures answer after a beat; the screens settle a little after that.
      await page.waitForTimeout(900);
    };
    if (STILLS) {
      for (const [name, hash, scheme] of STILL_SHOTS) {
        const { context, page } = await open(scheme);
        await load(page, STILL_QUERY, hash);
        if (name === '03-agent-conversation') {
          // The thread opens at its newest message; for the picture, start at the person's own message so
          // nothing sits half under the header.
          await page.evaluate(() => {
            window.scrollTo(0, 0);
            document.scrollingElement?.scrollTo(0, 0);
            for (const el of document.querySelectorAll('.mob *')) {
              if (el.scrollHeight > el.clientHeight + 4 && getComputedStyle(el).overflowY !== 'visible') el.scrollTop = 0;
            }
          });
          await page.waitForTimeout(200);
        }
        const file = join(OUT, `${name}-${scheme}.png`);
        await page.screenshot({ path: file });
        written.push(file);
        await context.close();
      }
      const frames = join(OUT, 'lock-frames');
      mkdirSync(frames, { recursive: true });
      const { context, page } = await open('dark');
      await load(page, STILL_QUERY, '#/lock');
      await page.waitForSelector('.mob-lock .m-nt');
      // iOS-like entrance: a damped spring, about 0.45 s (as the website's iphone-lock-frames.mjs).
      const spring = (t) => 1 - Math.exp(-7 * t) * Math.cos(9 * t);
      for (let i = 0; i <= LOCK_STEPS; i++) {
        const t = i / LOCK_STEPS;
        const p = i === 0 ? 0 : i === LOCK_STEPS ? 1 : spring(t * 1.2);
        const o = Math.min(1, t * 2.2);
        await page.evaluate(
          ({ p, o }) => {
            const el = document.querySelector('.mob-lock .m-nt');
            el.style.transformOrigin = '50% 0';
            el.style.transform = `translateY(${(1 - p) * -36}px) scale(${0.92 + 0.08 * p})`;
            el.style.opacity = String(o);
          },
          { p, o },
        );
        const file = join(frames, `enter-${String(i).padStart(2, '0')}.png`);
        await page.screenshot({ path: file });
        written.push(file);
      }
      await context.close();
    }
    for (const scheme of STILLS ? [] : ['light', 'dark']) {
      const { context, page } = await open(scheme);
      for (const [name, hash] of SCREENS) {
        await load(page, FIXTURE_QUERY, hash);
        const file = join(OUT, `${name}-${scheme}.png`);
        await page.screenshot({ path: file });
        written.push(file);
      }
      await context.close();
    }
    console.log(`${written.length} screenshots in ${OUT}`);
  } finally {
    await browser.close();
    stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
