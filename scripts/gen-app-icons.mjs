/**
 * Generate every app icon from the two official brand files.
 *
 *   node scripts/gen-app-icons.mjs
 *
 * ── WHY THIS IS A SCRIPT AND NOT FIVE PNGs SOMEBODY EXPORTED ──────────────────
 *
 * Because the set has to agree with itself, and a hand-exported set stops
 * agreeing the first time one file is replaced and the other four are not. The
 * icons here have already been through that once: a rebrand replaced five of
 * them and the sizes came out inconsistent -- a 737-byte `icon.ico` beside a
 * 270KB `icon.png` is not a design decision, it is two different exports.
 *
 * So the sources live in `icons/source/` and everything else in `icons/` is
 * derived. If a mark changes, replace the source and re-run this.
 *
 * ── THE TWO SOURCES ARE NOT INTERCHANGEABLE ───────────────────────────────────
 *
 * `app-tile.png` is the icon as the operating system should show it: the mark
 * inside its own rounded tile, with the tile's glowing edge doing the work of
 * separating it from a dock, a taskbar or a Start menu. It is what goes in
 * `icon.ico`, the PNGs Tauri bundles, and the favicon.
 *
 * `mark.png` is the mark alone on transparency, for use INSIDE the product,
 * where it sits on the app's own ground and a second tile around it would be a
 * box inside a box.
 *
 * Using the tile inside the app, or the bare mark as the app icon, are both
 * mistakes that look fine in isolation and wrong in place.
 *
 * ── THE TILE HAS TO BE CUT OUT, AND THAT IS THE ONLY CLEVER PART ─────────────
 *
 * The source is delivered flattened on black: the rounded tile sits on a black
 * square, and the tile's own interior is very nearly black too. So there is no
 * colour key to pull -- the only thing distinguishing tile from background is
 * the edge glow, which is exactly the part that must survive.
 *
 * The bounds are measured from that glow (any pixel above a low threshold), and
 * the corner is cut with a SUPERELLIPSE rather than a circular radius, because
 * that is the shape the tile actually is. A circular-radius mask on a squircle
 * clips the corners visibly at 128px and above -- the two curves disagree most
 * at 45 degrees, which is precisely where a rounded icon's eye goes.
 *
 * Masked at 4x and downsampled, so the cut edge is antialiased against the glow
 * instead of stair-stepping through it.
 *
 * ── WHAT EACH OUTPUT IS FOR ───────────────────────────────────────────────────
 *
 * Sizes are Tauri's: the names in `tauri.conf.json`'s `bundle.icon` array are
 * load-bearing and the bundler resolves the macOS `.icns` from them at build
 * time. `icon.ico` carries every size Windows asks for in one file -- Explorer
 * picks 256 for a large-icon view and 16 for the title bar, and an .ico holding
 * only one of those gets the other by scaling, which is where a crisp mark
 * turns to mush in the taskbar.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = join(ROOT, 'apps/desktop/src-tauri/icons');
const SOURCE = join(ICONS, 'source');

const TILE = join(SOURCE, 'app-tile.png');
const MARK = join(SOURCE, 'mark.png');

/** Anything brighter than this is the tile; the ground around it is pure black. */
const GLOW_THRESHOLD = 28;

/**
 * Superellipse exponent. 5 is the squircle every platform has converged on and
 * the curve this tile was drawn as; 2 would be an ellipse and 100 a rectangle.
 */
const SQUIRCLE_N = 5;

/** Mask and downsample at this multiple, then resize down. */
const SUPERSAMPLE = 4;

const c = {
  dim: (s) => `\u001b[2m${s}\u001b[0m`,
  ok: (s) => `\u001b[32m${s}\u001b[0m`,
};

function bytes(n) {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
}

/**
 * Where the tile is inside its black square.
 *
 * Read from the image rather than hardcoded, so replacing the source with one
 * that has different padding does not silently crop the mark.
 */
async function measureTile(file) {
  const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  let top = info.height;
  let left = info.width;
  let right = -1;
  let bottom = -1;

  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[y * info.width + x] <= GLOW_THRESHOLD) continue;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }

  if (right < 0) throw new Error(`${file} is uniformly dark — nothing to measure.`);
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** A superellipse alpha mask, as a raw single-channel buffer. */
function squircleMask(size) {
  const mask = Buffer.alloc(size * size);
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    const ny = Math.abs((y + 0.5 - r) / r);
    const yTerm = ny ** SQUIRCLE_N;
    for (let x = 0; x < size; x++) {
      const nx = Math.abs((x + 0.5 - r) / r);
      mask[y * size + x] = nx ** SQUIRCLE_N + yTerm <= 1 ? 255 : 0;
    }
  }
  return mask;
}

/** The tile, cut out of its black ground, at `size` square with clean alpha. */
async function tileAt(size, box) {
  const big = size * SUPERSAMPLE;
  const square = Math.max(box.width, box.height);

  const flat = await sharp(TILE)
    .extract({ left: box.left, top: box.top, width: box.width, height: box.height })
    // A pixel or two of difference between width and height is the glow being
    // brighter on one edge, not a non-square tile. Padding to square keeps the
    // mark centred; stretching to square would lean it.
    .resize(big, big, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer();

  const mask = squircleMask(big);
  for (let i = 0; i < big * big; i++) {
    // Multiply rather than replace: the source's own alpha (all opaque here)
    // still gets a say, so this stays correct if the source ever arrives cut out.
    flat[i * 4 + 3] = (flat[i * 4 + 3] * mask[i]) / 255;
  }

  return sharp(flat, { raw: { width: big, height: big, channels: 4 } })
    .resize(size, size, { kernel: 'lanczos3' })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function main() {
  console.log(`\n  ${c.dim('sources')}  icons/source/app-tile.png, icons/source/mark.png\n`);

  const box = await measureTile(TILE);
  console.log(
    `  ${c.ok('✓')} tile found at ${box.left},${box.top} — ${box.width}×${box.height}\n`,
  );

  /* Tauri's set. The names are referenced by tauri.conf.json and must not drift. */
  const targets = [
    ['32x32.png', 32],
    ['128x128.png', 128],
    ['128x128@2x.png', 256],
    ['icon.png', 1024],
  ];

  for (const [name, size] of targets) {
    const buf = await tileAt(size, box);
    writeFileSync(join(ICONS, name), buf);
    console.log(`  ${c.ok('✓')} ${name.padEnd(16)} ${size}×${size}  ${c.dim(bytes(buf.length))}`);
  }

  /*
   * Windows wants every size in one file. Explorer's large-icon view takes 256
   * and the title bar takes 16, and an .ico carrying one of those scales for
   * the other -- which is how a mark that looks right in the installer turns to
   * porridge in the taskbar.
   */
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const icoImages = await Promise.all(icoSizes.map((s) => tileAt(s, box)));
  writeFileSync(join(ICONS, 'icon.ico'), buildIco(icoSizes, icoImages));
  console.log(
    `  ${c.ok('✓')} ${'icon.ico'.padEnd(16)} ${icoSizes.join(', ')}  ${c.dim(
      bytes(icoImages.reduce((n, b) => n + b.length, 0) + 6 + icoSizes.length * 16),
    )}`,
  );

  /* The web favicon is the same tile; the client is served from the daemon too. */
  const favicon = await tileAt(256, box);
  const pub = join(ROOT, 'packages/ui/public');
  mkdirSync(pub, { recursive: true });
  writeFileSync(join(pub, 'icon.png'), favicon);
  console.log(`  ${c.ok('✓')} ${'ui/public/icon.png'.padEnd(16)} 256×256  ${c.dim(bytes(favicon.length))}`);

  /*
   * The in-app mark: the head alone, trimmed to its own ink so that the
   * rail can size it by its visible bounds rather than by however much
   * transparent margin the source happened to carry.
   */
  const brand = join(pub, 'brand');
  mkdirSync(brand, { recursive: true });
  for (const size of [64, 128]) {
    const buf = await sharp(MARK)
      .trim()
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    writeFileSync(join(brand, `lobbot-mark-${size}.png`), buf);
    console.log(
      `  ${c.ok('✓')} ${`brand/lobbot-mark-${size}.png`.padEnd(16)} ${size}×${size}  ${c.dim(bytes(buf.length))}`,
    );
  }

  console.log('');
}

/**
 * An .ico is a 6-byte header, one 16-byte directory entry per image, then the
 * images. PNG-compressed entries are read by every Windows since Vista, which
 * is well below anything this app runs on, and they are a fraction of the size
 * of the BMP form.
 */
function buildIco(sizes, images) {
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

main().catch((err) => {
  console.error(`\n  ${err.message}\n`);
  process.exit(1);
});
