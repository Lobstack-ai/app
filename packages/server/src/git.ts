import { inRoom, roomPath } from '@harness/runtime';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { ErrorCodes, ProtocolError, type Id, type Repo } from '@harness/core';
import type { Store } from '@harness/store';
import type { MaybePromise } from './serial.js';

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
  /** Set when the command never started: `ENOENT` (no such program), `EACCES`... */
  spawnError?: string;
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
  /*
   * NO GIT IS ONE ERROR, NOT TWENTY.
   *
   * Windows does not ship git. Before this, every caller met its absence as
   * an ordinary failed command and read `spawn git ENOENT` as whatever it was
   * expecting to go wrong: the add form said "Not found" about a repository it
   * never asked, the code tab said a branch did not exist. So the absence is
   * decided here, once, and thrown as the one error that says what to do.
   */
  const bin = await findGit();
  if (!bin) throw new GitMissingError();
  const res = await run(bin, args, {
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
  // Uninstalled since it was found: forget it, and say so the same way.
  if (res.spawnError === 'ENOENT' || res.spawnError === 'EACCES') {
    resolvedGit = null;
    throw new GitMissingError();
  }
  return res;
}

/**
 * Git is not on this machine. A ProtocolError with its own code, so it reaches
 * the window intact through every RPC that touches git, and the window can
 * tell it apart from a repository that really is not there.
 */
export class GitMissingError extends ProtocolError {
  readonly helpUrl: string;
  constructor(platform: NodeJS.Platform = process.platform) {
    super(ErrorCodes.GIT_MISSING, gitMissingMessage(platform));
    this.name = 'GitMissingError';
    this.helpUrl = gitInstallUrl(platform);
  }
}

/** One sentence, in the person's terms, for their operating system. */
export function gitMissingMessage(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    return 'Git isn’t installed on this computer. Install Git for Windows, then try again. If it still says this, restart Lobstack.';
  }
  if (platform === 'darwin') {
    return 'Git isn’t installed on this computer. Open Terminal, run xcode-select --install, then try again.';
  }
  return 'Git isn’t installed on this computer. Install it with your package manager (for example sudo apt install git), then try again.';
}

export function gitInstallUrl(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'https://git-scm.com/download/win';
  if (platform === 'darwin') return 'https://git-scm.com/download/mac';
  return 'https://git-scm.com/download/linux';
}

/**
 * Where Git for Windows installs itself, for a daemon whose PATH predates it.
 *
 * The installer adds `Git\cmd` to PATH in the registry, and a process that was
 * already running keeps the PATH it started with. Looking in the two places
 * the installer uses means installing Git works without restarting the app.
 */
export function windowsGitCandidates(env: NodeJS.ProcessEnv): string[] {
  const out: string[] = [];
  // The literal is only for a process started with no ProgramFiles at all.
  const roots = [env.ProgramFiles ?? 'C:\\Program Files', env.ProgramW6432, env['ProgramFiles(x86)']];
  for (const root of roots) {
    if (root) out.push(win32.join(root, 'Git', 'cmd', 'git.exe'));
  }
  if (env.LOCALAPPDATA) out.push(win32.join(env.LOCALAPPDATA, 'Programs', 'Git', 'cmd', 'git.exe'));
  return [...new Set(out)];
}

export interface FindGitDeps {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  /** Does `<bin> --version` run? */
  works?: (bin: string) => Promise<boolean>;
}

let resolvedGit: string | null = null;

/**
 * The git to run, or null when there is none.
 *
 * Only a hit is cached. A miss is asked again next time -- it costs one failed
 * spawn -- so a person who installs git and presses the button again is not
 * told it is still missing for the rest of the session.
 */
export async function findGit(deps: FindGitDeps = {}): Promise<string | null> {
  const testing = Object.keys(deps).length > 0;
  if (resolvedGit && !testing) return resolvedGit;
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const exists = deps.exists ?? existsSync;
  const works =
    deps.works ??
    (async (bin: string) => (await run(bin, ['--version'], { timeoutMs: 10_000, env: cleanEnv() })).ok);

  const candidates = ['git', ...(platform === 'win32' ? windowsGitCandidates(env).filter((p) => exists(p)) : [])];
  for (const bin of candidates) {
    if (await works(bin)) {
      if (!testing) resolvedGit = bin;
      return bin;
    }
  }
  return null;
}

/** For tests: forget the git that was found. */
export function resetGitCache(): void {
  resolvedGit = null;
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
  const path = roomPath(out.PATH);
  if (path) out.PATH = path;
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
  opts: {
    cwd?: string;
    timeoutMs: number;
    env?: NodeJS.ProcessEnv;
    shell?: boolean;
    /** Each chunk as it is printed, uncapped: the terminal's Bots tab. */
    onData?: (stream: 'stdout' | 'stderr', chunk: string) => void;
  },
): Promise<GitResult> {
  return new Promise((resolve) => {
    /* Git too, and not only what an agent types: a repository can name programs for git to run. */
    const start = inRoom(file, args);
    const child = spawn(start.file, start.args, {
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
    // Decoded as a stream: a letter of two bytes can fall across two chunks.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (text: string) => {
      if (stdout.length < CAP) stdout += text;
      opts.onData?.('stdout', text);
    });
    child.stderr.on('data', (text: string) => {
      if (stderr.length < CAP) stderr += text;
      opts.onData?.('stderr', text);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid, () => child.kill('SIGKILL'));
    }, opts.timeoutMs);

    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        code: null,
        stdout,
        stderr: stderr || err.message,
        timedOut,
        ...(typeof err.code === 'string' ? { spawnError: err.code } : {}),
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, code, stdout, stderr, timedOut });
    });
  });
}

/** Is git on this machine at all? */
export async function hasGit(): Promise<boolean> {
  return (await findGit()) !== null;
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
/**
 * What a remote says before anything is cloned.
 *
 * `git ls-remote --symref <url> HEAD` is the smallest question git can ask a
 * server: it fetches no objects, answers in well under a second, and tells us
 * three things the add form needs -- is the address real, does it need a
 * credential, and what is its default branch. The form used to assume `main`
 * and find out at clone time, in red.
 */
export interface RemoteProbe {
  reachable: boolean;
  /** Git itself is missing, so the address was never asked. Not "not found". */
  gitMissing?: boolean;
  /** Where to get git, when it is missing. */
  helpUrl?: string;
  /** The server refused without credentials, or hid the repository (GitHub's "not found" for private). */
  needsAuth: boolean;
  defaultBranch: string | null;
  /** One sentence, already safe to show: never the token. */
  message: string;
}

const PROBE_TIMEOUT_MS = 20_000;

export async function probeRemote(remoteUrl: string, token: string | null): Promise<RemoteProbe> {
  let out: GitResult;
  try {
    out = await git(['ls-remote', '--symref', authedRemote(remoteUrl, token), 'HEAD'], {
      timeoutMs: PROBE_TIMEOUT_MS,
    });
  } catch (err) {
    if (!(err instanceof GitMissingError)) throw err;
    return { reachable: false, needsAuth: false, gitMissing: true, helpUrl: err.helpUrl, defaultBranch: null, message: err.message };
  }
  if (out.ok) {
    const m = /^ref:\s+refs\/heads\/(\S+)\s+HEAD/m.exec(out.stdout);
    const branch = m?.[1] ?? null;
    return {
      reachable: true,
      needsAuth: false,
      defaultBranch: branch,
      message: branch ? `Found it. Default branch: ${branch}.` : 'Found it, but it has no commits yet.',
    };
  }
  return classifyProbeFailure(trim(out.stderr, token), out.timedOut, Boolean(token));
}

/** Exported for tests: git's stderr, read into what a person can act on. */
export function classifyProbeFailure(stderr: string, timedOut: boolean, hadToken: boolean): RemoteProbe {
  const base = { reachable: false, defaultBranch: null };
  if (timedOut) {
    return { ...base, needsAuth: false, message: 'The server didn’t answer in time. Check the address and your connection.' };
  }
  if (/could not resolve host|name or service not known|couldn't resolve|no such host/i.test(stderr)) {
    return { ...base, needsAuth: false, message: 'That host can’t be found. Check the address.' };
  }
  if (
    /authentication failed|could not read username|terminal prompts disabled|invalid username or password|403|401|repository not found|not found|does not appear to be a git repository/i.test(
      stderr,
    )
  ) {
    return hadToken
      ? {
          ...base,
          needsAuth: true,
          message: 'The token was refused, or it can’t see this repository. Check its access.',
        }
      : {
          ...base,
          needsAuth: true,
          message: 'Private, or it doesn’t exist. If it’s private, give Lobstack access below.',
        };
  }
  const line = stderr.split('\n').find((l) => l.trim()) ?? 'git could not read that address.';
  return { ...base, needsAuth: false, message: line.replace(/^fatal:\s*/i, '') };
}

/**
 * Does this checkout's `.git/config` hold the token anywhere? The shell tool can
 * read that file, so a token left there is a token handed to every command.
 */
export function configHoldsToken(gitDir: string, token: string | null): boolean {
  if (!token) return false;
  for (const f of [join(gitDir, '.git', 'config'), join(gitDir, 'config')]) {
    if (!existsSync(f)) continue;
    const text = readFileSync(f, 'utf8');
    if (text.includes(token) || /x-access-token:[^@\s]+@/.test(text)) return true;
  }
  return false;
}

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
    private readonly secretFor: (key: string) => MaybePromise<string | null>,
  ) {}

  /** `<dataDir>/repos/<id>` — the repository's whole world. */
  dirFor(repoId: Id): string {
    return join(this.reposDir, repoId);
  }

  /**
   * The repository every worktree hangs off.
   *
   * For a `clone` that is the app's own bare copy. For a `local` it is the
   * USER'S OWN folder -- there is nothing to clone, and cutting the worktree
   * from their repository is what puts the `lob/<thread>` branch somewhere
   * they can see it, merge it and delete it with ordinary git rather than
   * inside a copy they never asked for.
   *
   * Their working copy is still never touched: the worktree DIRECTORY is
   * `worktreePath` below, in the app's data dir, exactly as before. Only the
   * branch and the object store are shared.
   */
  gitDirFor(repoId: Id): string {
    const repo = this.store.repos.get(repoId);
    if (repo?.kind === 'local') return repo.remoteUrl;
    return join(this.dirFor(repoId), 'git');
  }

  /** Where a thread does its work. Derived, never stored. */
  worktreePath(repoId: Id, threadId: Id): string {
    return join(this.dirFor(repoId), 'wt', threadId);
  }

  isCloned(repoId: Id): boolean {
    /* Both kinds answer the same question -- "is there a git repository at
       the path worktrees are cut from" -- and for a local folder that is the
       folder's own `.git`. A folder the user has since deleted or moved
       answers false, which is the right answer and the one that makes
       `ensureWorktree` refuse rather than produce an empty directory. */
    return existsSync(join(this.gitDirFor(repoId), '.git'));
  }

  /**
   * Clone a repository, moving its state as it goes.
   *
   * Idempotent: an existing clone is fetched rather than re-cloned, so calling
   * this on boot for every repo is safe and cheap.
   */
  /**
   * One copy at a time per repository. Two callers -- a bot's
   * request_repo_binding and the Repository panel, or two runs -- used to
   * clone into the same folder, and the loser marked a good clone "error".
   */
  private readonly inFlight = new Map<Id, Promise<Repo>>();

  clone(repoId: Id): Promise<Repo> {
    const pending = this.inFlight.get(repoId);
    if (pending) return pending;
    const p = this.cloneOnce(repoId).finally(() => this.inFlight.delete(repoId));
    this.inFlight.set(repoId, p);
    return p;
  }

  private async cloneOnce(repoId: Id): Promise<Repo> {
    const repo = this.store.repos.get(repoId);
    if (!repo) throw new Error(`No repository ${repoId}`);

    if (!(await hasGit())) {
      return this.store.repos.setState(repoId, 'error', gitMissingMessage());
    }

    /*
     * A local folder has nothing to clone. Its history is already on this
     * machine and the app works from it directly, so "ready" is a question
     * about the folder rather than about a transfer: is it still there, is it
     * still a git repository, and what does it call its default branch.
     */
    if (repo.kind === 'local') return this.readyLocal(repo);

    this.store.repos.setState(repoId, 'cloning');
    const token = repo.credentialKey ? await this.secretFor(repo.credentialKey) : null;
    const remote = authedRemote(repo.remoteUrl, token);
    const gitDir = this.gitDirFor(repoId);

    try {
      if (this.isCloned(repoId)) {
        /*
         * `origin` has no credential in it (see below), so fetching from it by
         * name only ever worked for a public repository: a private clone went
         * to `error` on its first refresh. The authenticated URL is passed as
         * an argument with an explicit refspec -- a fetch from a URL updates
         * no tracking refs unless told which -- and is never written down.
         */
        const fetched = await git(
          token
            ? ['fetch', '--prune', remote, '+refs/heads/*:refs/remotes/origin/*']
            : ['fetch', '--prune', 'origin'],
          { cwd: gitDir, timeoutMs: CLONE_TIMEOUT_MS },
        );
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
        // And checked, not assumed: a clone that left the token behind is an error, not a clone.
        if (configHoldsToken(gitDir, token)) {
          await rm(gitDir, { recursive: true, force: true });
          return this.store.repos.setState(repoId, 'error', 'The clone kept a credential in its settings, so it was removed. Try again.');
        }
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

  /**
   * A folder on this machine, checked rather than cloned.
   *
   * Everything a clone gets from the network, a local repository already has.
   * What can still be wrong is the folder: moved, deleted, or never a git
   * repository in the first place -- and each of those is worth a different
   * sentence, because "could not clone" tells somebody nothing about a folder
   * they can see in Finder.
   */
  private async readyLocal(repo: Repo): Promise<Repo> {
    if (!existsSync(repo.remoteUrl)) {
      return this.store.repos.setState(
        repo.id,
        'error',
        `That folder is no longer at ${repo.remoteUrl}. Move it back, or add it again from where it is now.`,
      );
    }
    const inside = await git(['rev-parse', '--git-dir'], { cwd: repo.remoteUrl });
    // A folder with no git of its own opens in Lobstack Code, and agents wait until it has a history to branch from.
    if (!inside.ok || !existsSync(join(repo.remoteUrl, '.git'))) {
      return this.store.repos.setState(
        repo.id,
        'error',
        `${repo.name} has no history yet. Open it in Lobstack Code and start tracking changes, then agents can work in it.`,
      );
    }
    /*
     * A repository with no commits has no branch to cut a worktree from, and
     * `git worktree add` fails with a message about an invalid reference that
     * says nothing about the cause.
     */
    const head = await git(['rev-parse', '--verify', 'HEAD'], { cwd: repo.remoteUrl });
    if (!head.ok) {
      return this.store.repos.setState(
        repo.id,
        'error',
        'That repository has no commits yet, so there is nothing to branch from.',
      );
    }
    const branch = await git(['symbolic-ref', '--short', 'HEAD'], { cwd: repo.remoteUrl });
    return this.store.repos.update(repo.id, {
      state: 'ready',
      error: null,
      defaultBranch: branch.stdout.trim() || repo.defaultBranch || 'main',
      lastFetchedAt: new Date().toISOString(),
    });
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
    /*
     * A clone branches from the REMOTE ref, so a worktree made an hour after
     * the last fetch still starts from what origin had. A local folder has no
     * remote -- that is the whole point of it -- so it branches from the
     * user's own branch, which is also the thing they were last working on.
     */
    const base = repo.kind === 'local' ? repo.defaultBranch : `origin/${repo.defaultBranch}`;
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
export function trimGitError(message: string, token: string | null): string {
  return trim(message, token);
}

function trim(message: string, token: string | null): string {
  let out = message.trim();
  if (token && token.length > 6) out = out.split(token).join('***');
  out = out.replace(/x-access-token:[^@\s]+@/g, 'x-access-token:***@');
  return out.length > 2000 ? `${out.slice(0, 2000)}…` : out;
}
