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
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const REGISTRY = 'https://registry.npmjs.org/';

for (const file of process.argv.slice(2)) {
  const lock = JSON.parse(readFileSync(file, 'utf8'));
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (!key || !entry.os?.includes('linux')) continue;
    const name = key.replace(/.*node_modules\//, '');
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
