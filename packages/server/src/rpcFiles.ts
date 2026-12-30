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
import { access, mkdir, open, readdir, realpath, rename, stat, statfs } from 'node:fs/promises';
import { homedir, tmpdir, hostname } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, normalize, parse, relative, sep } from 'node:path';
import {
  ErrorCodes,
  FILES_MAX,
  ProtocolError,
  type FileDrive,
  type FileEntry,
  type FilePlace,
  type FolderListing,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { RpcDeps } from './rpc.js';
import { versionsIn } from './fileVersions.js';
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

export const bad = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);

export function owner(deps: RpcDeps): void {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, ELSEWHERE);
}

export function whole(path: unknown): string {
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

export function plainly(err: unknown): never {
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

/** Whose save is in it now, when an agent's (fileVersions.ts). */
type Whose = (path: string, mtimeMs: number) => string | null;
const whoseIn = (deps: RpcDeps): Whose => (deps.config?.dataDir ? (path, at) => versionsIn(deps.config.dataDir).by(path, at) : () => null);

async function look(full: string, whose: Whose, count = true): Promise<FileEntry> {
  const name = basename(full);
  const hidden = name.startsWith('.') || SYSTEM_NAME.test(name);
  try {
    const s = await stat(full);
    if (s.isDirectory()) {
      const inside = count ? await readdir(full, { withFileTypes: true }).then((l) => l.filter((d) => !d.name.startsWith('.') && !SYSTEM_NAME.test(d.name)), () => null) : undefined;
      return { name, path: full, kind: 'folder', size: null, modifiedAt: s.mtime.toISOString(), hidden, ...(inside === undefined ? {} : { items: inside?.length ?? null, holds: inside?.some((d) => d.isDirectory()) ?? false }) };
    }
    const byBot = whose(full, s.mtimeMs);
    return { name, path: full, kind: 'file', size: s.size, modifiedAt: s.mtime.toISOString(), hidden, ...(byBot ? { byBot } : {}) };
  } catch {
    // A link to nowhere, or one this person can't look at: named, and nothing more claimed.
    return { name, path: full, kind: 'file', size: null, modifiedAt: null, hidden };
  }
}
export const entryOf = (path: string, deps: RpcDeps): Promise<FileEntry> => look(path, whoseIn(deps));

/** Counting what is in each folder is a look in each: past this many, they say nothing instead of taking a while. */
const COUNTED = 400;

export async function listFolder(path: string, whose: Whose = () => null): Promise<FolderListing> {
  const names = await readdir(path, { withFileTypes: true });
  const sorted = names.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const kept = sorted.slice(0, FILES_MAX);
  const count = kept.filter((d) => d.isDirectory()).length <= COUNTED;
  const entries = await Promise.all(
    kept.map(async (d) => {
      const e = await look(join(path, d.name), whose, count);
      return e.modifiedAt === null && d.isDirectory() ? { ...e, kind: 'folder' as const } : e;
    }),
  );
  const up = dirname(path);
  return { path, parent: up === path ? null : up, trail: trailOf(path), entries, truncated: sorted.length > kept.length, locked: systemPlace(path) };
}

const OF_THE_SYSTEM: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  win32: ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', 'Recovery', 'System Volume Information', '$Recycle.Bin'],
  darwin: ['System', 'Library', 'Applications', 'bin', 'sbin', 'usr', 'etc', 'var', 'private', 'dev', 'cores', 'opt'],
};
const UNIX = ['bin', 'boot', 'dev', 'etc', 'lib', 'lib32', 'lib64', 'libx32', 'lost+found', 'proc', 'root', 'run', 'sbin', 'snap', 'srv', 'sys', 'usr', 'var', 'opt'];
/** Part of the computer itself, or the top of the drive it starts from. A person's own folders never are. */
export function systemPlace(path: string, home = homedir(), platform: NodeJS.Platform = process.platform): boolean {
  if (within(path, home) || within(path, tmpdir()) || /^\/(run\/)?media\//.test(path)) return false;
  const { root } = parse(home);
  if (path === root) return true;
  return (OF_THE_SYSTEM[platform] ?? UNIX).some((n) => within(path, join(root, n)));
}
export function changeable(path: string): void {
  if (systemPlace(path)) throw new ProtocolError(ErrorCodes.FORBIDDEN, 'That is part of the computer itself. Nobody can change it here.');
}

async function room(path: string): Promise<{ free: number | null; size: number | null }> {
  try {
    const s = await statfs(path);
    return { free: s.bavail * s.bsize, size: s.blocks * s.bsize };
  } catch {
    return { free: null, size: null };
  }
}

/** Every other drive: letters on Windows, what is mounted for a person elsewhere. */
async function drives(): Promise<FileDrive[]> {
  const mine = parse(homedir()).root.toLowerCase();
  let at: string[] = [];
  if (process.platform === 'win32') {
    at = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((l) => `${l}:\\`).filter((r) => r.toLowerCase() !== mine);
  } else {
    const under = async (dir: string): Promise<string[]> => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => join(dir, d.name));
    if (process.platform === 'darwin') at = await under('/Volumes');
    else for (const top of ['/media', '/run/media']) for (const one of await under(top)) at.push(...(await under(one)));
  }
  const found = await Promise.all(
    at.map(async (path): Promise<FileDrive | null> => {
      /* A drive letter with nothing in it can take a while to say so. */
      const ok = await Promise.race([access(path, constants.R_OK).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 1_500).unref())]);
      return ok ? { name: process.platform === 'win32' ? `Drive ${path[0]}` : basename(path), path, ...(await room(path)) } : null;
    }),
  );
  return found.filter((d): d is FileDrive => d !== null);
}

const trashOf = (deps: RpcDeps): Trash => new Trash(join(deps.config.dataDir, 'trash'));

/** What was known about a file follows it to its new path, and to what is allowed there. */
async function followed(deps: RpcDeps, from: string, to: string, what: string): Promise<void> {
  if (!deps.config?.dataDir) return;
  await versionsIn(deps.config.dataDir).moved(from, to, what).catch(() => undefined);
  /* An agent that could see this one file still can: it is the file that was shared, not the place. */
  for (const botId of deps.store.folderGrants.moved(from, to)) deps.bus.emit('folders.updated', { botId });
}

/** What the computer, or LobstackOS, needs where it is. */
function needed(path: string, deps: RpcDeps): void {
  changeable(path);
  const dataDir = deps.config?.dataDir;
  const home = homedir();
  const own = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'Movies'].map((n) => join(home, n));
  if (within(home, path) || own.some((p) => relative(p, path) === '')) throw bad('This computer needs that folder. It stays.');
  if (dataDir && (within(path, dataDir) || within(dataDir, path))) throw bad('LobstackOS keeps your agents and receipts there. It stays.');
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
      { id: 'music', name: 'Music', path: join(home, 'Music') },
      { id: 'videos', name: 'Videos', path: join(home, process.platform === 'darwin' ? 'Movies' : 'Videos') },
      { id: 'shared', name: 'Shared', path: process.platform === 'win32' ? join(parse(home).root, 'Users', 'Public') : process.platform === 'darwin' ? '/Users/Shared' : '/home/shared' },
      { id: 'computer', name: 'This Computer', path: parse(home).root },
    ];
    const real = await Promise.all(all.map((p) => there(p.path)));
    return { computer: deps.names?.name ?? hostname(), places: all.filter((_, i) => real[i]), drives: await drives(), free: (await room(home)).free };
  },
  'files.list': async (p, deps) => {
    owner(deps);
    return listFolder(whole(p.path), whoseIn(deps)).catch(plainly);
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
    changeable(whole(p.path));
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
    needed(from, deps);
    // Only the case changed: on Windows and a Mac the new name "exists" already, and it is this file.
    if (to.toLowerCase() !== from.toLowerCase()) await free(to);
    await rename(from, to).catch(plainly);
    await followed(deps, from, to, `Renamed from ${basename(from)}`);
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
      needed(from, deps);
      changeable(into);
      await free(to);
      await moveAnywhere(from, to);
      await followed(deps, from, to, `Moved from ${basename(dirname(from)) || dirname(from)}`);
      return { path: to };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.trash': async (p, deps) => {
    owner(deps);
    finder?.it.changed();
    const path = whole(p.path);
    needed(path, deps);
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
    const going = (await trashOf(deps).list()).filter((i) => !p.ids || p.ids.includes(i.id));
    const removed = await trashOf(deps).empty(p.ids).catch(plainly);
    for (const i of going) {
      if (await there(i.from)) continue;
      await versionsIn(deps.config.dataDir).forget(i.from).catch(() => undefined);
      for (const botId of deps.store?.folderGrants.forget(i.from) ?? []) deps.bus.emit('folders.updated', { botId });
    }
    return { removed };
  },
};
