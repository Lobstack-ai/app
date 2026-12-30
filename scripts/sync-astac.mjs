#!/usr/bin/env node
/*
 * Bring a new build of the Astac language into the app.
 *
 *   node scripts/sync-astac.mjs ../astac
 *
 * Build it there first:
 *   cargo build --release --target wasm32-unknown-unknown --lib --features host
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const repo = resolve(process.argv[2] ?? '../astac');
const wasm = readFileSync(join(repo, 'target/wasm32-unknown-unknown/release/astacweb.wasm'));
if (!WebAssembly.Module.imports(new WebAssembly.Module(wasm)).some((i) => i.module === 'astac' && i.name === 'outside')) {
  throw new Error('That is the build for the browser. The app needs the one with --features host.');
}
const commit = execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const out = new URL('../packages/runtime/src/astac/wasm.ts', import.meta.url);
writeFileSync(
  out,
  `// Made by scripts/sync-astac.mjs from Lobstack-ai/astac at ${commit}. Don't edit.\n` +
    `export const ASTAC_WASM =\n  '${gzipSync(wasm, { level: 9 }).toString('base64')}';\n`,
);
/* The test kit any app that runs Astac has to pass (HOSTS.md there), for astacKit.test.ts. */
for (const f of ['run.mjs', 'cases.mjs']) copyFileSync(join(repo, 'kit', f), new URL(`../packages/runtime/src/__fixtures__/astac-kit/${f}`, import.meta.url));
console.log(`Astac ${commit}: ${Math.round(wasm.length / 1024)} KB`);
