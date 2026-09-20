/**
 * Every place this product writes its own version down, readable and writable.
 *
 * WHY THIS IS A MODULE AND NOT A LIST INSIDE THE CHECKER
 *
 * `check-versions.mjs` has known the full list since v0.1.0 shipped a daemon
 * reporting a hardcoded `0.1.0` forever. It has been a good guard. What it
 * could not do was fix anything: cutting a release meant editing thirteen files
 * by hand and then finding out from CI which of them you missed — which is
 * exactly how v0.3.1 failed its first release run, on all three platforms, at
 * the step whose entire job is to catch that.
 *
 * A guard that can enumerate the sites can also write them. Keeping the list in
 * one module and having both the checker and the setter import it is the only
 * arrangement where "the thing that verifies" and "the thing that edits" cannot
 * drift: add a site here and it is both written by `set-version` and enforced
 * by `check-versions`, with nobody to remember either.
 *
 * ON THE AUTHORITY
 *
 * `tauri.conf.json` names the installer files and is the version the updater
 * compares, so it is the one that decides. Everything else matches it. That is
 * not an aesthetic preference: a tag bumped without it produces installers
 * called `Lob-Bot-<old>-x64-setup.exe` and an updater manifest that never
 * offers them — a release that looks green, uploads real files, and cannot be
 * installed as an upgrade by anybody.
 *
 * ON THE REGEX SITES
 *
 * Three of these are not JSON and are matched by pattern. Each pattern is
 * anchored on something that identifies the line beyond the version itself —
 * `harness-desktop` for the Cargo entries, the const name for the daemon, the
 * server name for the MCP one. A bare `version = "..."` would match the first
 * of hundreds of crates in the lockfile, and `version: '...'` would match
 * whichever dependency happened to sort first.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/*
 * Line endings normalised on read. Git checks these files out with CRLF on
 * Windows, and the Cargo.lock probe spans two lines — matching on `\n` made it
 * find nothing there and only there, so the check failed on exactly one of the
 * three platforms it is meant to protect.
 *
 * Writes go back out with `\n`. Every one of these files is committed with LF
 * and normalised by git on checkout, so writing LF is what keeps a bump from
 * showing up as a whole-file diff on a Windows machine.
 */
const read = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const write = (p, s) => writeFileSync(join(ROOT, p), s, 'utf8');

export const AUTHORITY = 'apps/desktop/src-tauri/tauri.conf.json';

/** The version every other site has to match. */
export function currentVersion() {
  return JSON.parse(read(AUTHORITY)).version;
}

/**
 * A JSON file whose top-level `version` is the site.
 *
 * Written by patching the one line rather than re-serialising, so key order,
 * indentation and the trailing newline survive a bump untouched. `JSON.parse`
 * then `JSON.stringify` would reformat `tauri.conf.json` wholesale and bury the
 * one-character change that matters in a few hundred lines of noise.
 */
function jsonSite(path) {
  return {
    label: path,
    read: () => JSON.parse(read(path)).version,
    write: (next) => {
      const before = read(path);
      const after = before.replace(/("version"\s*:\s*")[^"]+(")/, `$1${next}$2`);
      if (after === before) throw new Error(`no "version" key patched in ${path}`);
      write(path, after);
    },
  };
}

/** A file where one anchored pattern holds the version in capture group 2. */
function patternSite(label, path, pattern) {
  return {
    label,
    read: () => read(path).match(pattern)?.[2],
    write: (next) => {
      const before = read(path);
      const after = before.replace(pattern, (_m, head, _old, tail = '') => `${head}${next}${tail}`);
      if (after === before) throw new Error(`pattern did not match in ${path}`);
      write(path, after);
    },
  };
}

/** Every site, in the order a human would want to read them. */
export const SITES = [
  jsonSite(AUTHORITY),
  jsonSite('package.json'),
  jsonSite('apps/desktop/package.json'),
  ...['browser', 'cli', 'core', 'runtime', 'server', 'store', 'ui'].map((p) =>
    jsonSite(`packages/${p}/package.json`),
  ),
  patternSite(
    'apps/desktop/src-tauri/Cargo.toml',
    'apps/desktop/src-tauri/Cargo.toml',
    /(^version = ")([^"]+)(")/m,
  ),
  patternSite(
    'apps/desktop/src-tauri/Cargo.lock',
    'apps/desktop/src-tauri/Cargo.lock',
    /(name = "harness-desktop"\nversion = ")([^"]+)(")/,
  ),
  patternSite(
    'packages/server/src/main.ts (DAEMON_VERSION)',
    'packages/server/src/main.ts',
    /(const DAEMON_VERSION = ')([^']+)(')/,
  ),
  patternSite(
    'packages/browser/src/server.ts (McpServer)',
    'packages/browser/src/server.ts',
    /(name: 'harness-browser', version: ')([^']+)(')/,
  ),
];
