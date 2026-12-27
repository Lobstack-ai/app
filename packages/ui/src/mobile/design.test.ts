import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * The phone is the approved design, not something like it: every class a
 * screen asks for with `m('…')` is one the design has a rule for.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const css = readFileSync(join(HERE, 'prototype.css'), 'utf8');
const files = ['.', '../phone'].flatMap((dir) =>
  readdirSync(join(HERE, dir))
    .filter((n) => /\.tsx$/.test(n) && !/\.test\./.test(n))
    .map((n) => ({ name: n, text: readFileSync(join(HERE, dir, n), 'utf8') })),
);
/** Every name in an `m('…')`, and in the `kind` of a button. The words a condition compares with are not classes. */
function names(text: string): string[] {
  const out: string[] = [];
  for (const call of text.matchAll(/\bm\(((?:[^()]|\([^()]*\))*)\)/g)) for (const q of call[1]!.replace(/[!=]==?\s*'[^']*'/g, '').matchAll(/'([^']*)'/g)) out.push(...q[1]!.split(/\s+/));
  for (const kind of text.matchAll(/<Btn kind="([^"]*)"/g)) out.push(...kind[1]!.split(/\s+/));
  return out.filter(Boolean);
}

describe('LobstackOS on a phone uses the design', () => {
  it('has a rule in the design for every class a screen asks for', () => {
    const missing = files.flatMap((f) => names(f.text).filter((n) => !new RegExp(`\\.m-${n}(?![\\w-])`).test(css)).map((n) => `${f.name}: ${n}`));
    expect([...new Set(missing)]).toEqual([]);
  });

  it('keeps gold for saying yes', () => {
    expect(files.filter((f) => names(f.text).includes('gold') || /kind="[^"]*gold/.test(f.text)).map((f) => f.name)).toEqual(['Approve.tsx']);
  });

  it('has no robots', () => {
    for (const f of files) expect(f.text, f.name).not.toMatch(/\/avatars\/|LobMascot/);
  });

  it('keeps what only a computer needs out of the phone’s own bundle', () => {
    /* Everything the paired phone shows; Narrow.tsx is the computer's. */
    for (const f of files.filter((x) => x.name !== 'Narrow.tsx')) expect(f.text, f.name).not.toMatch(/components\/(Canvas|Drawer|Thread|TerminalPanel|ArtifactViewer)|views\/apps\//);
  });
});
