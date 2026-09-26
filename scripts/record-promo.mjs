/*
 * The promo film.
 *
 *   node scripts/record-promo.mjs            # shots from scripts/promo/shots
 *   node scripts/record-promo.mjs --shots DIR
 *
 * Renders `scripts/promo/` frame by frame at 1920x1080x60 and encodes h264 +
 * VP9 + a poster. Needs playwright-core and ffmpeg.
 *
 * WHY THE PRODUCT FRAMES ARE REAL SCREENS
 *
 * The reference this was cut against draws its product shots -- a hand-built
 * ChatGPT window, a hand-built Perplexity window -- which is why every one of
 * those frames carries an "Illustrative example" watermark in the corner. That
 * is the honest way to do a drawn mockup, and it is not the way to do this one:
 * this repo's rule is no invented UI on screen, and it has guards behind it.
 * So every product frame here is a screenshot of the real client, taken from
 * the fixtures harness by `scripts/promo/grab-shots.mjs`, and there is nothing
 * to watermark because nothing is illustrative.
 *
 * WHY FRAME-BY-FRAME AND NOT `recordVideo`
 *
 * See the note at the top of scripts/promo/stage.mjs. Short version: a
 * screencast delivers whatever the compositor managed, and for motion graphics
 * the easing IS the product. This steps a clock instead, so the timeline is
 * exact and identical on every machine.
 */
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { buildPage } from './promo/build-page.mjs';
import { W, H, FPS, DURATION } from './promo/stage.mjs';

const ROOT = join(import.meta.dirname, '..');
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};
const SHOTS = arg('--shots', join(ROOT, 'scripts/promo/shots'));
const OUT = join(ROOT, 'apps/desktop/promo');
const RAW = '/tmp/lobbot-promo-frames';

if (!existsSync(SHOTS)) {
  console.error(`No shots at ${SHOTS}. Run scripts/promo/grab-shots.mjs first.`);
  process.exit(1);
}
const names = readdirSync(SHOTS).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4));
console.log(`  ${names.length} shots: ${names.join(', ')}`);

rmSync(RAW, { recursive: true, force: true });
mkdirSync(RAW, { recursive: true });
mkdirSync(OUT, { recursive: true });

const html = buildPage(SHOTS, names);
const page_path = join(RAW, 'stage.html');
writeFileSync(page_path, html);
console.log(`  stage: ${(html.length / 1048576).toFixed(1)} MB`);

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? undefined,
  args: ['--force-device-scale-factor=1', '--disable-lcd-text', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto('file://' + page_path, { waitUntil: 'load' });
/* Throws if the inlined face did not register. Better here than in the encode. */
await page.evaluate(() => window.assetsReady);
if (errors.length) {
  console.error('  page errors:', errors);
  process.exit(1);
}

const total = Math.round(DURATION * FPS);
const started = Date.now();
for (let f = 0; f < total; f++) {
  const t = f / FPS;
  await page.evaluate((tt) => window.render(tt), t);
  await page.screenshot({
    path: join(RAW, `f_${String(f).padStart(5, '0')}.jpg`),
    type: 'jpeg',
    quality: 95,
  });
  if (f % 240 === 0) {
    const pct = ((f / total) * 100).toFixed(0);
    const el = ((Date.now() - started) / 1000).toFixed(0);
    console.log(`  ${pct.padStart(3)}%  frame ${f}/${total}  ${el}s`);
  }
}
await browser.close();
if (errors.length) { console.error('  page errors during render:', errors); process.exit(1); }
console.log(`  rendered ${total} frames in ${((Date.now() - started) / 1000).toFixed(0)}s`);

const ff = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const IN = ['-framerate', String(FPS), '-i', join(RAW, 'f_%05d.jpg')];

/*
 * The score, generated from this film's own timeline -- see scripts/promo/score.mjs
 * for why it is synthesised rather than licensed. `--silent` skips it, because
 * silence is a legitimate cut of this film and somebody dropping in a real
 * track wants the picture without a bed under it.
 */
const SILENT = process.argv.includes('--silent');
const wav = join(RAW, 'score.wav');
if (!SILENT) {
  execFileSync(process.execPath, [join(ROOT, 'scripts/promo/score.mjs'), wav], { stdio: 'inherit' });
}
/* h264 first: it is the one that plays everywhere, including in a tweet. */
ff([...IN, ...(SILENT ? [] : ['-i', wav]),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    ...(SILENT ? ['-an'] : ['-c:a', 'aac', '-b:a', '192k', '-shortest']),
    join(OUT, 'lob-bot-promo.mp4')]);
/* VP9 is slow at 1080p60; `good`/cpu-used 3 takes it from ten minutes to two
   and the difference is invisible on flat gradients and screenshots. */
ff([...IN, ...(SILENT ? [] : ['-i', wav]),
    '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '33', '-row-mt', '1',
    '-deadline', 'good', '-cpu-used', '3',
    ...(SILENT ? ['-an'] : ['-c:a', 'libopus', '-b:a', '128k', '-shortest']),
    join(OUT, 'lob-bot-promo.webm')]);
/*
 * The poster IS frame one.
 *
 * It used to be cut from `-ss DURATION-3`, the end card, on the reasoning that
 * a paused player should show the CTA. That reasoning was about a player. It
 * is not what an uploader does: X, LinkedIn and a bare <video> with no poster
 * attribute all grab the first frame, and nobody uploads the sidecar .jpg. So
 * the first cut showed a blank white rectangle in every timeline it appeared
 * in, while a perfectly good poster sat unused in the same directory.
 *
 * Now the opener is composed on frame one (`cold` in stage.mjs) and the poster
 * is a copy of that same frame, so the sidecar and the auto-grabbed thumbnail
 * are the same picture by construction rather than by hope.
 */
ff(['-i', join(RAW, 'f_00000.jpg'), '-q:v', '2', join(OUT, 'lob-bot-promo.jpg')]);
ff(['-i', join(OUT, 'lob-bot-promo.mp4'), '-ss', String(DURATION - 3), '-vframes', '1', '-q:v', '2',
    join(OUT, 'lob-bot-promo-endcard.jpg')]);

/*
 * And the guard, because "the thumbnail is blank" is a defect that ships
 * silently -- it renders, it encodes, it plays, and it is only wrong in a
 * preview nobody generates locally. A frame of nothing but the background wash
 * has almost no luminance spread; a frame with a 560px mark on it has plenty.
 */
{
  /* Parse by NAME. ffprobe emits these tags in its own order, not the order
     they were requested in, so reading them positionally silently swaps them:
     the first version of this guard printed a fractional Ymax and a Yavg of
     255 for a frame with black eyes in it, and computed the spread from the
     wrong pair. It happened to pass. That is worse, not better. */
  const raw = execFileSync('ffprobe', ['-v', 'error', '-f', 'lavfi',
    '-i', 'movie=' + join(OUT, 'lob-bot-promo.jpg') + ',signalstats',
    '-show_entries', 'frame_tags=lavfi.signalstats.YMIN,lavfi.signalstats.YMAX,lavfi.signalstats.YAVG',
    '-of', 'default=nw=1'], { encoding: 'utf8' });
  const tag = (k) => {
    const m = raw.match(new RegExp('lavfi\\.signalstats\\.' + k + '=([\\d.]+)'));
    if (!m) throw new Error(`ffprobe did not report ${k} for the poster`);
    return Number(m[1]);
  };
  const ymin = tag('YMIN'), ymax = tag('YMAX'), yavg = tag('YAVG');
  const spread = ymax - ymin;
  console.log(`  poster  Ymin ${ymin}  Ymax ${ymax}  Yavg ${yavg.toFixed(1)}  spread ${spread}`);
  if (spread < 90) {
    console.error(`\n  the poster frame is blank (luminance spread ${spread}, want >= 90).`);
    console.error('  frame one has to be a composed frame -- check `cold` on the opener beat.');
    process.exit(1);
  }
}

/* Cover art, for the players that read it rather than grabbing a frame. */
ff(['-i', join(OUT, 'lob-bot-promo.mp4'), '-i', join(OUT, 'lob-bot-promo.jpg'),
    '-map', '0', '-map', '1', '-c', 'copy', '-c:v:1', 'mjpeg', '-disposition:v:1', 'attached_pic',
    '-movflags', '+faststart', join(RAW, 'covered.mp4')]);
renameSync(join(RAW, 'covered.mp4'), join(OUT, 'lob-bot-promo.mp4'));

for (const f of ['lob-bot-promo.mp4', 'lob-bot-promo.webm', 'lob-bot-promo.jpg', 'lob-bot-promo-endcard.jpg']) {
  const { size } = (await import('node:fs')).statSync(join(OUT, f));
  console.log(`  ${f.padEnd(22)} ${(size / 1048576).toFixed(2)} MB`);
}
rmSync(RAW, { recursive: true, force: true });
console.log(`\n  done — ${OUT}`);
