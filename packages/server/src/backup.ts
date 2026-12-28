/**
 * Backups: the person's Documents, Desktop and Pictures, and their agents
 * with their rules, copied to another place as they were at a moment.
 *
 * Under `<place>/Lobstack Backups/<this computer>/`:
 *
 *   objects/ab/<name>   one file's contents, sealed. The same contents are
 *                       kept once, whichever backups have them.
 *   lists/<when>.head   when, why, how much
 *   lists/<when>.list   every file: where it was, its size, its object; and the agents
 *
 * Everything is sealed with AES-256-GCM under one key. The key is in this
 * computer's vault, and as 24 words for the person: with the words another
 * computer opens the same backups. A name in `objects` is keyed too, so
 * somebody holding the drive can't check whether a file they know is in it.
 *
 * Going back moves things and never deletes: what changed since goes to the
 * Trash, and a backup of how things are now is made first. Conversations,
 * receipts, mail and calendars are not in it.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, rm, stat, statfs, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { decodeRecoveryWords, encodeRecoveryWords, type BackupDiff, type BackupEvery, type BackupFile, type BackupLook, type BackupPlace, type BackupRow, type BackupState } from '@harness/core';
import { log } from './logger.js';
import { readJson, writeJson } from './smallFile.js';
import { freeName, type Trash } from './trash.js';
import type { SecretVault } from './vault.js';

const FOLDER = 'Lobstack Backups';
const KEY_REF = 'backup:key';
const FILES_MAX = 200_000;
const SKIP = /^(node_modules|\.cache|\.venv|__pycache__|desktop\.ini|thumbs\.db|\.ds_store|\.localized|\$recycle\.bin|.*\.lobstack-part)$/i;
const DAY = 86_400_000;
const EVERY: Record<BackupEvery, number> = { hour: 3_600_000, day: DAY, week: 7 * DAY };

/** [folder, path in it, size, modified, object] */
type FileRow = [root: number, path: string, size: number, mtimeMs: number, object: string];
interface Head {
  at: string;
  why: string | null;
  files: number;
  bytes: number;
}
interface List {
  roots: string[];
  files: FileRow[];
  agents: string | null;
}
export interface Root {
  name: string;
  path: string;
}
interface Saved {
  on: boolean;
  every: BackupEvery;
  place: string;
  computer: string;
  /** Backups another computer made, and where its key is kept. */
  adopted: { dir: string; ref: string }[];
}
interface Source {
  dir: string;
  place: string;
  key: Buffer;
}

/** What the active workspace's agents need: in and out as one text, and how many differ. */
export interface AgentsCopy {
  take(): string | null;
  count(text: string): number;
  put(text: string): Promise<void>;
}

const seal = (key: Buffer, plain: Buffer): Buffer => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]);
};
const unseal = (key: Buffer, sealed: Buffer): Buffer => {
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  d.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()]);
};

async function sealFile(key: Buffer, from: string, to: string): Promise<void> {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  await mkdir(dirname(to), { recursive: true });
  const part = `${to}.${randomBytes(4).toString('hex')}.part`;
  const out = createWriteStream(part, { mode: 0o600 });
  out.write(iv);
  try {
    await pipeline(createReadStream(from), c, new Transform({ transform: (b, _e, next) => next(null, b), flush(next) { next(null, c.getAuthTag()); } }), out);
    await rename(part, to);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}
/** Written beside its place and moved in only once every byte is proven whole. */
async function unsealFile(key: Buffer, from: string, to: string, mtimeMs: number): Promise<void> {
  const size = (await stat(from)).size;
  const f = await open(from, 'r');
  const iv = Buffer.alloc(12);
  const tag = Buffer.alloc(16);
  try {
    await f.read(iv, 0, 12, 0);
    await f.read(tag, 0, 16, size - 16);
  } finally {
    await f.close();
  }
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  await mkdir(dirname(to), { recursive: true });
  const part = `${to}.lobstack-part`;
  try {
    /* An empty file has nothing between its two ends to stream. */
    if (size > 28) await pipeline(createReadStream(from, { start: 12, end: size - 17 }), d, createWriteStream(part));
    else {
      d.final();
      await writeFile(part, '');
    }
    await utimes(part, new Date(), new Date(mtimeMs));
    await rename(part, to);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}
const hashFile = async (path: string): Promise<Buffer> => {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest();
};

/** Hourly ones for a day, daily ones for a month, weekly ones after that. Newest first in, what to delete out. */
export function toPrune(at: readonly string[], now: number): string[] {
  const seen = new Set<string>();
  return at.filter((iso) => {
    const age = now - Date.parse(iso);
    if (age < DAY) return false;
    const slot = age < 31 * DAY ? iso.slice(0, 10) : `w${Math.floor(Date.parse(iso) / (7 * DAY))}`;
    if (seen.has(slot)) return true;
    seen.add(slot);
    return false;
  });
}

/** Drives plugged in beside this computer's own. */
async function drives(): Promise<BackupPlace[]> {
  const at: string[] = [];
  if (process.platform === 'win32') {
    const own = (process.env.SystemDrive ?? 'C:').toUpperCase();
    for (let c = 65; c <= 90; c += 1) if (`${String.fromCharCode(c)}:` !== own) at.push(`${String.fromCharCode(c)}:\\`);
  } else {
    const user = basename(homedir());
    for (const dir of process.platform === 'darwin' ? ['/Volumes'] : [`/media/${user}`, `/run/media/${user}`]) for (const n of await readdir(dir).catch(() => [])) at.push(join(dir, n));
  }
  const root = await stat('/').catch(() => null);
  const out: BackupPlace[] = [];
  for (const path of at) {
    const [s, room] = await Promise.all([stat(path).catch(() => null), statfs(path).catch(() => null)]);
    /* On a Mac the start-up disk is in /Volumes too. */
    if (!s?.isDirectory() || !room || (process.platform !== 'win32' && s.dev === root?.dev)) continue;
    out.push({ id: path, name: process.platform === 'win32' ? `Drive ${path.slice(0, 2)}` : basename(path), note: 'Plugged in to this computer', free: room.bavail * room.bsize });
  }
  return out;
}

export interface BackupOptions {
  /** `<data>/me/backup.json` */
  file: string;
  vault: SecretVault;
  agents: AgentsCopy;
  trash: Trash;
  changed: (s: BackupState) => void;
  /** True while a backup nobody asked for should wait: on battery. */
  wait?: () => Promise<boolean>;
  roots?: () => Root[];
  places?: () => Promise<BackupPlace[]>;
  now?: () => number;
}

export class Backups {
  private s: Saved;
  private running: BackupState['running'] = null;
  private problem: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lists = new Map<string, List>();
  private heads = new Map<string, Head>();
  private told = 0;

  constructor(private readonly o: BackupOptions) {
    const saved = readJson<Partial<Saved>>(o.file) ?? {};
    this.s = { on: saved.on === true, every: saved.every && saved.every in EVERY ? saved.every : 'hour', place: saved.place ?? 'here', computer: saved.computer ?? randomBytes(6).toString('hex'), adopted: saved.adopted ?? [] };
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }
  private roots(): Root[] {
    const home = homedir();
    return this.o.roots?.() ?? ['Documents', 'Desktop', 'Pictures'].map((name) => ({ name, path: join(home, name) }));
  }
  private async places(): Promise<BackupPlace[]> {
    if (this.o.places) return this.o.places();
    const room = await statfs(homedir()).catch(() => null);
    return [...(await drives()), { id: 'here', name: 'This Computer', note: 'Good for mistakes. If this computer breaks, they go with it', free: room ? room.bavail * room.bsize : null }];
  }
  private dirOf(place: string): string {
    return join(place === 'here' ? homedir() : place, FOLDER, this.s.computer);
  }
  private save(): void {
    writeJson(this.o.file, this.s);
  }

  /** This computer's key, made the first time. */
  private async key(): Promise<Buffer> {
    const had = (await this.o.vault.get(KEY_REF)).key;
    if (had) return Buffer.from(had, 'base64url');
    const key = randomBytes(32);
    await this.o.vault.put(KEY_REF, { key: key.toString('base64url') });
    return key;
  }
  async words(): Promise<string[]> {
    return encodeRecoveryWords((await this.key()).toString('base64url'));
  }
  /** Whether these are this computer's words. Throws, in words, when they are nobody's. */
  async knows(words: string): Promise<boolean> {
    const typed = createHash('sha256').update(await decodeRecoveryWords(words)).digest();
    return timingSafeEqual(typed, createHash('sha256').update((await this.key()).toString('base64url')).digest());
  }

  private async sources(): Promise<Source[]> {
    const key = await this.key();
    const own = (await this.places()).map((p) => ({ dir: this.dirOf(p.id), place: p.name, key }));
    const others = await Promise.all(this.s.adopted.map(async (a) => ({ dir: a.dir, place: 'Another computer', key: Buffer.from((await this.o.vault.get(a.ref)).key ?? '', 'base64url') })));
    return [...own, ...others.filter((s) => s.key.length === 32)];
  }
  private idOf(dir: string, stamp: string): string {
    return `${createHash('sha256').update(dir).digest('hex').slice(0, 8)}-${stamp}`;
  }

  private async rows(): Promise<{ row: BackupRow; source: Source; stamp: string }[]> {
    const out: { row: BackupRow; source: Source; stamp: string }[] = [];
    for (const source of await this.sources()) {
      for (const n of await readdir(join(source.dir, 'lists')).catch(() => [])) {
        if (!n.endsWith('.head')) continue;
        const stamp = n.slice(0, -5);
        const id = this.idOf(source.dir, stamp);
        try {
          let head = this.heads.get(id);
          if (!head) this.heads.set(id, (head = JSON.parse(unseal(source.key, await readFile(join(source.dir, 'lists', n))).toString('utf8')) as Head));
          out.push({ row: { id, at: head.at, place: source.place, files: head.files, bytes: head.bytes, why: head.why }, source, stamp });
        } catch (err) {
          log().warn('backup', 'a backup could not be read', { err });
        }
      }
    }
    return out.sort((a, b) => b.row.at.localeCompare(a.row.at));
  }
  private async find(id: string): Promise<{ source: Source; list: List; row: BackupRow }> {
    const got = (await this.rows()).find((r) => r.row.id === id);
    if (!got) throw new Error('That backup isn’t there any more.');
    let list = this.lists.get(id);
    if (!list) {
      list = JSON.parse(unseal(got.source.key, await readFile(join(got.source.dir, 'lists', `${got.stamp}.list`))).toString('utf8')) as List;
      this.lists = new Map([[id, list]]);
    }
    return { source: got.source, list, row: got.row };
  }

  async state(): Promise<BackupState> {
    const [places, rows] = await Promise.all([this.places(), this.rows()]);
    return {
      on: this.s.on,
      every: this.s.every,
      place: this.s.place,
      places,
      missing: !places.some((p) => p.id === this.s.place),
      running: this.running,
      problem: this.problem,
      list: rows.map((r) => r.row),
      folders: this.roots().map((r) => r.name),
    };
  }
  async set(c: { on?: boolean; every?: BackupEvery; place?: string }): Promise<BackupState> {
    if (c.every !== undefined && !(c.every in EVERY)) throw new Error('How often?');
    if (c.place !== undefined && !(await this.places()).some((p) => p.id === c.place)) throw new Error('That isn’t plugged in.');
    this.s = { ...this.s, ...(c.on !== undefined ? { on: c.on === true } : {}), ...(c.every ? { every: c.every } : {}), ...(c.place ? { place: c.place } : {}) };
    this.save();
    if (c.on) setTimeout(() => void this.due(), 1_000).unref();
    return this.state();
  }

  start(): void {
    this.timer = setInterval(() => void this.due(), 5 * 60_000);
    this.timer.unref();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
  private async due(): Promise<void> {
    if (!this.s.on || this.running) return;
    try {
      const s = await this.state();
      const last = s.list.find((r) => r.place !== 'Another computer');
      if (s.missing || (last && this.now() - Date.parse(last.at) < EVERY[this.s.every]) || (await this.o.wait?.())) return;
      await this.make(null);
    } catch (err) {
      log().warn('backup', 'a backup did not finish', { err });
    }
  }

  private async tell(force = false): Promise<void> {
    if (!force && Date.now() - this.told < 300) return;
    this.told = Date.now();
    this.o.changed(await this.state());
  }

  /** Every file in the folders. Links are left alone: what they point at may be anywhere. */
  private async walk(): Promise<{ root: number; path: string; size: number; mtimeMs: number }[]> {
    const out: { root: number; path: string; size: number; mtimeMs: number }[] = [];
    for (const [root, r] of this.roots().entries()) {
      const left = [''];
      while (left.length > 0) {
        const at = left.pop()!;
        for (const e of await readdir(join(r.path, at), { withFileTypes: true }).catch(() => [])) {
          if (SKIP.test(e.name)) continue;
          const path = at ? join(at, e.name) : e.name;
          if (e.isDirectory()) left.push(path);
          else if (e.isFile()) {
            const s = await stat(join(r.path, path)).catch(() => null);
            if (s) out.push({ root, path, size: s.size, mtimeMs: Math.round(s.mtimeMs) });
            if (out.length > FILES_MAX) throw new Error('There are too many files in these folders to back up.');
          }
        }
      }
    }
    return out;
  }

  /** Make one. `why`: null when the clock or the person asked. */
  async make(why: string | null): Promise<string> {
    if (this.running) throw new Error('A backup is already running.');
    if (!(await this.places()).some((p) => p.id === this.s.place)) throw new Error('The place for backups isn’t plugged in.');
    this.running = { done: 0, total: 0 };
    this.problem = null;
    try {
      const key = await this.key();
      const dir = this.dirOf(this.s.place);
      await mkdir(join(dir, 'lists'), { recursive: true });
      const last = (await this.rows()).find((r) => r.source.dir === dir);
      const before = last ? (await this.find(last.row.id)).list : null;
      const had = new Map(before?.files.map((f) => [`${before.roots[f[0]]}/${f[1]}`, f]) ?? []);
      const roots = this.roots();
      const all = await this.walk();
      this.running = { done: 0, total: all.length };
      await this.tell(true);
      const files: FileRow[] = [];
      let left = 0;
      for (const f of all) {
        const old = had.get(`${roots[f.root]!.name}/${f.path}`);
        if (old && old[2] === f.size && old[3] === f.mtimeMs) files.push([f.root, f.path, f.size, f.mtimeMs, old[4]]);
        else {
          const from = join(roots[f.root]!.path, f.path);
          try {
            const object = createHmac('sha256', key).update(await hashFile(from)).digest('hex');
            const to = join(dir, 'objects', object.slice(0, 2), object);
            if (!(await stat(to).catch(() => null))) await sealFile(key, from, to);
            files.push([f.root, f.path, f.size, f.mtimeMs, object]);
          } catch (err) {
            /* A full or unplugged drive ends it. A file somebody has open is only left out. */
            const code = (err as NodeJS.ErrnoException).code;
            if (code === 'ENOSPC' || !(await stat(dir).catch(() => null))) throw new Error(code === 'ENOSPC' ? 'That drive is full.' : 'The drive was unplugged.');
            left += 1;
          }
        }
        this.running = { done: this.running!.done + 1, total: all.length };
        await this.tell();
      }
      const list: List = { roots: roots.map((r) => r.name), files, agents: this.o.agents.take() };
      const head: Head = { at: new Date(this.now()).toISOString(), why, files: files.length, bytes: files.reduce((n, f) => n + f[2], 0) };
      const stamp = head.at.replace(/[:.]/g, '-');
      /* The head goes last: a backup without one never happened. */
      await writeFile(join(dir, 'lists', `${stamp}.list`), seal(key, Buffer.from(JSON.stringify(list))), { mode: 0o600 });
      await writeFile(join(dir, 'lists', `${stamp}.head`), seal(key, Buffer.from(JSON.stringify(head))), { mode: 0o600 });
      if (left > 0) this.problem = left === 1 ? '1 file was in use and was left out' : `${left} files were in use and were left out`;
      await this.prune(dir, key).catch((err: unknown) => log().warn('backup', 'old backups were not tidied', { err }));
      return this.idOf(dir, stamp);
    } catch (err) {
      this.problem = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      this.running = null;
      await this.tell(true);
    }
  }

  private async prune(dir: string, key: Buffer): Promise<void> {
    const mine = (await this.rows()).filter((r) => r.source.dir === dir);
    const old = new Set(toPrune(mine.map((r) => r.row.at), this.now()));
    if (old.size === 0) return;
    const keep = new Set<string>();
    for (const r of mine) if (!old.has(r.row.at)) for (const f of (JSON.parse(unseal(key, await readFile(join(dir, 'lists', `${r.stamp}.list`))).toString('utf8')) as List).files) keep.add(f[4]);
    for (const r of mine) if (old.has(r.row.at)) for (const end of ['head', 'list']) await rm(join(dir, 'lists', `${r.stamp}.${end}`), { force: true });
    for (const d of await readdir(join(dir, 'objects'))) for (const o of await readdir(join(dir, 'objects', d))) if (!keep.has(o)) await rm(join(dir, 'objects', d, o), { force: true });
  }

  /** Where a file in a backup belongs on this computer. A path in a list never leads out of its folder. */
  private place(list: List, f: FileRow): { root: Root; to: string } | null {
    const root = this.roots().find((r) => r.name === list.roots[f[0]]);
    if (!root) return null;
    const to = join(root.path, f[1].split(/[\\/]/).join(sep));
    return relative(root.path, to).startsWith('..') ? null : { root, to };
  }
  private async since(list: List, f: FileRow): Promise<BackupFile['now']> {
    const at = this.place(list, f);
    const s = at && (await stat(at.to).catch(() => null));
    return !s ? 'gone' : s.size === f[2] && Math.abs(s.mtimeMs - f[3]) < 2_000 ? 'same' : 'changed';
  }

  /** The folders in a backup, and what is in one of them. `path`: "Documents/Taxes". */
  async look(id: string, path?: string): Promise<BackupLook> {
    const { list } = await this.find(id);
    const folders = new Map<string, number>();
    const files: BackupFile[] = [];
    for (const f of list.files) {
      const whole = `${list.roots[f[0]]}/${f[1].split(/[\\/]/).join('/')}`;
      const folder = whole.slice(0, whole.lastIndexOf('/'));
      const now = await this.since(list, f);
      folders.set(folder, (folders.get(folder) ?? 0) + (now === 'same' ? 0 : 1));
      if (folder === path) files.push({ name: basename(whole), path: whole, modified: new Date(f[3]).toISOString(), size: f[2], now });
    }
    return {
      folders: [...folders].sort((a, b) => a[0].localeCompare(b[0])).map(([p, differ]) => ({ path: p, name: p.split('/').at(-1)!, differ })),
      files: files.sort((a, b) => a.name.localeCompare(b.name)),
    };
  }
  private pick(list: List, path: string): FileRow {
    const f = list.files.find((x) => `${list.roots[x[0]]}/${x[1].split(/[\\/]/).join('/')}` === path);
    if (!f) throw new Error('That file isn’t in this backup.');
    return f;
  }
  private async out(source: Source, f: FileRow, to: string): Promise<void> {
    await unsealFile(source.key, join(source.dir, 'objects', f[4].slice(0, 2), f[4]), to, f[3]);
  }

  /** One file as it was, in a folder of its own beside this data. */
  async open(id: string, path: string): Promise<string> {
    const { source, list } = await this.find(id);
    const f = this.pick(list, path);
    const to = join(dirname(this.o.file), 'from-backup', id, path.split('/').at(-1)!);
    await this.out(source, f, to);
    return to;
  }

  /** Put files back where they were. One that is there now and different stays, and the old one gets the backup's day in its name. */
  async put(id: string, paths: readonly string[]): Promise<{ put: number; renamed: number }> {
    const { source, list, row } = await this.find(id);
    let renamed = 0;
    for (const path of paths) {
      const f = this.pick(list, path);
      const at = this.place(list, f);
      if (!at) throw new Error('There is no folder here for that file.');
      const now = await this.since(list, f);
      if (now === 'same') continue;
      let to = at.to;
      if (now === 'changed') {
        const end = extname(to);
        const day = new Date(row.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        to = await freeName(dirname(to), `${basename(to, end)} (${day})${end}`);
        renamed += 1;
      }
      await this.out(source, f, to);
    }
    return { put: paths.length, renamed };
  }

  async diff(id: string): Promise<BackupDiff> {
    const { list } = await this.find(id);
    let gone = 0;
    let changed = 0;
    for (const f of list.files) {
      const now = await this.since(list, f);
      if (now === 'gone') gone += 1;
      else if (now === 'changed') changed += 1;
    }
    return { gone, changed, newer: (await this.newer(list)).length, agents: list.agents ? this.o.agents.count(list.agents) : 0 };
  }
  private async newer(list: List): Promise<string[]> {
    const had = new Set(list.files.flatMap((f) => this.place(list, f)?.to ?? []));
    const roots = this.roots();
    return (await this.walk()).filter((f) => list.roots.includes(roots[f.root]!.name)).map((f) => join(roots[f.root]!.path, f.path)).filter((p) => !had.has(p));
  }

  /** Everything as it was then. */
  async back(id: string, what: { files: boolean; agents: boolean }): Promise<void> {
    const { source, list, row } = await this.find(id);
    /* Every object is there before anything moves. */
    if (what.files) for (const f of list.files) if (!(await stat(join(source.dir, 'objects', f[4].slice(0, 2), f[4])).catch(() => null))) throw new Error('Part of that backup is missing, so nothing was changed.');
    await this.make(`Before going back to ${new Date(row.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`);
    if (what.files) {
      const newer = await this.newer(list);
      this.running = { done: 0, total: list.files.length + newer.length };
      try {
        for (const f of list.files) {
          const at = this.place(list, f);
          const now = at ? await this.since(list, f) : 'same';
          if (at && now === 'changed') await this.o.trash.put(at.to);
          if (at && now !== 'same') await this.out(source, f, at.to);
          this.running.done += 1;
          await this.tell();
        }
        for (const p of newer) {
          await this.o.trash.put(p);
          this.running.done += 1;
          await this.tell();
        }
      } finally {
        this.running = null;
        await this.tell(true);
      }
    }
    if (what.agents && list.agents) await this.o.agents.put(list.agents);
  }

  /** Backups another computer made, with its 24 words. `folder`: the drive, the "Lobstack Backups" folder, or one in it. */
  async adopt(folder: string, words: string): Promise<BackupState> {
    let key: Buffer;
    try {
      key = Buffer.from(await decodeRecoveryWords(words), 'base64url');
    } catch {
      throw new Error('Those words don’t fit together. Check each one.');
    }
    const under = async (dir: string): Promise<string[]> => (await readdir(dir).catch(() => [])).map((n) => join(dir, n));
    let seen = false;
    for (const dir of [folder, ...(await under(folder)), ...(await under(join(folder, FOLDER)))]) {
      const heads = (await readdir(join(dir, 'lists')).catch(() => [])).filter((n) => n.endsWith('.head'));
      if (heads.length === 0) continue;
      seen = true;
      try {
        unseal(key, await readFile(join(dir, 'lists', heads[0]!)));
      } catch {
        continue;
      }
      if (!this.s.adopted.some((a) => a.dir === dir) && dir !== this.dirOf(this.s.place)) {
        const ref = `backup:other:${randomBytes(6).toString('hex')}`;
        await this.o.vault.put(ref, { key: key.toString('base64url') });
        this.s.adopted.push({ dir, ref });
        this.save();
      }
      return this.state();
    }
    throw new Error(seen ? 'Those words don’t open the backups in that folder.' : 'There are no Lobstack backups in that folder.');
  }
}
