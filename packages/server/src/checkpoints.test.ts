import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Checkpoints } from './checkpoints.js';

/** A real repository with a real working copy, the way RepoManager leaves one. */
let root: string;
let wt: string;
let cp: Checkpoints;
const sh = (args: string[], cwd = wt): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  });
const write = (p: string, text: string): void => {
  mkdirSync(join(wt, p, '..'), { recursive: true });
  writeFileSync(join(wt, p), text);
};
const read = (p: string): string => readFileSync(join(wt, p), 'utf8');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'checkpoints-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  sh(['init', '-q', '-b', 'main'], origin);
  writeFileSync(join(origin, 'README.md'), 'hello\n');
  writeFileSync(join(origin, 'app.ts'), 'export const a = 1;\n');
  writeFileSync(join(origin, '.gitignore'), 'node_modules/\n.env\n');
  sh(['add', '-A'], origin);
  sh(['commit', '-qm', 'init'], origin);
  wt = join(root, 'wt');
  sh(['worktree', 'add', '-q', '-b', 'lobstack/t1', wt], origin);
  cp = new Checkpoints(join(root, 'store'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('undo for the files a run changed', () => {
  it('puts back what the run changed, removes what it added, brings back what it deleted', async () => {
    write('node_modules/x/index.js', 'big dependency\n');
    expect(await cp.begin('run_1', wt)).toBe(true);
    write('README.md', 'hello, changed\n');
    write('src/new.ts', 'export const b = 2;\n');
    rmSync(join(wt, 'app.ts'));
    write('node_modules/x/index.js', 'reinstalled\n');
    await cp.seal('run_1');

    const plan = await cp.plan('run_1');
    expect(plan.state).toBe('available');
    expect(plan.files).toEqual(
      expect.arrayContaining([
        { path: 'README.md', change: 'changed' },
        { path: 'src/new.ts', change: 'added' },
        { path: 'app.ts', change: 'deleted' },
      ]),
    );
    expect(plan.files).toHaveLength(3); // ignored files are not the run's to undo
    expect(plan.changedSince).toEqual([]);
    expect(plan.committed).toBe(false);

    const done = await cp.undo('run_1');
    expect(done.skipped).toEqual([]);
    expect(done.restored.sort()).toEqual(['README.md', 'app.ts', 'src/new.ts']);
    expect(read('README.md')).toBe('hello\n');
    expect(read('app.ts')).toBe('export const a = 1;\n');
    expect(existsSync(join(wt, 'src/new.ts'))).toBe(false);
    expect(read('node_modules/x/index.js')).toBe('reinstalled\n');
    expect((await cp.plan('run_1')).state).toBe('undone');
    await expect(cp.undo('run_1')).rejects.toThrow(/already undone/);
    // The agent's checkout is untouched as a repository: no commit, nothing staged by us.
    expect(sh(['status', '--porcelain'])).toBe('');
  });

  it('leaves a file changed again since the run ended, and says so', async () => {
    await cp.begin('run_1', wt);
    write('README.md', 'by the agent\n');
    write('app.ts', 'export const a = 2;\n');
    await cp.seal('run_1');
    write('README.md', 'then the person edited it\n');

    const plan = await cp.plan('run_1');
    expect(plan.changedSince).toEqual(['README.md']);
    const done = await cp.undo('run_1');
    expect(done).toEqual({ restored: ['app.ts'], skipped: ['README.md'] });
    expect(read('README.md')).toBe('then the person edited it\n');
    expect(read('app.ts')).toBe('export const a = 1;\n');
  });

  it("undoing one run leaves a later run's changes to other files alone", async () => {
    await cp.begin('run_1', wt);
    write('README.md', 'run one\n');
    await cp.seal('run_1');
    await cp.begin('run_2', wt);
    write('app.ts', 'export const a = 3;\n');
    await cp.seal('run_2');

    await cp.undo('run_1');
    expect(read('README.md')).toBe('hello\n');
    expect(read('app.ts')).toBe('export const a = 3;\n');
    expect((await cp.plan('run_2')).state).toBe('available');
  });

  it('a run that changed nothing keeps nothing and offers no Undo', async () => {
    await cp.begin('run_1', wt);
    await cp.seal('run_1');
    expect((await cp.plan('run_1')).state).toBe('none');
    expect(sh(['for-each-ref', 'refs/lobstack/'], join(root, 'store'))).toBe('');
  });

  it('a run never begun has no Undo, and seal is a no-op', async () => {
    await cp.seal('run_x');
    expect((await cp.plan('run_x')).state).toBe('none');
  });

  it('begin is taken once per run, however many changes the run makes', async () => {
    expect(await cp.begin('run_1', wt)).toBe(true);
    write('README.md', 'first change\n');
    expect(await cp.begin('run_1', wt)).toBe(true); // the second call must not re-snapshot after the change
    write('README.md', 'second change\n');
    await cp.seal('run_1');
    await cp.undo('run_1');
    expect(read('README.md')).toBe('hello\n');
  });

  it('says when the agent also committed: files go back, the commit stays', async () => {
    await cp.begin('run_1', wt);
    write('README.md', 'committed by the agent\n');
    sh(['commit', '-qam', 'agent commit']);
    await cp.seal('run_1');
    const plan = await cp.plan('run_1');
    expect(plan.committed).toBe(true);
    await cp.undo('run_1');
    expect(read('README.md')).toBe('hello\n');
    expect(sh(['log', '-1', '--format=%s'])).toBe('agent commit\n');
  });

  it('never throws or blocks when it cannot snapshot: the run just has no Undo', async () => {
    expect(await cp.begin('run_1', join(root, 'not-there'))).toBe(false);
    await cp.seal('run_1');
    expect((await cp.plan('run_1')).state).toBe('none');
  });

  it('puts back only what was picked, even a file changed since, and takes it back again', async () => {
    await cp.begin('run_1', wt);
    write('README.md', 'hello, changed\n');
    write('src/new.ts', 'export const b = 2;\n');
    await cp.seal('run_1');
    write('README.md', 'and by me\n');
    const tossed: string[] = [];
    const toss = async (path: string): Promise<void> => {
      tossed.push(path);
      rmSync(path);
    };
    await expect(cp.undo('run_1', { only: [], toss })).rejects.toThrow(/Pick something/);
    expect((await cp.undo('run_1', { only: ['README.md'], toss })).restored).toEqual(['README.md']);
    expect(read('README.md')).toBe('hello\n');
    expect(existsSync(join(wt, 'src/new.ts'))).toBe(true);
    expect(await cp.plan('run_1')).toMatchObject({ state: 'undone', back: 1 });
    expect(await cp.redo('run_1')).toBe(1);
    expect(read('README.md')).toBe('and by me\n');
    expect(await cp.plan('run_1')).toMatchObject({ state: 'available', changedSince: ['README.md'] });
    await cp.undo('run_1', { toss });
    expect(tossed).toHaveLength(1);
    expect(existsSync(join(wt, 'src/new.ts'))).toBe(false);
    await cp.redo('run_1');
    expect(read('src/new.ts')).toBe('export const b = 2;\n');
    await expect(cp.redo('run_1')).rejects.toThrow(/nothing to take back/);
  });

  it('forgets runs older than seven days', async () => {
    let now = Date.now();
    const timed = new Checkpoints(join(root, 'store'), () => now);
    await timed.begin('run_1', wt);
    write('README.md', 'x\n');
    await timed.seal('run_1');
    expect(await timed.prune()).toBe(0);
    now += 8 * 86_400_000;
    expect(await timed.prune()).toBe(2);
    expect((await timed.plan('run_1')).state).toBe('none');
  });

  it('binary files come back byte for byte', async () => {
    const bytes = Buffer.from([0, 255, 1, 254, 0, 10, 13, 0]);
    writeFileSync(join(wt, 'logo.bin'), bytes);
    sh(['add', 'logo.bin']);
    sh(['commit', '-qm', 'logo']);
    await cp.begin('run_1', wt);
    writeFileSync(join(wt, 'logo.bin'), Buffer.from('replaced'));
    await cp.seal('run_1');
    await cp.undo('run_1');
    expect(readFileSync(join(wt, 'logo.bin')).equals(bytes)).toBe(true);
  });
});
