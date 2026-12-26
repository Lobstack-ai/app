/**
 * The Files app's protocol: the person's own folders, read and tidied.
 *
 * OWNER ONLY, exactly as the terminal is (rpcTerminal.ts): it reads anything
 * the person who started the daemon can read, so somebody who reached this
 * workspace from another computer is refused every method. Nothing here is a
 * tool an agent has. Agents read folders through their own tools, which ask.
 *
 * It never writes over anything: a name that is taken is refused. Deleting is
 * into the Trash (trash.ts), and only `trash.empty` is for good.
 */

import { constants } from 'node:fs';
import { access, mkdir, open, readdir, realpath, rename, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, normalize, parse, relative, sep } from 'node:path';
import {
  ErrorCodes,
  FILES_MAX,
  ProtocolError,
  type FileEntry,
  type FilePlace,
  type FolderListing,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { RpcDeps } from './rpc.js';
import { FileFinder } from './findFiles.js';
import { moveAnywhere, Trash, within } from './trash.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = 'files.places' | 'files.list' | 'files.preview' | 'files.search' | 'files.newFolder' | 'files.rename' | 'files.move' | 'files.trash' | 'trash.list' | 'trash.restore' | 'trash.empty';

const ELSEWHERE = "This workspace runs on someone else's computer. Its files open only there.";
const TEXT_MAX = 256 * 1024;
const IMAGE_MAX = 12 * 1024 * 1024;
const IMAGES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
};
/** Windows keeps these beside a person's folders; nobody put them there. */
const SYSTEM_NAME = /^(desktop\.ini|thumbs\.db|ntuser\.|\$recycle\.bin$|system volume information$)/i;

const bad = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);

function owner(deps: RpcDeps): void {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, ELSEWHERE);
}

function whole(path: unknown): string {
  if (typeof path !== 'string' || !path || path.includes('\0') || !isAbsolute(path)) throw bad('That is not a full path.');
  return normalize(path);
}

/** A name for one thing in a folder: not a path, and one every system takes. */
export function plainName(name: unknown): string {
  const n = typeof name === 'string' ? name.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!n || n === '.' || n === '..' || n.length > 200 || /[\\/:*?"<>|\u0000-\u001f]/.test(n) || /[. ]$/.test(n)) {
    throw bad('A name can’t be empty, end in a dot, or use \\ / : * ? " < > |');
  }
  return n;
}

function plainly(err: unknown): never {
  if (err instanceof ProtocolError) throw err;
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOENT') throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That is not there any more.');
  if (code === 'EACCES' || code === 'EPERM') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'This computer does not let you open that.');
  if (code === 'ENOSPC') throw new ProtocolError(ErrorCodes.CONFLICT, 'There isn’t enough room on that drive.');
  if (code === 'EBUSY') throw new ProtocolError(ErrorCodes.CONFLICT, 'Another program is using that. Close it and try again.');
  throw new ProtocolError(ErrorCodes.INTERNAL, err instanceof Error ? err.message : String(err));
}

const there = (path: string): Promise<boolean> =>
  access(path, constants.F_OK).then(
    () => true,
    () => false,
  );

async function free(path: string): Promise<void> {
  if (await there(path)) throw new ProtocolError(ErrorCodes.CONFLICT, `There is already something called ${basename(path)} there.`);
}

export function trailOf(path: string): FolderListing['trail'] {
  const { root } = parse(path);
  const out = [{ name: root === '/' ? 'This Computer' : root.replace(/[\\/]+$/, ''), path: root }];
  let at = root;
  for (const step of path.slice(root.length).split(sep).filter(Boolean)) {
    at = join(at, step);
    out.push({ name: step, path: at });
  }
  return out;
}

export async function listFolder(path: string): Promise<FolderListing> {
  const names = await readdir(path, { withFileTypes: true });
  const sorted = names.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const kept = sorted.slice(0, FILES_MAX);
  const entries = await Promise.all(
    kept.map(async (d): Promise<FileEntry> => {
      const full = join(path, d.name);
      const hidden = d.name.startsWith('.') || SYSTEM_NAME.test(d.name);
      try {
        const s = await stat(full);
        return { name: d.name, path: full, kind: s.isDirectory() ? 'folder' : 'file', size: s.isDirectory() ? null : s.size, modifiedAt: s.mtime.toISOString(), hidden };
      } catch {
        // A link to nowhere, or one this person can't look at: named, and nothing more claimed.
        return { name: d.name, path: full, kind: d.isDirectory() ? 'folder' : 'file', size: null, modifiedAt: null, hidden };
      }
    }),
  );
  const up = dirname(path);
  return { path, parent: up === path ? null : up, trail: trailOf(path), entries, truncated: sorted.length > kept.length };
}

const trashOf = (deps: RpcDeps): Trash => new Trash(join(deps.config.dataDir, 'trash'));

/** What the computer, or LobstackOS, needs where it is. */
function keep(path: string, dataDir: string): void {
  const home = homedir();
  const own = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'Movies'].map((n) => join(home, n));
  if (within(home, path) || own.some((p) => relative(p, path) === '')) throw bad('This computer needs that folder. It stays.');
  if (within(path, dataDir) || within(dataDir, path)) throw bad('LobstackOS keeps your agents and receipts there. It stays.');
}

/** One finder for the service, so every search shares one look through the home folder. */
let finder: { dir: string; it: FileFinder } | null = null;
function finderFor(deps: RpcDeps): FileFinder {
  const dir = deps.config.dataDir;
  if (finder?.dir !== dir) finder = { dir, it: new FileFinder(homedir(), [dir]) };
  return finder.it;
}

export const filesHandlers: { [M in Methods]: Handler<M> } = {
  'files.places': async (_p, deps) => {
    owner(deps);
    const home = homedir();
    const all: FilePlace[] = [
      { id: 'home', name: 'Home', path: home },
      { id: 'desktop', name: 'Desktop', path: join(home, 'Desktop') },
      { id: 'documents', name: 'Documents', path: join(home, 'Documents') },
      { id: 'downloads', name: 'Downloads', path: join(home, 'Downloads') },
      { id: 'pictures', name: 'Pictures', path: join(home, 'Pictures') },
      { id: 'computer', name: 'This Computer', path: parse(home).root },
    ];
    const real = await Promise.all(all.map((p) => there(p.path)));
    return { places: all.filter((_, i) => real[i]) };
  },
  'files.list': async (p, deps) => {
    owner(deps);
    return listFolder(whole(p.path)).catch(plainly);
  },
  'files.preview': async (p, deps) => {
    owner(deps);
    const path = whole(p.path);
    try {
      const s = await stat(path);
      if (!s.isFile()) return { kind: 'none', why: 'There is nothing to show here.' };
      const mime = IMAGES[extname(path).toLowerCase()];
      if (mime && s.size > IMAGE_MAX) return { kind: 'none', why: 'This picture is too big to show here.' };
      const file = await open(path, 'r');
      try {
        const want = mime ? s.size : Math.min(s.size, TEXT_MAX);
        const buf = Buffer.alloc(want);
        const { bytesRead } = await file.read(buf, 0, want, 0);
        const got = buf.subarray(0, bytesRead);
        if (mime) return { kind: 'image', mime, base64: got.toString('base64') };
        if (got.includes(0)) return { kind: 'none', why: 'No preview for this kind of file yet.' };
        return { kind: 'text', text: got.toString('utf8'), truncated: s.size > bytesRead };
      } finally {
        await file.close();
      }
    } catch (err) {
      return plainly(err);
    }
  },
  'files.search': async (p, deps) => {
    owner(deps);
    const limit = Number.isInteger(p.limit) ? Math.max(1, Math.min(200, p.limit!)) : 40;
    return finderFor(deps).find(typeof p.query === 'string' ? p.query.slice(0, 200) : '', limit);
  },
  'files.newFolder': async (p, deps) => {
    owner(deps);
    finder?.it.changed();
    const made = join(whole(p.path), plainName(p.name));
    await free(made);
    await mkdir(made).catch(plainly);
    return { path: made };
  },
  'files.rename': async (p, deps) => {
    owner(deps);
    finder?.it.changed();
    const from = whole(p.path);
    const to = join(dirname(from), plainName(p.name));
    if (to === from) return { path: from };
    // Only the case changed: on Windows and a Mac the new name "exists" already, and it is this file.
    if (to.toLowerCase() !== from.toLowerCase()) await free(to);
    await rename(from, to).catch(plainly);
    return { path: to };
  },
  'files.move': async (p, deps) => {
    owner(deps);
    finder?.it.changed();
    try {
      const from = whole(p.path);
      const into = whole(p.to);
      if (!(await stat(into)).isDirectory()) throw bad('Files move into a folder.');
      const inside = relative(await realpath(from), await realpath(into));
      if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) throw bad('A folder can’t go inside itself.');
      const to = join(into, basename(from));
      if (to === from) return { path: from };
      await free(to);
      await moveAnywhere(from, to);
      return { path: to };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.trash': async (p, deps) => {
    owner(deps);
    finder?.it.changed();
    const path = whole(p.path);
    keep(path, deps.config.dataDir);
    return { id: await trashOf(deps).put(path).catch(plainly) };
  },
  'trash.list': async (_p, deps) => {
    owner(deps);
    return { items: await trashOf(deps).list() };
  },
  'trash.restore': async (p, deps) => {
    owner(deps);
    finder?.it.changed();
    const restored: MethodResults['trash.restore']['restored'] = [];
    const failed: MethodResults['trash.restore']['failed'] = [];
    for (const id of p.ids) {
      try {
        restored.push({ id, path: await trashOf(deps).restore(id) });
      } catch (err) {
        try {
          plainly(err);
        } catch (said) {
          failed.push({ id, why: (said as Error).message });
        }
      }
    }
    return { restored, failed };
  },
  'trash.empty': async (p, deps) => {
    owner(deps);
    return { removed: await trashOf(deps).empty(p.ids).catch(plainly) };
  },
};
