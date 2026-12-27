/**
 * The rest of the Files app and the Viewer: a file's own bytes, bringing files
 * in and copying them, saving a text file, what it said before, archives, and
 * what each agent may do with it.
 *
 * OWNER ONLY, as rpcFiles.ts is, and with its promise: nothing is written over
 * unless the person was looking at what is there now, and then the old one is
 * kept (fileVersions.ts). Nothing here goes anywhere but this computer.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, cp, lstat, mkdir, open, opendir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { unzip, zip, type AsyncZippable } from 'fflate';
import PostalMime from 'postal-mime';
import { ErrorCodes, FILE_PIECE, isProgram, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';
import { neverReadReason } from './localFiles.js';
import { bad, changeable, entryOf, owner, plainly, plainName, whole } from './rpcFiles.js';
import { freeName, Trash, within } from './trash.js';
import { versionsIn, writeWhole } from './fileVersions.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods =
  | 'files.read' | 'files.stat' | 'files.find' | 'files.recent' | 'files.add' | 'files.copy' | 'files.save' | 'files.versions' | 'files.restoreVersion'
  | 'files.letter' | 'files.compress' | 'files.extract' | 'files.openOutside' | 'folders.set';

const TEXT_MAX = 8 * 1024 * 1024;
const ZIP_MAX = 1024 * 1024 * 1024;
const UNZIPPED_MAX = 4 * ZIP_MAX;
const THINGS_MAX = 20_000;
const FOUND_MAX = 300;
const LOOK_MS = 4_000;
/** Folders programs fill for themselves: nobody keeps their own work there. */
const NOT_THEIRS = new Set(['node_modules', 'appdata', 'application data', '__pycache__', '$recycle.bin', 'system volume information']);

/** Every file under a folder, the nearest first. Stops when `visit` says so, or when it has looked long enough. */
async function walk(root: string, deepest: number, visit: (path: string, name: string, folder: boolean) => Promise<boolean> | boolean): Promise<boolean> {
  const until = Date.now() + LOOK_MS;
  let level = [root];
  for (let deep = 0; level.length > 0 && deep <= deepest; deep += 1) {
    const next: string[] = [];
    for (const folder of level) {
      const dir = await opendir(folder).catch(() => null);
      if (!dir) continue;
      for await (const d of dir) {
        if (Date.now() > until) return false;
        if (d.name.startsWith('.') || NOT_THEIRS.has(d.name.toLowerCase())) continue;
        const at = join(folder, d.name);
        if (!(await visit(at, d.name, d.isDirectory()))) return false;
        if (d.isDirectory()) next.push(at);
      }
    }
    level = next;
  }
  return level.length === 0;
}

/* ---- bringing a file in, a piece at a time ---- */
interface Coming {
  folder: string;
  name: string;
  tmp: string;
  at: number;
}
const coming = new Map<string, Coming>();
async function sweep(): Promise<void> {
  for (const [id, c] of coming) {
    if (Date.now() - c.at < 30 * 60_000) continue;
    coming.delete(id);
    await rm(c.tmp, { force: true });
  }
}

/* ---- archives ---- */
/** Where a name inside an archive goes, or null for one that would land outside, or that this computer can't hold. */
export function insideOf(folder: string, name: string): string | null {
  const clean = name.replace(/\\/g, '/');
  // eslint-disable-next-line no-control-regex
  if (!clean || clean.startsWith('/') || /^[a-z]:/i.test(clean) || /[\u0000-\u001f]/.test(clean)) return null;
  const parts = clean.split('/').filter((s) => s && s !== '.');
  if (parts.includes('..') || parts.length === 0) return null;
  const to = resolve(folder, ...parts.map((s) => (process.platform === 'win32' ? s.replace(/[:*?"<>|]/g, '_').replace(/[. ]+$/, '_') : s)));
  return within(to, folder) && to !== folder ? to : null;
}

const isZip = (b: Uint8Array): boolean => b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 3 && b[3] === 4) || (b[2] === 5 && b[3] === 6));
/** The first file's own flag. An archive is locked as a whole or not at all by every program that makes one. */
const isLocked = (b: Uint8Array): boolean => b[2] === 3 && ((b[6] ?? 0) & 1) === 1;

async function gather(path: string): Promise<{ files: AsyncZippable; count: number }> {
  const files: AsyncZippable = {};
  const top = dirname(path);
  let total = 0;
  let count = 0;
  const left = [path];
  while (left.length > 0) {
    const at = left.pop()!;
    const s = await lstat(at);
    /* A link could point anywhere on the computer. What it points at isn't in the folder. */
    if (s.isSymbolicLink()) continue;
    const name = relative(top, at).split(/[\\/]/).join('/');
    if (s.isDirectory()) {
      const inside = await readdir(at);
      if (inside.length === 0) files[`${name}/`] = new Uint8Array(0);
      for (const n of inside) left.push(join(at, n));
    } else if (s.isFile()) {
      total += s.size;
      count += 1;
      if (total > ZIP_MAX || count > THINGS_MAX) throw bad('That is too much for one .zip. Compress a part of it.');
      files[name] = [new Uint8Array(await readFile(at)), { mtime: s.mtime }];
    }
  }
  return { files, count };
}

/** Opened by whatever this computer uses for it. The path is never read as a command. */
function openHere(path: string): Promise<void> {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Invoke-Item -LiteralPath $env:LOBSTACK_OPEN']]
      : process.platform === 'darwin'
        ? ['open', [path]]
        : ['xdg-open', [path]];
  return new Promise((done, fail) => {
    const no = (): void => fail(new ProtocolError(ErrorCodes.CONFLICT, 'No program on this computer opens that kind of file.'));
    const child = spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, LOBSTACK_OPEN: path } });
    /* It either says no quickly, or it is open. */
    const timer = setTimeout(() => {
      child.unref();
      done();
    }, 2_500);
    child.on('error', () => {
      clearTimeout(timer);
      no();
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code) no();
      else done();
    });
  });
}

export const fileWorkHandlers: { [M in Methods]: Handler<M> } = {
  'files.read': async (p, deps) => {
    owner(deps);
    const path = p.trash === undefined ? whole(p.path) : await new Trash(join(deps.config.dataDir, 'trash')).whereIs(p.trash);
    if (!path) throw bad('That is not in the Trash any more.');
    const from = Number.isSafeInteger(p.offset) && p.offset! > 0 ? p.offset! : 0;
    try {
      const file = await open(path, 'r');
      try {
        const s = await file.stat();
        if (!s.isFile()) throw bad('That is a folder.');
        const buf = Buffer.alloc(Math.max(0, Math.min(FILE_PIECE, s.size - from)));
        const { bytesRead } = await file.read(buf, 0, buf.length, from);
        const at = from + bytesRead;
        return { base64: buf.subarray(0, bytesRead).toString('base64'), size: s.size, modifiedAt: s.mtime.toISOString(), next: bytesRead > 0 && at < s.size ? at : null };
      } finally {
        await file.close();
      }
    } catch (err) {
      return plainly(err);
    }
  },
  'files.stat': async (p, deps) => {
    owner(deps);
    if (!Array.isArray(p.paths) || p.paths.length > 2000) throw bad('Too many files at once.');
    return {
      entries: await Promise.all(
        p.paths.map(async (x) => {
          const path = whole(x);
          return (await lstat(path).then(() => true, () => false)) ? entryOf(path, deps) : null;
        }),
      ),
    };
  },
  'files.find': async (p, deps) => {
    owner(deps);
    const root = whole(p.path);
    const q = typeof p.query === 'string' ? p.query.trim().toLowerCase().slice(0, 200) : '';
    if (!q) return { entries: [], partial: false };
    const hits: string[] = [];
    const done = await walk(root, 14, (path, name) => {
      if (name.toLowerCase().includes(q)) hits.push(path);
      return hits.length < FOUND_MAX;
    });
    return { entries: await Promise.all(hits.map((h) => entryOf(h, deps))), partial: !done };
  },
  'files.recent': async (_p, deps) => {
    owner(deps);
    const all: Array<{ path: string; at: number }> = [];
    for (const n of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'Movies']) {
      let seen = 0;
      await walk(join(homedir(), n), 6, async (path, _name, folder) => {
        if (!folder) {
          const s = await stat(path).catch(() => null);
          if (s) all.push({ path, at: s.mtimeMs });
        }
        return (seen += 1) < 4_000;
      });
    }
    all.sort((a, b) => b.at - a.at);
    return { entries: await Promise.all(all.slice(0, 40).map((x) => entryOf(x.path, deps))) };
  },
  'files.add': async (p, deps) => {
    owner(deps);
    await sweep();
    try {
      let id = p.id;
      if (!id) {
        const name = plainName(p.name);
        const folder = await realpath(whole(p.folder));
        changeable(folder);
        if (!(await stat(folder)).isDirectory()) throw bad('Files go into a folder.');
        id = randomBytes(12).toString('hex');
        const tmp = join(folder, `.lobstack-adding-${id}`);
        await writeFile(tmp, '', { flag: 'wx' });
        coming.set(id, { folder, name, tmp, at: Date.now() });
      }
      const c = coming.get(id);
      if (!c) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That took too long. Add it again.');
      c.at = Date.now();
      try {
        await appendFile(c.tmp, Buffer.from(p.base64, 'base64'));
        if (!p.done) return { id, path: null };
        const to = await freeName(c.folder, c.name);
        await rename(c.tmp, to);
        coming.delete(id);
        return { id, path: to };
      } catch (err) {
        coming.delete(id);
        await rm(c.tmp, { force: true });
        throw err;
      }
    } catch (err) {
      return plainly(err);
    }
  },
  'files.copy': async (p, deps) => {
    owner(deps);
    try {
      const from = whole(p.path);
      const into = whole(p.to);
      changeable(into);
      if (!(await stat(into)).isDirectory()) throw bad('Files go into a folder.');
      const inside = relative(await realpath(from), await realpath(into));
      if ((await stat(from)).isDirectory() && (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside)))) throw bad('A folder can’t go inside itself.');
      const to = await freeName(into, basename(from));
      await cp(from, to, { recursive: true, errorOnExist: true, force: false });
      return { path: to };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.save': async (p, deps) => {
    owner(deps);
    if (typeof p.text !== 'string' || p.text.length > TEXT_MAX) throw bad('That is too long to save here.');
    try {
      const path = await realpath(whole(p.path));
      changeable(path);
      const s = await stat(path);
      if (!s.isFile()) throw bad('That is a folder.');
      if (p.was !== null && p.was !== s.mtime.toISOString()) return { saved: false, modifiedAt: s.mtime.toISOString() };
      await versionsIn(deps.config.dataDir).change(path, { botId: null, what: 'Changed in the Viewer' }, () => writeWhole(path, p.text));
      return { saved: true, modifiedAt: (await stat(path)).mtime.toISOString() };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.versions': async (p, deps) => {
    owner(deps);
    try {
      return { versions: await versionsIn(deps.config.dataDir).list(whole(p.path)) };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.restoreVersion': async (p, deps) => {
    owner(deps);
    try {
      const path = whole(p.path);
      changeable(path);
      const versions = versionsIn(deps.config.dataDir);
      const old = versions.copyOf(path, String(p.id));
      if (!old) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That version isn’t kept any more.');
      const data = await readFile(old.file);
      await versions.change(path, { botId: null, what: `Restored the version from ${new Date(old.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` }, () => writeWhole(path, data));
      return { modifiedAt: (await stat(path)).mtime.toISOString() };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.letter': async (p, deps) => {
    owner(deps);
    try {
      const path = whole(p.path);
      if ((await stat(path)).size > 40 * 1024 * 1024) throw bad('That email is too big to show here.');
      const m = await PostalMime.parse(await readFile(path));
      const who = (a: { name?: string; address?: string } | undefined): string => [a?.name, a?.address ? (a.name ? `<${a.address}>` : a.address) : ''].filter(Boolean).join(' ');
      const at = m.date ? new Date(m.date) : null;
      /* An email with only a page has the words of the page: nothing in it runs or loads. */
      const text = m.text ?? (m.html ?? '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '').replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
      return {
        from: who(m.from),
        to: (m.to ?? []).map(who).join(', '),
        subject: m.subject ?? '',
        at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
        text,
        files: m.attachments.map((a) => ({ name: a.filename ?? 'A file', size: typeof a.content === 'string' ? a.content.length : a.content.byteLength })),
      };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.compress': async (p, deps) => {
    owner(deps);
    try {
      const path = whole(p.path);
      changeable(dirname(path));
      const { files, count } = await gather(path);
      if (count === 0) throw bad('There is nothing in that folder to compress.');
      const data = await new Promise<Uint8Array>((done, fail) => zip(files, { level: 6 }, (err, out) => (err ? fail(err) : done(out))));
      const s = await stat(path);
      const stem = s.isDirectory() ? basename(path) : basename(path, extname(path));
      const to = await freeName(dirname(path), `${stem}.zip`);
      await writeFile(to, data, { flag: 'wx' });
      return { path: to };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.extract': async (p, deps) => {
    owner(deps);
    try {
      const path = whole(p.path);
      const folder = dirname(path);
      changeable(folder);
      const size = (await stat(path)).size;
      if (size > ZIP_MAX) throw bad('That archive is too big to open here.');
      const zipped = new Uint8Array(await readFile(path));
      if (!isZip(zipped)) throw bad('That archive is damaged, or it isn’t a .zip.');
      if (isLocked(zipped)) throw bad('That archive is locked with a password. Open it with the program it came from.');
      let total = 0;
      let things = 0;
      const got = await new Promise<Record<string, Uint8Array>>((done, fail) =>
        unzip(zipped, {
          filter: (f) => {
            total += f.originalSize;
            things += 1;
            return total <= UNZIPPED_MAX && things <= THINGS_MAX;
          },
        }, (err, out) => (err ? fail(bad('That archive is damaged, so nothing was taken out of it.')) : done(out))),
      );
      if (total > UNZIPPED_MAX || things > THINGS_MAX) throw bad('There is too much in that archive to open here.');
      const stem = basename(path, extname(path)) || basename(path);
      const to = await freeName(folder, stem);
      const names = Object.keys(got);
      if (names.length === 0) throw bad('There is nothing in that archive.');
      await mkdir(to);
      let count = 0;
      try {
        for (const name of names) {
          const at = insideOf(to, name);
          if (!at) throw bad('That archive tries to put a file somewhere else on this computer, so nothing was taken out of it.');
          if (/[\\/]$/.test(name)) {
            await mkdir(at, { recursive: true });
            continue;
          }
          await mkdir(dirname(at), { recursive: true });
          await writeFile(at, got[name]!, { flag: 'wx' });
          count += 1;
        }
      } catch (err) {
        await rm(to, { recursive: true, force: true });
        throw err;
      }
      return { path: to, count };
    } catch (err) {
      return plainly(err);
    }
  },
  'files.openOutside': async (p, deps) => {
    owner(deps);
    try {
      const path = whole(p.path);
      await stat(path);
      if (isProgram(path) && p.run !== true) throw bad('That is a program. Opening it starts it.');
      await openHere(path);
      return { ok: true };
    } catch (err) {
      return plainly(err);
    }
  },
  'folders.set': async (p, deps) => {
    owner(deps);
    if (!['none', 'read', 'save'].includes(p.level)) throw bad('Which one?');
    if (!deps.store.bots.get(p.botId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not here any more.');
    try {
      const path = await realpath(whole(p.path));
      const why = p.level === 'none' ? null : neverReadReason(path, { home: homedir(), protectedRoots: [deps.config.dataDir] });
      if (why) throw bad(why);
      const grants = deps.store.folderGrants.set(p.botId, path, p.level);
      deps.bus.emit('folders.updated', { botId: p.botId });
      return grants;
    } catch (err) {
      return plainly(err);
    }
  },
};
