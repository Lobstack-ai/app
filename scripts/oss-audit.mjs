#!/usr/bin/env node
/**
 * Open-source licence audit.
 *
 * Before the app repo can go public under Apache-2.0 (agent-OS plan, Phase 5),
 * every package it ships at runtime has to be under a licence that allows it.
 * This walks the installed tree and says what is there, by licence, and fails
 * when something new is copyleft, unknown or proprietary.
 *
 *   node scripts/oss-audit.mjs           # summary; exit 1 on a new problem
 *   node scripts/oss-audit.mjs --list    # every runtime package, by licence
 *   node scripts/oss-audit.mjs --dev     # also report (never fail on) dev-only packages
 *   node scripts/oss-audit.mjs --json    # machine-readable (third-party-licenses.mjs reads this)
 *   node scripts/oss-audit.mjs --quiet   # one line, for verify.mjs
 *
 * **No network.** It reads node_modules and nothing else, so it needs an
 * install and nothing more. It does not use `pnpm licenses list`: that misses
 * optional platform packages (sharp's libvips, node-pty's prebuilds), which is
 * exactly where the surprises live.
 *
 * **What counts as runtime.** The `dependencies` and `optionalDependencies` of
 * every workspace package, and theirs, transitively. An optional package that
 * is not installed (another platform's binary) is skipped: it is the same
 * package under the same licence as the one that is.
 *
 * **Exceptions are reviewed, not assumed.** REVIEWED below lists the packages a
 * person has read the licence of. Each entry pins the licence string it was
 * reviewed under, so a package that changes its licence fails again. A key
 * written `/like this/` is a regular expression over the package name.
 *
 * The full report and the reasoning behind each exception are in
 * docs/open-source/READINESS.md.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = new Set(process.argv.slice(2));
const LIST = argv.has('--list');
const DEV = argv.has('--dev');
const JSON_OUT = argv.has('--json');
const QUIET = argv.has('--quiet');

/* ------------------------------------------------------------------ */
/* Policy                                                              */
/* ------------------------------------------------------------------ */

/** Licences an Apache-2.0 project can ship without conditions beyond keeping the notice. */
const PERMISSIVE = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0', // data (caniuse-lite and the like), attribution only
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'Zlib',
]);

/** Copyleft, strong or weak. Fails unless a permissive alternative is offered (`X OR MIT`). */
const COPYLEFT = /^(A?GPL|LGPL|MPL|EPL|EUPL|CDDL|OSL|SSPL|CPAL|RPL|CC-BY-SA|CC-BY-NC|BUSL)/i;

/**
 * Packages whose licence a person has read. `licence` is the exact string the
 * package declares (or `null` for none); if that changes, the package fails
 * again until somebody reads the new one.
 */
const REVIEWED = {
  '@github/copilot': {
    licence: 'SEE LICENSE IN LICENSE.md',
    verdict: 'proprietary, redistributable',
    why: 'GitHub Copilot CLI License: unmodified redistribution as part of an app with more functionality is allowed, and it says it does not restrict our own licence. Not bundled in the installer by default. READINESS.md section 2.',
  },
  // The platform builds: linux-x64, darwin-arm64, win32-x64, linuxmusl-arm64 and so on. Not the SDK (MIT).
  '/^@github\\/copilot-(linux|linuxmusl|darwin|win32)-(x64|arm64)$/': {
    licence: 'SEE LICENSE IN LICENSE.md',
    verdict: 'proprietary, redistributable',
    why: 'The platform binaries of @github/copilot, under the same licence file.',
  },
  khroma: {
    licence: null,
    verdict: 'MIT (licence file, no package.json field)',
    why: "mermaid's colour library; its `license` file is the MIT text.",
  },
};

/**
 * The outside-agent adapters (packages/runtime/src/adapters/<id>/lock.json):
 * not in the installer and not in this repository's node_modules, but
 * installed by the app from these pinned lockfiles onto the person's computer,
 * on their yes, the first time they use that agent (runtime acpAdapters.ts).
 * Audited from the lockfile, so a new package or a changed licence in an
 * adapter's tree fails here before anybody installs it.
 */
const ADAPTER_DIR = 'packages/runtime/src/adapters';
const ADAPTER_REVIEWED = {
  '@anthropic-ai/claude-agent-sdk': {
    licence: 'SEE LICENSE IN README.md',
    verdict: 'proprietary, fetched by the person, not redistributed',
    why: "Anthropic's Claude Agent SDK (it carries Claude Code). © Anthropic PBC, use under Anthropic's legal agreements (code.claude.com/docs/en/legal-and-compliance). Lobstack never ships it: npm installs it from the public registry onto the person's own computer when they choose Claude Code, and they sign in under those terms.",
  },
  '/^@anthropic-ai\\/claude-agent-sdk-(linux|darwin|win32)-(x64|arm64)(-musl)?$/': {
    licence: 'SEE LICENSE IN LICENSE.md',
    verdict: 'proprietary, fetched by the person, not redistributed',
    why: 'The platform builds of @anthropic-ai/claude-agent-sdk, under the same terms.',
  },
  '@github/copilot': REVIEWED['@github/copilot'],
  '/^@github\\/copilot-(linux|linuxmusl|darwin|win32)-(x64|arm64)$/': REVIEWED['/^@github\\/copilot-(linux|linuxmusl|darwin|win32)-(x64|arm64)$/'],
};

function adapterReviewFor(name) {
  if (ADAPTER_REVIEWED[name]) return ADAPTER_REVIEWED[name];
  for (const [key, entry] of Object.entries(ADAPTER_REVIEWED)) {
    if (key.startsWith('/') && new RegExp(key.slice(1, -1)).test(name)) return entry;
  }
  return null;
}

/** Every package in every adapter lockfile, classified like a runtime package. */
function auditAdapters() {
  const dir = join(ROOT, ADAPTER_DIR);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const id of readdirSync(dir).sort()) {
    const lock = readJson(join(dir, id, 'lock.json'));
    if (!lock?.packages) continue;
    for (const [path, p] of Object.entries(lock.packages)) {
      if (!path) continue;
      const name = path.replace(/^.*node_modules\//, '');
      const declared = typeof p.license === 'string' ? p.license : null;
      const review = adapterReviewFor(name);
      let status;
      let label;
      if (review) {
        status = review.licence === declared ? 'reviewed' : 'fail';
        label = status === 'reviewed' ? review.verdict : `licence changed since review: was ${JSON.stringify(review.licence)}, now ${JSON.stringify(declared)}`;
      } else if (!declared) {
        status = 'fail';
        label = 'no licence declared in the lockfile';
      } else {
        const kind = classifyExpression(declared);
        status = kind === 'permissive' ? 'permissive' : 'fail';
        label = kind === 'permissive' ? declared : `${kind}: ${declared}`;
      }
      out.push({ adapter: id, name, version: p.version, declared, status, label });
    }
  }
  return out;
}

/** Self-hosted fonts we ship, and their licence. A new font file fails until it is added here. */
const FONTS = {
  'familjen-grotesk-': 'OFL-1.1 (Familjen Grotesk, Familjen STHLM)',
  'geist-': 'OFL-1.1 (Geist, Vercel)',
  'jetbrains-mono-': 'OFL-1.1 (JetBrains Mono, JetBrains)',
};
const FONT_DIRS = ['packages/ui/public/fonts'];

/* ------------------------------------------------------------------ */
/* The tree                                                            */
/* ------------------------------------------------------------------ */

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Workspace package directories, from the globs in pnpm-workspace.yaml (only `dir/*` and `dir` forms). */
function workspaceDirs() {
  const yaml = readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
  const block = yaml.split(/^packages:\s*$/m)[1]?.split(/^\S/m)[0] ?? '';
  const globs = [...block.matchAll(/^\s*-\s*["']?([^"'\n]+)["']?\s*$/gm)].map((m) => m[1].trim());
  const dirs = [];
  for (const g of globs) {
    if (g.endsWith('/*')) {
      const base = join(ROOT, g.slice(0, -2));
      if (!existsSync(base)) continue;
      for (const name of readdirSync(base)) {
        const dir = join(base, name);
        if (existsSync(join(dir, 'package.json'))) dirs.push(dir);
      }
    } else if (existsSync(join(ROOT, g, 'package.json'))) {
      dirs.push(join(ROOT, g));
    }
  }
  return dirs;
}

/** Node's lookup: `<dir>/node_modules/<name>`, then each parent's, up to the root. */
function resolvePackage(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dir === ROOT || dir === dirname(dir)) return null;
    dir = dirname(dir);
  }
}

function declaredLicence(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type;
  if (Array.isArray(pkg.licenses) && pkg.licenses.length) {
    return pkg.licenses.map((l) => (typeof l === 'string' ? l : l.type)).join(' OR ');
  }
  return null;
}

/** For a package with no licence field: what its LICENSE file says, if it is one we can recognise. */
function licenceFromFile(dir) {
  let file;
  try {
    file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  } catch {
    return null;
  }
  if (!file) return null;
  const text = readFileSync(join(dir, file), 'utf8').slice(0, 2000);
  if (/Permission is hereby granted, free of charge/i.test(text)) return 'MIT';
  if (/Permission to use, copy, modify, and\/or distribute/i.test(text)) return 'ISC';
  if (/Apache License,?\s+Version 2\.0/i.test(text)) return 'Apache-2.0';
  if (/GNU (AFFERO|LESSER|LIBRARY)? ?GENERAL PUBLIC LICENSE/i.test(text)) return 'GPL-family';
  if (/Redistribution and use in source and binary forms/i.test(text)) return 'BSD';
  return null;
}

/**
 * Walk from the given roots. Returns Map<"name@version", entry>.
 * Workspace packages are ours: followed, never reported.
 */
function walk(roots, workspaceNames, fieldsFor) {
  const seen = new Map();
  const missing = [];
  const queue = [...roots];
  const visitedDirs = new Set();
  while (queue.length) {
    const { name, fromDir, optional, via } = queue.shift();
    const dir = resolvePackage(name, fromDir);
    if (!dir) {
      if (!optional) missing.push(`${name} (needed by ${via})`);
      continue;
    }
    const real = dir;
    if (visitedDirs.has(real)) continue;
    visitedDirs.add(real);
    const pkg = readJson(join(dir, 'package.json')) ?? {};
    if (!workspaceNames.has(pkg.name)) {
      const key = `${pkg.name}@${pkg.version}`;
      if (!seen.has(key)) {
        const declared = declaredLicence(pkg);
        seen.set(key, { name: pkg.name, version: pkg.version, declared, fromFile: declared ? null : licenceFromFile(dir), dir });
      }
    }
    for (const field of fieldsFor(pkg)) {
      for (const dep of Object.keys(pkg[field] ?? {})) {
        queue.push({ name: dep, fromDir: dir, optional: field === 'optionalDependencies', via: pkg.name });
      }
    }
  }
  return { packages: seen, missing };
}

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

/** Loose SPDX: `A OR B`, `A AND B`, `(A OR B)`, `A/B` (old style). Enough for what npm actually contains. */
function classifyExpression(expr) {
  const clean = expr.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  const ors = clean.split(/\s+OR\s+|\s*\/\s*/i);
  const verdicts = ors.map((alt) => {
    const ands = alt.split(/\s+AND\s+/i).map((s) => s.replace(/\s+WITH\s+.*/i, '').trim());
    if (ands.every((a) => PERMISSIVE.has(a))) return 'permissive';
    if (ands.some((a) => COPYLEFT.test(a))) return 'copyleft';
    return 'unknown';
  });
  if (verdicts.includes('permissive')) return 'permissive';
  if (verdicts.includes('copyleft')) return 'copyleft';
  return 'unknown';
}

function reviewFor(name) {
  if (REVIEWED[name]) return REVIEWED[name];
  for (const [key, entry] of Object.entries(REVIEWED)) {
    if (key.startsWith('/') && new RegExp(key.slice(1, -1)).test(name)) return entry;
  }
  return null;
}

function classify(entry) {
  const review = reviewFor(entry.name);
  if (review) {
    if (review.licence === entry.declared) return { status: 'reviewed', label: review.verdict };
    return {
      status: 'fail',
      label: `licence changed since review: was ${JSON.stringify(review.licence)}, now ${JSON.stringify(entry.declared)}`,
    };
  }
  if (!entry.declared) {
    if (entry.fromFile && PERMISSIVE.has(entry.fromFile)) return { status: 'permissive', label: `${entry.fromFile} (from licence file)` };
    return { status: 'fail', label: entry.fromFile ? `no licence field; file reads as ${entry.fromFile}` : 'no licence declared' };
  }
  const kind = classifyExpression(entry.declared);
  if (kind === 'permissive') return { status: 'permissive', label: entry.declared };
  return { status: 'fail', label: `${kind}: ${entry.declared}` };
}

/* ------------------------------------------------------------------ */
/* Fonts                                                               */
/* ------------------------------------------------------------------ */

function auditFonts() {
  const out = [];
  for (const rel of FONT_DIRS) {
    const dir = join(ROOT, rel);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir)) {
      if (!/\.(woff2?|ttf|otf|eot)$/i.test(file) || !statSync(join(dir, file)).isFile()) continue;
      const prefix = Object.keys(FONTS).find((p) => file.startsWith(p));
      out.push({ file: `${rel}/${file}`, licence: prefix ? FONTS[prefix] : null });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */

function main() {
  if (!existsSync(join(ROOT, 'node_modules'))) {
    console.error('oss-audit: no node_modules. Run `pnpm install --frozen-lockfile --prefer-offline` first.');
    process.exit(2);
  }

  const dirs = workspaceDirs();
  const workspace = dirs.map((d) => ({ dir: d, pkg: readJson(join(d, 'package.json')) ?? {} }));
  const workspaceNames = new Set(workspace.map((w) => w.pkg.name));
  const runtimeRoots = [];
  // Every workspace package is a root, so a `workspace:` dependency needs no following
  // (and with the hoisted linker it is not in node_modules to follow).
  for (const { dir, pkg } of workspace) {
    for (const field of ['dependencies', 'optionalDependencies']) {
      for (const dep of Object.keys(pkg[field] ?? {})) {
        if (workspaceNames.has(dep)) continue;
        runtimeRoots.push({ name: dep, fromDir: dir, optional: field === 'optionalDependencies', via: pkg.name });
      }
    }
  }
  const runtimeFields = () => ['dependencies', 'optionalDependencies'];

  const runtime = walk(runtimeRoots, workspaceNames, runtimeFields);
  const results = [...runtime.packages.values()].map((e) => ({ ...e, ...classify(e) }));

  let dev = null;
  if (DEV) {
    const devRoots = [];
    for (const { dir, pkg } of [...workspace, { dir: ROOT, pkg: readJson(join(ROOT, 'package.json')) ?? {} }]) {
      for (const dep of Object.keys(pkg.devDependencies ?? {})) {
        if (!workspaceNames.has(dep)) devRoots.push({ name: dep, fromDir: dir, optional: true, via: pkg.name ?? 'root' });
      }
    }
    const devTree = walk(devRoots, workspaceNames, runtimeFields);
    dev = [...devTree.packages.values()]
      .filter((e) => !runtime.packages.has(`${e.name}@${e.version}`))
      .map((e) => ({ ...e, ...classify(e) }));
  }

  const fonts = auditFonts();
  const adapters = auditAdapters();
  const failures = [
    ...results.filter((r) => r.status === 'fail').map((r) => `${r.name}@${r.version}: ${r.label}`),
    ...adapters.filter((a) => a.status === 'fail').map((a) => `adapter ${a.adapter}: ${a.name}@${a.version}: ${a.label}`),
    ...fonts.filter((f) => !f.licence).map((f) => `${f.file}: font with no reviewed licence (add it to FONTS)`),
  ];

  const byLicence = {};
  for (const r of results) (byLicence[r.label] ??= []).push(`${r.name}@${r.version}`);

  if (JSON_OUT) {
    // `path` (the package's directory, relative to the repo) is what
    // third-party-licenses.mjs reads each package's own licence file from.
    const strip = ({ dir, ...rest }) => ({ ...rest, path: relative(ROOT, dir).split(sep).join('/') });
    console.log(
      JSON.stringify(
        { runtime: results.map(strip), dev: dev?.map(strip) ?? null, fonts, adapters, missing: runtime.missing, failures },
        null,
        2,
      ),
    );
    /*
     * exitCode and return, never process.exit(), after writing to stdout.
     * On macOS a pipe is written asynchronously, so exiting straight after a
     * write this size (~600 kB) cuts the JSON off at the pipe buffer, exit 0,
     * and third-party-licenses.mjs cannot parse it. That is how v0.11.28
     * shipped without a macOS build. Linux and Windows write pipes
     * synchronously, which is why only the Mac failed.
     */
    process.exitCode = failures.length ? 1 : 0;
    return;
  }

  if (QUIET) {
    const reviewed = results.filter((r) => r.status === 'reviewed').length;
    console.log(
      failures.length
        ? `${failures.length} runtime licence problem(s): ${failures.slice(0, 3).join('; ')}${failures.length > 3 ? '; …' : ''}`
        : `${results.length} runtime packages, ${reviewed} reviewed exceptions, ${fonts.length} fonts, ${adapters.length} adapter packages (${adapters.filter((a) => a.status === 'reviewed').length} reviewed); nothing copyleft or unknown`,
    );
    process.exitCode = failures.length ? 1 : 0;
    return;
  }

  console.log(`\n  Runtime packages: ${results.length}\n`);
  for (const [label, names] of Object.entries(byLicence).sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${String(names.length).padStart(4)}  ${label}`);
    if (LIST || names.length <= 3) for (const n of names.sort()) console.log(`          ${n}`);
  }
  console.log(`\n  Agent adapters (installed on first use from pinned lockfiles, not shipped): ${adapters.length} packages`);
  const adapterLabels = {};
  for (const a of adapters) (adapterLabels[a.label] ??= []).push(`${a.adapter}: ${a.name}@${a.version}`);
  for (const [label, names] of Object.entries(adapterLabels).sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${String(names.length).padStart(4)}  ${label}`);
    if (LIST || names.length <= 3) for (const n of names.sort()) console.log(`          ${n}`);
  }
  console.log(`\n  Fonts`);
  for (const f of fonts) console.log(`        ${f.file}  ${f.licence ?? 'UNREVIEWED'}`);
  if (runtime.missing.length) {
    console.log(`\n  Not installed (required, so the tree is incomplete):`);
    for (const m of runtime.missing) console.log(`        ${m}`);
  }
  if (dev) {
    const devFlags = dev.filter((d) => d.status === 'fail');
    console.log(`\n  Dev-only packages: ${dev.length} (reported, never fails: they are not shipped)`);
    for (const d of devFlags) console.log(`        ${d.name}@${d.version}  ${d.label}`);
  }
  if (failures.length) {
    console.log(`\n  ✗ ${failures.length} problem(s):`);
    for (const f of failures) console.log(`        ${f}`);
    console.log(`\n  Read the licence. If it is fine, add it to REVIEWED in scripts/oss-audit.mjs with why.\n`);
    process.exitCode = 1;
    return;
  }
  console.log(`\n  ✓ nothing copyleft, unknown or unreviewed at runtime\n`);
}

main();
