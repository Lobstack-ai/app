import { existsSync } from 'node:fs';
import {
  compareUrl,
  parseRemote,
  type BranchCommit,
  type ChangedFile,
  type Id,
  type PullRequestResult,
  type RemoteInfo,
  type Repo,
  type ThreadChanges,
} from '@harness/core';
import type { Store } from '@harness/store';
import { authedRemote, git, trimGitError, type RepoManager } from './git.js';

/*
 * A THREAD'S BRANCH, READ BACK AND SENT ON.
 *
 * Every thread that works in a repository has its own branch, `lob/<thread>`,
 * in its own worktree (git.ts). Until this file, the only way to see what a
 * bot did there was a terminal. Now: the files, the commits, the diff, and
 * three things a person can do with them -- commit, push, open a pull request.
 *
 * These run because a PERSON pressed a button, so they do not go through the
 * approval queue: approvals exist to stop a bot acting on its own, and here
 * nobody but the person is acting.
 *
 * THE TOKEN IS NEVER WRITTEN DOWN. A clone's `origin` has no credential in it
 * -- `clone()` strips it so the shell tool cannot read it out of
 * `.git/config`. So a push goes to the authenticated URL as an ARGUMENT, never
 * via `remote set-url`, and every error is passed through `trimGitError`
 * because git echoes the URL it failed on.
 */

/** The diff is shown, not stored: past this it is cut, and the file list says what was left out. */
export const DIFF_CAP_BYTES = 256 * 1024;
const MAX_UNTRACKED_DIFFS = 200;
const FALLBACK_NAME = 'Lobstack';
const FALLBACK_EMAIL = 'app@users.noreply.lobstack.ai';

export class ChangesError extends Error {}

export interface ChangesDeps {
  store: Store;
  repos: RepoManager;
  /** A token that can push to this repository: its own credential, else the GitHub connector's. */
  tokenFor: (repo: Repo) => string | null;
  /** Injected so tests never reach GitHub. */
  fetch?: typeof fetch;
}

interface Where {
  repo: Repo;
  path: string;
  branch: string;
  base: string;
}

/**
 * Which repository a thread worked in.
 *
 * Asked for explicitly, or else the thread's own bot's repository, or else any
 * repository that has a worktree for this thread -- in a channel, the bot that
 * did the coding need not be the one the thread was opened for.
 */
export function locate(deps: ChangesDeps, threadId: Id, repoId?: Id): Where | null {
  const thread = deps.store.threads.get(threadId);
  if (!thread) throw new ChangesError('That conversation no longer exists.');
  const candidates: Repo[] = [];
  if (repoId) {
    const r = deps.store.repos.get(repoId);
    if (!r) throw new ChangesError('That repository has been removed.');
    candidates.push(r);
  } else {
    const bot = deps.store.bots.get(thread.botId);
    const own = bot?.repoId ? deps.store.repos.get(bot.repoId) : undefined;
    if (own) candidates.push(own);
    for (const r of deps.store.repos.list()) if (r.id !== own?.id) candidates.push(r);
  }
  for (const repo of candidates) {
    const path = deps.repos.worktreePath(repo.id, threadId);
    if (!existsSync(path)) continue;
    return {
      repo,
      path,
      branch: `lob/${threadId}`,
      base: repo.kind === 'local' ? repo.defaultBranch : `origin/${repo.defaultBranch}`,
    };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Parsing git's output                                                */
/* ------------------------------------------------------------------ */

/** `git diff --numstat -z --no-renames`: `adds\tdels\tpath\0`, `-\t-\t` for binary. */
export function parseNumstat(out: string): Map<string, { additions: number | null; deletions: number | null }> {
  const map = new Map<string, { additions: number | null; deletions: number | null }>();
  for (const rec of out.split('\0')) {
    if (!rec) continue;
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(rec.replace(/^\n/, ''));
    if (!m) continue;
    map.set(m[3]!, {
      additions: m[1] === '-' ? null : Number(m[1]),
      deletions: m[2] === '-' ? null : Number(m[2]),
    });
  }
  return map;
}

/** `git diff --name-status -z --no-renames`: `M\0path\0A\0path\0…`. */
export function parseNameStatus(out: string): Array<{ path: string; status: ChangedFile['status'] }> {
  const parts = out.split('\0');
  const files: Array<{ path: string; status: ChangedFile['status'] }> = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const code = parts[i]!.replace(/^\n/, '').charAt(0);
    const path = parts[i + 1]!;
    if (!code || !path) continue;
    files.push({ path, status: code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified' });
  }
  return files;
}

export function parseLog(out: string): BranchCommit[] {
  return out
    .split('\u001e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha = '', subject = '', author = '', date = ''] = r.split('\u001f');
      return { sha, subject, author, date };
    });
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

async function must(args: string[], cwd: string, what: string, token: string | null = null): Promise<string> {
  const res = await git(args, { cwd });
  if (!res.ok) throw new ChangesError(`${what}: ${trimGitError(res.stderr || res.stdout, token)}`);
  return res.stdout;
}

/** The remote a branch would be pushed to, for a folder: its own `origin`, if it has one. */
async function remoteOf(where: Where): Promise<{ url: string; info: RemoteInfo } | null> {
  if (where.repo.kind === 'clone') return { url: where.repo.remoteUrl, info: parseRemote(where.repo.remoteUrl) };
  const res = await git(['remote', 'get-url', 'origin'], { cwd: where.path });
  const url = res.stdout.trim();
  return res.ok && url ? { url, info: parseRemote(url) } : null;
}

export async function readChanges(deps: ChangesDeps, threadId: Id, repoId?: Id): Promise<ThreadChanges | null> {
  const where = locate(deps, threadId, repoId);
  if (!where) return null;
  const { path, base, branch, repo } = where;

  // Everything the branch has that the base does not, committed or not: the
  // diff is from the merge base to the working tree.
  const mergeBase = (await must(['merge-base', base, 'HEAD'], path, 'Could not compare with ' + base)).trim();

  const [numstat, nameStatus, untrackedOut, statusOut, logOut] = await Promise.all([
    must(['diff', '--numstat', '-z', '--no-renames', mergeBase], path, 'Could not list changes'),
    must(['diff', '--name-status', '-z', '--no-renames', mergeBase], path, 'Could not list changes'),
    must(['ls-files', '--others', '--exclude-standard', '-z'], path, 'Could not list new files'),
    must(['status', '--porcelain', '-z'], path, 'Could not read the working tree'),
    must(['log', '--format=%H%x1f%s%x1f%an%x1f%aI%x1e', '-n', '50', `${base}..HEAD`], path, 'Could not read commits'),
  ]);

  const counts = parseNumstat(numstat);
  const files: ChangedFile[] = parseNameStatus(nameStatus).map((f) => ({
    ...f,
    additions: counts.get(f.path)?.additions ?? 0,
    deletions: counts.get(f.path)?.deletions ?? 0,
  }));

  /*
   * New files nobody has added are invisible to `git diff`. They are exactly
   * what a bot writes most -- a new test, a new module -- so each is diffed
   * against nothing and appended.
   */
  const untracked = untrackedOut.split('\0').filter(Boolean);
  let diff = await git(['diff', '--no-color', '--no-renames', mergeBase], { cwd: path }).then((r) => r.stdout);
  for (const [i, file] of untracked.entries()) {
    let lines: number | null = 0;
    if (i < MAX_UNTRACKED_DIFFS && diff.length < DIFF_CAP_BYTES) {
      // Exit status 1 means "they differ", which for /dev/null is always.
      const r = await git(['diff', '--no-color', '--no-index', '--', '/dev/null', file], { cwd: path });
      diff += r.stdout;
      lines = /^Binary files/m.test(r.stdout) ? null : (r.stdout.match(/^\+(?!\+\+)/gm)?.length ?? 0);
    }
    files.push({ path: file, status: 'added', additions: lines, deletions: lines === null ? null : 0 });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));

  const truncated = Buffer.byteLength(diff, 'utf8') > DIFF_CAP_BYTES;
  if (truncated) diff = Buffer.from(diff, 'utf8').subarray(0, DIFF_CAP_BYTES).toString('utf8');

  const head = (await must(['rev-parse', 'HEAD'], path, 'Could not read the branch')).trim();
  // A clone's push goes to a URL, which moves no tracking ref, so `push`
  // below records it by hand in the same place a named remote would.
  const pushedRef = await git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], { cwd: path });
  const pushedSha = pushedRef.ok ? pushedRef.stdout.trim() : '';
  const remote = await remoteOf(where);

  return {
    repoId: repo.id,
    repoName: repo.name,
    kind: repo.kind,
    branch,
    base,
    baseBranch: repo.defaultBranch,
    files,
    additions: files.reduce((n, f) => n + (f.additions ?? 0), 0),
    deletions: files.reduce((n, f) => n + (f.deletions ?? 0), 0),
    commits: parseLog(logOut),
    uncommitted: statusOut.length > 0,
    pushed: !pushedSha ? 'none' : pushedSha === head ? 'current' : 'stale',
    remote: remote?.info ?? null,
    diff,
    truncated,
  };
}

/* ------------------------------------------------------------------ */
/* Acting                                                              */
/* ------------------------------------------------------------------ */

function required(deps: ChangesDeps, threadId: Id, repoId: Id): Where {
  const where = locate(deps, threadId, repoId);
  if (!where) throw new ChangesError('This conversation has not worked in that repository yet.');
  return where;
}

export async function commitAll(deps: ChangesDeps, threadId: Id, repoId: Id, message: string): Promise<ThreadChanges> {
  const where = required(deps, threadId, repoId);
  const msg = message.trim();
  if (!msg) throw new ChangesError('A commit needs a message.');
  await must(['add', '-A'], where.path, 'Could not stage the changes');
  const staged = await git(['diff', '--cached', '--quiet'], { cwd: where.path });
  if (staged.ok) throw new ChangesError('There is nothing to commit.');
  /*
   * The person's own name when git knows it. When it does not -- a fresh
   * machine, a CI image -- `git commit` refuses outright with "Please tell me
   * who you are", which is not something to show someone who pressed a button.
   */
  const name = (await git(['config', 'user.name'], { cwd: where.path })).stdout.trim();
  const email = (await git(['config', 'user.email'], { cwd: where.path })).stdout.trim();
  const identity = [
    ...(name ? [] : ['-c', `user.name=${FALLBACK_NAME}`]),
    ...(email ? [] : ['-c', `user.email=${FALLBACK_EMAIL}`]),
  ];
  await must([...identity, 'commit', '-q', '-m', msg], where.path, 'Could not commit');
  return (await readChanges(deps, threadId, repoId))!;
}

export async function pushBranch(deps: ChangesDeps, threadId: Id, repoId: Id): Promise<ThreadChanges> {
  const where = required(deps, threadId, repoId);
  const { repo, branch, path } = where;
  const status = await git(['status', '--porcelain'], { cwd: path });
  if (status.stdout.trim()) throw new ChangesError('Commit the changes first; a push sends commits, not edits.');

  if (repo.kind === 'clone') {
    const token = deps.tokenFor(repo);
    // Never `--force`: if the remote branch moved, the person should find out,
    // not have someone else's commits replaced.
    const res = await git(['push', '--porcelain', authedRemote(repo.remoteUrl, token), `${branch}:refs/heads/${branch}`], {
      cwd: path,
      timeoutMs: 120_000,
    });
    if (!res.ok) throw new ChangesError(pushFailure(res.stderr || res.stdout, token));
    await git(['update-ref', `refs/remotes/origin/${branch}`, 'HEAD'], { cwd: path });
  } else {
    const remote = await remoteOf(where);
    if (!remote) throw new ChangesError(`${repo.name} has no remote called origin to push to.`);
    // BatchMode: an ssh remote with no loaded key fails at once rather than
    // waiting on a passphrase prompt nobody can see.
    const res = await git(['push', '--porcelain', 'origin', `${branch}:refs/heads/${branch}`], {
      cwd: path,
      timeoutMs: 120_000,
      env: { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
    });
    if (!res.ok) throw new ChangesError(pushFailure(res.stderr || res.stdout, null));
  }
  return (await readChanges(deps, threadId, repoId))!;
}

function pushFailure(stderr: string, token: string | null): string {
  const text = trimGitError(stderr, token);
  if (/rejected|non-fast-forward|fetch first/i.test(text)) {
    return 'The branch on the remote has commits this one does not. Nothing was overwritten.';
  }
  if (/403|401|denied|could not read Username|Authentication failed/i.test(text)) {
    return 'The remote refused the push. The token needs write access to this repository.';
  }
  return `The push failed: ${text}`;
}

export async function openPullRequest(
  deps: ChangesDeps,
  input: { threadId: Id; repoId: Id; title: string; body: string; draft?: boolean },
): Promise<PullRequestResult> {
  const where = required(deps, input.threadId, input.repoId);
  const { repo, branch } = where;
  const title = input.title.trim();
  if (!title) throw new ChangesError('A pull request needs a title.');

  let changes = await readChanges(deps, input.threadId, input.repoId);
  if (!changes) throw new ChangesError('This conversation has not worked in that repository yet.');
  if (changes.commits.length === 0) {
    throw new ChangesError(changes.uncommitted ? 'Commit the changes first.' : 'This branch has no commits to propose.');
  }
  if (changes.pushed !== 'current') changes = await pushBranch(deps, input.threadId, input.repoId);

  const remote = changes.remote;
  const manualUrl = remote ? compareUrl(remote, repo.defaultBranch, branch) : null;
  const token = remote?.host === 'github' ? deps.tokenFor(repo) : null;
  if (!remote || remote.host !== 'github' || !remote.slug || !token) {
    if (!manualUrl) throw new ChangesError('The branch is pushed, but this remote has no web page to open a pull request on.');
    return { url: manualUrl, number: null, created: false, manual: true };
  }

  const doFetch = deps.fetch ?? fetch;
  const api = `https://api.github.com/repos/${remote.slug}`;
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'content-type': 'application/json',
    'user-agent': 'lobstack-app',
  };
  const res = await doFetch(`${api}/pulls`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ title, body: input.body, head: branch, base: repo.defaultBranch, draft: input.draft ?? false }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) {
    const pr = (await res.json()) as { html_url: string; number: number };
    return { url: pr.html_url, number: pr.number, created: true, manual: false };
  }
  const text = await res.text().catch(() => '');
  /*
   * 422 "A pull request already exists" is not a failure: somebody pressed the
   * button twice, or opened one from another machine. Hand back that one.
   */
  if (res.status === 422 && /already exists/i.test(text)) {
    const owner = remote.slug.split('/')[0]!;
    const list = await doFetch(`${api}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    const prs = list.ok ? ((await list.json()) as Array<{ html_url: string; number: number }>) : [];
    if (prs[0]) return { url: prs[0].html_url, number: prs[0].number, created: false, manual: false };
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    // Pushed fine, but this token cannot open pull requests (a fine-grained
    // token without the pull-requests permission). The page still works.
    if (manualUrl) return { url: manualUrl, number: null, created: false, manual: true };
  }
  const reason = /"message"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? `HTTP ${res.status}`;
  throw new ChangesError(`GitHub would not open the pull request: ${trimGitError(reason, token)}`);
}
