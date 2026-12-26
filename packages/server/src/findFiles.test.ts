import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileFinder, wordsOf } from './findFiles.js';

let root = '';
let clock = 1_000;
const put = (path: string, text = ''): void => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'find-'));
  put('Desktop/Fence plan.png', 'x');
  put('Documents/Finance/Invoice 4021.pdf', 'x');
  put('Documents/notes.md', '# Offsite\n\nAsk Priya about the fence and the van\n');
  put('Documents/Old/fences.txt', 'nothing');
  put('Documents/passwords.txt', 'the fence code is 1234');
  put('Documents/.env', 'FENCE=1');
  put('code/node_modules/fence/index.js', 'fence');
  put('.hidden/fence.txt', 'fence');
  put('data/fence.txt', 'fence');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const finder = (): FileFinder => new FileFinder(root, [join(root, 'data')], () => clock);

describe('finding files', () => {
  it('finds names first, then the line inside a text file, and nothing hidden or filled by a program', async () => {
    const got = await finder().find('fence');
    expect(got.hits.map((h) => h.name)).toEqual(['Fence plan.png', 'fences.txt', 'notes.md']);
    expect(got.hits[2]!.line).toBe('Ask Priya about the fence and the van');
    expect(got.hits[0]!.line).toBeNull();
    expect(got.partial).toBe(false);
  });

  it('finds a file that keeps passwords by its name, never by what is in it', async () => {
    expect((await finder().find('passwords')).hits.map((h) => h.name)).toEqual(['passwords.txt']);
    expect((await finder().find('1234')).hits).toEqual([]);
  });

  it('takes words in any order and leaves the small ones out', async () => {
    expect(wordsOf('find the invoice for 4021')).toEqual(['invoice', '4021']);
    expect((await finder().find('the 4021 invoice')).hits.map((h) => h.name)).toEqual(['Invoice 4021.pdf']);
  });

  it('follows no link out of the home folder', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'away-'));
    writeFileSync(join(outside, 'treasure.txt'), 'x');
    symlinkSync(outside, join(root, 'way out'));
    expect((await finder().find('treasure')).hits).toEqual([]);
    rmSync(outside, { recursive: true, force: true });
  });

  it('looks again when nothing answers, so a new file is found', async () => {
    const f = finder();
    expect((await f.find('contract')).hits).toEqual([]);
    put('Desktop/Contract.docx');
    clock += 6_000;
    expect((await f.find('contract')).hits.map((h) => h.name)).toEqual(['Contract.docx']);
    rmSync(join(root, 'Desktop/Contract.docx'));
    expect((await f.find('contract')).hits).toEqual([]);
  });

  it('says so when there was more than it could give', async () => {
    for (let i = 0; i < 9; i += 1) put(`Desktop/report ${i}.txt`);
    const got = await finder().find('report', 5);
    expect(got.hits).toHaveLength(5);
    expect(got.partial).toBe(true);
  });
});
