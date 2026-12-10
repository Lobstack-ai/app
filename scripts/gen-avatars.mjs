#!/usr/bin/env node
/**
 * Lob's faces, from the mascot kit's 512px PNGs to the small WebPs the UI
 * draws (packages/ui/public/avatars).
 *
 *   node scripts/gen-avatars.mjs --src=<kit dir>
 *
 * The kit holds avatars-tips/NN-<tip>-<colour>.png (12), avatars-jobs/<job>-<kind>.png
 * (6) and avatars-states/<state>.png (4). Since 2026-12-09 the kit's heads are cut
 * out on a transparent ground, one scale and one anchor for all of them, and
 * the WebPs keep the alpha; the UI draws their depth (sigil.css). Every face gets a 128px WebP; the tips
 * and the states, which Lob himself wears up to 112px (the welcome), also get a
 * 256px one for 2x screens. An agent's face is at most 48px, so 128 covers it.
 *
 * The output names are the ids in core avatars.ts (`LOB_TIPS`, `LOB_JOBS`) and
 * `LOB_STATE_IMAGES` in ui components/avatars.tsx; a test checks every one exists.
 */
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'packages/ui/public/avatars');
const src = process.argv.find((a) => a.startsWith('--src='))?.slice(6);
if (!src) {
  console.error('Usage: node scripts/gen-avatars.mjs --src=<mascot kit dir>');
  process.exit(1);
}

/** kit file name → output id. */
const SETS = [
  { dir: 'avatars-tips', out: 'tips', id: (f) => /^\d+-([a-z]+)-/.exec(f)?.[1], retina: true },
  { dir: 'avatars-jobs', out: 'jobs', id: (f) => /-([a-z]+)\.png$/.exec(f)?.[1], retina: false },
  { dir: 'avatars-states', out: 'states', id: (f) => /^([a-z-]+)\.png$/.exec(f)?.[1], retina: true },
];

let total = 0;
for (const set of SETS) {
  const dir = join(src, set.dir);
  mkdirSync(join(OUT, set.out), { recursive: true });
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.png')).sort()) {
    const id = set.id(file);
    if (!id) throw new Error(`Cannot name ${set.dir}/${file}`);
    const sizes = set.retina ? [[128, ''], [256, '@2x']] : [[128, '']];
    for (const [px, suffix] of sizes) {
      const to = join(OUT, set.out, `${id}${suffix}.webp`);
      await sharp(join(dir, file))
        .resize(px, px, { kernel: 'lanczos3' })
        .webp({ quality: px > 128 ? 78 : 84, alphaQuality: 90, effort: 6, smartSubsample: true })
        .toFile(to);
      const size = statSync(to).size;
      total += size;
      console.log(`${set.out}/${id}${suffix}.webp  ${(size / 1024).toFixed(1)} KB`);
    }
  }
}
console.log(`\n${(total / 1024).toFixed(1)} KB in all`);
