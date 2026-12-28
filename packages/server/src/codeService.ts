/**
 * Lobstack Code: a project's files, read and written, and its git.
 *
 * WHERE. A folder the person added is edited where it is. A repository
 * Lobstack copied is edited in that copy. With a conversation, it is that
 * agent's own working copy (git.ts), so the person can fix a line on its
 * branch. In all three the rules are the same.
 *
 * A PATH STAYS INSIDE. Every path is relative, has no `..`, and nothing under
 * `.git` (`repoRelative`). Then the real place on disk is worked out, links
 * followed, and has to be inside the real project folder: a link in the
 * project that leads out of it is neither read nor written.
 *
 * NOTHING IS WRITTEN OVER BY SURPRISE. An agent may be working in the same
 * folder. Each file read comes with a hash of what was read, and a save hands
 * it back: when the file on disk is something else by then, nothing is
 * written and the window asks.
 *
 * GIT IS THE PERSON'S. Every command is git with an argument list. None is
 * forced, no push rewrites anything, and a merge that can't be made leaves
 * the folder as it was.
 */

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { lstat, mkdir, open as openFile, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { createContext, Script } from 'node:vm';
import {
  ErrorCodes,
  parseRemote,
  ProtocolError,
  type CodeBranch,
  type CodeCommit,
  type CodeEntry,
  type CodeFound,
  type CodeHit,
  type CodeMark,
  type CodePlace,
  type CodePulled,
  type CodeQuery,
  type CodeRoot,
  type CodeSaved,
  type CodeStamp,
  type CodeStatus,
  type CodeText,
  type Repo,
} from '@harness/core';
import { gitIdentity, pushFailure, type ChangesDeps } from './changes.js';
import { validRef } from './code.js';
import { insideWorktree, repoRelative } from './fileTools.js';
import { authedRemote, git, trimGitError, type GitResult } from './git.js';
import { plainName } from './rpcFiles.js';

/** Bigger than this is not a file anybody edits by hand, and the editor would stall on it. */
export const EDIT_MAX = 4 * 1024 * 1024;
const LIST_MAX = 5_000;
const FILES_MAX = 50_000;
const HITS_MAX = 2_000;
const SEARCH_FILE_MAX = 2 * 1024 * 1024;
const SEARCH_MS = 4_000;
const LINE_MAX = 400;
const STATUS_MAX = 2_000;
const NET_MS = 120_000;

const bad = (m: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, m);
const clash = (m: string): ProtocolError => new ProtocolError(ErrorCodes.CONFLICT, m);
const gone = (m: string): ProtocolError => new ProtocolError(ErrorCodes.NOT_FOUND, m);
const OUTSIDE = 'That isn’t inside this project.';

export interface Place {
  repo: Repo;
  /** The project folder, links followed. */
  root: string;
  threadId: string | null;
}

export function placeOf(deps: ChangesDeps, p: CodePlace): Place {
  const repo = typeof p.repoId === 'string' ? deps.store.repos.get(p.repoId) : undefined;
  if (!repo) throw gone('That project was removed.');
  // A folder of the person's opens with or without git in it (`trackIn` starts it).
  if (!(repo.kind === 'local' ? existsSync(repo.remoteUrl) : deps.repos.isCloned(repo.id))) throw clash(repo.kind === 'local' ? `${repo.name} isn’t where it was. Add its folder again.` : `${repo.name} is still being copied.`);
  let at = deps.repos.gitDirFor(repo.id);
  if (p.threadId !== undefined) {
    if (typeof p.threadId !== 'string' || !deps.store.threads.get(p.threadId)) throw gone('That conversation is not there any more.');
    at = deps.repos.worktreePath(repo.id, p.threadId);
    if (!existsSync(at)) throw gone(`That conversation hasn’t worked in ${repo.name} yet.`);
  }
  try {
    return { repo, root: realpathSync(at), threadId: p.threadId ?? null };
  } catch {
    throw gone(`${repo.name} isn’t where it was. Add its folder again.`);
  }
}

/**
 * Where a path really is, proven to be inside the project. The nearest part of
 * it that exists is followed through its links, so neither a link nor a folder
 * reached through one can lead out, for a file that is there or one about to be.
 */
export function insideOf(root: string, path: unknown): { rel: string; full: string } {
  const where = repoRelative(path);
  if ('error' in where) throw bad(OUTSIDE);
  let have = where.segments.length;
  while (have > 0 && !lstatSync(join(root, ...where.segments.slice(0, have)), { throwIfNoEntry: false })) have -= 1;
  let real: string;
  try {
    real = realpathSync(join(root, ...where.segments.slice(0, have)));
  } catch {
    // A link to nowhere: writing there would make a file outside.
    throw bad(OUTSIDE);
  }
  if (!insideWorktree(root, real)) throw bad(OUTSIDE);
  return { rel: where.rel, full: join(real, ...where.segments.slice(have)) };
}

export const hashOf = (b: Buffer): string => createHash('sha256').update(b).digest('hex').slice(0, 32);

export function plainly(err: unknown): never {
  if (err instanceof ProtocolError) throw err;
  const { code } = (err ?? {}) as NodeJS.ErrnoException;
  if (code === 'ENOENT') throw gone('That isn’t there any more.');
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'This computer doesn’t let you change that file.');
  if (code === 'ENOSPC') throw clash('This disk is full. Nothing was saved.');
  if (code === 'EBUSY') throw clash('Another program is using that file. Close it and try again.');
  if (code === 'EEXIST' || code === 'ENOTEMPTY') throw clash('There is already something with that name.');
  throw err;
}

/* ================================================================ */
/* Files                                                             */
/* ================================================================ */

/** Its own git, not that of a folder it happens to be inside. */
export const tracked = (root: string): boolean => existsSync(join(root, '.git'));

export function openPlace(deps: ChangesDeps, p: CodePlace): CodeRoot {
  const { repo, root, threadId } = placeOf(deps, p);
  return { root, sep, name: repo.name, copy: repo.kind !== 'local', agent: threadId !== null, tracked: tracked(root) };
}

export async function listIn(deps: ChangesDeps, p: CodePlace & { path?: string }): Promise<{ entries: CodeEntry[]; truncated: boolean }> {
  const { root } = placeOf(deps, p);
  const at = p.path ? insideOf(root, p.path) : { rel: '', full: root };
  const names = (await readdir(at.full, { withFileTypes: true }).catch(plainly)).filter((d) => d.name.toLowerCase() !== '.git');
  const entries = await Promise.all(
    names.slice(0, LIST_MAX).map(async (d): Promise<CodeEntry> => {
      let folder = d.isDirectory();
      if (d.isSymbolicLink()) folder = await stat(join(at.full, d.name)).then((s) => s.isDirectory(), () => false);
      return { name: d.name, path: at.rel ? `${at.rel}/${d.name}` : d.name, kind: folder ? 'folder' : 'file', ignored: false };
    }),
  );
  if (entries.length && tracked(root)) {
    const out = await git(['-c', 'core.quotePath=false', 'check-ignore', '--', ...entries.slice(0, 1_500).map((e) => `./${e.path}`)], { cwd: root });
    const ignored = new Set(out.stdout.split('\n').map((l) => l.replace(/^"|"$/g, '').replace(/^\.\//, '')));
    for (const e of entries) e.ignored = ignored.has(e.path);
  }
  entries.sort((a, b) => (a.kind !== b.kind ? (a.kind === 'folder' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })));
  return { entries, truncated: names.length > entries.length };
}

/** Folders nobody edits by hand, in a project with no .gitignore to say so. */
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', 'target', '.next']);
async function walked(root: string): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = [];
  const go = async (at: string): Promise<void> => {
    for (const d of await readdir(join(root, at), { withFileTypes: true }).catch(() => [])) {
      if (files.length >= FILES_MAX) return;
      const path = at ? `${at}/${d.name}` : d.name;
      if (d.isFile()) files.push(path);
      else if (d.isDirectory() && !SKIP.has(d.name)) await go(path);
    }
  };
  await go('');
  return { files: files.sort(), truncated: files.length >= FILES_MAX };
}

async function known(root: string): Promise<{ files: string[]; truncated: boolean }> {
  if (!tracked(root)) return walked(root);
  const [all, lost] = await Promise.all([
    git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root }),
    git(['ls-files', '-z', '--deleted'], { cwd: root }),
  ]);
  const cut = all.stdout.length >= 1_000_000;
  const missing = new Set(lost.stdout.split('\0'));
  const files = [...new Set(all.stdout.split('\0'))].filter((f) => f && !missing.has(f));
  if (cut) files.pop();
  return { files: files.slice(0, FILES_MAX).sort(), truncated: cut || files.length > FILES_MAX };
}
export const filesIn = (deps: ChangesDeps, p: CodePlace): Promise<{ files: string[]; truncated: boolean }> => known(placeOf(deps, p).root);

export async function readIn(deps: ChangesDeps, p: CodePlace & { path: string }): Promise<CodeText> {
  const { root } = placeOf(deps, p);
  const { rel, full } = insideOf(root, p.path);
  const s = await stat(full).catch(plainly);
  if (!s.isFile()) throw bad('That is a folder, not a file.');
  const no = (why: CodeText['why'], hash = ''): CodeText => ({ path: rel, text: null, why, size: s.size, hash, bom: false });
  if (s.size > EDIT_MAX) return no('big');
  const raw = await readFile(full).catch(plainly);
  const hash = hashOf(raw);
  if (raw.subarray(0, 8_000).includes(0)) return no('binary', hash);
  const bom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
  try {
    // Fatal: text in another encoding would come back with its letters lost, and saving would lose them for good.
    return { path: rel, text: new TextDecoder('utf-8', { fatal: true }).decode(raw), why: null, size: s.size, hash, bom };
  } catch {
    return no('encoding', hash);
  }
}

/** Written beside the file and moved into its place, so a full disk or a crash never leaves half a file. */
export async function put(full: string, body: Buffer): Promise<void> {
  const mode = await stat(full).then((s) => s.mode & 0o777, () => null);
  const tmp = join(dirname(full), `.${basename(full).slice(0, 80)}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    await writeFile(tmp, body, { flag: 'wx', ...(mode === null ? {} : { mode }) });
    await rename(tmp, full);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    const { code } = err as NodeJS.ErrnoException;
    // A folder that takes no new files, or a file Windows holds open: the file itself may still be written.
    if (mode === null || (code !== 'EACCES' && code !== 'EPERM' && code !== 'EBUSY')) throw err;
    const file = await openFile(full, 'r+');
    try {
      await file.writeFile(body);
      await file.truncate(body.length);
    } finally {
      await file.close();
    }
  }
}

/** Saves to one file wait for each other: two at once would both see the old one. */
const queues = new Map<string, Promise<unknown>>();
export function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(work, work);
  const tail = run.catch(() => undefined).finally(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  queues.set(key, tail);
  return run;
}

export async function saveIn(deps: ChangesDeps, p: CodePlace & { path: string; text: string; hash: string | null; bom?: boolean; over?: boolean }): Promise<CodeSaved> {
  const { root } = placeOf(deps, p);
  if (typeof p.text !== 'string' || Buffer.byteLength(p.text) > EDIT_MAX) throw bad('That is too big to save from here.');
  const { full } = insideOf(root, p.path);
  const body = Buffer.from((p.bom ? '\ufeff' : '') + p.text, 'utf8');
  return inTurn(full, async () => {
    const now = await readFile(full).catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? null : plainly(err)));
    if (!p.over) {
      if (p.hash === null && now !== null) return { ok: false, why: 'there' };
      if (p.hash !== null && now === null) return { ok: false, why: 'gone' };
      if (now !== null && hashOf(now) !== p.hash) return { ok: false, why: 'changed' };
    }
    if (now === null) await mkdir(dirname(full), { recursive: true }).catch(plainly);
    if (now === null || !now.equals(body)) await put(full, body).catch(plainly);
    return { ok: true, hash: hashOf(body) };
  });
}

export async function staleIn(deps: ChangesDeps, p: CodePlace & { files: CodeStamp[] }): Promise<{ stale: Array<{ path: string; gone: boolean }> }> {
  const { root } = placeOf(deps, p);
  const stale: Array<{ path: string; gone: boolean }> = [];
  for (const f of (Array.isArray(p.files) ? p.files : []).slice(0, 200)) {
    try {
      const { full } = insideOf(root, f.path);
      if (hashOf(await readFile(full)) !== f.hash) stale.push({ path: f.path, gone: false });
    } catch {
      stale.push({ path: f.path, gone: true });
    }
  }
  return { stale };
}

const there = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);
function goodNames(path: unknown): void {
  for (const step of String(path ?? '').split(/[\\/]+/).filter(Boolean)) plainName(step);
}

export async function makeIn(deps: ChangesDeps, p: CodePlace & { path: string; kind: 'file' | 'folder' }): Promise<{ path: string }> {
  const { root } = placeOf(deps, p);
  goodNames(p.path);
  const { rel, full } = insideOf(root, p.path);
  if (await there(full)) throw clash(`There is already something called ${basename(full)} there.`);
  try {
    if (p.kind === 'folder') await mkdir(full, { recursive: true });
    else {
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, '', { flag: 'wx' });
    }
  } catch (err) {
    plainly(err);
  }
  return { path: rel };
}

export async function moveIn(deps: ChangesDeps, p: CodePlace & { path: string; to: string }): Promise<{ path: string }> {
  const { root } = placeOf(deps, p);
  goodNames(p.to);
  const where = repoRelative(p.path);
  if ('error' in where) throw bad(OUTSIDE);
  // The thing itself moves, not what it points at: only the folder it is in has its links followed.
  const parent = where.segments.length > 1 ? insideOf(root, where.segments.slice(0, -1).join('/')).full : root;
  const from = join(parent, where.segments[where.segments.length - 1]!);
  const to = insideOf(root, p.to);
  if (to.full === from) return { path: to.rel };
  if (to.full.startsWith(from + sep)) throw bad('A folder can’t go inside itself.');
  if (!(await there(from))) throw gone('That isn’t there any more.');
  // Only the case changed: on Windows and a Mac the new name "exists" already, and it is this one.
  if (to.full.toLowerCase() !== from.toLowerCase() && (await there(to.full))) throw clash(`There is already something called ${basename(to.full)} there.`);
  try {
    await mkdir(dirname(to.full), { recursive: true });
    await rename(from, to.full);
  } catch (err) {
    plainly(err);
  }
  return { path: to.rel };
}

/* ================================================================ */
/* Find in files                                                     */
/* ================================================================ */

export function patternOf(q: CodeQuery): RegExp {
  const text = typeof q.text === 'string' ? q.text : '';
  if (!text || text.length > 1_000) throw bad('Type something to look for.');
  const body = q.regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const whole = q.word ? `(?<![\\w$])(?:${body})(?![\\w$])` : body;
  // By character first; a pattern from an older habit (`\\-`) is only valid the other way.
  for (const by of ['gu', 'g']) {
    try {
      return new RegExp(whole, `${by}${q.matchCase ? '' : 'i'}`);
    } catch {
      /* the next way, or the refusal */
    }
  }
  throw bad('That pattern isn’t finished, or isn’t one the search can read.');
}

/**
 * Run a pattern over a file with a clock on it. A pattern can take for ever on
 * the wrong line, and it runs where everything else in the daemon does.
 */
const sandbox = createContext(Object.create(null) as object);
const finder = new Script('(re, text, max) => { const out = []; re.lastIndex = 0; for (let m; out.length < max && (m = re.exec(text)); ) { if (m[0] === "") { re.lastIndex += 1; continue; } out.push([m.index, m[0].length]); } return out; }');
const swapper = new Script('(re, text, to, plain) => { let n = 0; re.lastIndex = 0; const count = text.match(re); n = count ? count.filter((x) => x !== "").length : 0; return [n ? text.replace(re, plain ? () => to : to) : text, n]; }');
function timed<T>(script: Script, args: unknown[], ms: number): T {
  const ctx = sandbox as { fn?: unknown; args?: unknown };
  ctx.fn = script.runInContext(sandbox);
  ctx.args = args;
  try {
    return new Script('fn(...args)').runInContext(sandbox, { timeout: Math.max(1, ms) }) as T;
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw bad('That pattern takes too long. Try a simpler one.');
    throw err;
  } finally {
    delete ctx.fn;
    delete ctx.args;
  }
}

async function candidates(root: string, q: CodeQuery): Promise<string[]> {
  const within = q.within?.trim().replace(/^\.\//, '').replace(/^\*(?=\.)/, '').toLowerCase() ?? '';
  let files: string[];
  if (!q.regex && tracked(root)) {
    // Git reads the files fast and says which have the words; where they are is worked out here.
    const out = await git(['grep', '-l', '-z', '-I', '-F', '--untracked', ...(q.matchCase ? [] : ['-i']), '-e', q.text], { cwd: root });
    files = out.code === 0 || out.code === 1 ? out.stdout.split('\0').filter(Boolean) : (await known(root)).files;
  } else files = (await known(root)).files;
  return within ? files.filter((f) => f.toLowerCase().includes(within)) : files;
}

async function textOf(root: string, path: string, max = SEARCH_FILE_MAX): Promise<{ full: string; text: string; raw: Buffer } | null> {
  try {
    const { full } = insideOf(root, path);
    const s = await stat(full);
    if (!s.isFile() || s.size > max) return null;
    const raw = await readFile(full);
    if (raw.subarray(0, 8_000).includes(0)) return null;
    return { full, raw, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw) };
  } catch {
    return null;
  }
}

export async function searchIn(deps: ChangesDeps, p: CodePlace & { query: CodeQuery }): Promise<CodeFound> {
  const { root } = placeOf(deps, p);
  const re = patternOf(p.query);
  const end = Date.now() + SEARCH_MS;
  const hits: CodeHit[] = [];
  let files = 0;
  let truncated = false;
  for (const path of await candidates(root, p.query)) {
    if (hits.length >= HITS_MAX || Date.now() > end) {
      truncated = true;
      break;
    }
    const got = await textOf(root, path);
    if (!got) continue;
    const spots = timed<Array<[number, number]>>(finder, [re, got.text, HITS_MAX - hits.length], end - Date.now());
    if (!spots.length) continue;
    files += 1;
    let line = 1;
    let from = 0;
    for (const [at, length] of spots) {
      for (let nl = got.text.indexOf('\n', from); nl >= 0 && nl < at; nl = got.text.indexOf('\n', from)) {
        line += 1;
        from = nl + 1;
      }
      const stop = got.text.indexOf('\n', at);
      const whole = got.text.slice(from, stop < 0 ? undefined : stop).replace(/\r$/, '');
      const col = at - from;
      // A long line (a bundle, a lockfile) is shown around the words.
      const cut = Math.max(0, col - 80);
      hits.push({ path, line, at: col - cut, length: Math.min(length, whole.length - col), text: whole.slice(cut, cut + LINE_MAX) });
    }
  }
  return { hits, files, truncated };
}

export async function replaceIn(deps: ChangesDeps, p: CodePlace & { query: CodeQuery; with: string; paths: string[] }): Promise<{ files: number; places: number; skipped: string[] }> {
  const { root } = placeOf(deps, p);
  const re = patternOf(p.query);
  if (typeof p.with !== 'string' || p.with.length > 10_000) throw bad('That is too much to put in.');
  let files = 0;
  let places = 0;
  const skipped: string[] = [];
  for (const path of (Array.isArray(p.paths) ? p.paths : []).slice(0, HITS_MAX)) {
    const got = await textOf(root, path);
    if (!got) {
      skipped.push(path);
      continue;
    }
    const [next, n] = timed<[string, number]>(swapper, [re, got.text, p.with, !p.query.regex], SEARCH_MS);
    if (!n) continue;
    await inTurn(got.full, async () => {
      // Read again on its turn: what was searched is what is changed, or it is left alone.
      const now = await readFile(got.full).catch(() => null);
      if (!now?.equals(got.raw)) return void skipped.push(path);
      await put(got.full, Buffer.from(next, 'utf8')).catch(plainly);
      files += 1;
      places += n;
    });
  }
  return { files, places, skipped };
}

/* ================================================================ */
/* Git                                                               */
/* ================================================================ */

const first = (r: GitResult): string => (r.stderr || r.stdout).trim().split('\n').find((l) => l.trim())?.replace(/^(fatal|error):\s*/i, '') ?? '';
async function must(args: string[], cwd: string, what: string): Promise<string> {
  const res = await git(args, { cwd });
  if (!res.ok) throw clash(`${what}. Git said: ${trimGitError(first(res), null)}`);
  return res.stdout;
}

/** `git status --porcelain=v2 --branch -z`. */
export function parseStatus(out: string): Pick<CodeStatus, 'branch' | 'head' | 'upstream' | 'ahead' | 'behind' | 'files'> {
  const s: ReturnType<typeof parseStatus> = { branch: null, head: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const mark = (c: string | undefined): CodeMark | null => (!c || c === '.' ? null : c === 'T' ? 'M' : c === 'C' ? 'A' : (c as CodeMark));
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i += 1) {
    const rec = parts[i]!;
    if (rec.startsWith('# branch.oid ')) s.head = rec.slice(13) === '(initial)' ? null : rec.slice(13);
    else if (rec.startsWith('# branch.head ')) s.branch = rec.slice(14) === '(detached)' ? null : rec.slice(14);
    else if (rec.startsWith('# branch.upstream ')) s.upstream = rec.slice(18);
    else if (rec.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(rec);
      s.ahead = Number(m?.[1] ?? 0);
      s.behind = Number(m?.[2] ?? 0);
    } else if (rec.startsWith('1 ')) {
      const m = /^1 (..) \S+ \S+ \S+ \S+ \S+ \S+ ([\s\S]+)$/.exec(rec);
      if (m) s.files.push({ path: m[2]!, from: null, staged: mark(m[1]![0]), unstaged: mark(m[1]![1]) });
    } else if (rec.startsWith('2 ')) {
      const m = /^2 (..) \S+ \S+ \S+ \S+ \S+ \S+ \S+ ([\s\S]+)$/.exec(rec);
      const from = parts[(i += 1)] ?? null;
      if (m) s.files.push({ path: m[2]!, from, staged: mark(m[1]![0]), unstaged: mark(m[1]![1]) });
    } else if (rec.startsWith('u ')) {
      const m = /^u (..) \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ ([\s\S]+)$/.exec(rec);
      if (m) s.files.push({ path: m[2]!, from: null, staged: null, unstaged: '!' });
    } else if (rec.startsWith('? ')) s.files.push({ path: rec.slice(2), from: null, staged: null, unstaged: 'U' });
  }
  s.files.sort((a, b) => a.path.localeCompare(b.path));
  return s;
}

const checked = new Map<string, string>();

export async function remoteOf(place: Place): Promise<{ url: string; label: string; path: string | null } | null> {
  let { remoteUrl: url } = place.repo;
  if (place.repo.kind === 'local') {
    const res = await git(['remote', 'get-url', 'origin'], { cwd: place.root });
    url = res.stdout.trim();
    if (!res.ok || !url) return null;
  }
  const info = parseRemote(url);
  const web = info.webUrl ? new URL(info.webUrl).host : null;
  const label = info.host === 'github' ? 'GitHub' : info.host === 'gitlab' ? 'GitLab' : (web ?? 'the shared copy');
  return { url, label, path: info.webUrl ? info.webUrl.replace(/^https:\/\//, '') : null };
}

export async function statusOf(place: Place): Promise<CodeStatus> {
  if (!tracked(place.root)) return { branch: null, head: null, upstream: null, ahead: 0, behind: 0, files: [], truncated: false, remote: null, remotePath: null, merging: false, checkedAt: null, untracked: true };
  const [res, remote, dir] = await Promise.all([
    git(['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], { cwd: place.root }),
    remoteOf(place),
    git(['rev-parse', '--absolute-git-dir'], { cwd: place.root }),
  ]);
  if (!res.ok) throw clash(`This project’s history can’t be read. Git said: ${trimGitError(first(res), null)}`);
  const s = parseStatus(res.stdout);
  if (!s.upstream && s.branch && remote) {
    // Pushed by address (a private copy keeps no login in its settings), so the branch follows nothing by name.
    const ref = `refs/remotes/origin/${s.branch}`;
    const ab = await git(['rev-list', '--left-right', '--count', `${ref}...HEAD`], { cwd: place.root });
    if (ab.ok) {
      const [behind, ahead] = ab.stdout.trim().split(/\s+/).map(Number);
      Object.assign(s, { upstream: `origin/${s.branch}`, ahead: ahead ?? 0, behind: behind ?? 0 });
    }
  }
  return {
    ...s,
    files: s.files.slice(0, STATUS_MAX),
    truncated: s.files.length > STATUS_MAX || res.stdout.length >= 1_000_000,
    remote: remote?.label ?? null,
    remotePath: remote?.path ?? null,
    merging: dir.ok && existsSync(join(dir.stdout.trim(), 'MERGE_HEAD')),
    checkedAt: checked.get(place.root) ?? null,
  };
}
export const statusIn = (deps: ChangesDeps, p: CodePlace): Promise<CodeStatus> => statusOf(placeOf(deps, p));

/** Paths for git: checked, and literal, so a file called `:(top)x` is a file. */
function pathsFor(root: string, paths: unknown): string[] {
  if (!Array.isArray(paths) || !paths.length || paths.length > STATUS_MAX) throw bad('Pick at least one file.');
  return paths.map((x) => {
    const where = repoRelative(x);
    if ('error' in where) throw bad(OUTSIDE);
    return where.rel;
  });
}
const chunks = <T>(all: T[], n = 200): T[][] => Array.from({ length: Math.ceil(all.length / n) }, (_, i) => all.slice(i * n, i * n + n));

/** One git command that changes things at a time in each project. */
export const alone = <T>(place: Place, work: () => Promise<T>): Promise<T> => inTurn(`git:${place.root}`, work);

export function stageIn(deps: ChangesDeps, p: CodePlace & { paths: string[]; on: boolean }): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  const paths = pathsFor(place.root, p.paths);
  return alone(place, async () => {
    const born = (await git(['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: place.root })).ok;
    for (const some of chunks(paths)) {
      if (p.on) await must(['--literal-pathspecs', 'add', '-A', '--', ...some], place.root, 'Those files couldn’t be added');
      else await must(born ? ['--literal-pathspecs', 'reset', '-q', 'HEAD', '--', ...some] : ['--literal-pathspecs', 'rm', '-q', '--cached', '-r', '--', ...some], place.root, 'Those files couldn’t be taken out');
    }
    return statusOf(place);
  });
}

export function discardIn(deps: ChangesDeps, p: CodePlace & { paths: string[] }): Promise<{ status: CodeStatus; left: string[] }> {
  const place = placeOf(deps, p);
  const asked = new Set(pathsFor(place.root, p.paths));
  return alone(place, async () => {
    const now = await statusOf(place);
    const back: string[] = [];
    const left: string[] = [];
    for (const f of now.files) {
      if (!asked.has(f.path)) continue;
      // New to git: there is no version to go back to, only a file to lose.
      if (f.unstaged === 'U' || f.staged === 'A' || f.unstaged === '!') left.push(f.path);
      else {
        back.push(f.path);
        if (f.from && f.staged === 'R') back.push(f.from);
      }
    }
    for (const some of chunks(back)) {
      await must(['--literal-pathspecs', 'reset', '-q', 'HEAD', '--', ...some], place.root, 'Those changes couldn’t be undone');
      const have = (await must(['--literal-pathspecs', 'ls-files', '-z', '--', ...some], place.root, 'Those changes couldn’t be undone')).split('\0').filter(Boolean);
      if (have.length) await must(['--literal-pathspecs', 'checkout', '-q', '--', ...have], place.root, 'Those changes couldn’t be undone');
    }
    return { status: await statusOf(place), left };
  });
}

export async function beforeIn(deps: ChangesDeps, p: CodePlace & { path: string }): Promise<{ text: string | null }> {
  const { root } = placeOf(deps, p);
  const where = repoRelative(p.path);
  if ('error' in where) throw bad(OUTSIDE);
  const spec = `HEAD:${where.rel}`;
  const size = await git(['cat-file', '-s', spec], { cwd: root });
  if (!size.ok || Number(size.stdout) > 900_000) return { text: null };
  const out = await git(['cat-file', 'blob', spec], { cwd: root });
  return { text: out.ok && !out.stdout.slice(0, 8_000).includes('\0') ? out.stdout.replace(/^\ufeff/, '') : null };
}

export function commitIn(deps: ChangesDeps, p: CodePlace & { message: string; all?: boolean; paths?: string[] }): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  const message = String(p.message ?? '').trim();
  if (!message) throw bad('A commit needs a few words about what changed.');
  if (message.length > 20_000) throw bad('That message is too long.');
  return alone(place, async () => {
    const now = await statusOf(place);
    const unsettled = now.files.filter((f) => f.unstaged === '!').map((f) => f.path);
    if (unsettled.length) throw clash(`${unsettled[0]} still has lines from both sides. Settle it, then add it to the commit.`);
    // Git takes a merge whole or not at all.
    const only = p.paths && !now.merging ? pathsFor(place.root, p.paths) : null;
    if (only && only.length < now.files.length) {
      // A renamed file is two paths: the old one goes with it.
      const both = [...only, ...now.files.flatMap((f) => (f.from && only.includes(f.path) ? [f.from] : []))];
      for (const some of chunks(both)) await must(['--literal-pathspecs', 'add', '-A', '--', ...some], place.root, 'Those files couldn’t be added');
      const res = await git(['--literal-pathspecs', ...(await gitIdentity(place.root)), 'commit', '-q', '-m', message, '--only', '--', ...both], { cwd: place.root, timeoutMs: NET_MS });
      if (!res.ok) throw clash(`The commit didn’t happen. ${trimGitError((res.stderr || res.stdout).trim(), null) || 'Git gave no reason'}`);
      return statusOf(place);
    }
    if (p.all || only) await must(['add', '-A'], place.root, 'The changes couldn’t be added');
    if (!now.merging && (await git(['diff', '--cached', '--quiet'], { cwd: place.root })).ok) throw clash('There is nothing to commit.');
    const res = await git([...(await gitIdentity(place.root)), 'commit', '-q', '-m', message], { cwd: place.root, timeoutMs: NET_MS });
    if (!res.ok) throw clash(`The commit didn’t happen. ${trimGitError((res.stderr || res.stdout).trim(), null) || 'Git gave no reason'}`);
    return statusOf(place);
  });
}

export function uncommitIn(deps: ChangesDeps, p: CodePlace): Promise<{ status: CodeStatus; message: string }> {
  const place = placeOf(deps, p);
  return alone(place, async () => {
    const now = await statusOf(place);
    if (now.upstream && now.ahead === 0) throw clash(`That commit is already on ${now.remote ?? 'the shared copy'}, so it stays.`);
    if (!(await git(['rev-parse', '--verify', '--quiet', 'HEAD~1'], { cwd: place.root })).ok) throw clash('This is the first commit, so there is nothing before it.');
    if ((await git(['rev-parse', '--verify', '--quiet', 'HEAD^2'], { cwd: place.root })).ok) throw clash('That commit brought two branches together, so it stays.');
    const message = (await must(['log', '-1', '--format=%B'], place.root, 'That commit couldn’t be read')).trim();
    await must(['reset', '--soft', 'HEAD~1'], place.root, 'That commit couldn’t be undone');
    return { status: await statusOf(place), message };
  });
}

const LOG = ['--name-only', '--format=%x1e%H%x1f%s%x1f%an%x1f%aI%x1f'];
const commitsOf = (out: string, local: (sha: string) => boolean): CodeCommit[] =>
  out
    .split('\u001e')
    .filter((r) => r.trim())
    .map((r) => {
      const [sha = '', subject = '', author = '', date = '', files = ''] = r.split('\u001f');
      return { sha, subject, author, date, local: local(sha), files: files.split('\n').filter(Boolean).slice(0, 200) };
    });

export async function logIn(deps: ChangesDeps, p: CodePlace & { limit?: number }): Promise<{ commits: CodeCommit[]; coming: CodeCommit[] }> {
  const place = placeOf(deps, p);
  const limit = Math.min(200, Math.max(1, Number(p.limit) || 40));
  const s = await statusOf(place);
  if (!s.head) return { commits: [], coming: [] };
  const out = await must(['log', '-n', String(limit), ...LOG], place.root, 'The history couldn’t be read');
  // A branch that was never published still starts from commits that were.
  const local = new Set(s.remote === null ? [] : (await git(['rev-list', '-n', '500', 'HEAD', '--not', ...(s.upstream ? [s.upstream] : ['--remotes'])], { cwd: place.root })).stdout.split('\n'));
  const coming = s.upstream && s.behind ? await git(['log', '-n', '50', ...LOG, `HEAD..${s.upstream}`], { cwd: place.root }) : null;
  return { commits: commitsOf(out, (sha) => local.has(sha)), coming: coming?.ok ? commitsOf(coming.stdout, () => false) : [] };
}

/** Changes left on a branch, kept under its name until it is opened again. */
const WAITING = 'refs/lobstack/waiting';

export async function branchesIn(deps: ChangesDeps, p: CodePlace): Promise<{ branches: CodeBranch[] }> {
  const place = placeOf(deps, p);
  const out = await must(['for-each-ref', '--sort=-committerdate', '--count=600', '--format=%(refname)%1f%(HEAD)%1f%(committerdate:iso-strict)%1f%(subject)%1e', 'refs/heads', 'refs/remotes/origin'], place.root, 'The branches couldn’t be read');
  const waits = new Set((await git(['for-each-ref', '--format=%(refname)', WAITING], { cwd: place.root })).stdout.split('\n').map((l) => l.slice(WAITING.length + 1)));
  const branches: CodeBranch[] = [];
  for (const rec of out.split('\u001e')) {
    const [full = '', head = '', date = '', subject = ''] = rec.replace(/^\n/, '').split('\u001f');
    const remote = full.startsWith('refs/remotes/origin/');
    const name = full.replace(/^refs\/(heads|remotes\/origin)\//, '');
    if (!name || (remote && (name === 'HEAD' || branches.some((b) => b.name === name)))) continue;
    const threadId = !remote && name.startsWith('lob/') && deps.store.threads.get(name.slice(4)) ? name.slice(4) : null;
    branches.push({ name, current: head === '*', remote, threadId, date, subject, waiting: !remote && waits.has(name) });
  }
  // A branch listed as the remote's before its own copy here was seen.
  const mine = new Set(branches.filter((b) => !b.remote).map((b) => b.name));
  return { branches: branches.filter((b) => !b.remote || !mine.has(b.name)) };
}

export function switchIn(deps: ChangesDeps, p: CodePlace & { name: string; make?: boolean; from?: string; leave?: boolean }): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  if (place.threadId) throw clash('This is an agent’s own copy, so it stays on its branch.');
  const name = String(p.name ?? '').trim();
  if (!validRef(name) || name === 'HEAD') throw bad('A branch name can use letters, numbers, and . _ - /');
  if (p.from !== undefined && !validRef(p.from)) throw bad('That isn’t somewhere a branch can start.');
  return alone(place, async () => {
    if (!(await git(['check-ref-format', '--branch', name], { cwd: place.root })).ok) throw bad('Git doesn’t take that as a branch name.');
    const here = (await git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], { cwd: place.root })).ok;
    if (p.make && here) throw clash(`There is already a branch called ${name}.`);
    const args = p.make ? ['switch', '-q', '-c', name, '--no-track', ...(p.from ? [p.from] : [])] : here ? ['switch', '-q', name] : ['switch', '-q', '-c', name, '--track', `origin/${name}`];
    const now = await statusOf(place);
    const back = `${WAITING}/${name}`;
    const waits = (await git(['rev-parse', '--verify', '--quiet', back], { cwd: place.root })).stdout.trim();
    if (waits && now.files.length && !p.leave) throw clash(`${name} has changes waiting there already. Leave these on ${now.branch ?? 'this branch'}, or commit them first. Nothing was changed.`);
    const left = p.leave && now.branch && now.files.length ? await setAside(place, now.branch) : null;
    const res = await git(args, { cwd: place.root });
    if (!res.ok) {
      if (left) await putBack(place, left, `${WAITING}/${now.branch}`);
      throw clash(switchFailure(res.stderr || res.stdout, name));
    }
    if (waits && !(await putBack(place, waits, back))) throw clash(`You’re on ${name}, and the changes that were waiting here don’t fit it any more. They are still kept.`);
    return statusOf(place);
  });
}

async function setAside(place: Place, branch: string): Promise<string> {
  await must([...(await gitIdentity(place.root)), 'stash', 'push', '-q', '--include-untracked', '-m', `Left on ${branch}`], place.root, 'Your changes couldn’t be left there');
  const sha = (await must(['rev-parse', 'refs/stash'], place.root, 'Your changes couldn’t be left there')).trim();
  await must(['update-ref', `${WAITING}/${branch}`, sha], place.root, 'Your changes couldn’t be left there');
  await git(['stash', 'drop', '-q', 'stash@{0}'], { cwd: place.root });
  return sha;
}
async function putBack(place: Place, sha: string, ref: string): Promise<boolean> {
  const id = await gitIdentity(place.root);
  const ok = (await git([...id, 'stash', 'apply', '-q', '--index', sha], { cwd: place.root })).ok || (await git([...id, 'stash', 'apply', '-q', sha], { cwd: place.root })).ok;
  if (ok) await git(['update-ref', '-d', ref], { cwd: place.root });
  return ok;
}

/** Which of the changed files are not the same on that branch as here. */
export async function clashesIn(deps: ChangesDeps, p: CodePlace & { name: string }): Promise<{ files: string[] }> {
  const place = placeOf(deps, p);
  if (!validRef(p.name)) throw bad('That isn’t a branch.');
  const now = await statusOf(place);
  const here = (await git(['rev-parse', '--verify', '--quiet', `refs/heads/${p.name}`], { cwd: place.root })).ok;
  const out = await must(['diff', '--name-only', '-z', 'HEAD', here ? `refs/heads/${p.name}` : `refs/remotes/origin/${p.name}`, '--'], place.root, 'That branch couldn’t be read');
  const there = new Set(out.split('\0'));
  return { files: now.files.filter((f) => there.has(f.path)).map((f) => f.path) };
}

export function branchIn(deps: ChangesDeps, p: CodePlace & { do: 'delete' | 'restore'; name: string; sha?: string; sure?: boolean }): Promise<{ done: boolean; sha: string; only: number }> {
  const place = placeOf(deps, p);
  if (!validRef(p.name) || p.name === 'HEAD') throw bad('That isn’t a branch.');
  return alone(place, async () => {
    if (p.do === 'restore') {
      if (!/^[0-9a-f]{40,64}$/.test(p.sha ?? '')) throw bad('That isn’t a commit.');
      await must(['branch', '--no-track', p.name, p.sha!], place.root, `${p.name} couldn’t be put back`);
      return { done: true, sha: p.sha!, only: 0 };
    }
    const now = await statusOf(place);
    if (p.name === now.branch) throw clash('You’re on that branch. Switch to another one first.');
    if (p.name.startsWith('lob/')) throw clash('That branch is an agent’s own copy. Archive its conversation instead.');
    const sha = (await must(['rev-parse', '--verify', `refs/heads/${p.name}`], place.root, 'That branch couldn’t be found')).trim();
    const only = Number((await git(['rev-list', '--count', sha, '--not', `--exclude=${p.name}`, '--branches', '--remotes'], { cwd: place.root })).stdout) || 0;
    const waits = (await git(['rev-parse', '--verify', '--quiet', `${WAITING}/${p.name}`], { cwd: place.root })).ok;
    if ((only || waits) && !p.sure) return { done: false, sha, only };
    await must(['branch', '-D', p.name], place.root, `${p.name} couldn’t be deleted`);
    if (waits) await git(['update-ref', '-d', `${WAITING}/${p.name}`], { cwd: place.root });
    return { done: true, sha, only };
  });
}

/** Start a history: git, and one commit with everything that is there now. */
export function trackIn(deps: ChangesDeps, p: CodePlace): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  return alone(place, async () => {
    if (!tracked(place.root)) await must(['init', '-q', '-b', 'main'], place.root, 'A history couldn’t be started');
    if (!(await git(['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: place.root })).ok) {
      await must(['add', '-A'], place.root, 'The files couldn’t be added');
      await must([...(await gitIdentity(place.root)), 'commit', '-q', '--allow-empty', '-m', 'First version'], place.root, 'The first version couldn’t be kept');
    }
    return statusOf(place);
  });
}

/** The files git names under a refusal, one to a line after a tab. */
const named = (text: string): string[] => [...text.matchAll(/^\t(.+)$/gm)].map((m) => m[1]!.trim());
const some = (files: string[]): string => (files.length === 0 ? 'A file you changed' : files.length === 1 ? files[0]! : `${files[0]} and ${files.length - 1} more`);

export function switchFailure(text: string, name: string): string {
  const files = named(text);
  if (/would be overwritten|commit your changes or stash/i.test(text)) return `${some(files)} ${files.length > 1 ? 'are' : 'is'} different on ${name}, and you have changes there. Commit them first. Nothing was changed.`;
  if (/already (checked out|used by worktree)/i.test(text)) return `${name} is open in another copy of this project, so it can’t be open here too.`;
  if (/invalid reference|did not match|not a commit|unknown revision/i.test(text)) return `There is no branch called ${name}.`;
  if (/resolve your current index|needs merge|cannot switch branch while merging/i.test(text)) return 'Finish the merge first, or stop it.';
  return `The branch didn’t change. Git said: ${trimGitError(text.trim().split('\n')[0]!.replace(/^(fatal|error):\s*/i, ''), null)}`;
}

function netFailure(res: GitResult, token: string | null, remote: string, doing: string): string {
  const text = trimGitError(res.stderr || res.stdout, token);
  if (res.timedOut) return `${remote} didn’t answer in time. Check your connection and try again.`;
  if (/could not resolve host|name or service not known|unable to access.*(resolve|connect)|network is unreachable|connection (timed out|refused)/i.test(text)) return `This computer can’t reach ${remote}. Check your connection and try again.`;
  if (/403|401|denied|could not read Username|Authentication failed|terminal prompts disabled|Host key verification/i.test(text)) return `${remote} didn’t let Lobstack in. Check that you still have access to this repository.`;
  if (/does not appear to be a git repository|repository .*not found|not found/i.test(text)) return `${remote} doesn’t have this repository any more, or you can’t see it.`;
  return `${doing} didn’t work. Git said: ${text.trim().split('\n').pop()?.replace(/^(fatal|error):\s*/i, '') ?? ''}`;
}
const SSH = { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' };

/** The login for a remote: the copy's own, or for a folder that goes to GitHub over https, the GitHub connection's. Anything else is the person's own git setup. */
const tokenOf = async (deps: ChangesDeps, repo: Repo, url: string): Promise<string | null> => (repo.kind === 'clone' || /^https:\/\/([^/@]+@)?github\.com\//i.test(url) ? deps.tokenFor(repo) : null);

async function fetchFor(deps: ChangesDeps, place: Place): Promise<string> {
  const remote = await remoteOf(place);
  if (!remote) throw clash('This project is only on this computer, so there is nowhere to check.');
  const token = await tokenOf(deps, place.repo, remote.url);
  // A copy's address has no login in it, so with one it goes along as an argument and is never written down (git.ts).
  const args = token ? ['fetch', '--prune', authedRemote(remote.url, token), '+refs/heads/*:refs/remotes/origin/*'] : ['fetch', '--prune', 'origin'];
  const res = await git(args, { cwd: place.root, timeoutMs: NET_MS, env: SSH });
  if (!res.ok) throw clash(netFailure(res, token, remote.label, 'Checking for changes'));
  checked.set(place.root, new Date().toISOString());
  return remote.label;
}

export function fetchIn(deps: ChangesDeps, p: CodePlace): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  return alone(place, async () => {
    await fetchFor(deps, place);
    return statusOf(place);
  });
}

export function pullIn(deps: ChangesDeps, p: CodePlace & { clash?: 'mine' | 'theirs' | 'both' | 'hand' }): Promise<{ status: CodeStatus; result: CodePulled }> {
  const place = placeOf(deps, p);
  return alone(place, async () => {
    const before = await statusOf(place);
    if (before.merging) throw clash('Finish the merge first, or stop it.');
    if (!before.branch) throw clash('This folder isn’t on a branch right now. Pick one first.');
    const remote = await fetchFor(deps, place);
    const now = await statusOf(place);
    if (!now.upstream) throw clash(`${before.branch} isn’t on ${remote} yet, so there is nothing to get.`);
    if (now.behind === 0) return { status: now, result: { did: 'nothing' } };
    const id = await gitIdentity(place.root);
    const lines = p.clash === 'mine' ? ['-X', 'ours'] : p.clash === 'theirs' ? ['-X', 'theirs'] : [];
    const res = await git([...id, '-c', 'merge.conflictStyle=merge', 'merge', '--no-edit', '-q', ...lines, now.upstream], { cwd: place.root, timeoutMs: NET_MS });
    if (res.ok) return { status: await statusOf(place), result: { did: 'pulled', commits: now.behind } };
    const said = `${res.stderr}\n${res.stdout}`;
    const files = (await git(['diff', '--name-only', '--diff-filter=U', '-z'], { cwd: place.root })).stdout.split('\0').filter(Boolean);
    if (files.length) {
      if (p.clash === 'hand') return { status: await statusOf(place), result: { did: 'settle', files } };
      if (p.clash === 'both' && (await keepBoth(place.root, files))) {
        const done = await git([...id, 'commit', '--no-edit', '-q'], { cwd: place.root, timeoutMs: NET_MS });
        if (done.ok) return { status: await statusOf(place), result: { did: 'pulled', commits: now.behind } };
      }
      const said = await sidesOf(place.root, files[0]!);
      const who = (await git(['log', '-1', '--format=%an', `HEAD..${now.upstream}`, '--', files[0]!], { cwd: place.root })).stdout.trim();
      await must(['merge', '--abort'], place.root, 'The merge couldn’t be taken back');
      if (p.clash === 'both') throw clash(`${files[0]} can’t have both. Keep one side, or settle it by hand. Nothing was changed.`);
      return { status: await statusOf(place), result: { did: 'clash', files, from: remote, who: who || remote, ...said } };
    }
    if (/would be overwritten|commit your changes or stash/i.test(said)) throw clash(`${some(named(said))} changed on ${remote} too, and your changes aren’t committed. Commit them, then pull. Nothing was changed.`);
    await git(['merge', '--abort'], { cwd: place.root });
    throw clash(`The new commits couldn’t be brought in, and nothing was changed. Git said: ${trimGitError(first(res), null)}`);
  });
}

const HUNK = /^<{7}[^\n]*\n([\s\S]*?)^={7}\r?\n([\s\S]*?)^>{7}[^\n]*(?:\n|$)/gm;
/** The lines the two sides have in place of each other, the first ones in the file. */
async function sidesOf(root: string, path: string): Promise<{ yours: string; theirs: string }> {
  const text = (await textOf(root, path))?.text ?? '';
  const m = new RegExp(HUNK.source, 'm').exec(text);
  const short = (t = ''): string => t.replace(/\s+$/, '').split('\n').slice(0, 5).map((l) => l.slice(0, 200)).join('\n');
  return { yours: short(m?.[1]), theirs: short(m?.[2]) };
}
/** Yours, then theirs, wherever the two are in place of each other. False when a file has no such lines: one side deleted it, or it isn't text. */
async function keepBoth(root: string, files: string[]): Promise<boolean> {
  for (const path of files) {
    const got = await textOf(root, path, EDIT_MAX);
    if (!got || !/^<{7}/m.test(got.text)) return false;
    await put(got.full, Buffer.from(got.text.replace(HUNK, (_all, a: string, b: string) => a + b), 'utf8'));
    if (!(await git(['--literal-pathspecs', 'add', '--', path], { cwd: root })).ok) return false;
  }
  return true;
}

export function stopMergeIn(deps: ChangesDeps, p: CodePlace): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  return alone(place, async () => {
    await must(['merge', '--abort'], place.root, 'The merge couldn’t be stopped');
    return statusOf(place);
  });
}

export function pushIn(deps: ChangesDeps, p: CodePlace): Promise<CodeStatus> {
  const place = placeOf(deps, p);
  return alone(place, async () => {
    const now = await statusOf(place);
    if (!now.branch || !now.head) throw clash(now.head ? 'This folder isn’t on a branch right now. Pick one first.' : 'There are no commits to send yet.');
    const remote = await remoteOf(place);
    if (!remote) throw clash('This project is only on this computer. Add a remote called origin to send it somewhere.');
    const token = await tokenOf(deps, place.repo, remote.url);
    const spec = `refs/heads/${now.branch}:refs/heads/${now.branch}`;
    // Never forced: when the other side moved, the person finds out instead of somebody's commits being replaced.
    const res = await git(token ? ['push', '--porcelain', authedRemote(remote.url, token), spec] : ['push', '--porcelain', '--set-upstream', 'origin', spec], { cwd: place.root, timeoutMs: NET_MS, env: SSH });
    if (!res.ok) {
      const text = res.stderr || res.stdout;
      throw clash(/rejected|non-fast-forward|fetch first/i.test(text + res.stdout) && !/declined|hook/i.test(text) ? `${remote.label} has commits you don’t have yet. Pull them, then push again. Nothing was overwritten.` : /declined|hook/i.test(text) ? pushFailure(text, token) : netFailure(res, token, remote.label, 'Sending your commits'));
    }
    if (token) await git(['update-ref', `refs/remotes/origin/${now.branch}`, 'HEAD'], { cwd: place.root });
    checked.set(place.root, new Date().toISOString());
    return statusOf(place);
  });
}

