/*
 * Render film.html to frames or an MP4.
 *
 *   node render.mjs stills 1,3.2,5,7.8,10.5,13.6,16      # PNG stills at those seconds
 *   node render.mjs video out.mp4 [fps]                   # the whole film, H.264
 *
 * The page draws any moment from render(t), so frame n is render(n / fps)
 * and the result is the same every time it is rendered.
 */
import { chromium } from '/home/claude/lob-bot/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const [mode, arg, fpsArg] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(resolve('film.html')).href);
await page.waitForFunction(() => window.__ready === true);
await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
const stage = page.locator('#stage');

if (mode === 'stills') {
  mkdirSync('stills', { recursive: true });
  for (const t of arg.split(',').map(Number)) {
    await page.evaluate((x) => window.render(x), t);
    await stage.screenshot({ path: `stills/t${t.toFixed(1)}.png` });
    console.log('still', t);
  }
} else {
  const fps = Number(fpsArg ?? 30);
  const dur = await page.evaluate(() => window.DURATION);
  const frames = Math.round(dur * fps);
  const ff = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
    '-movflags', '+faststart', arg,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let n = 0; n < frames; n++) {
    await page.evaluate((x) => window.render(x), n / fps);
    const buf = await stage.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (n % 60 === 0) console.log(`frame ${n}/${frames}`);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  console.log('wrote', arg, frames, 'frames');
}
await browser.close();
