/**
 * Draw the brand art that is a LAYOUT rather than a resize: the two Windows
 * installer panels.
 *
 *   node scripts/render-brand-art.mjs
 *
 * The app tile used to be drawn here too, at 1254px, for gen-app-icons.mjs to
 * shrink into every icon. Since 0.9.1 that script draws the tile itself, at
 * each icon's own size -- see its header for why shrinking one render was the
 * blur in the Windows taskbar.
 *
 * ── WHY A BROWSER ─────────────────────────────────────────────────────────────
 *
 * The installer panels carry the product's NAME, drawn into the pixels. They
 * said "LOB BOT" until 0.8.0, and the pipeline could only swap the glyph in a
 * master somebody had exported once, so the name was the one thing on them
 * nobody could change. Here each is an HTML page -- the brand typeface, the
 * brand tokens, the mark as an <img> -- screenshotted at four times the final
 * size, resampled, and encoded as the bitmap NSIS reads. Renaming again is an
 * edit to `NAME` below and one run.
 *
 * ── WHAT IT WRITES ────────────────────────────────────────────────────────────
 *
 *   apps/desktop/src-tauri/installer/src/{sidebar,header}@4x.png   masters
 *   apps/desktop/src-tauri/installer/{sidebar,header}.bmp   what NSIS draws
 *
 * The mark itself is `icons/source/mark.png`, the light Lobstack mark as the
 * website ships it (lobstack/public/brand/lobstack-mark-light.png). The panels
 * are dark, like the app, so the light cut is the right one for both.
 *
 * Needs Playwright's Chromium. Set PLAYWRIGHT_CHROMIUM to a binary, or it
 * tries /opt/pw-browsers/chromium and then Playwright's own download.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = join(ROOT, 'apps/desktop/src-tauri/icons');
const INSTALLER = join(ROOT, 'apps/desktop/src-tauri/installer');
const MARK = join(ICONS, 'source/mark.png');
const FONT = join(ROOT, 'packages/ui/public/fonts/geist-latin.woff2');
const MONO = join(ROOT, 'packages/ui/public/fonts/jetbrains-mono-400.woff2');

/** The name drawn on the panels. The title bar above them says "<name> Setup". */
const NAME = 'LOBSTACK';
const SITE = 'lobstack.ai';

/* Brand tokens, from packages/ui/src/styles/tokens.css (dark theme). */
const TOKENS = {
  text: '#f4f4f5',
  faint: '#8b8b92',
  border: '#26262b',
  /* The panels' ground: the same vertical fall the 0.7.0 art measured,
     #16161a at the top to near-black at the foot. */
  top: '#16161a',
  bottom: '#050506',
};

/** Supersampling. Drawn at 4x and resampled, as the masters always were. */
const SCALE = 4;

const c = {
  dim: (s) => `\u001b[2m${s}\u001b[0m`,
  ok: (s) => `\u001b[32m${s}\u001b[0m`,
};

function dataUri(file, type) {
  return `data:${type};base64,${readFileSync(file).toString('base64')}`;
}

function loadChromium() {
  for (const id of ['playwright-core', 'playwright', '/opt/node-tools/node_modules/playwright/index.js']) {
    try {
      const mod = require(id);
      if (mod?.chromium) return mod.chromium;
    } catch {
      // try the next
    }
  }
  throw new Error('playwright is not installed. `pnpm add -D playwright-core` to render.');
}

function executablePath() {
  if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM;
  return existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined;
}

const FACES = `
  @font-face { font-family: 'Geist'; src: url(${dataUri(FONT, 'font/woff2')}) format('woff2'); font-weight: 100 900; }
  @font-face { font-family: 'JetBrains Mono'; src: url(${dataUri(MONO, 'font/woff2')}) format('woff2'); font-weight: 400; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { background: #000; overflow: hidden; }
`;

/* ------------------------------------------------------------------ */
/* The pages                                                           */
/* ------------------------------------------------------------------ */

/**
 * The left panel of the Welcome and Finish pages, 164×314.
 *
 * The 0.7.0 layout, kept: the mark in a soft pool of light in the upper third,
 * the name letter-spaced beneath it, and the address at the foot under a
 * hairline. "BY LOBSTACK" is gone -- the product is Lobstack now, and the line
 * would say the name twice.
 */
function sidebarPage(mark) {
  return `<!doctype html><html><head><style>${FACES}
    .panel {
      position: relative; width: 164px; height: 314px; overflow: hidden;
      background: linear-gradient(180deg, ${TOKENS.top} 0%, ${TOKENS.top} 30%, ${TOKENS.bottom} 100%);
      font-family: 'Geist', sans-serif; color: ${TOKENS.text};
    }
    .pool {
      position: absolute; left: 50%; top: 95px; width: 150px; height: 150px;
      transform: translate(-50%, -50%);
      background: radial-gradient(closest-side, rgba(255,255,255,0.075), rgba(255,255,255,0.025) 55%, rgba(255,255,255,0) 100%);
    }
    .mark {
      position: absolute; left: 50%; top: 95px; height: 64px;
      transform: translate(-50%, -50%);
      filter: drop-shadow(0 3px 6px rgba(0,0,0,0.55));
    }
    .name {
      position: absolute; left: 0; right: 0; top: 176px; text-align: center;
      font-size: 14px; font-weight: 500; line-height: 1; letter-spacing: 0.3em;
      /* Tracking adds space after the last letter too; this puts it back so
         the word is centred on its ink and not on its ink plus one gap. */
      text-indent: 0.3em;
    }
    .rule {
      position: absolute; left: 33px; right: 33px; top: 277px; height: 0.5px;
      background: ${TOKENS.border};
    }
    .site {
      position: absolute; left: 0; right: 0; top: 287px; text-align: center;
      font-family: 'JetBrains Mono', monospace; font-size: 6.5px; letter-spacing: 0.12em;
      color: ${TOKENS.faint}; opacity: 0.8;
    }
  </style></head><body>
    <div class="panel" id="art">
      <div class="pool"></div>
      <img class="mark" src="${mark}" alt="">
      <div class="name">${NAME}</div>
      <div class="rule"></div>
      <div class="site">${SITE}</div>
    </div>
  </body></html>`;
}

/**
 * The header strip on every page in between, 150×57. The wizard's own title
 * and subtitle are drawn to the left of it on white; this is the dark tab at
 * the right, carrying the mark and the name.
 */
function headerPage(mark) {
  return `<!doctype html><html><head><style>${FACES}
    .panel {
      position: relative; width: 150px; height: 57px; overflow: hidden;
      background: linear-gradient(90deg, ${TOKENS.top} 0%, #0a0a0b 100%);
      font-family: 'Geist', sans-serif; color: ${TOKENS.text};
      display: flex; align-items: center; gap: 10px; padding-left: 15px;
    }
    .mark { height: 26px; display: block; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.5)); }
    .name { font-size: 11.5px; font-weight: 500; line-height: 1; letter-spacing: 0.24em; }
  </style></head><body>
    <div class="panel" id="art">
      <img class="mark" src="${mark}" alt="">
      <div class="name">${NAME}</div>
    </div>
  </body></html>`;
}

/* ------------------------------------------------------------------ */
/* Encoding                                                            */
/* ------------------------------------------------------------------ */

/**
 * A 24-bit uncompressed Windows BMP, bottom-up.
 *
 * sharp does not write BMP, and NSIS reads nothing else for these panels. A
 * 14-byte file header, a 40-byte info header, then BGR rows from the bottom
 * up, each padded to a multiple of four bytes. No alpha: NSIS renders an alpha
 * channel as black, which is the usual way these panels come out broken.
 */
function buildBmp(width, height, rgb) {
  const rowBytes = width * 3;
  const padding = (4 - (rowBytes % 4)) % 4;
  const stride = rowBytes + padding;
  const pixels = Buffer.alloc(stride * height);

  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 3;
    const dst = y * stride;
    for (let x = 0; x < width; x++) {
      pixels[dst + x * 3] = rgb[src + x * 3 + 2]; // B
      pixels[dst + x * 3 + 1] = rgb[src + x * 3 + 1]; // G
      pixels[dst + x * 3 + 2] = rgb[src + x * 3]; // R
    }
  }

  const fileHeader = Buffer.alloc(14);
  fileHeader.write('BM', 0, 'ascii');
  fileHeader.writeUInt32LE(14 + 40 + pixels.length, 2);
  fileHeader.writeUInt32LE(14 + 40, 10);

  const infoHeader = Buffer.alloc(40);
  infoHeader.writeUInt32LE(40, 0);
  infoHeader.writeInt32LE(width, 4);
  infoHeader.writeInt32LE(height, 8);
  infoHeader.writeUInt16LE(1, 12); // planes
  infoHeader.writeUInt16LE(24, 14); // bits per pixel
  infoHeader.writeUInt32LE(pixels.length, 20);
  infoHeader.writeInt32LE(2835, 24); // 72 dpi, in pixels per metre
  infoHeader.writeInt32LE(2835, 28);

  return Buffer.concat([fileHeader, infoHeader, pixels]);
}

/**
 * One-pixel lines drawn AFTER resampling, so they stay one crisp pixel. The
 * sidebar's right edge meets the wizard's white panel; the header's bottom
 * edge meets the page. A line drawn at 4x and shrunk blurs into both.
 */
function hairlines(kind, w, h, rgb) {
  const [r, g, b] = [0x30, 0x30, 0x37];
  const put = (x, y) => {
    const i = (y * w + x) * 3;
    rgb[i] = r;
    rgb[i + 1] = g;
    rgb[i + 2] = b;
  };
  if (kind === 'sidebar') for (let y = 0; y < h; y++) put(w - 1, y);
  if (kind === 'header') for (let x = 0; x < w; x++) put(x, h - 1);
}

async function screenshot(page, html, w, h, scale) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const el = await page.$('#art');
  const buf = await el.screenshot({ type: 'png' });
  const meta = await sharp(buf).metadata();
  if (meta.width !== w * scale || meta.height !== h * scale) {
    throw new Error(`rendered ${meta.width}×${meta.height}, expected ${w * scale}×${h * scale}`);
  }
  return buf;
}

async function main() {
  const mark = dataUri(MARK, 'image/png');
  const chromium = loadChromium();
  const browser = await chromium.launch({ executablePath: executablePath() });
  try {
    const ctx = await browser.newContext({ deviceScaleFactor: SCALE });
    const page = await ctx.newPage();
    mkdirSync(join(INSTALLER, 'src'), { recursive: true });
    for (const [kind, w, h, html] of [
      ['sidebar', 164, 314, sidebarPage(mark)],
      ['header', 150, 57, headerPage(mark)],
    ]) {
      const master = await screenshot(page, html, w, h, SCALE);
      writeFileSync(join(INSTALLER, 'src', `${kind}@4x.png`), master);

      const rgb = await sharp(master).resize(w, h, { kernel: 'lanczos3' }).removeAlpha().raw().toBuffer();
      hairlines(kind, w, h, rgb);
      const bmp = buildBmp(w, h, rgb);
      writeFileSync(join(INSTALLER, `${kind}.bmp`), bmp);
      console.log(`  ${c.ok('✓')} installer/${kind}.bmp  ${w}×${h}  24-bit  ${c.dim(`${bmp.length} B`)}`);
    }
    await ctx.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`\n  ${err.message}\n`);
  process.exit(1);
});
