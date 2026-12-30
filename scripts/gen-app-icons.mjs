/**
 * Generate every app icon from the logo kit (the Drift symbol, approved 2026-12-25).
 *
 *   node scripts/gen-app-icons.mjs
 *
 * Two drawings, because a fine shape turns to mush when it is only shrunk:
 *
 *   60px and up   icons/source/app-icon.png: the symbol in glass on the black
 *                 tile, resampled once to the size it is shown at.
 *   24 to 48px    The same glass, closer in, so the symbol fills more of the
 *                 tile (Brandon, 2026-12-28: a Windows desktop icon is 48px,
 *                 and it has to be the 3D one).
 *   16 and 20px   icons/source/symbol-small.svg: the kit's own cut for small
 *                 sizes, white on the black tile, drawn at that size and larger
 *                 in the tile.
 *
 * What each output is for:
 *
 *   icon.ico            Windows: the .exe, the installer, the taskbar, the title
 *                       bar. Every size a scale factor asks for, so Windows picks
 *                       one instead of stretching one. 256 is FIRST: tauri-codegen
 *                       embeds the first entry as the window's icon.
 *                       `verify.mjs --phase=SHELL` checks the list.
 *   tray/win-N.rgba     The Windows tray, one per scale factor, raw so the shell
 *                       needs no PNG decoder; `win-N.png` is the same to look at.
 *   tray.png            Windows and Linux tray from the config.
 *   trayTemplate*.png   The macOS menu bar: the symbol in black, which macOS
 *                       paints in the bar's own color.
 *   32x32, 128x128, 128x128@2x, icon.png (512)   Tauri's bundle set.
 *   ui/public/icon.png  The favicon, 256.
 *   apps/mobile/src-tauri/icons/icon.png
 *                       The iPhone icon, 1024: square to the corners and opaque,
 *                       because iOS cuts its own rounded shape. The same glass
 *                       art, icons/source/app-icon-square.png.
 *
 * The in-app symbol is packages/ui/public/desktop/drift.svg, the same small cut.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = join(ROOT, 'apps/desktop/src-tauri/icons');
const APP_ICON = join(ICONS, 'source/app-icon.png');
const SYMBOL = readFileSync(join(ICONS, 'source/symbol-small.svg'), 'utf8');

/** Every size Windows asks an .ico for, across its scale factors. */
export const ICO_SIZES = [256, 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128];
const TRAY_SIZES = [16, 20, 24, 32];
/** Up to this size the icon is flat: glass turns to mush in a title bar. */
const SMALL_MAX = 20;
/** Up to this size the glass is drawn closer in: this much of the square art, from its middle. */
const CLOSE_MAX = 48;
const CLOSE = 0.8;
/** How much of the tile the symbol fills when it is small. */
const SMALL_INK = 0.72;
/** Superellipse exponent: the squircle every platform has converged on. */
const SQUIRCLE_N = 5;

/** The symbol at exactly `ink` pixels on its longer side, in one flat color. */
async function symbol(ink, color) {
  const svg = SYMBOL.replace(/fill="[^"]*"/g, `fill="${color}"`);
  // Drawn large, trimmed to its ink, then set once to the pixels it covers.
  const big = await sharp(Buffer.from(svg), { density: 288 }).png().toBuffer();
  const trimmed = await sharp(big).trim().png().toBuffer();
  return sharp(trimmed).resize(ink, ink, { fit: 'inside', kernel: 'lanczos3' }).png().toBuffer();
}

/** A superellipse |x|^n + |y|^n = 1, filling a square of `size`. */
function squircle(size, steps = 360) {
  const r = size / 2;
  const at = (v) => (r + r * Math.sign(v) * Math.abs(v) ** (2 / SQUIRCLE_N)).toFixed(3);
  return `M${Array.from({ length: steps }, (_, i) => (i / steps) * 2 * Math.PI).map((t) => `${at(Math.cos(t))},${at(Math.sin(t))}`).join('L')}Z`;
}

const png = (image) => image.ensureAlpha().png({ compressionLevel: 9 }).toBuffer();

async function tile(size) {
  if (size > SMALL_MAX && size <= CLOSE_MAX) {
    const art = sharp(join(ICONS, 'source/app-icon-square.png'));
    const { width } = await art.metadata();
    const side = Math.round(width * CLOSE);
    const at = Math.round((width - side) / 2);
    const glass = await art.extract({ left: at, top: at, width: side, height: side }).resize(size, size, { kernel: 'lanczos3' }).sharpen({ sigma: 0.6 }).png().toBuffer();
    const shape = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><path d="${squircle(size)}" fill="#fff"/></svg>`);
    return png(sharp(glass).ensureAlpha().composite([{ input: shape, blend: 'dest-in' }]));
  }
  if (size > SMALL_MAX) return png(sharp(APP_ICON).resize(size, size, { kernel: 'lanczos3', fit: 'fill' }));
  const ground = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><path d="${squircle(size)}" fill="#0b0b0c"/></svg>`);
  return png(sharp(ground).composite([{ input: await symbol(Math.round(size * SMALL_INK), '#ffffff'), gravity: 'centre' }]));
}

async function template(size) {
  const none = { create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } };
  return png(sharp(none).composite([{ input: await symbol(Math.round(size * 0.86), '#000000'), gravity: 'centre' }]));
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
  const write = (file, buf, note = '') => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, buf);
    console.log(`  ${file.slice(ROOT.length + 1)}  ${buf.length} B  ${note}`);
  };
  const icon = (name) => join(ICONS, name);

  write(icon('icon.ico'), buildIco(ICO_SIZES, await Promise.all(ICO_SIZES.map(tile))), ICO_SIZES.join(' '));
  for (const [name, size] of [['32x32.png', 32], ['128x128.png', 128], ['128x128@2x.png', 256], ['icon.png', 512], ['tray.png', 32]]) {
    write(icon(name), await tile(size), String(size));
  }
  for (const size of TRAY_SIZES) {
    const image = await tile(size);
    write(icon(`tray/win-${size}.png`), image);
    write(icon(`tray/win-${size}.rgba`), await sharp(image).ensureAlpha().raw().toBuffer());
  }
  write(icon('trayTemplate.png'), await template(32));
  write(icon('trayTemplate@2x.png'), await template(64));
  write(join(ROOT, 'packages/ui/public/icon.png'), await tile(256));
  write(join(ROOT, 'apps/mobile/src-tauri/icons/icon.png'), await png(sharp(join(ICONS, 'source/app-icon-square.png'))));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
