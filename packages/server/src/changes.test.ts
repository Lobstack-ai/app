import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, type Store } from '@harness/store';
import type { Repo } from '@harness/core';
import { RepoManager, trimGitError } from './git.js';
import {
  ChangesError,
  commitAll,
  mergeIntoFolder,
  openPullRequest,
  parseNameStatus,
  parseNumstat,
  pushBranch,
  readChanges,
  type ChangesDeps,
} from './changes.js';

/*
 * Real git, against a bare repository on disk standing in for GitHub. The
 * point of these is the parts a mock would get right by construction: what
 * `git diff` actually prints for a new file, whether a push really lands,
 * and whether a rejected push really leaves the remote alone.
 */

const IDENT = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
const sh = (cwd: string, ...args: string[]): string =>
  execFileSync('git', [...IDENT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });

let root: string;
let store: Store;
let origin: string;
let deps: ChangesDeps;
let repo: Repo;
let threadId: string;
let token: string | null;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'lob-changes-'));
  origin = join(root, 'origin.git');
  const seed = join(root, 'seed');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', seed]);
  writeFileSync(join(seed, 'README.md'), '# Demo\n\nline one\nline two\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-q', '-m', 'first');
  sh(seed, 'push', '-q', origin, 'main');

  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const repos = new RepoManager(store, join(root, 'repos'), () => null);
  repo = store.repos.create({ name: 'demo', remoteUrl: `file://${origin}`, defaultBranch: 'main' });
  repo = await repos.clone(repo.id);
  expect(repo.state).toBe('ready');

  const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
  store.bots.update(bot.id, { repoId: repo.id });
  const dm = store.channels.dmFor(bot.id, bot.name);
  threadId = store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Fix the readme' }).id;
  await repos.ensureWorktree(repo.id, threadId);

  token = null;
  deps = { store, repos, tokenFor: () => token };
});

afterEach(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

const wt = (): string => deps.repos.worktreePath(repo.id, threadId);

describe('a thread’s changes', () => {
  it('is null for a thread that never worked in a repository', async () => {
    const other = store.threads.create({ channelId: store.threads.get(threadId)!.channelId, botId: store.threads.get(threadId)!.botId });
    expect(await readChanges(deps, other.id)).toBeNull();
  });

  it('lists edited, committed and brand-new files, with the diff for each', async () => {
    writeFileSync(join(wt(), 'README.md'), '# Demo\n\nline one\nline 2\nline three\n');
    sh(wt(), 'commit', '-qam', 'readme');
    writeFileSync(join(wt(), 'notes.txt'), 'new\nfile\n');

    const c = (await readChanges(deps, threadId))!;
    expect(c.branch).toBe(`lob/${threadId}`);
    expect(c.base).toBe('origin/main');
    // Sorted as a person reads a file list, not by byte: case does not
    // put README before notes.
    expect(c.files).toEqual([
      { path: 'notes.txt', status: 'added', additions: 2, deletions: 0 },
      { path: 'README.md', status: 'modified', additions: 2, deletions: 1 },
    ]);
    expect(c.commits.map((x) => x.subject)).toEqual(['readme']);
    expect(c.uncommitted).toBe(true);
    expect(c.pushed).toBe('none');
    expect(c.diff).toContain('+line three');
    expect(c.diff).toContain('+++ b/notes.txt');
    expect(c.truncated).toBe(false);
  });

  it('commits everything, then pushes the branch without overwriting anything', async () => {
    writeFileSync(join(wt(), 'a.txt'), 'a\n');
    const committed = await commitAll(deps, threadId, repo.id, 'Add a');
    expect(committed.uncommitted).toBe(false);
    expect(committed.commits.map((x) => x.subject)).toEqual(['Add a']);

    const pushed = await pushBranch(deps, threadId, repo.id);
    expect(pushed.pushed).toBe('current');
    expect(execFileSync('git', ['rev-parse', `refs/heads/lob/${threadId}`], { cwd: origin, encoding: 'utf8' }).trim()).toBe(
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wt(), encoding: 'utf8' }).trim(),
    );

    writeFileSync(join(wt(), 'b.txt'), 'b\n');
    expect((await commitAll(deps, threadId, repo.id, 'Add b')).pushed).toBe('stale');
  });

  it('refuses to push edits that are not committed', async () => {
    writeFileSync(join(wt(), 'a.txt'), 'a\n');
    await expect(pushBranch(deps, threadId, repo.id)).rejects.toThrow(/Commit the changes first/);
  });

  it('refuses a commit with nothing in it', async () => {
    await expect(commitAll(deps, threadId, repo.id, 'empty')).rejects.toThrow(/nothing to commit/);
  });

  /*
   * Someone else pushed to the branch. A force-push would replace their work;
   * the answer is to say so and leave the remote exactly as it was.
   */
  it('leaves the remote alone when it has moved on', async () => {
    writeFileSync(join(wt(), 'a.txt'), 'a\n');
    await commitAll(deps, threadId, repo.id, 'Add a');
    await pushBranch(deps, threadId, repo.id);

    const other = join(root, 'other');
    execFileSync('git', ['clone', '-q', '-b', `lob/${threadId}`, origin, other]);
    writeFileSync(join(other, 'theirs.txt'), 'theirs\n');
    sh(other, 'add', '-A');
    sh(other, 'commit', '-qm', 'theirs');
    sh(other, 'push', '-q', 'origin', `lob/${threadId}`);
    const theirs = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: other, encoding: 'utf8' }).trim();

    writeFileSync(join(wt(), 'mine.txt'), 'mine\n');
    await commitAll(deps, threadId, repo.id, 'mine');
    await expect(pushBranch(deps, threadId, repo.id)).rejects.toThrow(/Nothing was overwritten/);
    expect(execFileSync('git', ['rev-parse', `refs/heads/lob/${threadId}`], { cwd: origin, encoding: 'utf8' }).trim()).toBe(theirs);
  });

  it('never writes a token into the repository’s config', async () => {
    token = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';
    writeFileSync(join(wt(), 'a.txt'), 'a\n');
    await commitAll(deps, threadId, repo.id, 'Add a');
    await pushBranch(deps, threadId, repo.id);
    const config = readFileSync(join(deps.repos.gitDirFor(repo.id), '.git', 'config'), 'utf8');
    expect(config).not.toContain(token);
  });
});

describe('opening a pull request', () => {
  async function pushedToGitHub(): Promise<void> {
    writeFileSync(join(wt(), 'a.txt'), 'a\n');
    await commitAll(deps, threadId, repo.id, 'Add a');
    await pushBranch(deps, threadId, repo.id);
    // Pushed to the file remote; from here on it "lives" on GitHub, so the
    // pull request path is exercised without a network.
    repo = store.repos.update(repo.id, { remoteUrl: 'https://github.com/acme/demo.git' });
  }

  it('opens one on GitHub with the branch and base', async () => {
    await pushedToGitHub();
    token = 'ghp_test';
    const calls: Array<{ url: string; body: unknown }> = [];
    deps.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ html_url: 'https://github.com/acme/demo/pull/7', number: 7 }), { status: 201 });
    }) as typeof fetch;
    const pr = await openPullRequest(deps, { threadId, repoId: repo.id, title: 'Add a', body: 'Why' });
    expect(pr).toEqual({ url: 'https://github.com/acme/demo/pull/7', number: 7, created: true, manual: false });
    expect(calls[0]!.url).toBe('https://api.github.com/repos/acme/demo/pulls');
    expect(calls[0]!.body).toMatchObject({ head: `lob/${threadId}`, base: 'main', title: 'Add a' });
  });

  it('returns the existing one when GitHub says it already exists', async () => {
    await pushedToGitHub();
    token = 'ghp_test';
    deps.fetch = (async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ message: 'Validation Failed', errors: [{ message: 'A pull request already exists for acme:lob/x.' }] }), { status: 422 });
      }
      expect(url).toContain(`head=${encodeURIComponent(`acme:lob/${threadId}`)}`);
      return new Response(JSON.stringify([{ html_url: 'https://github.com/acme/demo/pull/3', number: 3 }]), { status: 200 });
    }) as typeof fetch;
    const pr = await openPullRequest(deps, { threadId, repoId: repo.id, title: 'Add a', body: '' });
    expect(pr).toEqual({ url: 'https://github.com/acme/demo/pull/3', number: 3, created: false, manual: false });
  });

  it('hands back the compare page when there is no token to open it with', async () => {
    await pushedToGitHub();
    deps.fetch = (async () => {
      throw new Error('must not call GitHub without a token');
    }) as typeof fetch;
    const pr = await openPullRequest(deps, { threadId, repoId: repo.id, title: 'Add a', body: '' });
    expect(pr.manual).toBe(true);
    expect(pr.url).toBe(`https://github.com/acme/demo/compare/main...${encodeURIComponent(`lob/${threadId}`)}?expand=1`);
  });

  it('refuses a branch with no commits', async () => {
    await expect(openPullRequest(deps, { threadId, repoId: repo.id, title: 'x', body: '' })).rejects.toBeInstanceOf(
      ChangesError,
    );
  });
});

/*
 * A folder of the person's own. The bot's worktree is cut from it, so its
 * branch is in the folder's history, and the folder's checkout stays on main
 * until the person merges. Before `repo.merge` there was no way to do that from
 * the app, and a folder with no remote had no next step at all.
 */
describe('merging into the person’s own folder', () => {
  let folder: string;
  let local: Repo;
  let localDeps: ChangesDeps;
  let thread: string;

  beforeEach(async () => {
    folder = join(root, 'my-project');
    execFileSync('git', ['init', '-q', '-b', 'main', folder]);
    writeFileSync(join(folder, 'README.md'), '# Mine\n\nline one\n');
    sh(folder, 'add', '-A');
    sh(folder, 'commit', '-q', '-m', 'first');

    const repos = new RepoManager(store, join(root, 'repos'), () => null);
    local = store.repos.create({ name: 'my-project', kind: 'local', remoteUrl: folder });
    local = await repos.clone(local.id);
    expect(local.state).toBe('ready');
    const bot = store.bots.create({ name: 'Builder', role: 'builds', systemPrompt: '' });
    const dm = store.channels.dmFor(bot.id, bot.name);
    thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Build it' }).id;
    await repos.ensureWorktree(local.id, thread);
    localDeps = { store, repos, tokenFor: () => null };
  });

  const work = (): string => localDeps.repos.worktreePath(local.id, thread);
  const botWrites = async (file: string, text: string): Promise<void> => {
    writeFileSync(join(work(), file), text);
    await commitAll(localDeps, thread, local.id, `Add ${file}`);
  };

  it('has no files in the folder until it is merged, then has them all', async () => {
    await botWrites('app.py', 'print("hi")\n');
    expect(existsSync(join(folder, 'app.py'))).toBe(false);

    const result = await mergeIntoFolder(localDeps, thread, local.id);
    expect(result).toMatchObject({ into: 'main', folder, fastForward: true, files: 1 });
    expect(readFileSync(join(folder, 'app.py'), 'utf8')).toBe('print("hi")\n');
    // Nothing left to show: the branch is in main now.
    expect(result.changes?.files).toEqual([]);
    expect(result.changes?.commits).toEqual([]);
  });

  it('joins the two with a merge commit when the folder moved on', async () => {
    await botWrites('app.py', 'print("hi")\n');
    writeFileSync(join(folder, 'NOTES.md'), 'mine\n');
    sh(folder, 'add', '-A');
    sh(folder, 'commit', '-q', '-m', 'my own work');

    const result = await mergeIntoFolder(localDeps, thread, local.id);
    expect(result.fastForward).toBe(false);
    expect(existsSync(join(folder, 'app.py'))).toBe(true);
    expect(existsSync(join(folder, 'NOTES.md'))).toBe(true);
  });

  it('leaves the folder exactly as it was when the same lines changed', async () => {
    await botWrites('README.md', '# Theirs\n');
    writeFileSync(join(folder, 'README.md'), '# Mine, edited\n');
    sh(folder, 'commit', '-q', '-am', 'my edit');
    const head = sh(folder, 'rev-parse', 'HEAD');

    await expect(mergeIntoFolder(localDeps, thread, local.id)).rejects.toThrow(/changed the same lines, so nothing was merged/);
    expect(sh(folder, 'rev-parse', 'HEAD')).toBe(head);
    expect(sh(folder, 'status', '--porcelain')).toBe('');
    expect(readFileSync(join(folder, 'README.md'), 'utf8')).toBe('# Mine, edited\n');
  });

  it('never overwrites edits the person has not committed', async () => {
    await botWrites('README.md', '# Theirs\n');
    writeFileSync(join(folder, 'README.md'), 'unsaved work\n');

    await expect(mergeIntoFolder(localDeps, thread, local.id)).rejects.toThrow(/edits of its own .* Nothing was changed/);
    expect(readFileSync(join(folder, 'README.md'), 'utf8')).toBe('unsaved work\n');
  });

  it('refuses while the folder is on another branch', async () => {
    await botWrites('app.py', 'x\n');
    sh(folder, 'checkout', '-q', '-b', 'experiment');
    await expect(mergeIntoFolder(localDeps, thread, local.id)).rejects.toThrow(/is on experiment.*Check out main/);
    expect(existsSync(join(folder, 'app.py'))).toBe(false);
  });

  it('asks for a commit first, and says when there is nothing to bring in', async () => {
    writeFileSync(join(work(), 'loose.txt'), 'x\n');
    await expect(mergeIntoFolder(localDeps, thread, local.id)).rejects.toThrow(/Commit the edits first/);
    rmSync(join(work(), 'loose.txt'));
    await expect(mergeIntoFolder(localDeps, thread, local.id)).rejects.toThrow(/already has everything/);
  });

  it('is for folders only; a cloned repository pushes instead', async () => {
    writeFileSync(join(wt(), 'NEW.md'), 'x\n');
    await commitAll(deps, threadId, repo.id, 'new');
    await expect(mergeIntoFolder(deps, threadId, repo.id)).rejects.toThrow(/Push the branch instead/);
  });
});

describe('parsing git', () => {
  it('reads numstat, including binary files', () => {
    const m = parseNumstat('3\t1\tsrc/a.ts\0-\t-\tlogo.png\0');
    expect(m.get('src/a.ts')).toEqual({ additions: 3, deletions: 1 });
    expect(m.get('logo.png')).toEqual({ additions: null, deletions: null });
  });

  it('reads name-status, paths with spaces intact', () => {
    expect(parseNameStatus('M\0a b.txt\0A\0new.ts\0D\0old.ts\0')).toEqual([
      { path: 'a b.txt', status: 'modified' },
      { path: 'new.ts', status: 'added' },
      { path: 'old.ts', status: 'deleted' },
    ]);
  });

  it('takes the token out of an error git printed', () => {
    const msg = "fatal: unable to access 'https://x-access-token:ghp_SECRET123456@github.com/a/b.git/': 403";
    expect(trimGitError(msg, 'ghp_SECRET123456')).not.toContain('ghp_SECRET123456');
  });
});
