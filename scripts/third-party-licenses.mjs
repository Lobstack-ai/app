// No shebang: vite.config.ts imports this, and Vite's config bundler puts a line above it.
/**
 * THIRD_PARTY_LICENSES.txt: the notices of everything the app ships that is
 * not ours, in one file that travels with the binaries.
 *
 * Permissive licences (MIT, BSD, ISC, Apache) ask that their notice goes with
 * every copy, the OFL asks the same of the fonts, and MPL-2.0 asks that people
 * are told where the source is. Before this the installer carried none of it
 * (docs/open-source/READINESS.md, section 1.4, checklist item L4).
 *
 * What goes in:
 *
 *   npm packages   every runtime package `oss-audit.mjs --json` finds, with
 *                  the text of its own LICENSE / NOTICE / COPYING files. The
 *                  Copilot CLI packages are left out unless they are bundled.
 *   fonts          the OFL-1.1 text for Geist and JetBrains Mono, checked in
 *                  under scripts/third-party/ (the packages carry none).
 *   Node.js        the LICENSE of the Node that is packaged as `runtime/`
 *                  (the Node running this), which holds the notices of the
 *                  libraries Node bundles.
 *   npm            its LICENSE (Artistic-2.0), shipped inside `runtime/`.
 *   Rust crates    name, version and licence of every crate in the desktop
 *                  shell's Cargo.lock; the MPL-2.0 ones with where their
 *                  source is. Licences come from scripts/third-party/crates.json
 *                  (`node scripts/refresh-crate-licenses.mjs`), because
 *                  `cargo metadata` needs network.
 *   Copilot CLI    its LICENSE.md, only when `--with-copilot` bundled it.
 *
 * Generation fails, and so does whatever called it, when the audit fails, a
 * font has no licence text, Node's LICENSE cannot be found, or Cargo.lock has
 * a crate the checked-in list does not. A build that ships without its
 * notices is the thing this exists to prevent.
 *
 * Used by scripts/package-daemon.mjs (into resources/daemon) and by the UI
 * build (packages/ui/vite.config.ts, into dist/). By hand:
 *
 *   node scripts/third-party-licenses.mjs --out=THIRD_PARTY_LICENSES.txt
 *   node scripts/third-party-licenses.mjs --out=… --copilot-license=<LICENSE.md>
 *
 * HARNESS_OSS_AUDIT names another audit script to run instead of
 * scripts/oss-audit.mjs. It exists for the test that packaging stops when the
 * audit does.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const LICENSES_FILE = 'THIRD_PARTY_LICENSES.txt';

/** The Copilot CLI and its platform builds: in the tree for the SDK, shipped only with --with-copilot. */
const COPILOT_CLI = /^@github\/copilot(-(linux|linuxmusl|darwin|win32)-(x64|arm64))?$/;

/** Font file prefix (as in oss-audit.mjs FONTS) → its OFL text, with the font's own copyright line. */
const FONT_TEXTS = {
  'familjen-grotesk-': { name: 'Familjen Grotesk', file: 'OFL-1.1-Familjen-Grotesk.txt' },
  'geist-': { name: 'Geist', file: 'OFL-1.1-Geist.txt' },
  'jetbrains-mono-': { name: 'JetBrains Mono', file: 'OFL-1.1-JetBrains-Mono.txt' },
};

const LICENCE_FILE = /^(licen[cs]e|copying|notice|unlicense)([-._ ].*)?$/i;

const RULE = '='.repeat(78);
const THIN = '-'.repeat(78);

function clean(text) {
  return text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
}

/* ------------------------------------------------------------------ */
/* Where the Node that gets packaged keeps its files                   */
/* ------------------------------------------------------------------ */

/**
 * The Node distribution running this, as copyRuntime in package-daemon.mjs
 * sees it. Windows: `<root>/node.exe`, `<root>/node_modules/npm`. POSIX:
 * `<root>/bin/node`, `<root>/lib/node_modules/npm`.
 */
export function nodeDist(execPath = process.execPath, platform = process.platform) {
  const binDir = dirname(execPath);
  const win = platform === 'win32';
  const root = win ? binDir : resolve(binDir, '..');
  return { root, npm: win ? join(binDir, 'node_modules', 'npm') : join(root, 'lib', 'node_modules', 'npm') };
}

/** Node's own LICENSE file. The official builds have it at the distribution's root. */
export function nodeLicensePath(dist = nodeDist()) {
  const candidates = [join(dist.root, 'LICENSE'), join(dist.root, 'share', 'doc', 'node', 'LICENSE')];
  const found = candidates.find((f) => existsSync(f));
  if (!found) {
    throw new Error(
      `Node's LICENSE is not beside this Node (looked at ${candidates.join(', ')}).\n` +
        'Package with the Node from a standard installer or tarball (nodejs.org): its notice has to ship with it.',
    );
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* Parts                                                               */
/* ------------------------------------------------------------------ */

function runAudit(root) {
  const script = process.env.HARNESS_OSS_AUDIT || join(root, 'scripts', 'oss-audit.mjs');
  const out = spawnSync(process.execPath, [script, '--json'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  let report = null;
  try {
    report = JSON.parse(out.stdout);
  } catch {
    // reported below
  }
  if (out.status !== 0 || !report) {
    const why = report?.failures?.length
      ? report.failures.join('; ')
      : (out.stderr || out.error?.message || '').trim() ||
        (out.status === 0
          ? `it exited 0 but its ${Buffer.byteLength(out.stdout ?? '')} bytes of output are not complete JSON (cut off?)`
          : `exit ${out.status}`);
    throw new Error(`the licence audit failed, so there is no notice file to ship: ${why}`);
  }
  return report;
}

function licenceFiles(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((f) => LICENCE_FILE.test(f) && statSync(join(dir, f)).isFile())
    .sort((a, b) => Number(/^notice/i.test(a)) - Number(/^notice/i.test(b)) || a.localeCompare(b))
    .map((f) => ({ file: f, text: clean(readFileSync(join(dir, f), 'utf8')) }));
}

function npmPart(root, report) {
  const shipped = report.runtime
    .filter((p) => !COPILOT_CLI.test(p.name))
    .sort((a, b) => a.name.localeCompare(b.name) || String(a.version).localeCompare(String(b.version)));
  const blocks = shipped.map((p) => {
    const licence = p.declared ?? p.label;
    const files = p.path ? licenceFiles(join(root, p.path)) : [];
    const body = files.length
      ? files.map((f) => (files.length > 1 ? `[${f.file}]\n${f.text}` : f.text)).join('\n\n')
      : `This package carries no licence file. Its package.json declares: ${licence}.`;
    return `${THIN}\n${p.name}@${p.version}\nLicence: ${licence}\n${THIN}\n\n${body}\n`;
  });
  return {
    title: `npm packages (${shipped.length})`,
    intro:
      'JavaScript packages in the app: bundled into daemon.mjs, browser-server.mjs, builtin-server.mjs and the\n' +
      'UI, or shipped beside them in node_modules/. Each with the text of its own licence files.',
    body: blocks.join('\n'),
    count: shipped.length,
  };
}

function fontsPart(report) {
  const seen = new Map();
  for (const f of report.fonts ?? []) {
    const base = f.file.split('/').pop();
    const prefix = Object.keys(FONT_TEXTS).find((p) => base.startsWith(p));
    if (!prefix) throw new Error(`${f.file} is a shipped font with no licence text in scripts/third-party-licenses.mjs FONT_TEXTS`);
    const entry = seen.get(prefix) ?? { ...FONT_TEXTS[prefix], files: [] };
    entry.files.push(f.file);
    seen.set(prefix, entry);
  }
  const blocks = [...seen.values()].map((font) => {
    const text = clean(readFileSync(join(HERE, 'third-party', font.file), 'utf8'));
    return `${THIN}\n${font.name}\nLicence: OFL-1.1\nFiles: ${font.files.join(', ')} (and the same faces embedded in the\ndocument renderer)\n${THIN}\n\n${text}\n`;
  });
  return { title: `Fonts (${blocks.length})`, intro: 'Self-hosted fonts in the UI.', body: blocks.join('\n'), count: blocks.length };
}

function nodePart(dist) {
  const text = clean(readFileSync(nodeLicensePath(dist), 'utf8'));
  return {
    title: `Node.js ${process.version}`,
    intro: 'The JavaScript runtime the app ships in runtime/, which runs the daemon. Its LICENSE also\nholds the notices of the libraries Node bundles. A copy is in runtime/LICENSE.',
    body: `${THIN}\nNode.js ${process.version}\nLicence: MIT, with the licences of its bundled libraries below it\n${THIN}\n\n${text}\n`,
    count: 1,
  };
}

function npmCliPart(dist) {
  const pkgFile = join(dist.npm, 'package.json');
  if (!existsSync(pkgFile)) return null; // this runtime has no npm, so none ships (package-daemon warns)
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  const files = licenceFiles(dist.npm);
  if (!files.length) throw new Error(`npm ${pkg.version} at ${dist.npm} has no LICENSE`);
  return {
    title: `npm ${pkg.version}`,
    intro:
      'The package manager shipped in runtime/ so connectors can install their servers with npx. It is\n' +
      'shipped unmodified, with the packages it bundles and their own licence files, under\n' +
      'runtime/lib/node_modules/npm (runtime/node_modules/npm on Windows).',
    body: `${THIN}\nnpm@${pkg.version}\nLicence: ${pkg.license ?? 'Artistic-2.0'}\n${THIN}\n\n${files.map((f) => f.text).join('\n\n')}\n`,
    count: 1,
  };
}

/** `[[package]]` blocks of a Cargo.lock: name, version, source. */
export function parseCargoLock(text) {
  return text
    .split(/^\[\[package\]\]\s*$/m)
    .slice(1)
    .map((block) => {
      const field = (k) => new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm').exec(block)?.[1] ?? null;
      return { name: field('name'), version: field('version'), source: field('source') };
    })
    .filter((p) => p.name && p.version);
}

function cratesPart(root) {
  const lock = parseCargoLock(readFileSync(join(root, 'apps/desktop/src-tauri/Cargo.lock'), 'utf8'));
  const known = new Map(
    JSON.parse(readFileSync(join(HERE, 'third-party', 'crates.json'), 'utf8')).map((c) => [`${c.name}@${c.version}`, c]),
  );
  // No source: a path crate, which is ours (harness-desktop).
  const theirs = lock.filter((p) => p.source);
  const missing = theirs.filter((p) => !known.has(`${p.name}@${p.version}`));
  if (missing.length) {
    throw new Error(
      `Cargo.lock has ${missing.length} crate(s) scripts/third-party/crates.json does not: ` +
        `${missing.slice(0, 5).map((p) => `${p.name}@${p.version}`).join(', ')}${missing.length > 5 ? ', …' : ''}.\n` +
        'Run `node scripts/refresh-crate-licenses.mjs` and commit the result.',
    );
  }
  const rows = theirs
    .map((p) => known.get(`${p.name}@${p.version}`))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
  const width = Math.max(...rows.map((c) => `${c.name} ${c.version}`.length));
  const lines = rows.map((c) => {
    const line = `${`${c.name} ${c.version}`.padEnd(width)}  ${c.license}`;
    if (!/\bMPL\b|MPL-/.test(c.license)) return line;
    return `${line}\n${' '.repeat(width + 2)}source: https://crates.io/crates/${c.name}/${c.version}\n${' '.repeat(width + 2)}        https://static.crates.io/crates/${c.name}/${c.name}-${c.version}.crate`;
  });
  return {
    title: `Rust crates (${rows.length})`,
    intro:
      'Compiled into the desktop shell. Listed from Cargo.lock for every target platform; one installer\n' +
      'contains a subset. Each crate is used unmodified from crates.io, where its full licence text is.\n' +
      'The MPL-2.0 crates are listed with where to get their source; the MPL-2.0 text is at\n' +
      'https://mozilla.org/MPL/2.0/.',
    body: lines.join('\n'),
    count: rows.length,
  };
}

function copilotPart(licenseFile) {
  if (!existsSync(licenseFile)) throw new Error(`the Copilot CLI is bundled but its licence is not at ${licenseFile}`);
  return {
    title: 'GitHub Copilot CLI',
    intro:
      "GitHub Copilot CLI, (c) GitHub, under the GitHub Copilot CLI License, not covered by this project's\n" +
      'licence. Shipped unmodified in node_modules/@github/, with this LICENSE.md beside it.',
    body: `${THIN}\n@github/copilot\nLicence: GitHub Copilot CLI License\n${THIN}\n\n${clean(readFileSync(licenseFile, 'utf8'))}\n`,
    count: 1,
  };
}

/* ------------------------------------------------------------------ */

/**
 * The whole file, as text.
 *
 *   root             the repository
 *   copilotLicense   the bundled Copilot CLI's LICENSE.md, when it is bundled
 */
export function buildThirdPartyLicenses({ root = resolve(HERE, '..'), copilotLicense = null } = {}) {
  const report = runAudit(root);
  const dist = nodeDist();
  const parts = [
    npmPart(root, report),
    fontsPart(report),
    nodePart(dist),
    npmCliPart(dist),
    cratesPart(root),
    copilotLicense ? copilotPart(copilotLicense) : null,
  ].filter(Boolean);

  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const header = [
    RULE,
    'Lobstack: third-party software notices',
    RULE,
    '',
    `Lobstack ${version} includes the software listed here. Lobstack's own code is under the`,
    'licence in its LICENSE file; each component below is under its own licence, reproduced or',
    'named here, and is not covered by Lobstack\'s.',
    '',
    'Generated at package time by scripts/third-party-licenses.mjs.',
    '',
    'Contents',
    ...parts.map((p, i) => `  ${i + 1}. ${p.title}`),
    '',
  ].join('\n');
  const sections = parts.map((p, i) => `${RULE}\n${i + 1}. ${p.title}\n${RULE}\n\n${p.intro}\n\n${p.body}\n`);
  return `${header}\n${sections.join('\n')}`;
}

export function writeThirdPartyLicenses(file, options) {
  const text = buildThirdPartyLicenses(options);
  writeFileSync(file, text);
  return text;
}

/* ------------------------------------------------------------------ */

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? null;
  try {
    const out = arg('out');
    const text = buildThirdPartyLicenses({ copilotLicense: arg('copilot-license') });
    if (out) {
      writeFileSync(out, text);
      console.log(`${out}  ${Math.round(Buffer.byteLength(text) / 1024)} kB`);
    } else {
      process.stdout.write(text);
    }
  } catch (err) {
    console.error(`third-party-licenses: ${err?.message ?? err}`);
    process.exit(1);
  }
}
