#!/usr/bin/env node
/**
 * Refresh scripts/third-party/crates.json: the licence of every Rust crate in
 * the desktop shell's Cargo.lock.
 *
 * `third-party-licenses.mjs` lists the crates in THIRD_PARTY_LICENSES.txt at
 * package time. It reads Cargo.lock for names and versions, but a lockfile
 * carries no licences, and the only way to get them is `cargo metadata`, which
 * needs the registry index -- network, on a fresh machine. So the licences are
 * looked up here, by hand, and checked in. Packaging fails when Cargo.lock has
 * a crate this list does not, and says to run this.
 *
 *   node scripts/refresh-crate-licenses.mjs
 *
 * Every target platform's crates are listed (Cargo.lock has them all); any one
 * installer contains a subset.
 */

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TAURI = join(ROOT, 'apps/desktop/src-tauri');
const OUT = join(ROOT, 'scripts/third-party/crates.json');

const meta = spawnSync('cargo', ['metadata', '--format-version', '1', '--locked'], {
  cwd: TAURI,
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
});
if (meta.status !== 0) {
  console.error(`cargo metadata failed (it needs the crates.io index, so network the first time):\n${meta.stderr || meta.error?.message}`);
  process.exit(1);
}

const crates = JSON.parse(meta.stdout)
  .packages.filter((p) => p.source) // no source: our own crate (harness-desktop)
  .map((p) => ({
    name: p.name,
    version: p.version,
    license: p.license ?? (p.license_file ? `see ${p.license_file}` : null),
    source: p.source.startsWith('registry+') ? 'crates.io' : p.source,
  }))
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));

const unknown = crates.filter((c) => !c.license);
if (unknown.length) {
  console.error(`No licence declared: ${unknown.map((c) => `${c.name}@${c.version}`).join(', ')}. Read them and add one by hand.`);
  process.exit(1);
}

// One crate per line: a Cargo.lock bump is a one-line diff.
writeFileSync(OUT, `[\n${crates.map((c) => `  ${JSON.stringify(c)}`).join(',\n')}\n]\n`);
console.log(`${crates.length} crates written to ${OUT.slice(ROOT.length + 1)}`);
