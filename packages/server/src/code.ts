import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  CODE_FILE_CAP,
  type ChangedFileStatus,
  type CodeChange,
  type GrepHit,
  type Id,
  type Repo,
  type RepoBranch,
  type RepoBranches,
  type RepoFile,
  type RepoGrep,
  type RepoTree,
} from '@harness/core';
import { ChangesError, DIFF_CAP_BYTES, parseNameStatus, type ChangesDeps } from './changes.js';
import { insideWorktree, repoRelative } from './fileTools.js';
import { git } from './git.js';

/*
 * A REPOSITORY, READ: the canvas's Code tab.
 *
 * Branches, the file tree, one file, a search. Nothing here writes, and every
 * call is git with an argument array or a read of a file proven to be inside
 * the worktree -- never a shell.
 *
 * TWO SOURCES. A conversation's own branch is read from its worktree ON DISK,
 * because that is where a bot's work is before anyone commits it: a scaffold
 * the bot wrote a minute ago is untracked and invisible to every git object.
 * Any other branch is read from git's object store (`ls-tree`, `cat-file`),
 * which has no files on disk to escape from.
 *
 * THE PATH IS A STRANGER'S. A remote caller on a shared workspace can read
 * here, as they can read `repo.changes`, so a path is checked before it is
 * used: relative, no `..`, nothing under `.git` (`repoRelative`, the same rule
 * the file tools use), and then realpathed on both sides and compared, so a
 * symlink inside the worktree that points at ~/.ssh is refused (lesson 22). A
 * refusal never says where a path led (lesson 23).
 *
 * A REF IS AN ARGUMENT. It goes to git as one argv entry, and one starting
 * with `-` would be read as an option, so a ref is held to the characters a
 * branch name uses before git sees it.
 */

/** More files than this and the tree says it was cut. A tree of 20,000 is already a search problem. */
export const TREE_CAP = 20_000;
export const GREP_CAP = 200;
const GREP_TEXT_CAP = 400;
const BRANCH_CAP = 300;
const QUERY_CAP = 200;
/** `run()` stops collecting stdout at a million characters; at that size the last entry may be cut. */
const STDOUT_CAP = 1_000_000;

const NOT_HERE = 'There is no such file on this branch.';
const OUTSIDE = 'That path is not a file in this repository.';

interface Source {
  repo: Repo;
  /** Where git runs: the thread's worktree, or the repository it hangs off. */
  cwd: string;
  /** The thread branch, or the ref asked for. */
  ref: string;
  /** Read from disk: the thread's worktree. */
  working: boolean;
  /** What a change is measured against: `main` for a folder, `origin/main` for a clone. */
  base: string;
}

/** A branch name, a remote branch, or a sha -- and nothing git would read as an option. */
export function validRef(ref: string): boolean {
  return (
    ref.length > 0 &&
    ref.length < 256 &&
    !ref.startsWith('-') &&
    !ref.includes('..') &&
    !ref.endsWith('.lock') &&
    /^[A-Za-z0-9._/+-]+$/.test(ref)
  );
}

function repoFor(deps: ChangesDeps, repoId: Id): Repo {
  const repo = typeof repoId === 'string' ? deps.store.repos.get(repoId) : undefined;
  if (!repo) throw new ChangesError('That repository has been removed.');
  if (!deps.repos.isCloned(repo.id)) {
    throw new ChangesError(
      repo.kind === 'local' ? `${repo.name} is not a git repository right now.` : `${repo.name} has not finished cloning.`,
    );
  }
  return repo;
}

function baseOf(repo: Repo): string {
  return repo.kind === 'local' ? repo.defaultBranch : `origin/${repo.defaultBranch}`;
}

/** The thread's worktree in this repository, or null when it never worked here. */
function worktreeOf(deps: ChangesDeps, repo: Repo, threadId: Id): string | null {
  // The thread id becomes a path segment, so it must be a thread that exists
  // before it is joined to anything.
  if (typeof threadId !== 'string' || !deps.store.threads.get(threadId)) {
    throw new ChangesError('That conversation no longer exists.');
  }
  const path = deps.repos.worktreePath(repo.id, threadId);
  return existsSync(path) ? path : null;
}

async function source(deps: ChangesDeps, p: { repoId: Id; ref?: string; threadId?: Id }): Promise<Source> {
  const repo = repoFor(deps, p.repoId);
  const base = baseOf(repo);
  if (p.threadId) {
    const path = worktreeOf(deps, repo, p.threadId);
    if (!path) throw new ChangesError(`This conversation has not worked in ${repo.name} yet.`);
    return { repo, cwd: path, ref: `lob/${p.threadId}`, working: true, base };
  }
  const ref = p.ref === undefined || p.ref === null || p.ref === '' ? base : String(p.ref);
  if (!validRef(ref)) throw new ChangesError(`There is no branch called ${ref.slice(0, 80)} in ${repo.name}.`);
  const cwd = deps.repos.gitDirFor(repo.id);
  const found = await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd });
  if (!found.ok) throw new ChangesError(`There is no branch called ${ref} in ${repo.name}.`);
  return { repo, cwd, ref, working: false, base };
}

async function must(args: string[], cwd: string, what: string): Promise<string> {
  const res = await git(args, { cwd });
  if (!res.ok) throw new ChangesError(`${what}: ${(res.stderr || res.stdout).trim().split('\n')[0] ?? ''}`);
  return res.stdout;
}

/** NUL-separated output, with an entry the output cap may have cut dropped. */
function nulList(out: string): { items: string[]; cut: boolean } {
  const cut = out.length >= STDOUT_CAP;
  const items = out.split('\0').filter(Boolean);
  if (cut) items.pop();
  return { items, cut };
}

/** The commit a branch left the base at, or null for histories that never met. */
async function mergeBase(src: Source): Promise<string | null> {
  const res = await git(['merge-base', src.base, src.working ? 'HEAD' : src.ref], { cwd: src.cwd });
  return res.ok ? res.stdout.trim() || null : null;
}

/** What differs from the base on this source, the way the Changes panel marks it. */
async function changedOn(src: Source, mb: string | null): Promise<CodeChange[]> {
  if (!mb) return [];
  if (src.working) {
    const [named, untracked] = await Promise.all([
      must(['diff', '--name-status', '-z', '--no-renames', mb], src.cwd, 'Could not list changes'),
      must(['ls-files', '--others', '--exclude-standard', '-z'], src.cwd, 'Could not list new files'),
    ]);
    const out: CodeChange[] = parseNameStatus(named);
    const seen = new Set(out.map((c) => c.path));
    for (const path of nulList(untracked).items) if (!seen.has(path)) out.push({ path, status: 'added' });
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }
  const named = await must(['diff', '--name-status', '-z', '--no-renames', mb, src.ref], src.cwd, 'Could not list changes');
  return parseNameStatus(named).sort((a, b) => a.path.localeCompare(b.path));
}

/* ------------------------------------------------------------------ */
/* Branches                                                            */
/* ------------------------------------------------------------------ */

export async function readBranches(deps: ChangesDeps, p: { repoId: Id; threadId?: Id }): Promise<RepoBranches> {
  const repo = repoFor(deps, p.repoId);
  const cwd = deps.repos.gitDirFor(repo.id);
  const threadPath = p.threadId ? worktreeOf(deps, repo, p.threadId) : null;
  // A clone's own `main` lags whatever was last fetched; its remote branches
  // are what the repository actually has. A folder's remotes are the
  // person's business and stay out of the list.
  const spaces = repo.kind === 'clone' ? ['refs/heads', 'refs/remotes/origin'] : ['refs/heads'];
  const [refs, head] = await Promise.all([
    must(
      ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%1f%(objectname)%1f%(committerdate:iso-strict)%1f%(subject)%1e', ...spaces],
      cwd,
      'Could not list branches',
    ),
    git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd }),
  ]);
  const branches: RepoBranch[] = [];
  for (const rec of refs.split('\u001e')) {
    const [full = '', sha = '', date = '', subject = ''] = rec.replace(/^\n/, '').split('\u001f');
    if (!full || full === 'refs/remotes/origin/HEAD') continue;
    const remote = full.startsWith('refs/remotes/');
    const name = remote ? full.slice('refs/remotes/'.length) : full.slice('refs/heads/'.length);
    branches.push({ name, thread: !remote && name.startsWith('lob/'), remote, sha, date, subject });
    if (branches.length >= BRANCH_CAP) break;
  }
  return {
    repoId: repo.id,
    repoName: repo.name,
    kind: repo.kind,
    defaultRef: baseOf(repo),
    defaultBranch: repo.defaultBranch,
    checkedOut: head.ok ? head.stdout.trim() || null : null,
    threadBranch: threadPath && p.threadId ? `lob/${p.threadId}` : null,
    branches,
  };
}

/* ------------------------------------------------------------------ */
/* The tree                                                            */
/* ------------------------------------------------------------------ */

export async function readTree(deps: ChangesDeps, p: { repoId: Id; ref?: string; threadId?: Id }): Promise<RepoTree> {
  const src = await source(deps, p);
  let listed: { items: string[]; cut: boolean };
  if (src.working) {
    // Tracked and untracked, minus what is tracked but gone from disk: a
    // deleted file has no content to open, and is shown from `changed`.
    const [all, gone] = await Promise.all([
      must(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], src.cwd, 'Could not list the files'),
      must(['ls-files', '-z', '--deleted'], src.cwd, 'Could not list the files'),
    ]);
    const deleted = new Set(nulList(gone).items);
    const raw = nulList(all);
    listed = { items: [...new Set(raw.items)].filter((f) => !deleted.has(f)), cut: raw.cut };
  } else {
    listed = nulList(await must(['ls-tree', '-r', '-z', '--name-only', src.ref], src.cwd, 'Could not list the files'));
  }
  const files = listed.items.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const truncated = listed.cut || files.length > TREE_CAP;
  const changed = await changedOn(src, await mergeBase(src));
  return { ref: src.ref, working: src.working, files: files.slice(0, TREE_CAP), changed, truncated };
}

/* ------------------------------------------------------------------ */
/* One file                                                            */
/* ------------------------------------------------------------------ */

/** The file on disk, proven to be inside the worktree. Null when it is not there. */
function onDisk(root: string, segments: string[]): string | null {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    throw new ChangesError('This conversation’s working copy is gone.');
  }
  const abs = join(realRoot, ...segments);
  if (!lstatSync(abs, { throwIfNoEntry: false })) return null;
  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    // A link that leads nowhere: it exists, and cannot be checked.
    throw new ChangesError(OUTSIDE);
  }
  if (!insideWorktree(realRoot, real)) throw new ChangesError(OUTSIDE);
  return real;
}

function capDiff(text: string): string {
  return Buffer.byteLength(text, 'utf8') > DIFF_CAP_BYTES
    ? Buffer.from(text, 'utf8').subarray(0, DIFF_CAP_BYTES).toString('utf8')
    : text;
}

async function diffOf(src: Source, mb: string, rel: string, status: ChangedFileStatus): Promise<string | null> {
  const args = src.working ? ['diff', '--no-color', '--no-renames', mb] : ['diff', '--no-color', '--no-renames', mb, src.ref];
  // Literal pathspecs: a file called `:(exclude)x` is a file, not magic.
  const res = await git(['--literal-pathspecs', ...args, '--', rel], { cwd: src.cwd });
  let out = res.stdout;
  if (!out && src.working && status === 'added') {
    // Untracked: git diff does not see it, so it is diffed against nothing.
    out = (await git(['diff', '--no-color', '--no-index', '--', '/dev/null', rel], { cwd: src.cwd })).stdout;
  }
  if (!out || /^Binary files/m.test(out)) return null;
  return capDiff(out);
}

export async function readFile(
  deps: ChangesDeps,
  p: { repoId: Id; path: string; ref?: string; threadId?: Id },
): Promise<RepoFile> {
  const where = repoRelative(p.path);
  if ('error' in where) throw new ChangesError(OUTSIDE);
  const { rel, segments } = where;
  const src = await source(deps, p);
  const mb = await mergeBase(src);
  const status = (await changedOn(src, mb)).find((c) => c.path === rel)?.status ?? null;

  let size = 0;
  let text: string | null = null;
  let binary = false;
  let tooLarge = false;
  let deleted = false;

  if (src.working) {
    const real = onDisk(src.cwd, segments);
    if (!real) {
      if (status !== 'deleted') throw new ChangesError(NOT_HERE);
      deleted = true;
    } else {
      const st = statSync(real);
      if (!st.isFile()) throw new ChangesError('That is a folder, not a file.');
      size = st.size;
      // From the stat, before reading: a 2GB log is refused, not read and then refused.
      if (size > CODE_FILE_CAP) tooLarge = true;
      else {
        const buf = readFileSync(real);
        binary = buf.subarray(0, 8000).includes(0);
        text = binary ? null : buf.toString('utf8');
      }
    }
  } else {
    const spec = `${src.ref}:${rel}`;
    const type = await git(['cat-file', '-t', spec], { cwd: src.cwd });
    if (!type.ok) {
      if (status !== 'deleted') throw new ChangesError(NOT_HERE);
      deleted = true;
    } else {
      if (type.stdout.trim() !== 'blob') throw new ChangesError('That is a folder, not a file.');
      size = Number((await must(['cat-file', '-s', spec], src.cwd, 'Could not read the file')).trim()) || 0;
      if (size > CODE_FILE_CAP) tooLarge = true;
      else {
        const body = await must(['cat-file', 'blob', spec], src.cwd, 'Could not read the file');
        binary = body.slice(0, 8000).includes('\0');
        text = binary ? null : body;
      }
    }
  }

  const diff = status && mb && !binary && !tooLarge ? await diffOf(src, mb, rel, status) : null;
  return { path: rel, ref: src.ref, size, text, binary, tooLarge, deleted, status, diff };
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

export async function grepRepo(
  deps: ChangesDeps,
  p: { repoId: Id; query: string; ref?: string; threadId?: Id },
): Promise<RepoGrep> {
  const query = typeof p.query === 'string' ? p.query : '';
  if (!query.trim()) throw new ChangesError('Type something to search for.');
  if (query.length > QUERY_CAP) throw new ChangesError(`A search is at most ${QUERY_CAP} characters.`);
  if (/[\0\r\n]/.test(query)) throw new ChangesError('A search is one line.');
  const src = await source(deps, p);

  // `-e` so a query that starts with "-" is a query; fixed strings, so it is
  // never a regular expression somebody has to escape; text files only.
  const args = ['grep', '-n', '-I', '-i', '-z', '--fixed-strings', '--no-color'];
  if (src.working) args.push('--untracked', '-e', query);
  else args.push('-e', query, src.ref);
  const res = await git(args, { cwd: src.cwd });
  // 1 is "nothing matched", not a failure.
  if (!res.ok && !(res.code === 1 && !res.stderr.trim())) {
    throw new ChangesError(`The search failed: ${res.stderr.trim().split('\n')[0] ?? ''}`);
  }

  const prefix = src.working ? '' : `${src.ref}:`;
  const hits: GrepHit[] = [];
  let truncated = res.stdout.length >= STDOUT_CAP;
  for (const line of res.stdout.split('\n')) {
    if (!line) continue;
    const a = line.indexOf('\0');
    const b = a < 0 ? -1 : line.indexOf('\0', a + 1);
    if (a < 0 || b < 0) continue;
    let path = line.slice(0, a);
    if (prefix && path.startsWith(prefix)) path = path.slice(prefix.length);
    const n = Number(line.slice(a + 1, b));
    if (!Number.isFinite(n)) continue;
    if (hits.length >= GREP_CAP) {
      truncated = true;
      break;
    }
    hits.push({ path, line: n, text: line.slice(b + 1, b + 1 + GREP_TEXT_CAP) });
  }
  return { query, ref: src.ref, hits, truncated };
}
