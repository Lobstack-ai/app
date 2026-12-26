import { mkdir, mkdtemp, readFile, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Backups, toPrune, type BackupOptions } from './backup.js';
import { Trash } from './trash.js';
import type { SecretVault } from './vault.js';

const vault = (): SecretVault => {
  const m = new Map<string, Record<string, string>>();
  return { put: async (r, s) => void m.set(r, s), get: async (r) => m.get(r) ?? {}, remove: async (r) => void m.delete(r), has: async (r) => m.has(r) };
};
let dir: string;
let docs: string;
let clock: number;
let restored: string[];
const make = (over: Partial<BackupOptions> = {}, name = 'one'): Backups =>
  new Backups({
    file: join(dir, name, 'backup.json'),
    vault: vault(),
    trash: new Trash(join(dir, 'trash')),
    changed: () => undefined,
    agents: { take: () => '{"agents":1}', count: () => 2, put: async (t) => void restored.push(t) },
    roots: () => [{ name: 'Documents', path: docs }],
    places: async () => [{ id: join(dir, 'drive'), name: 'Backup Drive', note: '', free: 1 }],
    now: () => clock,
    ...over,
  });
const on = async (b: Backups): Promise<Backups> => {
  await b.set({ place: join(dir, 'drive') });
  return b;
};
const text = (p: string): Promise<string> => readFile(join(docs, p), 'utf8');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lob-backup-'));
  docs = join(dir, 'Documents');
  clock = Date.parse('2026-12-20T18:00:00Z');
  restored = [];
  await mkdir(join(docs, 'Taxes'), { recursive: true });
  await mkdir(join(dir, 'drive'));
  await writeFile(join(docs, 'a.txt'), 'first');
  await writeFile(join(docs, 'empty.txt'), '');
  await writeFile(join(docs, 'Taxes', '2025.txt'), 'numbers');
});

describe('backups', () => {
  it('keeps nothing readable on the drive, and the same contents once', async () => {
    await writeFile(join(docs, 'copy of a.txt'), 'first');
    const b = await on(make());
    await b.make(null);
    const root = join(dir, 'drive', 'Lobstack Backups');
    const all = (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());
    expect(all.filter((e) => e.parentPath.includes('objects'))).toHaveLength(3);
    for (const e of all) expect((await readFile(join(e.parentPath, e.name))).toString('latin1')).not.toMatch(/first|numbers|Taxes|agents/);
    expect((await b.state()).list).toMatchObject([{ files: 4, place: 'Backup Drive', why: null }]);
  });

  it('looks inside, says what is different, and puts one file back without losing the new one', async () => {
    const b = await on(make());
    const id = await b.make(null);
    await writeFile(join(docs, 'a.txt'), 'second!');
    await utimes(join(docs, 'a.txt'), new Date(), new Date(Date.now() + 60_000));
    const look = await b.look(id, 'Documents');
    expect(look.folders).toEqual([{ path: 'Documents', name: 'Documents', differ: 1 }, { path: 'Documents/Taxes', name: 'Taxes', differ: 0 }]);
    expect(look.files.map((f) => [f.name, f.now])).toEqual([['a.txt', 'changed'], ['empty.txt', 'same']]);
    expect(await readFile(await b.open(id, 'Documents/a.txt'), 'utf8')).toBe('first');
    expect(await b.put(id, ['Documents/a.txt'])).toEqual({ put: 1, renamed: 1 });
    expect(await text('a.txt')).toBe('second!');
    expect((await readdir(docs)).filter((n) => /^a \(Dec \d+\)\.txt$/.test(n))).toHaveLength(1);
  });

  it('goes back completely: old files return, newer ones go to the Trash, and there is a way forward again', async () => {
    const b = await on(make());
    const id = await b.make(null);
    await writeFile(join(docs, 'a.txt'), 'second!');
    await utimes(join(docs, 'a.txt'), new Date(), new Date(Date.now() + 60_000));
    await writeFile(join(docs, 'new.txt'), 'later');
    expect(await b.diff(id)).toEqual({ gone: 0, changed: 1, newer: 1, agents: 2 });
    clock += 60_000;
    await b.back(id, { files: true, agents: true });
    expect(await text('a.txt')).toBe('first');
    await expect(stat(join(docs, 'new.txt'))).rejects.toThrow();
    expect((await new Trash(join(dir, 'trash')).list()).map((t) => t.name).sort()).toEqual(['a.txt', 'new.txt']);
    expect(restored).toEqual(['{"agents":1}']);
    expect((await b.state()).list[0]).toMatchObject({ why: 'Before going back to Dec 20' });
  });

  it('changes nothing when part of a backup is missing', async () => {
    const b = await on(make());
    const id = await b.make(null);
    const objects = join(dir, 'drive', 'Lobstack Backups', (await readdir(join(dir, 'drive', 'Lobstack Backups')))[0]!, 'objects');
    const { rm } = await import('node:fs/promises');
    await rm(join(objects, (await readdir(objects))[0]!), { recursive: true });
    await writeFile(join(docs, 'new.txt'), 'later');
    await expect(b.back(id, { files: true, agents: false })).rejects.toThrow('nothing was changed');
    expect(await text('new.txt')).toBe('later');
  });

  it('opens on another computer with its words, and with no others', async () => {
    const b = await on(make());
    await b.make(null);
    const words = (await b.words()).join(' ');
    expect(words.split(' ')).toHaveLength(24);
    const other = make({ places: async () => [] }, 'two');
    await expect(other.adopt(join(dir, 'drive'), words.replace(/^\w+/, 'zzz'))).rejects.toThrow('don’t fit together');
    await expect(other.adopt(docs, words)).rejects.toThrow('no Lobstack backups');
    expect((await other.adopt(join(dir, 'drive'), words)).list).toMatchObject([{ place: 'Another computer', files: 3 }]);
    await expect(make({ places: async () => [] }, 'three').adopt(join(dir, 'drive'), (await make({}, 'four').words()).join(' '))).rejects.toThrow('don’t open');
  });

  it('says when its drive is gone', async () => {
    const b = await on(make());
    const gone = make({ places: async () => [] });
    expect((await gone.state()).missing).toBe(true);
    await expect(gone.make(null)).rejects.toThrow('isn’t plugged in');
    await expect(b.set({ place: '/nowhere' })).rejects.toThrow('isn’t plugged in');
  });

  it('keeps hourly ones a day, daily ones a month, then weekly', () => {
    const now = Date.parse('2026-12-26T12:00:00Z');
    const ago = (h: number): string => new Date(now - h * 3_600_000).toISOString();
    expect(toPrune([ago(1), ago(2), ago(30), ago(31), ago(54)], now)).toEqual([ago(31)]);
    expect(toPrune([ago(24 * 40), ago(24 * 41), ago(24 * 60)], now)).toHaveLength(1);
  });
});
