import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore, type Store } from '@harness/store';
import { CODE_FILE_CAP, type Repo } from '@harness/core';
import { RepoManager } from './git.js';
import { type ChangesDeps } from './changes.js';
import { grepRepo, readBranches, readFile, readTree, validRef } from './code.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * The Code tab's reads, against real git: a bare repository standing in for
 * GitHub, the app's clone of it, a thread's worktree, and a folder of the
 * person's own. The traversal cases are the point -- a path here can come
 * from somebody on another computer.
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
/** A file outside every repository, which no read may reach. */
let secret: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'lob-code-'));
  secret = join(root, 'secret.txt');
  writeFileSync(secret, 'the private key\n');
  origin = join(root, 'origin.git');
  const seed = join(root, 'seed');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', seed]);
  writeFileSync(join(seed, 'README.md'), '# Demo\n\nline one\nline two\n');
  mkdirSync(join(seed, 'src'));
  writeFileSync(join(seed, 'src', 'app.ts'), 'export const hello = "world";\n');
  writeFileSync(join(seed, 'src', 'old.ts'), 'export const old = 1;\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-q', '-m', 'first');
  sh(seed, 'push', '-q', origin, 'main');
  sh(seed, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(seed, 'src', 'feature.ts'), 'export const feature = true;\n');
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-q', '-m', 'feature');
  sh(seed, 'push', '-q', origin, 'feature');

  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const repos = new RepoManager(store, join(root, 'repos'), () => null);
  repo = store.repos.create({ name: 'demo', remoteUrl: `file://${origin}`, defaultBranch: 'main' });
  repo = await repos.clone(repo.id);
  expect(repo.state).toBe('ready');

  const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
  store.bots.update(bot.id, { repoId: repo.id });
  const dm = store.channels.dmFor(bot.id, bot.name);
  threadId = store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Scaffold it' }).id;
  await repos.ensureWorktree(repo.id, threadId);
  deps = { store, repos, tokenFor: () => null };
});

afterEach(() => {
  store.close?.();
  rmSync(root, { recursive: true, force: true });
});

const wt = (): string => deps.repos.worktreePath(repo.id, threadId);

/** A bot's afternoon: one commit, one edit not committed, one new file, one deletion. */
function botWorks(): void {
  writeFileSync(join(wt(), 'README.md'), '# Demo\n\nline one\nline 2\n');
  sh(wt(), 'commit', '-qam', 'readme');
  writeFileSync(join(wt(), 'src', 'app.ts'), 'export const hello = "there";\n');
  mkdirSync(join(wt(), 'src', 'routes'));
  writeFileSync(join(wt(), 'src', 'routes', 'health.ts'), 'export const health = () => "ok";\n');
  unlinkSync(join(wt(), 'src', 'old.ts'));
}

describe('branches', () => {
  it('lists the clone’s own, its remote’s, and the conversation’s branch', async () => {
    const b = await readBranches(deps, { repoId: repo.id, threadId });
    const names = b.branches.map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(['main', 'origin/main', 'origin/feature', `lob/${threadId}`]));
    expect(names).not.toContain('origin/HEAD');
    expect(b.defaultRef).toBe('origin/main');
    expect(b.defaultBranch).toBe('main');
    expect(b.checkedOut).toBe('main');
    expect(b.threadBranch).toBe(`lob/${threadId}`);
    const thread = b.branches.find((x) => x.name === `lob/${threadId}`)!;
    expect(thread).toMatchObject({ thread: true, remote: false, subject: 'first' });
    expect(b.branches.find((x) => x.name === 'origin/feature')).toMatchObject({ remote: true, thread: false, subject: 'feature' });
  });

  it('has no thread branch for a conversation that never worked here', async () => {
    const other = store.threads.create({ channelId: store.threads.get(threadId)!.channelId, botId: store.threads.get(threadId)!.botId });
    expect((await readBranches(deps, { repoId: repo.id, threadId: other.id })).threadBranch).toBeNull();
  });
});

describe('the tree', () => {
  it('reads the conversation’s working copy, with what is not committed or not added', async () => {
    botWorks();
    const t = await readTree(deps, { repoId: repo.id, threadId });
    expect(t.working).toBe(true);
    expect(t.ref).toBe(`lob/${threadId}`);
    expect(t.files).toEqual(['README.md', 'src/app.ts', 'src/routes/health.ts']);
    expect(t.changed).toEqual([
      { path: 'README.md', status: 'modified' },
      { path: 'src/app.ts', status: 'modified' },
      { path: 'src/old.ts', status: 'deleted' },
      { path: 'src/routes/health.ts', status: 'added' },
    ]);
  });

  it('reads any other branch from git, measured against the default', async () => {
    const main = await readTree(deps, { repoId: repo.id });
    expect(main).toMatchObject({ ref: 'origin/main', working: false, changed: [], truncated: false });
    expect(main.files).toEqual(['README.md', 'src/app.ts', 'src/old.ts']);

    const feature = await readTree(deps, { repoId: repo.id, ref: 'origin/feature' });
    expect(feature.files).toContain('src/feature.ts');
    expect(feature.changed).toEqual([{ path: 'src/feature.ts', status: 'added' }]);
  });

  it('refuses a ref git would read as an option, or one that is not there', async () => {
    await expect(readTree(deps, { repoId: repo.id, ref: '--output=/tmp/x' })).rejects.toThrow(/no branch called/);
    await expect(readTree(deps, { repoId: repo.id, ref: 'nope' })).rejects.toThrow(/no branch called nope/);
    expect(validRef('main')).toBe(true);
    expect(validRef('origin/feature')).toBe(true);
    expect(validRef(`lob/${threadId}`)).toBe(true);
    for (const bad of ['-x', 'a..b', 'a b', 'HEAD@{1}', 'a:b', '', 'x.lock']) expect(validRef(bad), bad).toBe(false);
  });
});

describe('one file', () => {
  it('reads an edit nobody committed, and how it differs from the default branch', async () => {
    botWorks();
    const f = await readFile(deps, { repoId: repo.id, threadId, path: 'src/app.ts' });
    expect(f).toMatchObject({ path: 'src/app.ts', text: 'export const hello = "there";\n', status: 'modified', binary: false, deleted: false });
    expect(f.diff).toContain('-export const hello = "world";');
    expect(f.diff).toContain('+export const hello = "there";');
  });

  it('reads a file nobody added, with a diff against nothing', async () => {
    botWorks();
    const f = await readFile(deps, { repoId: repo.id, threadId, path: 'src/routes/health.ts' });
    expect(f.status).toBe('added');
    expect(f.text).toContain('health');
    expect(f.diff).toContain('+export const health');
  });

  it('shows a deleted file as its diff', async () => {
    botWorks();
    const f = await readFile(deps, { repoId: repo.id, threadId, path: 'src/old.ts' });
    expect(f).toMatchObject({ deleted: true, text: null, status: 'deleted' });
    expect(f.diff).toContain('-export const old = 1;');
  });

  it('reads a branch from git: the committed file, not the edit on disk', async () => {
    botWorks();
    const committed = await readFile(deps, { repoId: repo.id, ref: `lob/${threadId}`, path: 'src/app.ts' });
    expect(committed.text).toBe('export const hello = "world";\n');
    expect(committed.status).toBeNull();
    expect(committed.diff).toBeNull();
    const readme = await readFile(deps, { repoId: repo.id, ref: `lob/${threadId}`, path: 'README.md' });
    expect(readme.status).toBe('modified');
    await expect(readFile(deps, { repoId: repo.id, path: 'src/feature.ts' })).rejects.toThrow(/no such file/);
    expect((await readFile(deps, { repoId: repo.id, ref: 'origin/feature', path: 'src/feature.ts' })).status).toBe('added');
  });

  it('says a binary file is binary and a large one is large, without its bytes', async () => {
    writeFileSync(join(wt(), 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
    writeFileSync(join(wt(), 'big.log'), 'x'.repeat(CODE_FILE_CAP + 1));
    expect(await readFile(deps, { repoId: repo.id, threadId, path: 'logo.png' })).toMatchObject({ binary: true, text: null, diff: null });
    expect(await readFile(deps, { repoId: repo.id, threadId, path: 'big.log' })).toMatchObject({
      tooLarge: true,
      text: null,
      size: CODE_FILE_CAP + 1,
    });
    sh(wt(), 'add', '-A');
    sh(wt(), 'commit', '-qm', 'assets');
    expect(await readFile(deps, { repoId: repo.id, ref: `lob/${threadId}`, path: 'logo.png' })).toMatchObject({ binary: true, text: null });
    expect(await readFile(deps, { repoId: repo.id, ref: `lob/${threadId}`, path: 'big.log' })).toMatchObject({ tooLarge: true, text: null });
  });

  it('refuses a folder', async () => {
    await expect(readFile(deps, { repoId: repo.id, threadId, path: 'src' })).rejects.toThrow(/folder/);
    await expect(readFile(deps, { repoId: repo.id, path: 'src' })).rejects.toThrow(/folder/);
  });
});

describe('a path from somebody else', () => {
  const ESCAPES = [
    '../secret.txt',
    '../../secret.txt',
    'src/../../secret.txt',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    'C:secret.txt',
    '\\\\server\\share\\x',
    '.git/config',
    '.GIT/HEAD',
    'src/\0x',
    '',
  ];

  it('never leaves the worktree, from disk or from git', async () => {
    for (const path of ESCAPES) {
      await expect(readFile(deps, { repoId: repo.id, threadId, path }), path).rejects.toThrow(/not a file in this repository/);
      await expect(readFile(deps, { repoId: repo.id, path }), path).rejects.toThrow(/not a file in this repository/);
    }
  });

  it('refuses a symlink that leads out, and does not say where it led', async () => {
    symlinkSync(secret, join(wt(), 'innocent.md'));
    symlinkSync(root, join(wt(), 'docs'));
    symlinkSync(join(root, 'nowhere'), join(wt(), 'dangling'));
    for (const path of ['innocent.md', 'docs/secret.txt', 'dangling']) {
      const err = await readFile(deps, { repoId: repo.id, threadId, path }).then(
        () => null,
        (e: Error) => e,
      );
      expect(err, path).not.toBeNull();
      expect(err!.message, path).toMatch(/not a file in this repository/);
      expect(err!.message).not.toContain(root);
    }
  });

  it('follows a symlink that stays inside', async () => {
    symlinkSync(join(wt(), 'README.md'), join(wt(), 'READ.md'));
    expect((await readFile(deps, { repoId: repo.id, threadId, path: 'READ.md' })).text).toContain('# Demo');
  });

  it('cannot name a conversation or repository that does not exist', async () => {
    await expect(readTree(deps, { repoId: repo.id, threadId: '../../..' })).rejects.toThrow(/no longer exists/);
    await expect(readTree(deps, { repoId: 'repo_nope' })).rejects.toThrow(/removed/);
  });
});

describe('search', () => {
  it('finds text in the working copy, files nobody added included, without a regex', async () => {
    botWorks();
    const g = await grepRepo(deps, { repoId: repo.id, threadId, query: 'HEALTH' });
    expect(g.hits).toEqual([{ path: 'src/routes/health.ts', line: 1, text: 'export const health = () => "ok";' }]);
    expect((await grepRepo(deps, { repoId: repo.id, threadId, query: '() =>' })).hits).toHaveLength(1);
    expect((await grepRepo(deps, { repoId: repo.id, threadId, query: 'nothing like this' })).hits).toEqual([]);
  });

  it('searches a branch in git, with paths that do not carry the ref', async () => {
    const g = await grepRepo(deps, { repoId: repo.id, ref: 'origin/feature', query: 'feature' });
    expect(g.hits).toEqual([{ path: 'src/feature.ts', line: 1, text: 'export const feature = true;' }]);
  });

  it('takes a query that starts with a dash as a query', async () => {
    writeFileSync(join(wt(), 'flags.txt'), 'run with --output=x\n');
    expect((await grepRepo(deps, { repoId: repo.id, threadId, query: '--output' })).hits).toHaveLength(1);
  });

  it('refuses an empty search', async () => {
    await expect(grepRepo(deps, { repoId: repo.id, query: '  ' })).rejects.toThrow(/Type something/);
  });
});

describe('a folder of the person’s own', () => {
  it('lists its branches and reads its files from git, never touching its working copy', async () => {
    const folder = join(root, 'mine');
    execFileSync('git', ['init', '-q', '-b', 'main', folder]);
    writeFileSync(join(folder, 'app.py'), 'print("hi")\n');
    sh(folder, 'add', '-A');
    sh(folder, 'commit', '-q', '-m', 'first');
    sh(folder, 'branch', 'experiment');
    writeFileSync(join(folder, 'app.py'), 'print("an edit of mine")\n');

    let local = store.repos.create({ name: 'mine', kind: 'local', remoteUrl: folder });
    local = await deps.repos.clone(local.id);
    const b = await readBranches(deps, { repoId: local.id });
    expect(b.defaultRef).toBe('main');
    expect(b.checkedOut).toBe('main');
    expect(b.branches.map((x) => x.name).sort()).toEqual(['experiment', 'main']);
    // The committed file: the person's unsaved work is theirs, not the tab's.
    expect((await readFile(deps, { repoId: local.id, path: 'app.py' })).text).toBe('print("hi")\n');
    await expect(readFile(deps, { repoId: local.id, path: '../secret.txt' })).rejects.toThrow(/not a file/);
  });
});

describe('through the protocol', () => {
  it('lets a person on a shared server read, as they can read the diff', async () => {
    botWorks();
    const rpc = { store, repos: deps.repos } as unknown as RpcDeps;
    const person = { name: 'Maaz', role: 'member', kind: 'person' } as const;
    const tree = (await dispatch('repo.tree', { repoId: repo.id, threadId }, rpc, person)) as { files: string[] };
    expect(tree.files).toContain('src/routes/health.ts');
    const file = (await dispatch('repo.file', { repoId: repo.id, threadId, path: 'src/app.ts' }, rpc, person)) as { text: string };
    expect(file.text).toContain('there');
    await expect(dispatch('repo.file', { repoId: repo.id, threadId, path: '../secret.txt' }, rpc, person)).rejects.toThrow(
      /not a file in this repository/,
    );
    const owner = { name: 'Brandon', role: 'admin', kind: 'owner' } as const;
    expect(((await dispatch('repo.grep', { repoId: repo.id, query: 'hello' }, rpc, owner)) as { hits: unknown[] }).hits).toHaveLength(1);
    expect(((await dispatch('repo.branches', { repoId: repo.id, threadId }, rpc, owner)) as { threadBranch: string }).threadBranch).toBe(
      `lob/${threadId}`,
    );
  });
});
