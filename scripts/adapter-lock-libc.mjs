#!/usr/bin/env node
/**
 * Record each Linux platform package's `libc` in a pinned adapter lock
 * (packages/runtime/src/adapters/<id>/lock.json).
 *
 * npm 10 doesn't write `libc` into a lockfile, so `npm ci` installs both the
 * glibc and the musl build of a package that ships both (Claude Code's SDK,
 * Copilot CLI), which about doubles the install (safety review, round 3, S5).
 * `npm ci` does honour `libc` when the lock has it. This copies the value
 * each package publishes from the public registry. It changes nothing else:
 * versions, integrity and every other field stay as they are.
 *
 *   node scripts/adapter-lock-libc.mjs packages/runtime/src/adapters/claude-code/lock.json
 *
 * `runtime/src/acpSafety3.test.ts` fails for a lock that needs it and lacks it.
 *
 * A key isn't always the package's name: an npm alias (`"x": "npm:@real/pkg@1"`)
 * installs `@real/pkg` at `node_modules/x`. The name asked for comes from the
 * entry's own `name`, else its `resolved` URL, else the key (round 4, F6).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REGISTRY = 'https://registry.npmjs.org/';

/** The real package name of a lock entry: its `name`, else the one in its registry URL, else its key. */
export function packageNameOf(key, entry) {
  if (typeof entry?.name === 'string' && entry.name) return entry.name;
  // https://registry.npmjs.org/@scope/name/-/name-1.2.3.tgz -> @scope/name
  const m = typeof entry?.resolved === 'string' ? /^https?:\/\/[^/]+\/((?:@[^/]+\/)?[^/]+)\/-\//.exec(entry.resolved) : null;
  if (m) return decodeURIComponent(m[1]);
  return key.replace(/.*node_modules\//, '');
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

for (const file of invokedDirectly ? process.argv.slice(2) : []) {
  const lock = JSON.parse(readFileSync(file, 'utf8'));
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (!key || !entry.os?.includes('linux')) continue;
    const name = packageNameOf(key, entry);
    const out = execFileSync('npm', ['view', `${name}@${entry.version}`, 'libc', '--json', `--registry=${REGISTRY}`], { encoding: 'utf8' }).trim();
    if (!out) continue;
    const parsed = JSON.parse(out);
    const libc = Array.isArray(parsed) ? parsed : [parsed];
    // npm's own order: libc right after license.
    const next = {};
    for (const [k, v] of Object.entries(entry)) {
      if (k === 'libc') continue;
      next[k] = v;
      if (k === 'license') next.libc = libc;
    }
    next.libc ??= libc;
    lock.packages[key] = next;
    console.log(`${name}: ${libc.join(', ')}`);
  }
  writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
}
