/**
 * What a file was before LobstackOS or an agent saved over it: "Versions" in
 * Files, and Restore.
 *
 * Each file has a folder of its own, `<data>/versions/<hash of its path>/`,
 * holding `index.json` (what happened to it, newest first) and one copy per
 * earlier version. The first line is the file as it is now, so it has no copy;
 * a version gets its copy at the moment something is about to replace it.
 *
 * Only changes made here are known. A change another program made is seen the
 * next time the file is saved here, by its date, and kept as its own version.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { copyFile, cp, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isInsideFolder, type FileVersion } from '@harness/core';

const KEEP = 30;
const BIGGEST = 64 * 1024 * 1024;
/** Typing saves as it goes. A run of those by one person is one version. */
const ONE_SITTING_MS = 10 * 60_000;

interface Line extends FileVersion {
  /** The file's own date when this was what was in it. */
  mtime: number;
}
interface Index {
  path: string;
  lines: Line[];
}
export interface Change {
  botId: string | null;
  what: string;
}

/** Without case, as Windows' and a Mac's disks are. */
const keyOf = (path: string): string => createHash('sha256').update(process.platform === 'linux' ? path : path.toLowerCase()).digest('hex').slice(0, 32);
const newId = (): string => randomBytes(8).toString('hex');

export class FileVersions {
  private all: Map<string, Index> | null = null;

  constructor(
    private readonly root: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private indexes(): Map<string, Index> {
    if (this.all) return this.all;
    const all = new Map<string, Index>();
    if (existsSync(this.root)) {
      for (const key of readdirSync(this.root)) {
        try {
          const i = JSON.parse(readFileSync(join(this.root, key, 'index.json'), 'utf8')) as Index;
          if (typeof i.path === 'string' && Array.isArray(i.lines)) all.set(key, i);
        } catch {
          // One that can't be read is one with no versions.
        }
      }
    }
    return (this.all = all);
  }

  private async write(key: string, index: Index): Promise<void> {
    const dir = join(this.root, key);
    for (const gone of index.lines.splice(KEEP)) if (gone.kept) await rm(join(dir, gone.id), { force: true });
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'index.json'), JSON.stringify(index));
    this.indexes().set(key, index);
  }

  /** The agent whose save is what is in the file now, or null. */
  by(path: string, mtimeMs: number): string | null {
    const top = this.indexes().get(keyOf(path))?.lines[0];
    return top?.botId && Math.abs(top.mtime - mtimeMs) < 2 ? top.botId : null;
  }

  /** Newest first. A file never saved here has the one or two lines its own dates give. */
  async list(path: string): Promise<FileVersion[]> {
    const s = await stat(path);
    const lines = this.caughtUp(this.indexes().get(keyOf(path)), path, s).lines;
    return lines.map(({ mtime: _m, ...line }) => line);
  }

  /** The lines, with one on top for a change made somewhere else. */
  private caughtUp(index: Index | undefined, path: string, s: { mtimeMs: number; birthtimeMs: number }): Index {
    const at = new Date(s.mtimeMs).toISOString();
    if (index?.lines[0]) {
      if (Math.abs(index.lines[0].mtime - s.mtimeMs) < 2) return { path, lines: [...index.lines] };
      return { path, lines: [{ id: newId(), botId: null, what: 'Changed in another program', at, kept: false, mtime: s.mtimeMs }, ...index.lines] };
    }
    /* Some disks don't keep when a file was made, and say its last change, or nothing. */
    const made = s.birthtimeMs > 0 && s.birthtimeMs < s.mtimeMs - 60_000 ? s.birthtimeMs : null;
    return {
      path,
      lines: [
        { id: newId(), botId: null, what: made ? 'Changed' : 'Made this file', at, kept: false, mtime: s.mtimeMs },
        ...(made ? [{ id: newId(), botId: null, what: 'Made this file', at: new Date(made).toISOString(), kept: false, mtime: 0 }] : []),
      ],
    };
  }

  /**
   * Around a save: keeps what is there, runs `write`, and says who did it.
   * Nothing is written when what is there couldn't be kept.
   */
  async change(path: string, change: Change, write: () => Promise<void>): Promise<void> {
    const key = keyOf(path);
    const was = await stat(path).catch(() => null);
    const index = was ? this.caughtUp(this.indexes().get(key), path, was) : { path, lines: [] as Line[] };
    const top = index.lines[0];
    const known = this.indexes().get(key)?.lines[0]?.id === top?.id;
    const sameSitting = known && top && top.botId === change.botId && top.what === change.what && this.now().getTime() - Date.parse(top.at) < ONE_SITTING_MS;
    if (was && top && !sameSitting && was.size <= BIGGEST) {
      await mkdir(join(this.root, key), { recursive: true });
      await copyFile(path, join(this.root, key, top.id));
      top.kept = true;
    }
    await write();
    const mtime = (await stat(path)).mtimeMs;
    if (sameSitting && top) top.mtime = mtime;
    else index.lines.unshift({ id: newId(), botId: change.botId, what: change.what, at: this.now().toISOString(), kept: false, mtime });
    await this.write(key, index);
  }

  /** The bytes of an earlier version, by where they are kept. Null when they are not. */
  copyOf(path: string, id: string): { file: string; at: string } | null {
    const key = keyOf(path);
    const line = this.indexes().get(key)?.lines.find((l) => l.id === id && l.kept);
    const file = join(this.root, key, id);
    return line && existsSync(file) ? { file, at: line.at } : null;
  }

  /** The file, or the folder with everything in it, has another path now. Its versions go with it. */
  async moved(from: string, to: string, what: string | null): Promise<void> {
    for (const [key, index] of [...this.indexes()]) {
      if (!isInsideFolder(index.path, from)) continue;
      const path = to + index.path.slice(from.length);
      const next = keyOf(path);
      if (next !== key) {
        await rm(join(this.root, next), { recursive: true, force: true });
        await cp(join(this.root, key), join(this.root, next), { recursive: true });
        await rm(join(this.root, key), { recursive: true, force: true });
        this.indexes().delete(key);
      }
      await this.write(next, { path, lines: index.lines });
    }
    if (!what) return;
    const s = await stat(to).catch(() => null);
    if (!s?.isFile()) return;
    const key = keyOf(to);
    const index = this.caughtUp(this.indexes().get(key), to, s);
    index.lines.unshift({ id: newId(), botId: null, what, at: this.now().toISOString(), kept: false, mtime: s.mtimeMs });
    await this.write(key, index);
  }

  /** The file was deleted for good, so what it used to say goes too. */
  async forget(path: string): Promise<void> {
    for (const [key, index] of [...this.indexes()]) {
      if (!isInsideFolder(index.path, path) || existsSync(index.path)) continue;
      await rm(join(this.root, key), { recursive: true, force: true });
      this.indexes().delete(key);
    }
  }
}

const open = new Map<string, FileVersions>();
/** One for the service, so Files and the agents' tools write the same record. */
export function versionsIn(dataDir: string): FileVersions {
  const root = join(dataDir, 'versions');
  let it = open.get(root);
  if (!it) open.set(root, (it = new FileVersions(root)));
  return it;
}

/** Whole or not at all: beside it first, then in its place. */
export async function writeWhole(path: string, data: string | Uint8Array): Promise<void> {
  const mode = (await stat(path).catch(() => null))?.mode;
  const going = join(dirname(path), `.lobstack-saving-${newId()}`);
  try {
    await writeFile(going, data, mode === undefined ? {} : { mode });
    await rename(going, path);
  } catch (err) {
    await rm(going, { force: true });
    throw err;
  }
}
