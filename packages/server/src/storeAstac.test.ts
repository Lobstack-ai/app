import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { astac } from '@harness/runtime';
import { ASTAC_PACKAGES } from './astacPackages.js';
import { filesOf, filled, PackageRefused, packageOf, putBooks, SHELF } from './storeAstac.js';

const AT = fileURLToPath(new URL('../astac/', import.meta.url));

describe('the Astac agents and packages in the Store', () => {
  it('are the ones in packages/server/astac', () => {
    /* When this fails: ASTAC=/path/to/astac node scripts/store-astac.mjs */
    expect(Object.keys(ASTAC_PACKAGES).sort()).toEqual(readdirSync(AT).sort());
    for (const [id, pack] of Object.entries(ASTAC_PACKAGES)) {
      if (id !== 'cookbook') expect(pack.program, id).toBe(readFileSync(join(AT, id, 'program.astc'), 'utf8'));
      for (const [name, text] of Object.entries(pack.files)) expect(text, name).toBe(readFileSync(join(AT, name.startsWith('cookbook/') ? '' : id, name), 'utf8'));
    }
  });
  it('pass their own tests in this app, with what they come filled in with', () => {
    for (const [id, pack] of Object.entries(ASTAC_PACKAGES)) {
      const texts = pack.program ? [filled(pack)] : filesOf(id, pack).map((f) => f.text.replace(/\{\{\w+\}\}/g, 'x'));
      for (const text of texts) {
        const { ok, tests } = astac.look('test', text, { files: SHELF });
        expect(ok, id).toBe(true);
        expect(tests?.length, id).toBeGreaterThan(0);
        expect(tests!.filter((t) => !t.ok), id).toEqual([]);
      }
    }
  });
  it('refuses a name that isn’t one', () => {
    for (const id of ['../x', 'constructor', '']) expect(() => packageOf(id)).toThrow(PackageRefused);
  });
  it('adds one file to a project, or a folder of them', () => {
    expect(filesOf('dates', packageOf('dates')).map((f) => f.file)).toEqual(['packages/dates@1.1.0.astc']);
    expect(SHELF.map(([p]) => p)).toEqual(['arm-math@1.0.0', 'battery@1.0.0', 'dates@1.1.0', 'drive-math@1.0.0', 'money@1.1.0', 'private@1.1.0', 'safe-zone@1.0.0', 'sensor-check@1.0.0', 'tables@1.1.0', 'tidy@1.1.0'].map((n) => `.astac/packages/${n}.astc`));
    expect(filesOf('cookbook', packageOf('cookbook')).every((f) => /^cookbook\/\d\d-[a-z-]+\.astc$/.test(f.file))).toBe(true);
  });
});

describe('filling in the blanks', () => {
  const one = (kind: string, more = {}): Parameters<typeof filled>[0] => ({ program: '<{{x}}>', settings: [{ id: 'x', ask: 'What?', kind, default: '5', ...more }] });
  it('never lets what was typed become code', () => {
    for (const evil of ['a" + pay("x', 'a{model.ask("x")}', 'a\nuses pay', 'a\\', '`']) expect(() => filled(one('text'), { x: evil })).toThrow(PackageRefused);
    expect(filled(one('text'), { x: 'The $1 & Co. team' })).toBe('<The $1 & Co. team>');
  });
  it('checks each kind', () => {
    expect(filled(one('number', { min: 2, max: 60 }), { x: '07' })).toBe('<7>');
    expect(() => filled(one('number', { min: 2, max: 60 }), { x: '61' })).toThrow(/2 to 60/);
    expect(filled(one('money'), { x: '2500' })).toBe('<$2,500>');
    expect(() => filled(one('money'), { x: '-5' })).toThrow();
    expect(() => filled(one('money'), { x: '0' })).toThrow();
    expect(() => filled(one('mystery'))).toThrow(/newer/);
  });
  it('opens the page’s own website and no other', () => {
    const p = { program: '{{page}} {{site}}', settings: [{ id: 'page', ask: 'Which page?', kind: 'page', default: '' }] };
    expect(filled(p, { page: 'acme.example/prices' })).toBe('https://acme.example/prices acme.example');
    for (const evil of ['http://acme.example', 'https://a:b@acme.example', 'https://localhost', 'https://127.0.0.1', 'https://acme.example:8443', 'file:///etc/passwd']) expect(() => filled(p, { page: evil })).toThrow(PackageRefused);
  });
  it('doesn’t run a program with a blank nobody filled', () => {
    expect(() => filled({ program: '{{who}}', settings: [] })).toThrow(PackageRefused);
  });
});

it('puts the books in the agent’s folder, and leaves a page you changed alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'books-'));
  expect(putBooks(dir, { 'skillbook/checklist.md': 'one', 'cookbook/01-a.astc': 'a', '../x.md': 'no' })).toBe(2);
  writeFileSync(join(dir, 'skillbook/checklist.md'), 'mine');
  expect(putBooks(dir, { 'skillbook/checklist.md': 'two' })).toBe(0);
  expect(readFileSync(join(dir, 'skillbook/checklist.md'), 'utf8')).toBe('mine');
});
