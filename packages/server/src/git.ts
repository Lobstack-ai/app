import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Id, Repo } from '@harness/core';
import type { Store } from '@harness/store';

/**
 * Git, and the worktree a thread works in.
 *
 * WHY A WORKTREE PER THREAD
 *
 * A thread is already the unit of work in this product -- it is what a run
 * belongs to, what an approval belongs to, and what a routine is distilled
 * from. Giving each one its own `git worktree` means two bots, or the same bot
 * on two jobs, cannot land on each other's branch, and `cd` is not a thing
 * anybody has to get right. A worktree is also cheap: one shared object store
 * under `git/`, one checkout per thread.
 *
 * There is no worktree table. Git tracks worktrees itself and `git worktree
 * list` is the authority; a second record here could only ever drift out of
 * agreement with what is on disk.
 *
 * WHY EVERY COMMAND IS ARGV
 *
 * Nothing in this file goes near a shell. Every call is `spawn(git, [...])`
 * with an argument array, so a branch called `;rm -rf ~` is a branch with a
 * silly name rather than an incident. The one place a shell is used at all is
 * the `shell` tool, where the command IS the thing the human approved and the
 * argument is on the card in front of them.
 */

/** Long enough for a cold clone of something large, short enough to give up. */
const CLONE_TIMEOUT_MS = 10 * 60_000;
const GIT_TIMEOUT_MS = 60_000;

export interface GitResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  /** True when the command was killed for running past its timeout. */
  timedOut: boolean;
}

/**
 * Run git with an argument array and a clean environment.
 *
 * `GIT_TERMINAL_PROMPT=0` and `GIT_ASKPASS` matter more than they look: without
 * them a clone of a private repo with no usable credential does not fail, it
 * *blocks*, waiting on a username at a terminal that does not exist. The daemon
 * then holds a child process forever and the UI shows "cloning" for the rest of
 * the session.
 */
export async function git(
  args: string[],
  opts: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<GitResult> {
  return run('git', args, {
    cwd: opts.cwd,
    timeoutMs: opts.timeoutMs ?? GIT_TIMEOUT_MS,
    env: {
      ...cleanEnv(),
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: 'echo',
      GIT_CONFIG_NOSYSTEM: '1',
      ...opts.env,
    },
  });
}

/**
 * The environment a child gets: this process's, minus anything that looks like
 * a credential.
 *
 * A command runs with the user's PATH because it has to -- `npm test` needs
 * node on it -- but the daemon's own secrets have no business being readable
 * by a model-chosen command. The vault key is the one that would matter most.
 */
export function cleanEnv(): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  const denied =
    /(^HARNESS_)|(TOKEN)|(SECRET)|(_KEY$)|(^AWS_)|(PASSWORD)|(^GITHUB_PERSONAL)|(API_KEY)/i;
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (denied.test(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * KILLING A COMMAND MEANS KILLING ITS CHILDREN.
 *
 * `child.kill()` signals the process we spawned and nothing else. For a shell
 * command that is the shell -- `npm test` dies and the test runner it started
 * does not. The orphan keeps the inherited pipe open, so `close` does not fire,
 * and the call sits there until the orphan finishes on its own. Measured: a
 * `sleep 5` with a one-second timeout was killed at 1.0s and returned at 5.0s.
 *
 * A timeout that does not stop the command is worse than no timeout, because
 * everything upstream believes it is protected. The commands most likely to
 * hang -- a watch mode left running, a dev server, a test runner waiting on a
 * port -- are exactly the ones that fork.
 *
 * So the child gets its own process group (`detached`) and the whole group is
 * signalled by negative pid. Windows has no process groups to signal, so the
 * tree is taken down with `taskkill /T`.
 */
function killTree(pid: number | undefined, fallback: () => void): void {
  if (pid === undefined) {
    fallback();
    return;
  }
  if (process.platform === 'win32') {
    // Fire and forget: if taskkill itself cannot run there is nothing better to
    // try, and the fallback below still signals the process we hold.
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      fallback();
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // ESRCH: the group is already gone, which is the outcome we wanted.
    fallback();
  }
}

export async function run(
  file: string,
  args: string[],
  opts: { cwd?: string; timeoutMs: number; env?: NodeJS.ProcessEnv; shell?: boolean },
): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: opts.env ?? cleanEnv(),
      shell: opts.shell ?? false,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own process group, so the timeout can take the whole tree. Not
      // unref'd: this process keeps the handle and resolves on its close.
      detached: process.platform !== 'win32',
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    // Bounded while it is being collected, not after. A command that prints a
    // gigabyte should not be able to take the daemon's heap with it on the way
    // to being truncated for display.
    const CAP = 1_000_000;
    child.stdout.on('data', (d: Buffer) => {
      if (stdout.length < CAP) stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      if (stderr.length < CAP) stderr += d.toString('utf8');
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid, () => child.kill('SIGKILL'));
    }, opts.timeoutMs);

    child.on('error', (err: Error) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr: stderr || err.message, timedOut });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, code, stdout, stderr, timedOut });
    });
  });
}

/** Is git on this machine at all? Answered once, cached, because it cannot change mid-session. */
let gitAvailable: boolean | null = null;
export async function hasGit(): Promise<boolean> {
  if (gitAvailable !== null) return gitAvailable;
  const res = await git(['--version'], { timeoutMs: 10_000 });
  gitAvailable = res.ok;
  return gitAvailable;
}

/**
 * A remote with a token in it, for the one call that needs one.
 *
 * Built at the moment of use and never stored: the token does not go into
 * `repo.remote_url`, into `.git/config`, or onto a row anybody renders. That is
 * why `credentialKey` names a vault entry instead of holding the secret.
 *
 * https only. An ssh remote would need an agent and a key on disk, and there is
 * neither -- offering it would mean a clone that hangs on a passphrase prompt.
 */
export function authedRemote(remoteUrl: string, token: string | null): string {
  if (!token) return remoteUrl;
  try {
    const u = new URL(remoteUrl);
    if (u.protocol !== 'https:') return remoteUrl;
    u.username = 'x-access-token';
    u.password = token;
    return u.toString();
  } catch {
    return remoteUrl;
  }
}

export class RepoManager {
  constructor(
    private readonly store: Store,
    private readonly reposDir: string,
    /** Resolves a vault key to a token. Injected so this file never reads the vault. */
    private readonly secretFor: (key: string) => string | null,
  ) {}

  /** `<dataDir>/repos/<id>` — the repository's whole world. */
  dirFor(repoId: Id): string {
    return join(this.reposDir, repoId);
  }

  /** The clone every worktree hangs off. */
  gitDirFor(repoId: Id): string {
    return join(this.dirFor(repoId), 'git');
  }

  /** Where a thread does its work. Derived, never stored. */
  worktreePath(repoId: Id, threadId: Id): string {
    return join(this.dirFor(repoId), 'wt', threadId);
  }

  isCloned(repoId: Id): boolean {
    return existsSync(join(this.gitDirFor(repoId), '.git'));
  }

  /**
   * Clone a repository, moving its state as it goes.
   *
   * Idempotent: an existing clone is fetched rather than re-cloned, so calling
   * this on boot for every repo is safe and cheap.
   */
  async clone(repoId: Id): Promise<Repo> {
    const repo = this.store.repos.get(repoId);
    if (!repo) throw new Error(`No repository ${repoId}`);

    if (!(await hasGit())) {
      return this.store.repos.setState(
        repoId,
        'error',
        'git is not installed, or not on this machine’s PATH.',
      );
    }

    this.store.repos.setState(repoId, 'cloning');
    const token = repo.credentialKey ? this.secretFor(repo.credentialKey) : null;
    const remote = authedRemote(repo.remoteUrl, token);
    const gitDir = this.gitDirFor(repoId);

    try {
      if (this.isCloned(repoId)) {
        const fetched = await git(['fetch', '--prune', 'origin'], {
          cwd: gitDir,
          timeoutMs: CLONE_TIMEOUT_MS,
        });
        if (!fetched.ok) {
          return this.store.repos.setState(repoId, 'error', trim(fetched.stderr, token));
        }
      } else {
        await mkdir(this.dirFor(repoId), { recursive: true });
        const cloned = await git(['clone', remote, gitDir], { timeoutMs: CLONE_TIMEOUT_MS });
        if (!cloned.ok) {
          // The URL carries the token, so git's own error text can too.
          return this.store.repos.setState(repoId, 'error', trim(cloned.stderr, token));
        }
        // The remote is rewritten WITHOUT the token, so nothing durable holds
        // it: `.git/config` is a file the shell tool can read.
        await git(['remote', 'set-url', 'origin', repo.remoteUrl], { cwd: gitDir });
      }

      const branch = await this.detectDefaultBranch(repoId, repo.defaultBranch);
      return this.store.repos.update(repoId, {
        state: 'ready',
        error: null,
        defaultBranch: branch,
        lastFetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      return this.store.repos.setState(
        repoId,
        'error',
        trim(err instanceof Error ? err.message : String(err), token),
      );
    }
  }

  /** What the remote actually calls its default branch, falling back to what we were told. */
  private async detectDefaultBranch(repoId: Id, fallback: string): Promise<string> {
    const res = await git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], {
      cwd: this.gitDirFor(repoId),
    });
    const name = res.stdout.trim().replace(/^origin\//, '');
    return name || fallback || 'main';
  }

  /**
   * The worktree for a thread, made if it is not there yet.
   *
   * The branch is named for the thread, so a human reading `git branch` on the
   * clone can tell what each one was for. It is created from the default
   * branch's *remote* ref rather than the local one, so a worktree made an hour
   * after the last fetch still starts from what origin had.
   */
  async ensureWorktree(repoId: Id, threadId: Id): Promise<{ path: string; branch: string }> {
    const repo = this.store.repos.get(repoId);
    if (!repo) throw new Error(`No repository ${repoId}`);
    if (!this.isCloned(repoId)) {
      throw new Error(`The ${repo.name} repository has not finished cloning.`);
    }

    const path = this.worktreePath(repoId, threadId);
    const branch = `lob/${threadId}`;
    if (existsSync(path)) return { path, branch };

    await mkdir(join(this.dirFor(repoId), 'wt'), { recursive: true });
    const base = `origin/${repo.defaultBranch}`;
    const res = await git(['worktree', 'add', '-b', branch, path, base], {
      cwd: this.gitDirFor(repoId),
      timeoutMs: CLONE_TIMEOUT_MS,
    });

    if (!res.ok) {
      // A branch left behind by a worktree removed without `git worktree
      // remove` -- a user deleting a folder, a crash mid-add -- would otherwise
      // make this fail forever with "already exists".
      const retry = await git(['worktree', 'add', '--force', path, branch], {
        cwd: this.gitDirFor(repoId),
        timeoutMs: CLONE_TIMEOUT_MS,
      });
      if (!retry.ok) {
        throw new Error(`Could not prepare a workspace for this thread: ${retry.stderr.trim()}`);
      }
    }
    return { path, branch };
  }

  /**
   * Remove a thread's worktree.
   *
   * Best-effort on purpose: this is called from cleanup paths, and a worktree
   * that cannot be removed is a disk-space problem, never a reason to fail the
   * thing that asked. `prune` catches anything the directory removal orphaned.
   */
  async removeWorktree(repoId: Id, threadId: Id): Promise<void> {
    const path = this.worktreePath(repoId, threadId);
    if (!existsSync(path)) return;
    const res = await git(['worktree', 'remove', '--force', path], {
      cwd: this.gitDirFor(repoId),
    });
    if (!res.ok) {
      await rm(path, { recursive: true, force: true }).catch(() => {});
      await git(['worktree', 'prune'], { cwd: this.gitDirFor(repoId) });
    }
  }
}

/**
 * Git's error text, with the token taken out and the length capped.
 *
 * A failed clone prints the URL it tried, and that URL had the credential in
 * it. This message goes to `repo.error`, which is rendered in the UI and
 * returned over RPC.
 */
function trim(message: string, token: string | null): string {
  let out = message.trim();
  if (token && token.length > 6) out = out.split(token).join('***');
  out = out.replace(/x-access-token:[^@\s]+@/g, 'x-access-token:***@');
  return out.length > 2000 ? `${out.slice(0, 2000)}…` : out;
}
