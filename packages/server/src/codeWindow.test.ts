import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MethodName, MethodParams, MethodResults } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { cloneUrl, folderName } from './codeProjects.js';
import { RepoManager } from './git.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * What Lobstack Code's window does beyond editing: projects in and out,
 * branches with work on them, a coding agent's changes, and trying Astac.
 * Real git, a real disk, and a GitHub that is a function.
 */

const IDENT = ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com'];
const sh = (cwd: string, ...args: string[]): string => execFileSync('git', [...IDENT, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let top: string;
let folder: string;
let origin: string;
let store: Store;
let deps: RpcDeps;
let repoId: string;
let threadId: string;
let hub: (url: string, init: RequestInit) => { status: number; body: unknown };
let asked: string[];
const rpc = <M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M]> => dispatch(method, params, deps) as Promise<MethodResults[M]>;
const call = <M extends MethodName>(method: M, params: Omit<MethodParams[M] & object, 'repoId'>): Promise<MethodResults[M]> => rpc(method, { repoId, ...params } as MethodParams[M]);
const at = (p: string): string => join(folder, p);
const disk = (p: string): string => readFileSync(at(p), 'utf8');
const copy = (p: string): string => join(top, 'repos', repoId, 'wt', threadId, p);

beforeEach(async () => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'lob-window-')));
  process.env.HARNESS_CODE_DIR = join(top, 'Code');
  origin = join(top, 'origin.git');
  folder = join(top, 'garden');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', folder]);
  mkdirSync(at('src'));
  writeFileSync(at('README.md'), '# Garden\n\none\ntwo\nthree\n');
  writeFileSync(at('src/app.ts'), 'export const rose = 1;\n');
  sh(folder, 'add', '-A');
  sh(folder, 'commit', '-qm', 'first');
  sh(folder, 'remote', 'add', 'origin', origin);
  sh(folder, 'push', '-qu', 'origin', 'main');
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const repos = new RepoManager(store, join(top, 'repos'), () => null);
  repoId = store.repos.create({ name: 'garden', remoteUrl: folder, defaultBranch: 'main', kind: 'local' }).id;
  await repos.clone(repoId);
  const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
  threadId = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 'Plant' }).id;
  hub = () => ({ status: 404, body: {} });
  asked = [];
  const webFetch = (async (url: string, init: RequestInit) => {
    asked.push(`${init.method ?? 'GET'} ${url.replace('https://api.github.com', '')}`);
    const r = hub(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  deps = {
    store, repos, webFetch, bus: new EventBus(), vault: { get: async (k: string) => (k === 'gh' ? { token: 'tok' } : {}) },
    orchestrator: { astacPrograms: () => join(top, 'astac'), handedOver: () => undefined }, connectors: { appTools: async () => [] },
  } as unknown as RpcDeps;
});
afterEach(() => {
  delete process.env.HARNESS_CODE_DIR;
  rmSync(top, { recursive: true, force: true });
});
const connect = (): void => {
  const c = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'http', config: { owner: 'acme' } } as never);
  store.connectors.update(c.id, { credentialRef: 'gh' } as never);
};

describe('only the owner', () => {
  it('is let in to any of it', async () => {
    deps = { ...deps, caller: { kind: 'person', personId: 'p1' } } as unknown as RpcDeps;
    await expect(rpc('code.projects', {})).rejects.toThrow(/someone else’s|someone else's/);
    await expect(call('code.settle', { threadId, path: 'a', id: 'x', yes: true })).rejects.toThrow(/someone else/);
    await expect(rpc('code.github', {})).rejects.toThrow(/someone else/);
    await expect(rpc('code.astacInstall', { text: '', go: true })).rejects.toThrow(/someone else/);
  });
});

describe('projects', () => {
  it('makes one, with a history and something to run', async () => {
    const { repo, open } = await rpc('code.newProject', { name: 'Late invoices', kind: 'agent' });
    expect(open).toBe('late-invoices.astc');
    expect(repo).toMatchObject({ name: 'Late invoices', state: 'ready' });
    const s = await rpc('code.status', { repoId: repo.id });
    expect(s).toMatchObject({ branch: 'main', files: [] });
    const { text } = await rpc('code.read', { repoId: repo.id, path: open });
    expect(text).toContain('agent LateInvoices {');
    expect((await rpc('code.astacCheck', { text: text! })).ok).toBe(true);
    // The same name again is another folder, not the same one written over.
    const two = await rpc('code.newProject', { name: 'Late invoices', kind: 'empty' });
    expect(two.repo.remoteUrl).not.toBe(repo.remoteUrl);
    expect(two.repo.name).toBe('Late invoices 2');
  });

  it('opens a folder with no git, edits it, and starts its history when asked', async () => {
    const plain = join(top, 'plain');
    mkdirSync(join(plain, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(plain, 'node_modules', 'x', 'i.js'), 'rose');
    writeFileSync(join(plain, 'a.txt'), 'a rose\n');
    const repo = await rpc('code.openFolder', { path: plain });
    const p = { repoId: repo.id };
    expect((await rpc('code.open', p)).tracked).toBe(false);
    expect(await rpc('code.status', p)).toMatchObject({ untracked: true, files: [] });
    expect((await rpc('code.files', p)).files).toEqual(['a.txt']);
    expect((await rpc('code.search', { ...p, query: { text: 'rose' } })).hits.map((h) => h.path)).toEqual(['a.txt']);
    await expect(rpc('code.handOver', { ...p, threadId })).rejects.toThrow(/tracking changes/);
    expect(await rpc('code.track', p)).toMatchObject({ branch: 'main', files: [] });
    expect(store.repos.get(repo.id)!.state).toBe('ready');
    expect((await rpc('code.openFolder', { path: plain })).id).toBe(repo.id);
  });

  it('copies one in, and gives back the one that is here already', async () => {
    expect(cloneUrl('acme/app')).toBe('https://github.com/acme/app');
    expect(cloneUrl('github.com/acme/app/')).toBe('https://github.com/acme/app');
    expect(cloneUrl('git@github.com:acme/app.git')).toBe('https://github.com/acme/app.git');
    for (const no of ['app', 'https://me:pw@github.com/a/b', 'ftp://x.com/a/b', 'http://x.com/a/b']) expect(() => cloneUrl(no), no).toThrow(/address/);
    expect(folderName('../../etc')).toBe('etc');
    sh(folder, 'remote', 'set-url', 'origin', 'https://github.com/acme/garden.git');
    expect((await rpc('code.clone', { url: 'https://github.com/Acme/garden' })).id).toBe(repoId);
    expect((await rpc('code.projects', {})).projects[0]).toMatchObject({ github: 'acme/garden', branch: 'main', tracked: true, problem: null });
  });
});

describe('branches', () => {
  it('leaves changes on the branch they were made on, and puts them back', async () => {
    await call('code.switch', { name: 'work', make: true });
    writeFileSync(at('README.md'), 'mine\n');
    writeFileSync(at('new.txt'), 'new\n');
    expect(await call('code.switch', { name: 'main', leave: true })).toMatchObject({ branch: 'main', files: [] });
    expect(existsSync(at('new.txt'))).toBe(false);
    expect((await call('code.branches', {})).branches.find((b) => b.name === 'work')!.waiting).toBe(true);
    expect((await call('code.branch', { do: 'delete', name: 'work' })).done).toBe(false);
    // Bringing other changes to it would mix the two.
    writeFileSync(at('src/app.ts'), 'other\n');
    await expect(call('code.switch', { name: 'work' })).rejects.toThrow(/waiting there already/);
    const s = await call('code.switch', { name: 'work', leave: true });
    expect(s.files.map((f) => f.path)).toEqual(['new.txt', 'README.md']);
    expect(disk('README.md')).toBe('mine\n');
    expect(sh(folder, 'stash', 'list')).toBe('');
  });

  it('says what can’t come along', async () => {
    await call('code.switch', { name: 'work', make: true });
    writeFileSync(at('README.md'), 'theirs\n');
    await call('code.commit', { message: 'x', all: true });
    await call('code.switch', { name: 'main' });
    writeFileSync(at('README.md'), 'mine\n');
    writeFileSync(at('src/app.ts'), 'mine\n');
    expect((await call('code.clashes', { name: 'work' })).files).toEqual(['README.md']);
  });

  it('deletes one, asks first when its commits are nowhere else, and can put it back', async () => {
    await call('code.switch', { name: 'work', make: true });
    await call('code.switch', { name: 'main' });
    expect(await call('code.branch', { do: 'delete', name: 'work' })).toMatchObject({ done: true, only: 0 });
    await call('code.switch', { name: 'work', make: true });
    writeFileSync(at('a.txt'), 'a');
    await call('code.commit', { message: 'only here', all: true });
    await expect(call('code.branch', { do: 'delete', name: 'work' })).rejects.toThrow(/on that branch/);
    await call('code.switch', { name: 'main' });
    const no = await call('code.branch', { do: 'delete', name: 'work' });
    expect(no).toMatchObject({ done: false, only: 1 });
    expect((await call('code.branch', { do: 'delete', name: 'work', sure: true })).done).toBe(true);
    await call('code.branch', { do: 'restore', name: 'work', sha: no.sha });
    expect((await call('code.branches', {})).branches.map((b) => b.name)).toContain('work');
  });
});

describe('commits and pulls', () => {
  it('commits the files that are ticked and nothing else', async () => {
    writeFileSync(at('README.md'), 'one\n');
    writeFileSync(at('new.txt'), 'new\n');
    writeFileSync(at('src/app.ts'), 'left out\n');
    sh(folder, 'add', 'src/app.ts');
    const s = await call('code.commit', { message: 'two of them', paths: ['README.md', 'new.txt'] });
    expect(s.files).toMatchObject([{ path: 'src/app.ts', staged: 'M' }]);
    expect((await call('code.log', {})).commits[0]!.files.sort()).toEqual(['README.md', 'new.txt']);
  });

  const theirs = async (text: string): Promise<void> => {
    const sam = join(top, 'sam');
    sh(top, 'clone', '-q', origin, sam);
    writeFileSync(join(sam, 'README.md'), text);
    sh(sam, 'commit', '-qam', 'from Sam');
    sh(sam, 'push', '-q');
  };
  it('shows what is coming, whose it is, and keeps both when told to', async () => {
    await theirs('# Garden\n\none\nSam’s\nthree\n');
    writeFileSync(at('README.md'), '# Garden\n\none\nmine\nthree\n');
    await call('code.commit', { message: 'mine', all: true });
    await call('code.fetch', {});
    expect((await call('code.log', {})).coming.map((c) => c.subject)).toEqual(['from Sam']);
    const { result } = await call('code.pull', {});
    expect(result).toMatchObject({ did: 'clash', files: ['README.md'], who: 'Sam', yours: 'mine', theirs: 'Sam’s' });
    expect(disk('README.md')).toContain('mine');
    const both = await call('code.pull', { clash: 'both' });
    expect(both.result.did).toBe('pulled');
    expect(disk('README.md')).toBe('# Garden\n\none\nmine\nSam’s\nthree\n');
    expect(both.status).toMatchObject({ files: [], merging: false });
  });
});

describe('a coding agent', () => {
  it('gets the project as it is now, and changes it only through a yes', async () => {
    writeFileSync(at('src/app.ts'), 'export const rose = 2;\n');
    writeFileSync(at('draft.txt'), 'not committed\n');
    await call('code.handOver', { threadId });
    expect(readFileSync(copy('src/app.ts'), 'utf8')).toBe('export const rose = 2;\n');
    expect(readFileSync(copy('draft.txt'), 'utf8')).toBe('not committed\n');
    expect((await call('code.proposals', { threadId })).proposals).toEqual([]);

    writeFileSync(copy('src/app.ts'), 'export const rose = 3;\n');
    writeFileSync(copy('made.ts'), 'export {};\n');
    rmSync(copy('README.md'));
    // Committed on its own branch or not, it is still a change here.
    sh(copy('.'), 'add', 'made.ts');
    sh(copy('.'), 'commit', '-qm', 'agent');
    const { proposals } = await call('code.proposals', { threadId });
    expect(proposals.map((x) => [x.path, x.before, x.after])).toEqual([
      ['README.md', '# Garden\n\none\ntwo\nthree\n', null],
      ['made.ts', null, 'export {};\n'],
      ['src/app.ts', 'export const rose = 2;\n', 'export const rose = 3;\n'],
    ]);
    expect(disk('src/app.ts')).toBe('export const rose = 2;\n');

    const of = (path: string): string => proposals.find((x) => x.path === path)!.id;
    expect(await call('code.settle', { threadId, path: 'src/app.ts', id: of('src/app.ts'), yes: true })).toEqual({ ok: true });
    expect(await call('code.settle', { threadId, path: 'made.ts', id: of('made.ts'), yes: true })).toEqual({ ok: true });
    expect(await call('code.settle', { threadId, path: 'README.md', id: of('README.md'), yes: false })).toEqual({ ok: true });
    expect(disk('src/app.ts')).toBe('export const rose = 3;\n');
    expect(disk('made.ts')).toBe('export {};\n');
    expect(existsSync(copy('README.md'))).toBe(true);
    expect((await call('code.proposals', { threadId })).proposals).toEqual([]);
    expect((await call('code.sessions', {})).sessions).toMatchObject([{ threadId, title: 'Plant', added: 2, removed: 1 }]);
    // The person's own git saw files change and nothing else.
    expect(sh(folder, 'log', '--format=%s')).toBe('first\n');
  });

  it('never writes over what the person did meanwhile, or puts in what they weren’t shown', async () => {
    await call('code.handOver', { threadId });
    writeFileSync(copy('src/app.ts'), 'agent\n');
    const [one] = (await call('code.proposals', { threadId })).proposals;
    writeFileSync(copy('src/app.ts'), 'agent again\n');
    expect(await call('code.settle', { threadId, path: 'src/app.ts', id: one!.id, yes: true })).toEqual({ ok: false, why: 'changed' });
    const [two] = (await call('code.proposals', { threadId })).proposals;
    writeFileSync(at('src/app.ts'), 'mine\n');
    expect(await call('code.settle', { threadId, path: 'src/app.ts', id: two!.id, yes: true })).toEqual({ ok: false, why: 'moved' });
    expect(disk('src/app.ts')).toBe('mine\n');
    // Asked again, it starts from what the person has.
    await call('code.handOver', { threadId });
    expect(readFileSync(copy('src/app.ts'), 'utf8')).toBe('mine\n');
  });

  it('keeps a change that is still waiting when it is asked something else', async () => {
    await call('code.handOver', { threadId });
    writeFileSync(copy('src/app.ts'), 'agent\n');
    writeFileSync(at('README.md'), 'mine\n');
    await call('code.handOver', { threadId });
    expect((await call('code.proposals', { threadId })).proposals.map((x) => [x.path, x.after])).toEqual([['src/app.ts', 'agent\n']]);
    expect(readFileSync(copy('README.md'), 'utf8')).toBe('mine\n');
  });
});

describe('GitHub', () => {
  it('says there is no connection, and lists what one can see', async () => {
    expect(await rpc('code.github', {})).toEqual({ login: null, repos: [] });
    connect();
    sh(folder, 'remote', 'set-url', 'origin', 'https://github.com/acme/garden.git');
    hub = () => ({ status: 200, body: [{ full_name: 'acme/garden', description: 'Roses', private: true, pushed_at: '2026-12-01T00:00:00Z', updated_at: '', html_url: 'https://github.com/acme/garden' }, { full_name: 'acme/shed', description: null, private: false, pushed_at: null, updated_at: '2026-01-01T00:00:00Z', html_url: 'https://github.com/acme/shed' }] });
    const all = await rpc('code.github', {});
    expect(all).toMatchObject({ login: 'acme', repos: [{ name: 'acme/garden', repoId }, { name: 'acme/shed', repoId: null }] });
    expect((await rpc('code.github', { q: 'ros' })).repos).toHaveLength(1);
  });

  const pull = { number: 7, title: 'Roses', html_url: 'https://github.com/acme/garden/pull/7', state: 'open', merged_at: null, base: { ref: 'main' }, head: { sha: 'abc' } };
  it('opens a pull request once the commits are there, says how its checks are, and merges exactly it', async () => {
    connect();
    await call('code.switch', { name: 'roses', make: true });
    writeFileSync(at('a.txt'), 'a');
    await call('code.commit', { message: 'roses', all: true });
    sh(folder, 'remote', 'set-url', 'origin', 'https://github.com/acme/garden.git');
    await expect(call('code.openPr', { title: 'Roses', body: '' })).rejects.toThrow(/Send your commits first/);
    sh(folder, 'update-ref', 'refs/remotes/origin/roses', 'HEAD');
    let status = 'in_progress';
    let sent: Record<string, unknown> = {};
    hub = (url, init) => {
      if (init.method === 'POST' || init.method === 'PUT') sent = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (/check-runs/.test(url)) return { status: 200, body: { check_runs: [{ status, conclusion: status === 'completed' ? 'success' : null }] } };
      if (/\/status$/.test(url)) return { status: 200, body: { state: 'pending', total_count: 0 } };
      if (/\/merge$/.test(url)) return { status: 200, body: { merged: true } };
      if (/\/pulls/.test(url)) return init.method === 'POST' ? { status: 201, body: pull } : { status: 200, body: [pull] };
      return { status: 200, body: { default_branch: 'main' } };
    };
    expect(await call('code.openPr', { title: 'Roses', body: 'why' })).toMatchObject({ number: 7, into: 'main', checks: 'running' });
    expect(sent).toMatchObject({ head: 'roses', base: 'main', title: 'Roses', body: 'why' });
    status = 'completed';
    expect(await call('code.pr', {})).toMatchObject({ number: 7, state: 'open', checks: 'passed' });
    await expect(call('code.mergePr', { number: 8 })).rejects.toThrow(/isn’t this branch’s/);
    expect(await call('code.mergePr', { number: 7 })).toMatchObject({ state: 'merged' });
    expect(sent).toEqual({ sha: 'abc' });
    expect(asked.filter((a) => /^PUT/.test(a))).toEqual(['PUT /repos/acme/garden/pulls/7/merge']);
  });

  it('puts a project there: a new repository, joined and sent', async () => {
    connect();
    sh(folder, 'remote', 'remove', 'origin');
    const fresh = join(top, 'fresh.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', fresh]);
    hub = (_url, init) => (JSON.parse(String(init.body)).name === 'taken' ? { status: 422, body: { message: 'name already exists' } } : { status: 201, body: { full_name: 'acme/garden', clone_url: fresh, html_url: 'https://github.com/acme/garden' } });
    await expect(call('code.publish', { name: 'taken', private: true })).rejects.toThrow(/already have a repository called taken/);
    expect(await call('code.publish', { name: 'garden', private: true })).toMatchObject({ ahead: 0, upstream: 'origin/main' });
    expect(sh(fresh, 'log', '--format=%s', 'main')).toBe('first\n');
    await expect(call('code.publish', { name: 'garden', private: true })).rejects.toThrow(/already goes to/);
  });
});

describe('Astac', () => {
  const LEDGER = `agent Ledger {
  uses files, pay
  limit spend $500 per run

  fn main() {
    for f in files.list("invoices") {
      ask "Pay {f}?" {
        pay.send!("Figma", $45.00, "for {f}")
        print("Paid {f}")
      } else {
        print("Left {f}")
      }
    }
  }
}
`;
  it('tries a program on the project’s own files, and does nothing for real', async () => {
    mkdirSync(at('invoices'));
    writeFileSync(at('invoices/a.txt'), 'Figma\n$45.00\n');
    writeFileSync(at('invoices/b.txt'), 'Fly\n$9.00\n');
    const first = await call('code.astacTry', { text: LEDGER, answers: '' });
    expect(first).toMatchObject({ ok: true, who: 'Ledger', ask: { question: 'Pay a.txt?', all: true }, stopped: null });
    const done = await call('code.astacTry', { text: LEDGER, answers: 'yn' });
    expect(done.ask).toBeNull();
    expect(done.out).toEqual(['Paid a.txt', 'Left b.txt']);
    expect(done.receipts.map((r) => r.status)).toContain('You approved');
    expect(sh(folder, 'status', '--porcelain', '--untracked-files=all').trim().split('\n')).toHaveLength(2);
  });

  it('says what is wrong and where, and runs a file’s own tests', async () => {
    const bad = await rpc('code.astacCheck', { text: 'agent X {' });
    expect(bad).toMatchObject({ ok: false, problems: [{ line: 1 }] });
    const t = await rpc('code.astacTest', { text: `${LEDGER}\ntest "does nothing with no invoices" {\n  trial.file("invoices/x.txt", "x")\n  trial.no()\n  Ledger.run()\n  expect not trial.did("pay.send $45.00 to Figma")\n}\n` });
    expect(t.tests).toMatchObject([{ ok: true }]);
  });

  it('uses the packages in the project, and an agent installed from it takes them along', async () => {
    const text = 'import "rates@1.0.0"\nimport "money@1.1.0" only percent\nagent Fees {\n  uses notify\n  fn main() { notify.tell("{percent($200, rate())}") }\n}\ntest "t" { Fees.run()\n expect trial.did("notify.tell \\"$14.00") }\n';
    expect((await rpc('code.astacCheck', { text })).problems[0]!.msg).toContain('"rates@1.0.0" isn\'t here');
    mkdirSync(at('packages'));
    writeFileSync(at('packages/rates@1.0.0.astc'), 'package "rates@1.0.0"\n// Ours.\n\nfn rate() -> Int { 7 }\n');
    expect(await call('code.astacCheck', { text })).toMatchObject({ ok: true });
    expect((await call('code.astacTest', { text })).tests).toMatchObject([{ ok: true }]);
    expect(await call('code.astacTry', { text, answers: '' })).toMatchObject({ ok: true, stopped: null });
    expect((await call('code.astacInstall', { text, go: true })).bot).toMatchObject({ name: 'Fees' });
    /* A problem inside one isn't on a line of the file that is open. */
    writeFileSync(at('packages/rates@1.0.0.astc'), 'package "rates@1.0.0"\n\n\nfn rate() -> Int { "7" }\n');
    expect((await call('code.astacCheck', { text })).problems).toMatchObject([{ line: 0, msg: expect.stringMatching(/^In rates@1\.0\.0, line 4: /) }]);
  });

  it('installs what was shown, as an agent, and only with go', async () => {
    const look = await rpc('code.astacInstall', { text: LEDGER });
    expect(look).toMatchObject({ bot: null, install: { fresh: true, agent: { name: 'Ledger', limit: '$500.00' } } });
    expect(store.bots.findByName('Ledger')).toBeFalsy();
    const { bot } = await rpc('code.astacInstall', { text: LEDGER, go: true });
    expect(bot).toMatchObject({ name: 'Ledger', runtime: 'astac:Ledger' });
    expect((await rpc('code.astacInstall', { text: LEDGER })).install).toMatchObject({ fresh: false, more: [] });
  });
});

describe('packages', () => {
  it('searches where there is a search, and looks up a name where there isn’t', async () => {
    hub = (url) => (/npmjs/.test(url) ? { status: 200, body: { objects: [{ package: { name: 'zod', description: 'Schemas', version: '4.1.0' } }] } } : /pypi.org\/pypi\/requests/.test(url) ? { status: 200, body: { info: { name: 'requests', summary: 'HTTP', version: '2.32.0' } } } : { status: 404, body: {} });
    expect(await rpc('code.packages', { lang: 'TypeScript', q: 'zod' })).toEqual({ exact: false, packages: [{ name: 'zod', about: 'Schemas', version: '4.1.0', lang: 'TypeScript' }] });
    expect((await rpc('code.packages', { lang: 'Python', q: 'requests' })).packages[0]!.name).toBe('requests');
    expect(await rpc('code.packages', { lang: 'Python', q: 'no-such-thing-here' })).toEqual({ exact: true, packages: [] });
    const n = asked.length;
    expect((await rpc('code.packages', { lang: 'Python', q: '../x' })).packages).toEqual([]);
    expect(asked).toHaveLength(n);
  });
});
