/**
 * A workspace's Astac agents on disk, in the layout the `astac` command uses:
 *
 *   <dir>/.astac/agents/<Name>/   v1.astc, v2.astc, current.txt, history.txt, receipts.txt
 *   <dir>/.astac/notes/…          what agents wrote down
 *   <dir>/.astac/packages/         shared parts agents can import: dates@1.1.0.astc
 *   <dir>/files/<Name>/           the files an agent works on, when it has no repository
 *   <dir>/settings.json           addresses the person gave it (who it pays, what it sends mail from)
 *
 * Programs are only ever written by `keepProgram`, after a person said yes to
 * the install card. A run saves its notes and never a program.
 */

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { AppPin } from './apps.js';
import { PACKAGES, type StateFile } from './language.js';

const PROGRAMS = '.astac/agents/';
/** Notes past this are not loaded into a run, and the run says so. */
const MAX_STATE = 20_000_000;

export interface AstacSettings {
  /** The address mail goes out from. */
  mailFrom?: string;
  /** Who it pays, by the name its program uses: a wallet address each. */
  payees?: Record<string, string>;
  /** The connected apps it uses, by the name in its program: the real action behind each one it declares. */
  apps?: Record<string, Record<string, AppPin>>;
  /** The agents it may give a job to, by the name in its program, in small letters: the one a person said yes to. */
  helpers?: Record<string, string>;
}

export function loadState(dir: string): StateFile[] {
  const out: StateFile[] = [];
  let size = 0;
  const walk = (at: string): void => {
    for (const e of readdirSync(join(dir, at), { withFileTypes: true })) {
      const path = `${at}/${e.name}`;
      if (e.isDirectory()) walk(path);
      else if (e.isFile()) {
        const text = readFileSync(join(dir, path), 'utf8');
        size += text.length;
        if (size > MAX_STATE) throw new Error('This workspace’s Astac notes are too big to load.');
        out.push([path, text]);
      }
    }
  };
  if (existsSync(join(dir, '.astac'))) walk('.astac');
  return out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The newest version of a program, or null when it isn't installed here. */
export function programOf(state: readonly StateFile[], name: string): string | null {
  const at = new Map(state);
  const version = at.get(`${PROGRAMS}${name}/current.txt`)?.trim();
  return version ? (at.get(`${PROGRAMS}${name}/v${version}.astc`) ?? null) : null;
}

/** Programs in `after` whose newest version isn't the one in `before`. */
export function newPrograms(before: readonly StateFile[], after: readonly StateFile[]): Array<{ name: string; source: string; why: string; version: number }> {
  const was = new Map(before);
  const at = new Map(after);
  const out: Array<{ name: string; source: string; why: string; version: number }> = [];
  for (const [path, text] of after) {
    const name = /^\.astac\/agents\/([^/]+)\/current\.txt$/.exec(path)?.[1];
    if (!name || was.get(path) === text) continue;
    const source = programOf(after, name);
    /* "v2\t2026-12-29\tSmith\t<why, in its author's words>" */
    const why = at.get(`${PROGRAMS}${name}/history.txt`)?.trimEnd().split('\n').at(-1)?.split('\t').slice(3).join(' ') ?? '';
    if (source !== null) out.push({ name, source, why, version: Number(text) || 0 });
  }
  return out;
}

/** Write in one move, so a crash leaves the old file or the new one, never half of one. */
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

/**
 * Save what a run wrote down. Two agents can run at once, each from its own
 * copy, so only what this run changed is written, and what it added to the end
 * of a file goes on the end of the file as it is now.
 */
export function saveNotes(dir: string, before: readonly StateFile[], after: readonly StateFile[]): void {
  const was = new Map(before);
  const kept = new Set<string>();
  for (const [path, text] of after) {
    kept.add(path);
    const old = was.get(path);
    if (path.startsWith(PROGRAMS) || path.startsWith(PACKAGES) || old === text) continue;
    const file = join(dir, path);
    const now = existsSync(file) ? readFileSync(file, 'utf8') : '';
    put(file, old !== undefined && now !== old && text.startsWith(old) ? now + text.slice(old.length) : text);
  }
  for (const [path] of before) if (!kept.has(path) && !path.startsWith(PROGRAMS) && !path.startsWith(PACKAGES)) rmSync(join(dir, path), { force: true });
}

/** Keep an installed program. Its version counts only once all of it is there, so `current.txt` goes last. */
export function keepProgram(dir: string, files: readonly StateFile[]): void {
  const mine = files.filter(([p]) => p.startsWith(PROGRAMS));
  const last = (p: string): boolean => p.endsWith('/current.txt');
  for (const [path, text] of [...mine.filter(([p]) => !last(p)), ...mine.filter(([p]) => last(p))]) {
    const file = join(dir, path);
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) put(file, text);
  }
}

/** Put packages where agents can import them. The ones that come with the app are always as it has them. */
export function stock(dir: string, packages: readonly StateFile[]): void {
  for (const [path, text] of packages) {
    const file = join(dir, path);
    if (path.startsWith(PACKAGES) && (!existsSync(file) || readFileSync(file, 'utf8') !== text)) put(file, text);
  }
}

/** What a run did, on the agent's own record: what `workshop.past` reads back. */
export function addReceipts(dir: string, name: string, day: string, time: string, receipts: ReadonlyArray<{ who: string; action: string; detail: string; status: string }>): void {
  if (!receipts.length) return;
  const file = join(dir, PROGRAMS, name, 'receipts.txt');
  // eslint-disable-next-line no-control-regex
  const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, ' ');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const kept = existsSync(file) ? readFileSync(file, 'utf8') : '';
  /* The first line with a fingerprint stands for the ones from before there were any, too. */
  let last = MARKED.exec(kept.trimEnd().split('\n').at(-1)!)?.[1] ?? (kept ? sha256(kept) : '');
  const lines = receipts.map((r) => {
    const l = [day, time, r.who, r.action, r.detail, r.status].map(line).join('\t');
    last = mark(last, l);
    return `${l}\t${last}\n`;
  });
  appendFileSync(file, lines.join(''), { mode: 0o600 });
}

/**
 * Each receipt ends in a fingerprint of itself and of the one before it, the
 * way the `astac` command writes them (its src/seal.rs), so one that is
 * changed, moved or taken out shows. `astac receipts` checks the same file.
 */
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const mark = (before: string, line: string): string => sha256(`${before}\n${line}`);
const MARKED = /\t([0-9a-f]{64})$/;
/** A receipt without its fingerprint. */
export const withoutMark = (line: string): string => line.replace(MARKED, '');

function allSettings(dir: string): Record<string, AstacSettings> {
  const file = join(dir, 'settings.json');
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, AstacSettings>) : {};
  } catch {
    return {};
  }
}

export function settingsOf(dir: string, name: string): AstacSettings {
  const all = allSettings(dir);
  return Object.hasOwn(all, name) ? all[name]! : {};
}

export function keepSettings(dir: string, name: string, settings: AstacSettings): void {
  put(join(dir, 'settings.json'), JSON.stringify({ ...allSettings(dir), [name]: settings }, null, 2));
}

export function filesDir(dir: string, name: string): string {
  return join(dir, 'files', name);
}

/**
 * A path a program named, inside `root`, or a refusal. The language refuses
 * `..` and absolute paths itself; this is the second check, and the only one
 * that can see a link pointing out of the folder.
 */
export function inside(root: string, path: string): string {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const real = realpathSync(root);
  const full = resolve(real, path);
  const out = (p: string): boolean => {
    const r = relative(real, p);
    return r === '..' || r.startsWith(`..${sep}`) || resolve(real, r) !== p;
  };
  if (path.includes('\0') || out(full)) throw new Error(`"${path}" is outside this agent’s folder.`);
  // The nearest part that exists decides where the rest would really land. lstat, so a dangling link counts as there.
  let at = full;
  const there = (p: string): boolean => {
    try {
      lstatSync(p);
      return true;
    } catch {
      return false;
    }
  };
  while (at !== real && !there(at)) at = dirname(at);
  let landed: string;
  try {
    landed = realpathSync(at);
  } catch {
    throw new Error(`"${path}" is a link to nowhere.`);
  }
  if (out(landed)) throw new Error(`"${path}" is a link out of this agent’s folder.`);
  if (relative(real, full).split(sep).some((p) => /^\.(astac|git)$/i.test(p.replace(/[. ]+$/, '')))) throw new Error(`"${path}" isn’t a file agents can touch.`);
  return full;
}
