/**
 * Runs that ended, kept for as long as the person chose, so a new version of
 * an agent can be tried on work it has already done (language `rehearse`).
 *
 *   <dir>/past/<Agent>/<when>.<conversation>.json
 *
 * One holds what the run started from and everything the program was told: the
 * emails it read, the rows, the answers. So it stays on this computer, is the
 * person's alone (0600), never syncs, and is deleted with the workspace. No
 * agent can read one. An agent that tries out a version is told how many runs
 * would have gone better or worse, and in what kind of way, never what was in them.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Entry, StateFile } from './language.js';
import type { RunStart } from './runFile.js';

export interface PastRun {
  source: string;
  day: string;
  time: string;
  give: Record<string, string>;
  files: readonly StateFile[];
  journal: readonly Entry[];
  /** ISO time it started. */
  at: string;
  /** How it ended. */
  end?: 'done' | 'stopped';
}

/** The newest runs of one agent that are kept, whatever the setting. */
const MOST = 200;
/** A run that read more than this isn't kept: trying versions on it would take too long. */
const MAX_BYTES = 4_000_000;
/** How many a new version is tried on. */
export const TRIED = 20;

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const FILE = /^(\d{8}T\d{9}Z)\.([A-Za-z0-9_-]{1,80})\.json$/;
const stamp = (d: Date): string => d.toISOString().replace(/[-:.]/g, '');

function folder(dir: string, name: string): string {
  if (!NAME.test(name)) throw new Error('refusing to build a path from an unexpected name');
  return join(dir, 'past', name);
}

/** Newest first. */
function filesOf(dir: string, name: string): string[] {
  const at = folder(dir, name);
  return existsSync(at) ? readdirSync(at).filter((f) => FILE.test(f)).sort().reverse() : [];
}

/** Keep a run that has ended. `days`: 0 keeps nothing, null keeps until the person clears it. */
export function keepRun(dir: string, start: RunStart, journal: readonly Entry[], threadId: string, days: number | null, end?: 'done' | 'stopped'): void {
  if (days === 0) return;
  const run: PastRun = {
    source: start.source,
    day: start.day,
    time: start.time,
    give: start.give,
    // Its own notes. What other agents wrote is theirs, and a run doesn't turn on it.
    files: start.files.filter(([p]) => p.startsWith(`.astac/notes/${start.name}/`)),
    journal,
    at: start.at,
    ...(end ? { end } : {}),
  };
  const text = JSON.stringify(run);
  if (Buffer.byteLength(text) > MAX_BYTES) return;
  const file = join(folder(dir, start.name), `${stamp(new Date(start.at))}.${threadId}.json`);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  for (const old of filesOf(dir, start.name).slice(MOST)) rmSync(join(folder(dir, start.name), old), { force: true });
}

/** The newest `most` runs of an agent, newest first. One that can't be read is passed over. */
export function pastRuns(dir: string, name: string, most = TRIED): PastRun[] {
  const out: PastRun[] = [];
  for (const f of filesOf(dir, name)) {
    if (out.length >= most) break;
    try {
      out.push(JSON.parse(readFileSync(join(folder(dir, name), f), 'utf8')) as PastRun);
    } catch {
      /* half written, or somebody else's file */
    }
  }
  return out;
}

export function countPast(dir: string): Record<string, number> {
  const at = join(dir, 'past');
  if (!existsSync(at)) return {};
  return Object.fromEntries(readdirSync(at).filter((n) => NAME.test(n)).map((n) => [n, filesOf(dir, n).length] as const).filter(([, n]) => n > 0));
}

/** One agent's kept runs in a line each, newest first. What they read isn't in it. */
export function listPast(dir: string, name: string): Array<{ at: string; threadId: string; end: 'done' | 'stopped' | null; declined: number }> {
  return filesOf(dir, name).flatMap((f) => {
    try {
      const r = JSON.parse(readFileSync(join(folder(dir, name), f), 'utf8')) as PastRun;
      return [{ at: r.at, threadId: FILE.exec(f)![2]!, end: r.end ?? null, declined: r.journal.filter((e) => 'denied' in e || ('ask' in e && !e.yes && !e.rule)).length }];
    } catch {
      return [];
    }
  });
}

/** How many are kept and the room they take: one agent's, or everyone's. */
export function sizePast(dir: string, name?: string): { kept: number; bytes: number } {
  const files = (name === undefined ? Object.keys(countPast(dir)) : [name]).flatMap((n) => filesOf(dir, n).map((f) => join(folder(dir, n), f)));
  return { kept: files.length, bytes: files.reduce((sum, f) => sum + statSync(f).size, 0) };
}

/** Delete one agent's, or everyone's. */
export function clearPast(dir: string, name?: string): void {
  rmSync(name === undefined ? join(dir, 'past') : folder(dir, name), { recursive: true, force: true });
}

/**
 * Delete what is older than the setting allows, and every run of an agent that
 * isn't here any more. Returns how many went.
 */
export function prunePast(dir: string, days: number | null, now: Date, here?: ReadonlySet<string>): number {
  let gone = 0;
  const before = days === null ? null : stamp(new Date(now.getTime() - days * 86_400_000));
  for (const name of Object.keys(countPast(dir))) {
    const all = days === 0 || (here !== undefined && !here.has(name));
    for (const f of filesOf(dir, name)) {
      if (!all && (before === null || FILE.exec(f)![1]! >= before)) continue;
      rmSync(join(folder(dir, name), f), { force: true });
      gone += 1;
    }
  }
  return gone;
}
