/**
 * Lobstack Code: a coding agent beside the editor.
 *
 * It never works in the person's folder. It has its own copy (git.ts), which
 * is brought up to the project as it is now, saved work that isn't committed
 * included, each time it is asked something. What it changes there is shown
 * one file at a time, and only a yes writes that file into the project.
 *
 * WHAT A YES IS FOR. A tree in git, kept per conversation, says what the
 * project was when the agent got it (`base`). A change is a file in the copy
 * that isn't the base's. A yes names the exact before and after it was given
 * for: when the agent changed the file again, or the person did, nothing is
 * written and they are told.
 */

import { copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ErrorCodes, ProtocolError, type CodePlace, type CodeProposal, type CodeSessionRow } from '@harness/core';
import type { ChangesDeps } from './changes.js';
import { alone, insideOf, placeOf, plainly, put, tracked } from './codeService.js';
import { git, trimGitError } from './git.js';

const clash = (m: string): ProtocolError => new ProtocolError(ErrorCodes.CONFLICT, m);
const NONE = '0'.repeat(40);
/** Git's name for a file that isn't there, as long as its other names are. */
const none = (sha: string): boolean => /^0+$/.test(sha);
const MAX_FILES = 200;
const MAX_TEXT = 400_000;

type AgentPlace = CodePlace & { threadId: string };

async function must(args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const res = await git(args, { cwd, timeoutMs: 120_000, ...(env ? { env } : {}) });
  if (!res.ok) throw clash(`The agent’s copy of this project couldn’t be read. Git said: ${trimGitError((res.stderr || res.stdout).trim().split('\n')[0] ?? '', null)}`);
  return res.stdout;
}

/** Git with an index of its own, so neither the person's nor the agent's staged files are touched. */
async function aside<T>(cwd: string, work: (run: (args: string[]) => Promise<string>, index: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'lob-code-'));
  const index = join(dir, 'index');
  try {
    return await work((args) => must(args, cwd, { GIT_INDEX_FILE: index }), index);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Every file git would keep, as it is on disk now. */
const snapshot = (root: string): Promise<string> =>
  aside(root, async (run, index) => {
    // Starting from the real one saves reading every file again.
    const own = (await must(['rev-parse', '--git-path', 'index'], root)).trim();
    const from = join(own.startsWith('/') || /^[a-z]:/i.test(own) ? '' : root, own);
    try {
      await copyFile(from, index);
      // Git reads a file again when it changed in the same second its index was written, and knows that
      // second by the index's own date. A copy dated now would hide a change made right after a commit.
      const at = Math.floor((await stat(from)).mtimeMs / 1000);
      await utimes(index, at, at);
    } catch {
      await rm(index, { force: true });
    }
    await run(['add', '-A']);
    return (await run(['write-tree'])).trim();
  });

interface Moved {
  path: string;
  before: string;
  after: string;
}
async function between(root: string, a: string, b: string): Promise<Moved[]> {
  if (a === b) return [];
  const parts = (await must(['diff-tree', '-r', '-z', '--no-renames', a, b], root)).split('\0');
  const out: Moved[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, , before = NONE, after = NONE] = parts[i]!.split(' ');
    // The same words with another mode isn't something to say yes to.
    if (before !== after) out.push({ path: parts[i + 1]!, before, after });
  }
  return out;
}

const baseRef = (threadId: string): string => `refs/lobstack/base/${threadId}`;
async function baseOf(root: string, threadId: string): Promise<string | null> {
  const r = await git(['rev-parse', '--verify', '--quiet', baseRef(threadId)], { cwd: root });
  return r.ok ? r.stdout.trim() : null;
}
/** The base, with some files as they are in `from` instead. */
async function setBase(root: string, threadId: string, tree: string, over: Moved[], pick: (m: Moved) => string): Promise<void> {
  const next = over.length
    ? await aside(root, async (run) => {
        await run(['read-tree', tree]);
        for (const m of over) {
          const sha = pick(m);
          // The mode is worked out by git when it is written to disk again; an ordinary file is right for text.
          await run(none(sha) ? ['update-index', '--force-remove', '--', m.path] : ['update-index', '--add', '--cacheinfo', `100644,${sha},${m.path}`]);
        }
        return (await run(['write-tree'])).trim();
      })
    : tree;
  await must(['update-ref', baseRef(threadId), next], root);
}

/** Make files in a copy what they are in a tree. */
async function bring(root: string, tree: string, files: Moved[]): Promise<void> {
  for (const f of files.filter((m) => none(m.after))) await rm(insideOf(root, f.path).full, { force: true });
  const have = files.filter((m) => !none(m.after)).map((m) => m.path);
  if (!have.length) return;
  await aside(root, async (run) => {
    await run(['read-tree', tree]);
    for (let i = 0; i < have.length; i += 200) await run(['checkout-index', '-f', '--', ...have.slice(i, i + 200)]);
  });
}

function copyOf(deps: ChangesDeps, p: AgentPlace): { root: string; mine: string } {
  const { root } = placeOf(deps, { repoId: p.repoId, threadId: p.threadId });
  return { root, mine: placeOf(deps, { repoId: p.repoId }).root };
}

export async function handOver(deps: ChangesDeps, p: AgentPlace): Promise<{ ok: true }> {
  const place = placeOf(deps, { repoId: p.repoId });
  if (typeof p.threadId !== 'string' || !deps.store.threads.get(p.threadId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That conversation is not there any more.');
  if (!tracked(place.root)) throw clash('Start tracking changes in this project first. An agent works in a copy of its history.');
  if (place.repo.state !== 'ready') {
    const now = await deps.repos.clone(place.repo.id);
    if (now.state !== 'ready') throw clash(now.error ?? 'This project isn’t ready yet.');
  }
  return alone(place, async () => {
    const wt = await deps.repos.ensureWorktree(p.repoId, p.threadId);
    const [mine, its] = [await snapshot(place.root), await snapshot(wt.path)];
    const base = await baseOf(place.root, p.threadId);
    /* Still waiting for a yes: left as the agent made it, unless the person has changed that file since. */
    const waiting = base ? await between(place.root, base, its) : [];
    const moved = new Set((base ? await between(place.root, base, mine) : []).map((m) => m.path));
    const kept = waiting.filter((m) => !moved.has(m.path));
    const keep = new Set(kept.map((m) => m.path));
    await bring(wt.path, mine, (await between(place.root, its, mine)).filter((m) => !keep.has(m.path)));
    await setBase(place.root, p.threadId, mine, kept, (m) => m.before);
    await tally(deps, p, 0, 0);
    return { ok: true };
  });
}

export async function proposalsIn(deps: ChangesDeps, p: AgentPlace): Promise<{ proposals: CodeProposal[] }> {
  const { root, mine } = copyOf(deps, p);
  const base = await baseOf(mine, p.threadId);
  if (!base) return { proposals: [] };
  const text = async (sha: string): Promise<string | null | undefined> => {
    if (none(sha)) return null;
    if (Number(await must(['cat-file', '-s', sha], mine)) > MAX_TEXT) return undefined;
    const out = await must(['cat-file', 'blob', sha], mine);
    return out.slice(0, 8_000).includes('\0') ? undefined : out;
  };
  const proposals: CodeProposal[] = [];
  for (const m of (await between(mine, base, await snapshot(root))).slice(0, MAX_FILES)) {
    const [before, after] = [await text(m.before), await text(m.after)];
    proposals.push({ path: m.path, id: `${m.before}:${m.after}`, before: before ?? null, after: after ?? null, binary: before === undefined || after === undefined });
  }
  return { proposals };
}

export async function settleIn(deps: ChangesDeps, p: AgentPlace & { path: string; id: string; yes: boolean }): Promise<{ ok: true } | { ok: false; why: 'moved' | 'changed' }> {
  const place = placeOf(deps, { repoId: p.repoId });
  const { root, mine } = copyOf(deps, p);
  return alone(place, async () => {
    const base = await baseOf(mine, p.threadId);
    const m = base ? (await between(mine, base, await snapshot(root))).find((x) => x.path === p.path) : undefined;
    if (!base || !m || `${m.before}:${m.after}` !== p.id) return { ok: false, why: 'changed' };
    if (!p.yes) {
      await bring(root, base, [{ path: m.path, before: m.after, after: m.before }]);
      return { ok: true };
    }
    const to = insideOf(mine, m.path).full;
    const now = existsSync(to) ? (await must(['hash-object', `--path=${m.path}`, '--', to], mine)).trim() : NONE;
    if (now !== m.before && !(none(now) && none(m.before))) return { ok: false, why: 'moved' };
    try {
      if (none(m.after)) await rm(to);
      else {
        const from = insideOf(root, m.path).full;
        await mkdir(dirname(to), { recursive: true });
        await put(to, await readFile(from));
        // A script it made can be run.
        if (none(now) && (await stat(from)).mode & 0o100) await copyFile(from, to);
      }
    } catch (err) {
      plainly(err);
    }
    await setBase(mine, p.threadId, base, [m], (x) => x.after);
    const count = (await git(['diff', '--numstat', ...(none(m.before) || none(m.after) ? [base, await snapshot(mine)] : [m.before, m.after]), ...(none(m.before) || none(m.after) ? ['--', m.path] : [])], { cwd: mine })).stdout.split('\t');
    await tally(deps, p, Number(count[0]) || 0, Number(count[1]) || 0);
    return { ok: true };
  });
}

/* ---------------- the conversations about a project ---------------- */

type Tally = Record<string, { added: number; removed: number }>;
const tallyFile = (deps: ChangesDeps, repoId: string): string => join(deps.repos.dirFor(repoId), 'code-sessions.json');
async function tallies(deps: ChangesDeps, repoId: string): Promise<Tally> {
  try {
    return JSON.parse(await readFile(tallyFile(deps, repoId), 'utf8')) as Tally;
  } catch {
    return {};
  }
}
async function tally(deps: ChangesDeps, p: AgentPlace, added: number, removed: number): Promise<void> {
  const all = await tallies(deps, p.repoId);
  const was = all[p.threadId] ?? { added: 0, removed: 0 };
  all[p.threadId] = { added: was.added + added, removed: was.removed + removed };
  await mkdir(deps.repos.dirFor(p.repoId), { recursive: true });
  await writeFile(tallyFile(deps, p.repoId), JSON.stringify(all));
}

export async function sessionsIn(deps: ChangesDeps, p: CodePlace): Promise<{ sessions: CodeSessionRow[] }> {
  const { repo } = placeOf(deps, { repoId: p.repoId });
  const all = await tallies(deps, repo.id);
  const sessions = Object.entries(all).flatMap(([threadId, n]): CodeSessionRow[] => {
    const t = deps.store.threads.get(threadId);
    return t && t.status !== 'archived' ? [{ threadId, botId: t.botId, title: t.title, at: t.lastActiveAt, ...n }] : [];
  });
  return { sessions: sessions.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50) };
}
