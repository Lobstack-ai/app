#!/usr/bin/env node
/**
 * Push product.config.json into the two places that cannot read it at runtime.
 *
 * The daemon reads product.config.json directly and hands the values to the
 * client in `bootstrap.product`, so the app, the UI and every seeded row are
 * already branding-free. Two files are the exception, because they are consumed
 * by tooling before any of our code runs:
 *
 *   - apps/desktop/src-tauri/tauri.conf.json  (bundler: app name, identifier,
 *     window title)
 *   - apps/desktop/src-tauri/icons/*          (bundler: icon files)
 *
 * So this script writes those, and rebranding stays a one-file change followed
 * by one command:  node scripts/sync-product.mjs
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const product = JSON.parse(readFileSync(join(ROOT, 'product.config.json'), 'utf8'));

/* ---------------- tauri.conf.json ---------------- */

const confPath = join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json');
const conf = JSON.parse(readFileSync(confPath, 'utf8'));

conf.productName = product.displayName;
conf.identifier = product.bundleIdentifier;
if (conf.app?.windows?.[0]) conf.app.windows[0].title = product.windowTitle ?? product.displayName;

writeFileSync(confPath, `${JSON.stringify(conf, null, 2)}\n`);

/* ---------------- index.html ---------------- */
/* The static <title> is what a browser tab shows before React boots and
   replaces it from `bootstrap.product`. Keeping it in sync means the first
   frame is never branded "Workspace" for an app called something else. */

const htmlPath = join(ROOT, 'packages/ui/index.html');
const html = readFileSync(htmlPath, 'utf8').replace(
  /<title>[^<]*<\/title>/,
  `<title>${product.displayName}</title>`,
);
writeFileSync(htmlPath, html);

/* The favicon is the accent colour and the first initial. A placeholder,
   like the desktop icons. */
const initial = String(product.shortName ?? product.displayName).slice(0, 1).toUpperCase();
writeFileSync(
  join(ROOT, 'packages/ui/public/icon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
    `<rect width="32" height="32" rx="7" fill="${product.accentColor}"/>` +
    `<text x="16" y="22" font-family="system-ui,sans-serif" font-size="17" ` +
    `font-weight="700" fill="white" text-anchor="middle">${initial}</text></svg>\n`,
);

/* ---------------- icons ---------------- */
/* A plain rounded square in the accent colour. A placeholder, on purpose --
   replace these files with real artwork and this script leaves them alone by
   passing --skip-icons. */

if (!process.argv.includes('--skip-icons')) {
  const hex = String(product.accentColor ?? '#1D6B52').replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);

  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };

  const icon = (size) => {
    const radius = Math.floor(size / 5);
    const rows = [];
    for (let y = 0; y < size; y++) {
      const row = Buffer.alloc(1 + size * 4);
      for (let x = 0; x < size; x++) {
        const cx = Math.min(x, size - 1 - x);
        const cy = Math.min(y, size - 1 - y);
        let inside = true;
        if (cx < radius && cy < radius) {
          const dx = radius - cx;
          const dy = radius - cy;
          inside = dx * dx + dy * dy <= radius * radius;
        }
        const o = 1 + x * 4;
        if (inside) {
          row[o] = rgb[0];
          row[o + 1] = rgb[1];
          row[o + 2] = rgb[2];
          row[o + 3] = 255;
        }
      }
      rows.push(row);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  };

  const iconDir = join(ROOT, 'apps/desktop/src-tauri/icons');
  mkdirSync(iconDir, { recursive: true });
  for (const [size, name] of [
    [32, '32x32.png'],
    [128, '128x128.png'],
    [256, '128x128@2x.png'],
    [512, 'icon.png'],
  ]) {
    writeFileSync(join(iconDir, name), icon(size));
  }
}

console.log(
  `Synced "${product.displayName}" (${product.bundleIdentifier}) into the desktop bundle.`,
);
