/**
 * LobstackOS's Trash. Its own, not Windows' Recycle Bin or the Mac's Trash:
 * those have no way to list or put back that works the same everywhere.
 *
 * Each thing is a folder of its own, `<data>/trash/<id>/`, holding `info.json`
 * (what it was and where) and `item/<name>`, the thing itself, whole. The
 * note is written first, so nothing is ever in here without saying where it
 * came from. Putting something in is a rename, or on another drive a copy
 * that has to finish before the original goes. Only `empty` deletes.
 */
import { randomBytes } from 'node:crypto';
import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative } from 'node:path';
import type { TrashItem } from '@harness/core';

const ID = /^\d{13}-[0-9a-f]{12}$/;
const COUNT_MAX = 20_000;

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** Whether `path` is `folder` or somewhere in it. */
export function within(path: string, folder: string): boolean {
  const r = relative(folder, path);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
}

/**
 * Move, between drives too. A move between drives is a copy, and the original
 * goes only once the copy is whole. Its name is changed first: that fails,
 * having deleted nothing, when another program has something in it open.
 */
export async function moveAnywhere(from: string, to: string, plainMove: typeof rename = rename): Promise<void> {
  try {
    return await plainMove(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
  }
  try {
    await cp(from, to, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true, verbatimSymlinks: true });
    const going = join(dirname(from), `.lobstack-moved-${randomBytes(6).toString('hex')}`);
    await rename(from, going);
    await rm(going, { recursive: true, force: true });
  } catch (err) {
    if (await exists(from)) await rm(to, { recursive: true, force: true });
    throw err;
  }
}

/** `Notes.txt`, or `Notes (2).txt` when that is taken. */
export async function freeName(folder: string, name: string): Promise<string> {
  const end = extname(name);
  const stem = name.slice(0, name.length - end.length);
  for (let n = 1; ; n += 1) {
    const path = join(folder, n === 1 ? name : `${stem} (${n})${end}`);
    if (!(await exists(path))) return path;
  }
}

/** What it takes up. Null when there is too much in it to add up. */
async function sizeOf(path: string): Promise<number | null> {
  let total = 0;
  let seen = 0;
  const left = [path];
  while (left.length > 0) {
    const at = left.pop()!;
    if ((seen += 1) > COUNT_MAX) return null;
    const s = await lstat(at);
    if (s.isDirectory()) for (const n of await readdir(at)) left.push(join(at, n));
    else total += s.size;
  }
  return total;
}

export class Trash {
  constructor(
    private readonly root: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async put(from: string): Promise<string> {
    const s = await lstat(from);
    const at = this.now();
    const id = `${at.getTime()}-${randomBytes(6).toString('hex')}`;
    const dir = join(this.root, id);
    const name = basename(from);
    await mkdir(join(dir, 'item'), { recursive: true });
    try {
      const item: TrashItem = { id, name, from, kind: s.isDirectory() ? 'folder' : 'file', size: await sizeOf(from).catch(() => null), at: at.toISOString() };
      await writeFile(join(dir, 'info.json'), JSON.stringify(item));
      await moveAnywhere(from, join(dir, 'item', name));
      return id;
    } catch (err) {
      if (await exists(from)) await rm(dir, { recursive: true, force: true });
      throw err;
    }
  }

  private async read(id: string): Promise<TrashItem | null> {
    if (!ID.test(id)) return null;
    try {
      const info = JSON.parse(await readFile(join(this.root, id, 'info.json'), 'utf8')) as TrashItem;
      if (info.id !== id || basename(info.name) !== info.name || !isAbsolute(info.from)) return null;
      return (await exists(join(this.root, id, 'item', info.name))) ? info : null;
    } catch {
      return null;
    }
  }

  /** Where a thing in here is kept, to look at it. */
  async whereIs(id: string): Promise<string | null> {
    const item = await this.read(id);
    return item ? join(this.root, id, 'item', item.name) : null;
  }

  /** The newest first. */
  async list(): Promise<TrashItem[]> {
    const ids = await readdir(this.root).catch(() => [] as string[]);
    const all = await Promise.all(ids.map((id) => this.read(id)));
    return all.filter((i): i is TrashItem => i !== null).sort((a, b) => b.at.localeCompare(a.at));
  }

  /** Back where it was. Its folder is made again if that went too, and a name taken since is not written over. */
  async restore(id: string): Promise<string> {
    const item = await this.read(id);
    if (!item) throw new Error('That is not in the Trash any more.');
    const folder = dirname(item.from);
    await mkdir(folder, { recursive: true });
    const to = await freeName(folder, item.name);
    await moveAnywhere(join(this.root, id, 'item', item.name), to);
    await rm(join(this.root, id), { recursive: true, force: true });
    return to;
  }

  /** Gone for good. */
  async empty(ids?: readonly string[]): Promise<number> {
    const going = (ids ?? (await readdir(this.root).catch(() => [] as string[]))).filter((id) => ID.test(id));
    let removed = 0;
    for (const id of going) {
      if (!(await exists(join(this.root, id)))) continue;
      await rm(join(this.root, id), { recursive: true, force: true });
      removed += 1;
    }
    return removed;
  }
}
