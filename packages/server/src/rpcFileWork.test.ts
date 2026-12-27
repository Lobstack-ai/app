import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { FILE_PIECE, type FolderGrant } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { fileWorkHandlers, insideOf } from './rpcFileWork.js';
import { filesHandlers, systemPlace } from './rpcFiles.js';
import type { RpcDeps } from './rpc.js';

let root = '';
let data = '';
let store: Store;
let deps: RpcDeps;
const emit = vi.fn();
const F = fileWorkHandlers;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'work-')));
  data = realpathSync(mkdtempSync(join(tmpdir(), 'data-')));
  store = openStore({ file: ':memory:', workspaceName: 'T' });
  deps = { caller: { name: 'Dan', role: 'admin', kind: 'owner' }, config: { dataDir: data }, store, bus: { emit } } as unknown as RpcDeps;
  mkdirSync(join(root, 'Finance'));
  writeFileSync(join(root, 'notes.txt'), 'one');
});
afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
  rmSync(data, { recursive: true, force: true });
});
const bot = (name: string): string => store.bots.create({ name, role: 'r', systemPrompt: 'x' } as never).id;
const read = async (path: string): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for (let at: number | null = 0; at !== null; ) {
    const got = await F['files.read']({ path, offset: at }, deps);
    parts.push(Buffer.from(got.base64, 'base64'));
    at = got.next;
  }
  return Buffer.concat(parts);
};

describe('the rest of Files', () => {
  it('refuses anyone who is not at this computer, every method', async () => {
    const sam = { ...deps, caller: { name: 'Sam', role: 'admin', kind: 'person' } } as unknown as RpcDeps;
    for (const [name, handler] of Object.entries(F)) {
      await expect((handler as (p: unknown, d: RpcDeps) => Promise<unknown>)({ path: root, paths: [root], folder: root, name: 'a', text: '', base64: '', to: root, botId: 'x', level: 'save' }, sam), name).rejects.toThrow(/someone else's computer/);
    }
  });

  it('reads an email that is only a page as words, with nothing in it running', async () => {
    writeFileSync(join(root, 'q.eml'), ['From: Oakline <q@oak.example>', 'To: a@b.example', 'Subject: Quote', 'Date: Mon, 21 Dec 2026 10:12:00 -0600', 'Content-Type: text/html', '', '<style>p{}</style><p>Hello</p><script>steal()</script><p>1 &lt; 2</p>'].join('\r\n'));
    const m = await F['files.letter']({ path: join(root, 'q.eml') }, deps);
    expect(m).toMatchObject({ from: 'Oakline <q@oak.example>', to: 'a@b.example', subject: 'Quote', at: '2026-12-21T16:12:00.000Z', files: [] });
    expect(m.text).toContain('Hello');
    expect(m.text).toContain('1 < 2');
    expect(m.text).not.toMatch(/steal|p\{\}/);
  });

  it('looks at a thing in the Trash by its id, and nothing else that way', async () => {
    const { id } = await filesHandlers['files.trash']({ path: join(root, 'notes.txt') }, deps);
    const got = await F['files.read']({ path: '', trash: id }, deps);
    expect(Buffer.from(got.base64, 'base64').toString()).toBe('one');
    await expect(F['files.read']({ path: join(root, 'Finance'), trash: '../../x' }, deps)).rejects.toThrow(/not in the Trash/);
  });

  it('brings a big file in and reads it back, a piece at a time', async () => {
    const big = Buffer.alloc(FILE_PIECE + 1234, 7);
    const first = await F['files.add']({ folder: root, name: 'film.mp4', base64: big.subarray(0, FILE_PIECE).toString('base64'), done: false }, deps);
    expect(readdirSync(root)).not.toContain('film.mp4');
    const end = await F['files.add']({ folder: root, name: 'film.mp4', id: first.id, base64: big.subarray(FILE_PIECE).toString('base64'), done: true }, deps);
    expect(end.path).toBe(join(root, 'film.mp4'));
    expect((await read(end.path!)).equals(big)).toBe(true);
    const again = await F['files.add']({ folder: root, name: 'film.mp4', base64: '', done: true }, deps);
    expect(again.path).toBe(join(root, 'film (2).mp4'));
    await expect(F['files.add']({ folder: root, name: '../up', base64: '', done: true }, deps)).rejects.toThrow(/A name can’t/);
    expect(readdirSync(root).filter((n) => n.startsWith('.lobstack'))).toEqual([]);
  });

  it('saves only over what the person was looking at, and keeps what it said before', async () => {
    const path = join(root, 'notes.txt');
    const was = statSync(path).mtime.toISOString();
    const one = await F['files.save']({ path, text: 'two', was }, deps);
    expect(one.saved).toBe(true);
    writeFileSync(path, 'somebody else');
    utimesSync(path, new Date(), new Date(Date.now() + 60_000));
    expect((await F['files.save']({ path, text: 'three', was: one.modifiedAt }, deps)).saved).toBe(false);
    expect(readFileSync(path, 'utf8')).toBe('somebody else');
    await F['files.save']({ path, text: 'three', was: null }, deps);
    const { versions } = await F['files.versions']({ path }, deps);
    expect(versions.map((v) => [v.what, v.kept])).toEqual([
      ['Changed in the Viewer', false],
      ['Changed in another program', true],
      ['Changed in the Viewer', false],
      ['Made this file', true],
    ]);
    await F['files.restoreVersion']({ path, id: versions[1]!.id }, deps);
    expect(readFileSync(path, 'utf8')).toBe('somebody else');
    const after = (await F['files.versions']({ path }, deps)).versions;
    expect(after[0]!.what).toMatch(/^Restored the version from/);
    await F['files.restoreVersion']({ path, id: after[1]!.id }, deps);
    expect(readFileSync(path, 'utf8')).toBe('three');
  });

  it('typing that saves as it goes is one version, and versions follow a file that moves', async () => {
    const path = join(root, 'notes.txt');
    let was = statSync(path).mtime.toISOString();
    for (const text of ['a', 'ab', 'abc']) was = (await F['files.save']({ path, text, was }, deps)).modifiedAt;
    expect((await F['files.versions']({ path }, deps)).versions).toHaveLength(2);
    const moved = await filesHandlers['files.move']({ path, to: join(root, 'Finance') }, deps);
    const { versions } = await F['files.versions']({ path: moved.path }, deps);
    expect(versions[0]!.what).toBe(`Moved from ${root.split('/').pop()}`);
    await F['files.restoreVersion']({ path: moved.path, id: versions.find((v) => v.kept)!.id }, deps);
    expect(readFileSync(moved.path, 'utf8')).toBe('one');
  });

  it('compresses, and takes out again beside it', async () => {
    writeFileSync(join(root, 'Finance', 'a.csv'), 'x,1');
    const zip = await F['files.compress']({ path: join(root, 'Finance') }, deps);
    expect(Object.keys(unzipSync(readFileSync(zip.path)))).toEqual(['Finance/a.csv']);
    const out = await F['files.extract']({ path: zip.path }, deps);
    expect(out).toEqual({ path: join(root, 'Finance (2)'), count: 1 });
    expect(readFileSync(join(out.path, 'Finance', 'a.csv'), 'utf8')).toBe('x,1');
  });

  it('takes nothing out of an archive that reaches outside its folder, is locked, or is broken', async () => {
    writeFileSync(join(root, 'bad.zip'), zipSync({ 'ok.txt': strToU8('x'), '../../up.txt': strToU8('x') }));
    await expect(F['files.extract']({ path: join(root, 'bad.zip') }, deps)).rejects.toThrow(/somewhere else/);
    expect(existsSync(join(root, 'bad'))).toBe(false);
    const locked = zipSync({ 'ok.txt': strToU8('x') });
    locked[6] = 1;
    writeFileSync(join(root, 'locked.zip'), locked);
    await expect(F['files.extract']({ path: join(root, 'locked.zip') }, deps)).rejects.toThrow(/locked with a password/);
    writeFileSync(join(root, 'broken.zip'), 'not a zip');
    await expect(F['files.extract']({ path: join(root, 'broken.zip') }, deps)).rejects.toThrow(/damaged/);
    for (const n of ['/etc/x', 'C:\\x', 'a/../../b', '..', '', 'a\\..\\..\\b']) expect(insideOf('/tmp/here', n), n).toBeNull();
    expect(insideOf('/tmp/here', 'a/b.txt')).toBe('/tmp/here/a/b.txt');
  });

  it('finds by name in every folder inside, and never opens a program by itself', async () => {
    writeFileSync(join(root, 'Finance', 'Notes from Oakline.md'), '');
    const { entries } = await F['files.find']({ path: root, query: 'NOTES' }, deps);
    expect(entries.map((e) => e.name).sort()).toEqual(['Notes from Oakline.md', 'notes.txt']);
    writeFileSync(join(root, 'Setup.exe'), '');
    await expect(F['files.openOutside']({ path: join(root, 'Setup.exe') }, deps)).rejects.toThrow(/is a program/);
  });

  it('keeps what an agent may do: the nearest answer wins, and it goes where the file goes', async () => {
    const ledger = bot('Ledger');
    const file = join(root, 'Finance', 'a.csv');
    writeFileSync(file, 'x');
    await F['folders.set']({ botId: ledger, path: join(root, 'Finance'), level: 'save' }, deps);
    expect(store.folderGrants.level(ledger, file)).toBe('save');
    await F['folders.set']({ botId: ledger, path: file, level: 'none' }, deps);
    expect([store.folderGrants.covers(ledger, file), store.folderGrants.covers(ledger, join(root, 'Finance', 'b'))]).toEqual([false, true]);
    expect(store.folderGrants.list().map((g: FolderGrant) => g.path)).toEqual([join(root, 'Finance')]);
    /* A folder's answer is for everything in it. */
    await F['folders.set']({ botId: ledger, path: join(root, 'Finance'), level: 'read' }, deps);
    expect(store.folderGrants.level(ledger, file)).toBe('read');
    await F['folders.set']({ botId: ledger, path: join(root, 'Finance'), level: 'none' }, deps);
    expect(store.folderGrants.list(ledger, true)).toEqual([]);
    await F['folders.set']({ botId: ledger, path: file, level: 'read' }, deps);
    const { path } = await filesHandlers['files.move']({ path: file, to: root }, deps);
    expect([store.folderGrants.level(ledger, file), store.folderGrants.level(ledger, path)]).toEqual(['none', 'read']);
    await expect(F['folders.set']({ botId: ledger, path: data, level: 'read' }, deps)).rejects.toThrow(/Lobstack’s own data/);
    expect(emit).toHaveBeenCalledWith('folders.updated', { botId: ledger });
  });

  it('leaves the computer’s own folders alone', async () => {
    expect([systemPlace('/', '/home/dan', 'linux'), systemPlace('/usr/bin', '/home/dan', 'linux'), systemPlace('/home/dan/usr', '/home/dan', 'linux'), systemPlace('/data', '/home/dan', 'linux')]).toEqual([true, true, false, false]);
    await expect(filesHandlers['files.newFolder']({ path: '/usr', name: 'x' }, deps)).rejects.toThrow(/part of the computer/);
    await expect(filesHandlers['files.rename']({ path: homedir(), name: 'x' }, deps)).rejects.toThrow(/It stays|part of the computer/);
  });
});
