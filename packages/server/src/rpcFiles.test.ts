import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filesHandlers, plainName, trailOf } from './rpcFiles.js';
import type { RpcDeps } from './rpc.js';

const deps = { caller: { name: 'Dan', role: 'admin', kind: 'owner' } } as unknown as RpcDeps;
let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'files-'));
  mkdirSync(join(root, 'Finance'));
  writeFileSync(join(root, 'notes.txt'), 'hello');
  writeFileSync(join(root, '.secret'), 'x');
  writeFileSync(join(root, 'blob.bin'), Buffer.from([1, 0, 2]));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the Files service', () => {
  it('refuses anyone who is not at this computer, every method', async () => {
    const sam = { caller: { name: 'Sam', role: 'admin', kind: 'person' } } as unknown as RpcDeps;
    for (const [name, handler] of Object.entries(filesHandlers)) {
      await expect((handler as (p: unknown, d: RpcDeps) => Promise<unknown>)({ path: root, name: 'a', to: root }, sam), name).rejects.toThrow(/someone else's computer/);
    }
  });

  it('lists a folder, with what is hidden marked and the way up', async () => {
    const got = await filesHandlers['files.list']({ path: root }, deps);
    expect(got.entries.map((e) => [e.name, e.kind, e.hidden])).toEqual([
      ['.secret', 'file', true],
      ['blob.bin', 'file', false],
      ['Finance', 'folder', false],
      ['notes.txt', 'file', false],
    ]);
    expect(got.entries.find((e) => e.name === 'notes.txt')!.size).toBe(5);
    expect(got.trail.at(-1)!.path).toBe(root);
    expect(got.parent).not.toBeNull();
  });

  it('shows the start of text, and nothing for bytes that are not', async () => {
    expect(await filesHandlers['files.preview']({ path: join(root, 'notes.txt') }, deps)).toEqual({ kind: 'text', text: 'hello', truncated: false });
    expect(await filesHandlers['files.preview']({ path: join(root, 'blob.bin') }, deps)).toMatchObject({ kind: 'none' });
  });

  it('makes, renames and moves, and never writes over anything', async () => {
    const { path } = await filesHandlers['files.newFolder']({ path: root, name: 'Receipts' }, deps);
    await expect(filesHandlers['files.newFolder']({ path: root, name: 'Receipts' }, deps)).rejects.toThrow(/already something called Receipts/);
    const moved = await filesHandlers['files.move']({ path: join(root, 'notes.txt'), to: path }, deps);
    expect(readFileSync(moved.path, 'utf8')).toBe('hello');
    expect(existsSync(join(root, 'notes.txt'))).toBe(false);
    writeFileSync(join(root, 'notes.txt'), 'mine');
    await expect(filesHandlers['files.move']({ path: join(root, 'notes.txt'), to: path }, deps)).rejects.toThrow(/already something/);
    expect(readFileSync(moved.path, 'utf8')).toBe('hello');
    await expect(filesHandlers['files.rename']({ path: join(root, 'notes.txt'), name: 'blob.bin' }, deps)).rejects.toThrow(/already something/);
    expect((await filesHandlers['files.rename']({ path: join(root, 'notes.txt'), name: 'mine.txt' }, deps)).path).toBe(join(root, 'mine.txt'));
  });

  it('will not put a folder inside itself, take a path as a name, or read a half path', async () => {
    await expect(filesHandlers['files.move']({ path: root, to: join(root, 'Finance') }, deps)).rejects.toThrow(/inside itself/);
    for (const name of ['../up', 'a/b', '', '..', 'end.', 'a\\b']) expect(() => plainName(name), name).toThrow();
    await expect(filesHandlers['files.list']({ path: 'notes' }, deps)).rejects.toThrow(/full path/);
    await expect(filesHandlers['files.list']({ path: join(root, 'gone') }, deps)).rejects.toThrow(/not there any more/);
  });

  it('writes a path as steps', () => {
    expect(trailOf('/home/dan').map((s) => s.name)).toEqual(['This Computer', 'home', 'dan']);
  });
});
