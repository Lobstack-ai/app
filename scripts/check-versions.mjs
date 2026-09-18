/**
 * One version, everywhere.
 *
 *   node scripts/check-versions.mjs            # all sites agree
 *   node scripts/check-versions.mjs --tag v0.2.0   # ...and agree with the tag
 *
 * `apps/desktop/src-tauri/tauri.conf.json` names the installer files and is the
 * version the updater compares, so it is the authority. Every other site has to
 * match it.
 *
 * WHY THIS EXISTS
 *
 * Nothing checked. The v0.1.0 release shipped with the daemon's HTTP surface
 * reporting `version: '0.1.0'` from a hardcoded string that would have kept
 * saying 0.1.0 forever. Worse, tagging `v0.2.0` without editing
 * `tauri.conf.json` produces installers called `Lob-Bot-0.1.0-x64-setup.exe`
 * and an updater manifest that never offers them — a release that looks fine in
 * CI, uploads real files, and cannot be installed as an upgrade by anyone.
 *
 * The tag check runs in the release workflow, so that failure is impossible
 * rather than merely unlikely.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Line endings normalised on read. Git checks these files out with CRLF on
// Windows, and the Cargo.lock probe below spans two lines — matching on `\n`
// made it find nothing there and only there, so the check failed on exactly one
// of the three platforms it is meant to protect.
const read = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const json = (p) => JSON.parse(read(p));

const AUTHORITY = 'apps/desktop/src-tauri/tauri.conf.json';
const expected = json(AUTHORITY).version;

/** Each site: a label, and a function returning the version it declares. */
const sites = [
  [AUTHORITY, () => expected],
  ['package.json', () => json('package.json').version],
  ['apps/desktop/package.json', () => json('apps/desktop/package.json').version],
  ...['browser', 'cli', 'core', 'runtime', 'server', 'store', 'ui'].map((p) => [
    `packages/${p}/package.json`,
    () => json(`packages/${p}/package.json`).version,
  ]),
  [
    'apps/desktop/src-tauri/Cargo.toml',
    () => read('apps/desktop/src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1],
  ],
  [
    'apps/desktop/src-tauri/Cargo.lock',
    () =>
      read('apps/desktop/src-tauri/Cargo.lock').match(
        /name = "harness-desktop"\nversion = "([^"]+)"/,
      )?.[1],
  ],
  [
    'packages/server/src/main.ts (DAEMON_VERSION)',
    () => read('packages/server/src/main.ts').match(/const DAEMON_VERSION = '([^']+)'/)?.[1],
  ],
  [
    'packages/browser/src/server.ts (McpServer)',
    () => read('packages/browser/src/server.ts').match(/version: '([\d.]+)'/)?.[1],
  ],
];

let failures = 0;
console.log(`version authority: ${AUTHORITY} -> ${expected}\n`);
for (const [label, get] of sites) {
  let got;
  try {
    got = get();
  } catch (e) {
    got = `<unreadable: ${e.message}>`;
  }
  const ok = got === expected;
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${label.padEnd(48)} ${got ?? '<not found>'}`);
}

// --tag v0.2.0 : the git tag must match, or the installers are misnamed.
const tagIdx = process.argv.indexOf('--tag');
if (tagIdx > -1) {
  const raw = process.argv[tagIdx + 1] ?? '';
  const tag = raw.replace(/^refs\/tags\//, '');
  const stripped = tag.replace(/^v/, '');
  const ok = stripped === expected;
  if (!ok) failures++;
  console.log(
    `\n${ok ? '✓' : '✗'} git tag ${tag} matches ${AUTHORITY} (${expected})` +
      (ok
        ? ''
        : `\n  Tagging ${tag} without bumping ${AUTHORITY} produces installers named ` +
          `Lob-Bot-${expected}-*, and an updater manifest that never offers them.`),
  );
}

console.log(failures === 0 ? '\nall version sites agree.\n' : `\n${failures} disagreement(s).\n`);
process.exit(failures === 0 ? 0 : 1);
