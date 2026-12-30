import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MethodName, MethodParams, MethodResults } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { parseStatus, patternOf } from './codeService.js';
import { RepoManager } from './git.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * Against real git and a real disk: the person's folder, a bare repository
 * standing in for GitHub, and a second person's copy that pushes to it.
 */

const IDENT = ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com'];
const sh = (cwd: string, ...args: string[]): string => execFileSync('git', [...IDENT, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });

let top: string;
let folder: string;
let origin: string;
let sam: string;
let store: Store;
let deps: RpcDeps;
let repoId: string;
let threadId: string;
const call = <M extends MethodName>(method: M, params: Omit<MethodParams[M] & object, 'repoId'>): Promise<MethodResults[M]> => dispatch(method, { repoId, ...params }, deps) as Promise<MethodResults[M]>;
const disk = (p: string): string => readFileSync(join(folder, p), 'utf8');

beforeEach(async () => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'lob-edit-')));
  origin = join(top, 'origin.git');
  folder = join(top, 'garden');
  sam = join(top, 'sam');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', folder]);
  mkdirSync(join(folder, 'src'));
  writeFileSync(join(folder, 'README.md'), '# Garden\n\none\ntwo\nthree\n');
  writeFileSync(join(folder, 'src', 'app.ts'), 'export const rose = 1;\nexport const Rose = 2;\n');
  writeFileSync(join(folder, '.gitignore'), 'out/\n');
  mkdirSync(join(folder, 'out'));
  writeFileSync(join(folder, 'out', 'x.js'), 'rose');
  sh(folder, 'add', '-A');
  sh(folder, 'commit', '-qm', 'first');
  sh(folder, 'remote', 'add', 'origin', origin);
  sh(folder, 'push', '-qu', 'origin', 'main');
  sh(top, 'clone', '-q', origin, sam);
  writeFileSync(join(top, 'secret.txt'), 'the private key\n');

  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const repos = new RepoManager(store, join(top, 'repos'), () => null);
  const repo = store.repos.create({ name: 'garden', remoteUrl: folder, defaultBranch: 'main', kind: 'local' });
  await repos.clone(repo.id);
  repoId = repo.id;
  const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
  const dm = store.channels.dmFor(bot.id, bot.name);
  threadId = store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Plant' }).id;
  deps = { store, repos, vault: { get: async () => ({}) } } as unknown as RpcDeps;
});
afterEach(() => {
  store.close?.();
  rmSync(top, { recursive: true, force: true });
});

describe('files', { timeout: 30_000 }, () => {
  it('lists a folder, folders first, and says what git leaves out', async () => {
    const { entries } = await call('code.list', {});
    expect(entries.map((e) => [e.name, e.kind, e.ignored])).toEqual([
      ['out', 'folder', true],
      ['src', 'folder', false],
      ['.gitignore', 'file', false],
      ['README.md', 'file', false],
    ]);
    expect((await call('code.files', {})).files).toEqual(['.gitignore', 'README.md', 'src/app.ts']);
    expect(await call('code.open', {})).toMatchObject({ root: folder, name: 'garden', copy: false, agent: false });
  });

  it('saves what was read, and never over something else', async () => {
    const f = await call('code.read', { path: 'README.md' });
    expect(f).toMatchObject({ text: '# Garden\n\none\ntwo\nthree\n', why: null });
    const saved = await call('code.save', { path: 'README.md', text: 'mine\n', hash: f.hash });
    expect(saved.ok).toBe(true);
    expect(disk('README.md')).toBe('mine\n');

    // An agent writes it in between.
    writeFileSync(join(folder, 'README.md'), 'the agent’s\n');
    const hash = saved.ok ? saved.hash : '';
    expect((await call('code.stale', { files: [{ path: 'README.md', hash }, { path: 'nope', hash }] })).stale).toEqual([
      { path: 'README.md', gone: false },
      { path: 'nope', gone: true },
    ]);
    expect(await call('code.save', { path: 'README.md', text: 'mine again\n', hash })).toEqual({ ok: false, why: 'changed' });
    expect(disk('README.md')).toBe('the agent’s\n');
    expect(await call('code.save', { path: 'README.md', text: 'mine again\n', hash, over: true })).toMatchObject({ ok: true });
    expect(disk('README.md')).toBe('mine again\n');

    expect(await call('code.save', { path: 'src/app.ts', text: '', hash: null })).toEqual({ ok: false, why: 'there' });
    expect(await call('code.save', { path: 'gone.txt', text: 'x', hash: 'a' })).toEqual({ ok: false, why: 'gone' });
    expect(await call('code.save', { path: 'new/deep/file.txt', text: 'x', hash: null })).toMatchObject({ ok: true });
    // Nothing is left behind beside the files.
    expect(readdirSync(folder).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('keeps a file as it was: its mark at the front, its permissions, and text it can’t read', async () => {
    const at = join(folder, 'run.sh');
    writeFileSync(at, '\ufeff#!/bin/sh\r\necho hi\r\n');
    if (process.platform !== 'win32') chmodSync(at, 0o755);
    const f = await call('code.read', { path: 'run.sh' });
    expect(f).toMatchObject({ bom: true, text: '#!/bin/sh\r\necho hi\r\n' });
    await call('code.save', { path: 'run.sh', text: f.text!.replace('hi', 'yo'), hash: f.hash, bom: f.bom });
    expect(disk('run.sh')).toBe('\ufeff#!/bin/sh\r\necho yo\r\n');
    if (process.platform !== 'win32') expect(statSync(at).mode & 0o777).toBe(0o755);
    writeFileSync(join(folder, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    expect(await call('code.read', { path: 'latin.txt' })).toMatchObject({ text: null, why: 'encoding' });
    writeFileSync(join(folder, 'a.bin'), Buffer.from([1, 0, 2]));
    expect(await call('code.read', { path: 'a.bin' })).toMatchObject({ text: null, why: 'binary' });
  });

  it('makes, renames and moves, and never onto something', async () => {
    await call('code.make', { path: 'src/new.ts', kind: 'file' });
    await call('code.make', { path: 'empty', kind: 'folder' });
    await expect(call('code.make', { path: 'src/app.ts', kind: 'file' })).rejects.toThrow('already something called app.ts');
    await expect(call('code.make', { path: 'bad:name', kind: 'file' })).rejects.toThrow('A name can’t');
    expect(await call('code.move', { path: 'src/new.ts', to: 'src/newer.ts' })).toEqual({ path: 'src/newer.ts' });
    await expect(call('code.move', { path: 'src/newer.ts', to: 'src/app.ts' })).rejects.toThrow('already something');
    await expect(call('code.move', { path: 'src', to: 'src/inside' })).rejects.toThrow('inside itself');
    await call('code.move', { path: 'src', to: 'lib' });
    expect(existsSync(join(folder, 'lib', 'newer.ts'))).toBe(true);
  });

  it('stays inside the project, through links too', async () => {
    symlinkSync(join(top, 'secret.txt'), join(folder, 'link.txt'));
    symlinkSync(top, join(folder, 'up'));
    symlinkSync(join(top, 'not-yet.txt'), join(folder, 'dangling.txt'));
    for (const path of ['../secret.txt', join(top, 'secret.txt'), 'link.txt', 'up/secret.txt', '.git/config', 'src/../../secret.txt', 'dangling.txt', '.GIT/config']) {
      await expect(call('code.read', { path }), path).rejects.toThrow('inside this project');
      await expect(call('code.save', { path, text: 'x', hash: null, over: true }), path).rejects.toThrow('inside this project');
    }
    await expect(call('code.make', { path: 'up/planted.txt', kind: 'file' })).rejects.toThrow('inside this project');
    await expect(call('code.move', { path: 'src/app.ts', to: 'up/app.ts' })).rejects.toThrow('inside this project');
    await expect(call('code.list', { path: 'up' })).rejects.toThrow('inside this project');
    expect(readFileSync(join(top, 'secret.txt'), 'utf8')).toBe('the private key\n');
    expect(existsSync(join(top, 'not-yet.txt'))).toBe(false);
    // The link itself can be renamed; what it points at is not touched.
    await call('code.move', { path: 'link.txt', to: 'renamed.txt' });
    expect(existsSync(join(top, 'secret.txt'))).toBe(true);
  });

  it('is the owner’s alone', async () => {
    const theirs = { ...deps, caller: { kind: 'person', name: 'Sam' } } as unknown as RpcDeps;
    for (const m of ['code.list', 'code.read', 'code.save', 'code.commit', 'code.push', 'code.status'] as const) {
      await expect(dispatch(m, { repoId, path: 'README.md', message: 'x' }, theirs), m).rejects.toThrow("someone else's computer");
    }
  });
});

describe('find in files', { timeout: 30_000 }, () => {
  it('finds words where they are, and replaces them', async () => {
    let found = await call('code.search', { query: { text: 'rose' } });
    expect(found).toMatchObject({ files: 1, truncated: false });
    expect(found.hits).toEqual([
      { path: 'src/app.ts', line: 1, at: 13, length: 4, text: 'export const rose = 1;' },
      { path: 'src/app.ts', line: 2, at: 13, length: 4, text: 'export const Rose = 2;' },
    ]);
    found = await call('code.search', { query: { text: 'rose', matchCase: true } });
    expect(found.hits).toHaveLength(1);
    expect((await call('code.search', { query: { text: 'ros', word: true } })).hits).toHaveLength(0);
    expect((await call('code.search', { query: { text: '^#', regex: true, within: '.md' } })).hits).toHaveLength(1);
    expect(await call('code.replace', { query: { text: '(r|R)ose', regex: true, matchCase: true }, with: '$1osa', paths: ['src/app.ts'] })).toEqual({ files: 1, places: 2, skipped: [] });
    expect(disk('src/app.ts')).toBe('export const rosa = 1;\nexport const Rosa = 2;\n');
    // Without a pattern, a dollar is a dollar.
    await call('code.replace', { query: { text: 'rosa', matchCase: true }, with: '$&$1', paths: ['src/app.ts'] });
    expect(disk('src/app.ts')).toContain('const $&$1 = 1');
  });
  it('refuses a broken pattern, and gives up on one that takes for ever', async () => {
    expect(() => patternOf({ text: '(', regex: true })).toThrow('isn’t finished');
    expect(patternOf({ text: 'a\\-b', regex: true }).test('a-b')).toBe(true);
    writeFileSync(join(folder, 'slow.txt'), `${'a'.repeat(40)}!`);
    await expect(call('code.search', { query: { text: '^(a+)+$', regex: true, within: 'slow' } })).rejects.toThrow('takes too long');
  }, 20_000);
});

describe('git', { timeout: 60_000 }, () => {
  it('reads every kind of change', () => {
    const s = parseStatus(
      ['# branch.oid abc', '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1', '1 M. N... 100644 100644 100644 a a b.txt', '1 .D N... 100644 100644 000000 a a gone file.txt', '2 R. N... 100644 100644 100644 a a R100 new.txt', 'old.txt', 'u UU N... 100644 100644 100644 100644 a b c both.txt', '? fresh.txt', ''].join('\0'),
    );
    expect(s).toMatchObject({ branch: 'main', ahead: 2, behind: 1 });
    expect(s.files).toEqual([
      { path: 'b.txt', from: null, staged: 'M', unstaged: null },
      { path: 'both.txt', from: null, staged: null, unstaged: '!' },
      { path: 'fresh.txt', from: null, staged: null, unstaged: 'U' },
      { path: 'gone file.txt', from: null, staged: null, unstaged: 'D' },
      { path: 'new.txt', from: 'old.txt', staged: 'R', unstaged: null },
    ]);
  });

  it('stages, commits what is staged, takes a commit back, and discards', async () => {
    writeFileSync(join(folder, 'README.md'), 'changed\n');
    writeFileSync(join(folder, 'src', 'app.ts'), 'changed\n');
    writeFileSync(join(folder, 'fresh.txt'), 'new\n');
    let s = await call('code.stage', { paths: ['README.md', 'fresh.txt'], on: true });
    expect(s.files.map((f) => [f.path, f.staged, f.unstaged])).toEqual([
      ['fresh.txt', 'A', null],
      ['README.md', 'M', null],
      ['src/app.ts', null, 'M'],
    ]);
    s = await call('code.stage', { paths: ['fresh.txt'], on: false });
    expect(s.files.find((f) => f.path === 'fresh.txt')).toMatchObject({ staged: null, unstaged: 'U' });
    s = await call('code.commit', { message: 'Say more' });
    expect(s).toMatchObject({ ahead: 1, behind: 0 });
    expect(s.files.map((f) => f.path)).toEqual(['fresh.txt', 'src/app.ts']);
    await expect(call('code.commit', { message: 'Again' })).rejects.toThrow('nothing to commit');
    await expect(call('code.commit', { message: ' ' })).rejects.toThrow('a few words');
    const { commits } = await call('code.log', {});
    expect(commits.map((c) => [c.subject, c.local, c.files])).toEqual([
      ['Say more', true, ['README.md']],
      ['first', false, ['.gitignore', 'README.md', 'src/app.ts']],
    ]);
    const undone = await call('code.uncommit', {});
    expect(undone.message).toBe('Say more');
    expect(undone.status.ahead).toBe(0);
    expect(disk('README.md')).toBe('changed\n');
    await expect(call('code.uncommit', {})).rejects.toThrow('already on');

    const { status, left } = await call('code.discard', { paths: ['README.md', 'src/app.ts', 'fresh.txt'] });
    expect(left).toEqual(['fresh.txt']);
    expect(disk('README.md')).toContain('# Garden');
    expect(disk('fresh.txt')).toBe('new\n');
    expect(status.files.map((f) => f.path)).toEqual(['fresh.txt']);
    expect((await call('code.before', { path: 'README.md' })).text).toContain('# Garden');
    expect((await call('code.before', { path: 'fresh.txt' })).text).toBeNull();
  });

  it('makes a branch, moves between them, and keeps changes that would be lost', async () => {
    let s = await call('code.switch', { name: 'roses', make: true });
    expect(s).toMatchObject({ branch: 'roses', upstream: null });
    writeFileSync(join(folder, 'README.md'), 'roses\n');
    await call('code.commit', { message: 'Roses', all: true });
    writeFileSync(join(folder, 'README.md'), 'not committed\n');
    await expect(call('code.switch', { name: 'main' })).rejects.toThrow('README.md is different on main');
    expect(disk('README.md')).toBe('not committed\n');
    await call('code.discard', { paths: ['README.md'] });
    s = await call('code.switch', { name: 'main' });
    expect(s.branch).toBe('main');
    await expect(call('code.switch', { name: 'roses', make: true })).rejects.toThrow('already a branch');
    await expect(call('code.switch', { name: '--orphan' })).rejects.toThrow('branch name');
    await expect(call('code.switch', { name: 'nowhere' })).rejects.toThrow('no branch called nowhere');
    // Newest first, but both can be from the same second here.
    expect((await call('code.branches', {})).branches.map((b) => [b.name, b.current, b.remote]).sort()).toEqual([
      ['main', true, false],
      ['roses', false, false],
    ]);
  });

  it('pushes, pulls, and tells a clash plainly', async () => {
    await call('code.switch', { name: 'tulips', make: true });
    writeFileSync(join(folder, 'tulips.txt'), 'red\n');
    await call('code.commit', { message: 'Tulips', all: true });
    let s = await call('code.push', {});
    expect(s).toMatchObject({ upstream: 'origin/tulips', ahead: 0, behind: 0 });
    expect(sh(origin, 'log', '--format=%s', 'tulips')).toContain('Tulips');

    // Sam changes the same branch.
    sh(sam, 'fetch', '-q');
    sh(sam, 'switch', '-q', 'tulips');
    writeFileSync(join(sam, 'sam.txt'), 'hello\n');
    sh(sam, 'add', '-A');
    sh(sam, 'commit', '-qm', 'From Sam');
    sh(sam, 'push', '-q');
    expect((await call('code.fetch', {})).behind).toBe(1);
    writeFileSync(join(folder, 'mine.txt'), 'x\n');
    await call('code.commit', { message: 'Mine', all: true });
    await expect(call('code.push', {})).rejects.toThrow('has commits you don’t have yet. Pull them');
    expect(await call('code.pull', {})).toMatchObject({ result: { did: 'pulled', commits: 1 }, status: { behind: 0 } });
    expect(disk('sam.txt')).toBe('hello\n');
    s = await call('code.push', {});
    expect(s.ahead).toBe(0);
    expect((await call('code.pull', {})).result).toEqual({ did: 'nothing' });

    // Both change one line.
    sh(sam, 'pull', '-q');
    writeFileSync(join(sam, 'tulips.txt'), 'yellow\n');
    sh(sam, 'commit', '-qam', 'Yellow');
    sh(sam, 'push', '-q');
    writeFileSync(join(folder, 'tulips.txt'), 'white\n');
    await expect(call('code.pull', {})).rejects.toThrow('tulips.txt changed on the shared copy too');
    expect(disk('tulips.txt')).toBe('white\n');
    await call('code.commit', { message: 'White', all: true });
    let out = await call('code.pull', {});
    expect(out.result).toEqual({ did: 'clash', files: ['tulips.txt'], from: 'the shared copy', who: 'Sam', yours: 'white', theirs: 'yellow' });
    expect(out.status).toMatchObject({ merging: false, files: [], ahead: 1, behind: 1 });
    expect(disk('tulips.txt')).toBe('white\n');

    // By hand: the marks are in the file, the commit waits, and it can be stopped.
    out = await call('code.pull', { clash: 'hand' });
    expect(out.result).toEqual({ did: 'settle', files: ['tulips.txt'] });
    expect(out.status).toMatchObject({ merging: true });
    expect(disk('tulips.txt')).toContain('<<<<<<<');
    await expect(call('code.commit', { message: 'Done', all: true })).rejects.toThrow('still has lines from both sides');
    s = await call('code.stopMerge', {});
    expect(s.merging).toBe(false);
    expect(disk('tulips.txt')).toBe('white\n');

    out = await call('code.pull', { clash: 'theirs' });
    expect(out.result.did).toBe('pulled');
    expect(disk('tulips.txt')).toBe('yellow\n');
    await call('code.push', {});
    expect(sh(origin, 'log', '--format=%s', 'tulips')).toContain('Yellow');
  });

  it('edits an agent’s own copy without moving its branch', async () => {
    await expect(call('code.list', { threadId })).rejects.toThrow('hasn’t worked in garden yet');
    await deps.repos.ensureWorktree(repoId, threadId);
    expect(await call('code.open', { threadId })).toMatchObject({ agent: true });
    const f = await call('code.read', { threadId, path: 'README.md' });
    await call('code.save', { threadId, path: 'README.md', text: 'theirs\n', hash: f.hash });
    expect(disk('README.md')).toContain('# Garden');
    expect((await call('code.status', { threadId })).files).toHaveLength(1);
    await expect(call('code.switch', { threadId, name: 'main' })).rejects.toThrow('stays on its branch');
    expect((await call('code.branches', {})).branches.find((b) => b.threadId === threadId)?.name).toBe(`lob/${threadId}`);
  });
});
