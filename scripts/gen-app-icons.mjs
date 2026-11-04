/**
 * Generate every app icon, tray icon and the client favicon.
 *
 *   node scripts/gen-app-icons.mjs
 *
 * ── TWO MARKS (since 0.11.24) ────────────────────────────────────────────────
 *
 *   The APP ICON -- icon.ico, the macOS .icns set (32x32, 128x128,
 *   128x128@2x, icon.png) and the Linux PNGs -- is Lob, the in-product mascot,
 *   in silver on the dark tile: icons/source/app-icon-lob.svg. Founder call,
 *   2026-11-03: Lob is the app icon only.
 *   Everything else keeps the Lobstack mark: the trays and the macOS menu bar,
 *   the in-app LobstackMark, and ui/public/icon.png (the favicon). The website,
 *   social avatars and the Discord app are the Lobstack logo too.
 *
 *   The two Lob drawings mirror the mark's: `lobSmallSvg` for 16-32px (flat
 *   tile with a rim, Lob larger in the tile, eyes enlarged and snapped to whole
 *   pixels so they stay two dark marks, no catch-lights below 24, no highlight
 *   arc below 24) and `lobDetailedSvg` from 36px up (gradient tile, lit edge,
 *   Lob at 66% scale with the highlight arc and catch-lights, as drawn).
 *
 * The sections below describe the Lobstack-mark drawings, which still make the
 * trays and the favicon.
 *
 * ── EVERY SIZE DRAWN AT ITS OWN SIZE ─────────────────────────────────────────
 *
 * Until 0.9.1 every icon was a Lanczos reduction of one 1254px render: at 16
 * and 24 pixels a seven-pixel L smeared across its neighbours -- "blurry in
 * the toolbar on Windows", in the words of the first person to look at it
 * there. Now each output is laid out for its size and rasterised by Chromium
 * AT THAT SIZE, onto transparency, at a device scale factor of 1.
 *
 * The sources:
 *   icons/source/lobstack-mark.svg   the L as paths: the silhouette, and the
 *                                    foot folding over it. Traced on the
 *                                    raster's own 421x512 grid.
 *   icons/source/mark.png            the website's shaded render of the mark
 *                                    (lobstack/public/brand/lobstack-mark-light.png).
 * The tile, a superellipse with its glow and lit edge, is drawn here.
 *
 * ── TWO DRAWINGS ─────────────────────────────────────────────────────────────
 *
 *   small  (16-32px)   Pixel-hinted, from the paths. The tile flat with a
 *                      one-pixel rim; the mark flat too (two tones from 24 up,
 *                      one below) and a little larger in the tile -- 60% of
 *                      its height rather than 50% (68% and 66% since 0.11.21) -- scaled so the upright's
 *                      two vertical edges, its left edge and the foot's bottom
 *                      edge land on whole pixels. Gradients and soft shadows
 *                      are what turn to mush at this size, so there are none.
 *   detailed (36px up) The tile as it has always looked -- gradient, glow, lit
 *                      edge, and the shaded mark with its drop shadow -- drawn
 *                      at the size. The fold's shading exists only as the
 *                      website's render, so that is resampled once, straight
 *                      to the pixels it covers.
 *
 * Both fill the square edge to edge, as the cut-out tile always did.
 *
 * ── WHAT EACH OUTPUT IS FOR ───────────────────────────────────────────────────
 *
 *   icon.ico          Windows: the .exe, the installer, Explorer, the taskbar,
 *                     the title bar. Every size a scale factor asks for at
 *                     100/125/150/200/250% -- 16 20 24 30 32 36 40 48 60 64 72
 *                     80 96 128 256 -- so Windows picks a size instead of
 *                     scaling one. `verify.mjs --phase=SHELL` checks the list.
 *                     256 is FIRST: tauri-codegen embeds the first entry as the
 *                     default window icon, and with 16 first that was a 16px
 *                     image stretched onto the taskbar. (The shell also sets
 *                     the window's icons from the .exe resource at the right
 *                     size for the monitor; see `apply_window_icons`.)
 *   tray/win-N.rgba   The Windows tray, at 16/20/24/32: the tray draws one
 *                     image at SM_CXSMICON, which moves with the scale factor,
 *                     so the shell picks the exact one. Raw RGBA so the shell
 *                     needs no PNG decoder; `tray/win-N.png` beside each is the
 *                     same pixels to look at.
 *   tray.png          Windows and Linux tray from config (32px, small layout).
 *   trayTemplate*.png macOS menu bar: the silhouette in black, 1x and 2x; macOS
 *                     paints it in the menu bar's colour from its alpha.
 *   32x32.png, 128x128.png, 128x128@2x.png, icon.png (512)
 *                     Tauri's bundle set: the .icns on macOS, the Linux icons.
 *                     `icon.png` is 512, not 1024 -- see verify.mjs.
 *   ui/public/icon.png  the favicon, 256.
 *
 * The in-app mark is not a file any more: packages/ui/src/components/
 * LobstackMark.tsx draws the same paths inline, in the theme's colours.
 *
 * Needs Playwright's Chromium. Set PLAYWRIGHT_CHROMIUM to a binary, or it tries
 * /opt/pw-browsers and then Playwright's own download.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = join(ROOT, 'apps/desktop/src-tauri/icons');
const SOURCE = join(ICONS, 'source/lobstack-mark.svg');
/** The app icon: Lob on the dark tile. */
const LOB_SOURCE = join(ICONS, 'source/app-icon-lob.svg');
/** The website's shaded render of the mark, light cut. */
const MARK_RASTER = join(ICONS, 'source/mark.png');

/** Every size Windows asks an .ico for, across its scale factors. */
export const ICO_SIZES = [256, 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128];
const SMALL_MAX = 32;
const TRAY_SIZES = [16, 20, 24, 32];

/** The mark's box on its 421x512 grid (the traced raster's frame). */
const GRID = { w: 421, h: 512 };
/** The ink inside it, measured from the paths: x 5..418, y 51..506. */
const INK = { left: 5, right: 418, top: 51, bottom: 506, stemRight: 242 };

/** Superellipse exponent: the squircle every platform has converged on. */
const SQUIRCLE_N = 5;

const c = {
  dim: (s) => `\u001b[2m${s}\u001b[0m`,
  ok: (s) => `\u001b[32m${s}\u001b[0m`,
};

function bytes(n) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
}

/* ------------------------------------------------------------------ */
/* The source                                                          */
/* ------------------------------------------------------------------ */

/** The two paths, read from the SVG so there is one definition of the mark. */
export function markPaths(svg = readFileSync(SOURCE, 'utf8')) {
  const d = (id) => {
    const m = new RegExp(`id="${id}"[^>]*\\sd="([^"]+)"`).exec(svg);
    if (!m) throw new Error(`${SOURCE} has no path with id="${id}"`);
    return m[1];
  };
  return { silhouette: d('silhouette'), front: d('front') };
}

/** A superellipse |x|^n + |y|^n = 1 as an SVG path, centred on cx,cy. */
function squircle(cx, cy, r, steps = 360) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const x = Math.sign(cos) * Math.abs(cos) ** (2 / SQUIRCLE_N);
    const y = Math.sign(sin) * Math.abs(sin) ** (2 / SQUIRCLE_N);
    pts.push(`${(cx + r * x).toFixed(3)},${(cy + r * y).toFixed(3)}`);
  }
  return `M${pts.join('L')}Z`;
}

/* ------------------------------------------------------------------ */
/* Layouts                                                             */
/* ------------------------------------------------------------------ */

/**
 * The detailed icon at `size`: the tile art render-brand-art.mjs drew until
 * 0.9.1 (gradient ground, soft inner glow, lit edge), now drawn directly at the
 * output size, filling the square edge to edge as the cut-out tile always did.
 *
 * The mark on it is the website's own shaded render (icons/source/mark.png,
 * 421x512), not the paths: the fold's shading exists only as that render, and
 * at 36px and up it is what the icon has always looked like. It is resampled
 * once, by Lanczos, to the exact pixel size it occupies here and placed on
 * whole pixels, so the browser draws it 1:1. The paths draw the sizes where
 * shading cannot survive (see smallSvg).
 */
async function detailedSvg(size) {
  const S = size;
  const r = S / 2;
  const d = squircle(S / 2, S / 2, r);
  // The mark's 421x512 frame, 66% of the tile's height (56% until 0.11.21: it read small on the taskbar and desktop).
  const frameH = Math.round(S * 0.66);
  const frameW = Math.round((frameH * GRID.w) / GRID.h);
  const x = Math.round(S / 2 - frameW / 2);
  const y = Math.round(S / 2 - frameH / 2);
  const png = await sharp(MARK_RASTER).resize(frameW, frameH, { kernel: 'lanczos3', fit: 'fill' }).png().toBuffer();
  const href = `data:image/png;base64,${png.toString('base64')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1d1d20"/><stop offset="1" stop-color="#0b0b0c"/>
    </linearGradient>
    <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.62"/><stop offset="1" stop-color="#ffffff" stop-opacity="0.26"/>
    </linearGradient>
    <clipPath id="inside"><path d="${d}"/></clipPath>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${S * 0.012}"/></filter>
    <filter id="drop" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="${S * 0.012}" stdDeviation="${S * 0.01}" flood-color="#000" flood-opacity="0.6"/>
    </filter>
  </defs>
  <path d="${d}" fill="url(#fill)"/>
  <g clip-path="url(#inside)">
    <path d="${d}" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="${S * 0.05}" filter="url(#soft)"/>
    <path d="${d}" fill="none" stroke="url(#edge)" stroke-width="${Math.max(1, S * 0.009)}"/>
  </g>
  <image href="${href}" x="${x}" y="${y}" width="${frameW}" height="${frameH}" filter="url(#drop)"/>
</svg>`;
}

/**
 * Where the mark goes at a small size, snapped.
 *
 * The scale is chosen so the upright is a whole number of pixels wide, then
 * the mark is placed so its left edge and its bottom edge fall on pixel
 * boundaries. Those are the three long straight edges of the L -- the ones an
 * eye reads as "sharp" or "soft" -- and with all three on the grid the only
 * antialiasing left is on the curves and the diagonals, where it belongs.
 */
export function hintedPlacement(size, inset, ratio = 0.68) {
  const tile = size - 2 * inset;
  const wanted = (tile * ratio) / (INK.bottom - INK.top);
  const stem = Math.max(3, Math.round((INK.stemRight - INK.left) * wanted));
  const k = stem / (INK.stemRight - INK.left);
  const inkW = (INK.right - INK.left) * k;
  const inkH = (INK.bottom - INK.top) * k;
  const left = Math.round(size / 2 - inkW / 2);
  const bottom = Math.round(size / 2 + inkH / 2);
  return { k, tx: left - INK.left * k, ty: bottom - INK.bottom * k, stem, left, bottom };
}

/** The small, flat, pixel-hinted icon. */
function smallSvg(size, paths) {
  // Edge to edge, like every other size: the tile was always cut out full-bleed.
  const inset = 0;
  const S = size;
  const r = (S - 2 * inset) / 2;
  const d = squircle(S / 2, S / 2, r);
  // The rim is a stroke centred half a pixel inside the edge, so it covers
  // exactly the outermost pixel on the straight runs instead of two halves.
  const rim = squircle(S / 2, S / 2, r - 0.5);
  const { k, tx, ty } = hintedPlacement(S, inset);
  const twoTone = S >= 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <path d="${d}" fill="#18181b"/>
  <path d="${rim}" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="1"/>
  <g transform="translate(${tx} ${ty}) scale(${k})">
    <path d="${paths.silhouette}" fill="${twoTone ? '#cfcfcb' : '#e6e6e3'}"/>
    ${twoTone ? `<path d="${paths.front}" fill="#f5f5f3"/>` : ''}
  </g>
</svg>`;
}

/** The macOS menu-bar glyph: the silhouette alone, black, hinted. */
function templateSvg(size, paths) {
  const { k, tx, ty } = hintedPlacement(size, 0, 0.86);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <g transform="translate(${tx} ${ty}) scale(${k})"><path d="${paths.silhouette}" fill="#000"/></g>
</svg>`;
}


/* ------------------------------------------------------------------ */
/* The app icon: Lob                                                   */
/* ------------------------------------------------------------------ */

/** Lob's geometry, read from app-icon-lob.svg (48-unit viewBox) by id. */
export function lobGeometry(svg = readFileSync(LOB_SOURCE, 'utf8')) {
  const el = (id) => {
    const m = new RegExp(`<[a-z]+[^>]*\\sid="${id}"[^>]*>`).exec(svg);
    if (!m) throw new Error(`${LOB_SOURCE} has no element with id="${id}"`);
    const attr = (name) => {
      const a = new RegExp(`\\s${name}="([^"]+)"`).exec(m[0]);
      return a ? a[1] : undefined;
    };
    return attr;
  };
  const num = (id, name) => Number(el(id)(name));
  const eye = (side) => ({ cx: num(`lob-eye-${side}`, 'cx'), cy: num(`lob-eye-${side}`, 'cy'), rx: num(`lob-eye-${side}`, 'rx'), ry: num(`lob-eye-${side}`, 'ry') });
  const catchLight = (side) => ({ cx: num(`lob-catch-${side}`, 'cx'), cy: num(`lob-catch-${side}`, 'cy'), r: num(`lob-catch-${side}`, 'r') });
  return {
    body: el('lob-body')('d'),
    highlight: el('lob-highlight')('d'),
    eyes: [eye('left'), eye('right')],
    catchLights: [catchLight('left'), catchLight('right')],
  };
}

/** Lob's body box in its 48-unit space, measured from the path. */
const LOB_BOX = { left: 3.7, right: 44.3, top: 3.0, bottom: 45.4 };
const LOB_TILE = { top: '#26282d', bottom: '#0f1012' };
const LOB_METAL = { from: '#f2f2f0', to: '#a9a9a4' };
const LOB_EYE = '#10131a';
/** As drawn: Lob at 66% of the tile. */
const LOB_SCALE = 0.66;

function lobMetalDef(id) {
  return `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${LOB_METAL.from}"/><stop offset="1" stop-color="${LOB_METAL.to}"/></linearGradient>`;
}

/** The app icon from 36px up: the tile as the mark's, Lob as drawn. */
function lobDetailedSvg(size, lob = lobGeometry()) {
  const S = size;
  const d = squircle(S / 2, S / 2, S / 2);
  const u = S / 48;
  const cx = (LOB_BOX.left + LOB_BOX.right) / 2;
  const cy = (LOB_BOX.top + LOB_BOX.bottom) / 2;
  const k = LOB_SCALE * u;
  const tx = S / 2 - cx * k;
  const ty = S / 2 - cy * k;
  const eyes = lob.eyes.map((e) => `<ellipse cx="${e.cx}" cy="${e.cy}" rx="${e.rx}" ry="${e.ry}" fill="${LOB_EYE}"/>`).join('');
  const lights = lob.catchLights.map((c) => `<circle cx="${c.cx}" cy="${c.cy}" r="${c.r}" fill="#ffffff"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${LOB_TILE.top}"/><stop offset="1" stop-color="${LOB_TILE.bottom}"/>
    </linearGradient>
    <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.5"/><stop offset="1" stop-color="#ffffff" stop-opacity="0.18"/>
    </linearGradient>
    ${lobMetalDef('metal')}
    <clipPath id="inside"><path d="${d}"/></clipPath>
    <filter id="drop" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="${S * 0.012}" stdDeviation="${S * 0.012}" flood-color="#000" flood-opacity="0.55"/>
    </filter>
  </defs>
  <path d="${d}" fill="url(#fill)"/>
  <g clip-path="url(#inside)">
    <path d="${d}" fill="none" stroke="url(#edge)" stroke-width="${Math.max(1, S * 0.009)}"/>
  </g>
  <g transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${k.toFixed(5)})">
    <path d="${lob.body}" fill="url(#metal)" filter="url(#drop)"/>
    <path d="${lob.highlight}" fill="none" stroke="#ffffff" stroke-opacity="0.8" stroke-width="2.2" stroke-linecap="round"/>
    ${eyes}${lights}
  </g>
</svg>`;
}

/**
 * Lob at 16-32px, hand-tuned per size. Lob is larger in the tile than the 66%
 * of the detailed drawing; the eyes are drawn in pixels -- whole-pixel widths
 * and heights, left and top edges on the grid, pushed a little apart -- so at
 * 16px they are two clean dark 2x3 marks and not one grey smudge.
 */
export const LOB_SMALL = {
  16: { body: 0.8, eyeW: 2, eyeH: 3, spread: 1.0, catch: false, highlight: false },
  20: { body: 0.78, eyeW: 2, eyeH: 4, spread: 0.6, catch: false, highlight: false },
  24: { body: 0.76, eyeW: 3, eyeH: 4, spread: 0.6, catch: true, highlight: true },
  30: { body: 0.74, eyeW: 3, eyeH: 5, spread: 0.5, catch: true, highlight: true },
  32: { body: 0.74, eyeW: 4, eyeH: 5, spread: 0.4, catch: true, highlight: true },
};

export function lobSmallPlacement(size, lob = lobGeometry()) {
  const t = LOB_SMALL[size] ?? LOB_SMALL[Object.keys(LOB_SMALL).map(Number).reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a))];
  const k = (size * t.body) / (LOB_BOX.bottom - LOB_BOX.top);
  const tx = size / 2 - ((LOB_BOX.left + LOB_BOX.right) / 2) * k;
  const ty = size / 2 - ((LOB_BOX.top + LOB_BOX.bottom) / 2) * k;
  const eyes = lob.eyes.map((e, i) => {
    const cx = tx + e.cx * k + (i === 0 ? -t.spread : t.spread) / 2;
    const cy = ty + e.cy * k;
    return { x: Math.round(cx - t.eyeW / 2), y: Math.round(cy - t.eyeH / 2), w: t.eyeW, h: t.eyeH };
  });
  return { t, k, tx, ty, eyes };
}

function lobSmallSvg(size, lob = lobGeometry()) {
  const S = size;
  const d = squircle(S / 2, S / 2, S / 2);
  const rim = squircle(S / 2, S / 2, S / 2 - 0.5);
  const { t, k, tx, ty, eyes } = lobSmallPlacement(S, lob);
  const eyeRects = eyes
    .map((e) => `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="${Math.min(e.w, e.h) / 2 - (e.w <= 2 ? 0.35 : 0)}" fill="${LOB_EYE}"/>`)
    .join('');
  // A catch-light is one whole pixel at the top-right of each eye.
  const lights = t.catch
    ? eyes.map((e) => `<rect x="${e.x + e.w - (e.w >= 4 ? 2 : 1)}" y="${e.y + 1}" width="1" height="1" fill="#ffffff"/>`).join('')
    : '';
  const strokeW = Math.max(1 / k, 2.2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${LOB_TILE.top}"/><stop offset="1" stop-color="${LOB_TILE.bottom}"/>
    </linearGradient>
    ${lobMetalDef('metal')}
  </defs>
  <path d="${d}" fill="url(#fill)"/>
  <path d="${rim}" fill="none" stroke="#ffffff" stroke-opacity="0.2" stroke-width="1"/>
  <g transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${k.toFixed(5)})">
    <path d="${lob.body}" fill="url(#metal)"/>
    ${t.highlight ? `<path d="${lob.highlight}" fill="none" stroke="#ffffff" stroke-opacity="0.85" stroke-width="${strokeW.toFixed(3)}" stroke-linecap="round"/>` : ''}
  </g>
  ${eyeRects}${lights}
</svg>`;
}

/** Which app-icon drawing a size gets. */
function appIconSvg(size) {
  return size <= SMALL_MAX ? lobSmallSvg(size) : lobDetailedSvg(size);
}

/** Which drawing an .ico entry of this size gets (the Lobstack mark). */
function icoSvg(size, paths) {
  return size <= SMALL_MAX ? smallSvg(size, paths) : detailedSvg(size);
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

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
  const base = '/opt/pw-browsers';
  if (!existsSync(base)) return undefined;
  for (const dir of readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
    for (const bin of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      if (existsSync(join(base, dir, bin))) return join(base, dir, bin);
    }
  }
  return existsSync(join(base, 'chromium')) ? join(base, 'chromium') : undefined;
}

/** One SVG, rasterised at exactly its own pixel size onto transparency. */
async function rasterise(page, svg, size) {
  await page.setViewportSize({ width: Math.max(size, 16), height: Math.max(size, 16) });
  await page.setContent(
    `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`,
  );
  const buf = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  const meta = await sharp(buf).metadata();
  if (meta.width !== size || meta.height !== size) {
    throw new Error(`rendered ${meta.width}x${meta.height}, expected ${size}x${size}`);
  }
  return sharp(buf).ensureAlpha().png({ compressionLevel: 9 }).toBuffer();
}

/**
 * An .ico is a 6-byte header, one 16-byte directory entry per image, then the
 * images. PNG-compressed entries are read by every Windows since Vista, which
 * is well below anything this app runs on.
 */
export function buildIco(sizes, images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(sizes.length, 4);

  let offset = 6 + sizes.length * 16;
  const entries = sizes.map((size, i) => {
    const e = Buffer.alloc(16);
    // 256 is written as 0: the field is one byte and 256 does not fit.
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2); // palette colours — 0 for truecolour
    e.writeUInt8(0, 3); // reserved
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(images[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += images[i].length;
    return e;
  });

  return Buffer.concat([header, ...entries, ...images]);
}

/** The sizes an .ico holds, in file order, read from its directory. */
export function icoSizes(buf) {
  const count = buf.readUInt16LE(4);
  const out = [];
  for (let i = 0; i < count; i++) out.push(buf.readUInt8(6 + i * 16) || 256);
  return out;
}

async function main() {
  const paths = markPaths();
  lobGeometry();
  console.log(`\n  ${c.dim('source')}  icons/source/app-icon-lob.svg (app icon), icons/source/lobstack-mark.svg (trays, favicon)\n`);

  const chromium = loadChromium();
  const browser = await chromium.launch({ executablePath: executablePath() });
  const ctx = await browser.newContext({ deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const write = (rel, buf, note = '') => {
    const file = join(ICONS, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, buf);
    console.log(`  ${c.ok('✓')} ${rel.padEnd(22)} ${note}  ${c.dim(bytes(buf.length))}`);
  };

  try {
    /* Windows: the app icon, Lob. */
    const icoImages = [];
    for (const size of ICO_SIZES) icoImages.push(await rasterise(page, appIconSvg(size), size));
    write('icon.ico', buildIco(ICO_SIZES, icoImages), ICO_SIZES.join(' '));

    /* Tauri's bundle set (the .icns, the Linux icons): Lob, 32 the hand-tuned one. */
    for (const [name, size] of [
      ['32x32.png', 32],
      ['128x128.png', 128],
      ['128x128@2x.png', 256],
      ['icon.png', 512],
    ]) {
      const svg = appIconSvg(size);
      write(name, await rasterise(page, svg, size), `${size}×${size}`);
    }

    /* Trays: the Lobstack mark. */
    write('tray.png', await rasterise(page, smallSvg(32, paths), 32), '32×32  windows + linux (config)');
    for (const size of TRAY_SIZES) {
      const png = await rasterise(page, smallSvg(size, paths), size);
      write(`tray/win-${size}.png`, png, `${size}×${size}`);
      const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      if (info.width !== size || info.channels !== 4) throw new Error(`tray ${size}: unexpected raw shape`);
      write(`tray/win-${size}.rgba`, data, `${size}×${size}  raw RGBA`);
    }
    write('trayTemplate.png', await rasterise(page, templateSvg(32, paths), 32), '32×32  macOS template');
    write('trayTemplate@2x.png', await rasterise(page, templateSvg(64, paths), 64), '64×64  macOS template');

    /* The favicon: the Lobstack mark. The client is served from the daemon too. */
    const favicon = await rasterise(page, await detailedSvg(256), 256);
    const pub = join(ROOT, 'packages/ui/public/icon.png');
    writeFileSync(pub, favicon);
    console.log(`  ${c.ok('✓')} ${'ui/public/icon.png'.padEnd(22)} 256×256  ${c.dim(bytes(favicon.length))}`);
  } finally {
    await browser.close();
  }
  console.log('');
}

/* Exported for the contact sheet and the checks; runs only as a script. */
export const layouts = { detailedSvg, smallSvg, templateSvg, icoSvg, lobDetailedSvg, lobSmallSvg, appIconSvg };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`\n  ${err.message}\n`);
    process.exit(1);
  });
}
