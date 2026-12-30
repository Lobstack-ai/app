#!/usr/bin/env node
/**
 * The Astac agents and packages in the Store: checks them, tests them, and
 * writes what the daemon and the window need.
 *
 *   node scripts/store-astac.mjs
 *
 * Needs the `astac` command: ASTAC=/path/to/astac, or on the PATH. They live in
 * packages/server/astac/<id>: package.json (its words and its blanks) and
 * program.astc, where {{name}} is a blank filled in before it is checked.
 *
 * What a listing says it can touch is worked out by Astac from the program.
 * Never write it by hand.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = join(root, 'packages/server/astac');
const read = (p) => readFileSync(p, 'utf8');
const pages = (dir, as) => (existsSync(dir) ? Object.fromEntries(readdirSync(dir).filter((f) => /^[a-z0-9-]+\.(astc|md)$/.test(f)).sort().map((f) => [`${as}/${f}`, read(join(dir, f))])) : {});
const cookbook = pages(join(at, 'cookbook'), 'cookbook');

const astac = process.env.ASTAC || 'astac';
const tmp = mkdtempSync(join(tmpdir(), 'store-astac-'));
mkdirSync(join(tmp, 'packages'));
const fill = (text, settings) => {
  const v = Object.fromEntries(settings.map((s) => [s.id, s.default]));
  if (v.page) v.site = new URL(v.page).host;
  return text.replace(/\{\{([a-z]+)\}\}/g, (all, k) => v[k] ?? { owner: 'northwind', repo: 'site' }[k] ?? all);
};
const tested = (name, text) => {
  const file = join(tmp, `${name.replace(/\W+/g, '-')}.astc`);
  writeFileSync(file, text);
  const said = execFileSync(astac, ['test', file], { encoding: 'utf8' });
  const passed = Number(/(\d+) passed, 0 failed/.exec(said)?.[1] ?? 0);
  if (!passed) throw new Error(`${name}: ${said}`);
  return { file, passed };
};
/** What a package holds, in the words above each part of it. */
const inside = (program) => [...program.matchAll(/((?:^\/\/[^\n]*\n)+)fn (\w+)\(/gm)].map(([, said, name]) => [name, said.replace(/^\/\/ ?/gm, '').replace(/\s+/g, ' ').trim().replace(/\.$/, '')]);

const packages = {};
/* The shared parts first, where the programs under test look for them. */
for (const id of readdirSync(at)) {
  const file = join(at, id, 'program.astc');
  if (!existsSync(file) || !read(file).startsWith('package "')) continue;
  const { version } = JSON.parse(read(join(at, id, 'package.json')));
  if (!read(file).startsWith(`package "${id}@${version}"\n`)) throw new Error(`${id}/program.astc isn't ${id}@${version}, as its package.json says`);
  writeFileSync(join(tmp, 'packages', `${id}@${version}.astc`), read(file));
}
const listings = [];
for (const id of readdirSync(at).sort()) {
  const about = JSON.parse(read(join(at, id, 'package.json')));
  if (about.id !== id) throw new Error(`${id}/package.json says it is ${about.id}`);
  const program = id === 'cookbook' ? '' : read(join(at, id, 'program.astc'));
  const files = id === 'cookbook' ? cookbook : about.books ? { ...cookbook, ...pages(join(at, id, 'skillbook'), 'skillbook') } : {};
  let tests = 0;
  let words = {};
  if (program) {
    const t = tested(id, fill(program, about.settings));
    tests = t.passed;
    if (!about.library) words = JSON.parse(execFileSync(astac, ['explain', '--json', t.file], { encoding: 'utf8' }).trim().split('\n').at(-1));
  } else for (const [name, text] of Object.entries(files)) tests += tested(`${id}-${name}`, fill(text, [])).passed;
  packages[id] = { version: about.version, settings: about.settings, program, files };
  const { books: _books, ...said } = about;
  listings.push({
    ...said,
    // The line a program uses it with, as it is in the file.
    ...(program.startsWith('package "') ? { about: `${about.about} In any program here, write import "${id}@${about.version}".` } : {}),
    tests,
    inside: about.library ? (program ? inside(program) : Object.entries(files).map(([name, text]) => [name.slice(9), /^\/\/ RECIPE \d+: (.*?)\.?$/m.exec(text)[1]])) : [],
    ...(about.books ? { recipes: Object.keys(cookbook).length, chapters: Object.keys(files).length - Object.keys(cookbook).length } : {}),
    can: words.can ?? [],
    asksFirst: words.asksFirst ?? [],
    sites: words.sites ?? [],
    runs: words.runs ?? null,
    apps: (words.apps ?? []).map((a) => a.name),
  });
  console.log(`${about.name}: ${tests} tests`);
}
const hash = createHash('sha256').update(JSON.stringify(packages)).digest('hex').slice(0, 16);
writeFileSync(join(root, 'packages/server/src/astacPackages.ts'), `// Made by scripts/store-astac.mjs from packages/server/astac (${hash}). Don't edit.\nimport type { AstacPackage } from './storeAstac.js';\n\nexport const ASTAC_PACKAGES: Readonly<Record<string, AstacPackage>> = ${JSON.stringify(packages, null, 1)};\n`);
writeFileSync(join(root, 'packages/ui/src/desktop/os/store/astac.json'), `${JSON.stringify(listings, null, 1)}\n`);
