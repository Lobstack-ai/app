import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CodeDebugState, MethodName, MethodParams, MethodResults } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { RepoManager } from './git.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { loadPty, TerminalHub } from './terminal.js';

/*
 * Run and Debug in Lobstack Code, for real: a real terminal, real Node and
 * real Python, stopped at real lines.
 */

const pty = await loadPty();
const python = ((): boolean => {
  for (const name of ['python3', 'python']) {
    try {
      execFileSync(name, ['--version'], { stdio: 'ignore' });
      return true;
    } catch {
      /* the next one */
    }
  }
  return false;
})();

const JS = `const bills = [120, 80, 45];

function total(list) {
  let sum = 0;
  for (const n of list) {
    sum += n;
  }
  return sum;
}

const answer = total(bills);
console.log('Total', answer);
`;
const PY = `import json

bills = {"a": 120, "b": 80}


def total(items):
    answer = 0
    for n in items.values():
        answer += n
    return answer


print("Total", total(json.loads(json.dumps(bills))))
`;

/** The kind of name people do give a folder: a space, and letters an address writes another way. */
const FOLDER = 'My ~garden #1 (é)';
let top: string;
let store: Store;
let deps: RpcDeps;
let hub: TerminalHub;
let repoId: string;
let said: string;
let ended: number | null;
/** What a person sees of it: Windows puts window titles and cursor moves between the words. */
// eslint-disable-next-line no-control-regex
const shown = (): string => said.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
let states: CodeDebugState[];
const call = <M extends MethodName>(method: M, params: Omit<MethodParams[M] & object, 'repoId'>): Promise<MethodResults[M]> => dispatch(method, { repoId, ...params } as MethodParams[M], deps) as Promise<MethodResults[M]>;
const until = async <T>(what: () => T | null | undefined | false, why: string): Promise<T> => {
  for (let i = 0; i < 400; i += 1) {
    const x = what();
    if (x) return x;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Never: ${why}. It said: ${said}. States: ${JSON.stringify(states.map((s) => s.state))}`);
};
type Paused = Extract<CodeDebugState, { state: 'paused' }>;
/** The next place it stops, after the ones already seen. */
let seen = 0;
const paused = async (): Promise<Paused> => {
  const p = await until(() => states.slice(seen).find((s): s is Paused => s.state === 'paused'), 'it stopped');
  seen = states.indexOf(p) + 1;
  return p;
};
const vars = async (runId: string, p: Paused, frame = 0): Promise<Record<string, string>> => Object.fromEntries((await call('code.vars', { runId, frame: p.frames[frame]!.id })).vars.map((v) => [v.name, v.value]));

beforeEach(async () => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'lob-run-')));
  const folder = join(top, FOLDER);
  mkdirSync(join(folder, 'src'), { recursive: true });
  writeFileSync(join(folder, 'src/total.js'), JS);
  writeFileSync(join(folder, 'src/total.ts'), JS.replace('(list)', '(list: number[]): number'));
  writeFileSync(join(folder, 'src/total.py'), PY);
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ scripts: { prestart: 'echo no', test: 'node --test', start: 'node src/total.js', 'bad name; rm': 'x' } }));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  hub = new TerminalHub(bus, pty);
  repoId = store.repos.create({ name: 'garden', remoteUrl: folder, defaultBranch: 'main', kind: 'local' }).id;
  deps = { store, bus, terminal: hub, repos: new RepoManager(store, join(top, 'repos'), () => null), config: { dataDir: join(top, 'data') } } as unknown as RpcDeps;
  said = '';
  ended = null;
  states = [];
  seen = 0;
  bus.onAny((event, data) => {
    if (event === 'terminal.data') said += (data as { data: string }).data;
    if (event === 'terminal.exit') ended = (data as { exitCode: number }).exitCode;
    if (event === 'code.debug') states.push(data as CodeDebugState);
  });
});
afterEach(async () => {
  await hub.closeAll();
  await rm(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
});

describe('how a project runs', () => {
  it('offers the file in front, then what the project says it does', async () => {
    const { ways } = await call('code.ways', { path: 'src/total.js' });
    expect(ways.map((w) => [w.id, w.kind, w.debug])).toEqual([
      ['file', 'file', true],
      ['npm::start', 'script', false],
      ['npm::test', 'test', false],
    ]);
    expect(ways[0]!.label).toBe('Run total.js');
    expect((await call('code.ways', { path: 'package.json' })).ways.map((w) => w.id)).toEqual(['npm::start', 'npm::test']);
  });
  it('is for the owner only', async () => {
    const guest = { ...deps, caller: { kind: 'person', id: 'x' } } as unknown as RpcDeps;
    for (const m of ['code.ways', 'code.run', 'code.stop', 'code.step', 'code.stops', 'code.vars', 'code.say'] as const) {
      await expect(dispatch(m, { repoId, way: 'file', path: 'src/total.js', runId: 'x' } as never, guest)).rejects.toThrow(/someone else's computer/);
    }
  });
});

describe.skipIf(!pty)('running', () => {
  it('runs JavaScript, TypeScript and a script, and says how each ended', async () => {
    for (const [way, path] of [['file', 'src/total.js'], ['file', 'src/total.ts'], ['npm::start', undefined]] as const) {
      said = '';
      ended = null;
      const { run } = await call('code.run', { way, ...(path ? { path } : {}) });
      expect(run.run).toMatchObject({ way, debug: false });
      await until(() => ended !== null, `${way} ended`);
      expect(ended).toBe(0);
      expect(shown()).toContain('Total');
      expect(shown()).toContain('245');
    }
    // One at a time: the ones before are gone.
    expect(hub.list()).toHaveLength(1);
  }, 30_000);
  it('stops one that would go on for ever', async () => {
    writeFileSync(join(top, FOLDER, 'src/on.js'), "setInterval(() => {}, 1000);\nconsole.log('up');\n");
    const { run } = await call('code.run', { way: 'file', path: 'src/on.js' });
    await until(() => shown().includes('up'), 'it started');
    await call('code.stop', { runId: run.terminalId });
    await until(() => ended !== null, 'it stopped');
  }, 20_000);
});

describe.skipIf(!pty)('debugging', () => {
  for (const file of ['src/total.js', 'src/total.ts']) {
    it(`stops ${file} at a line, looks, steps and goes on`, async () => {
      const { run } = await call('code.run', { way: 'file', path: file, debug: true, stops: [{ path: file, line: 6 }] });
      const runId = run.terminalId;
      const one = await paused();
      expect(one).toMatchObject({ runId, why: 'line', frames: [{ name: 'total', path: file, line: 6 }, { path: file, line: 11 }] });
      expect(await vars(runId, one)).toMatchObject({ n: '120', sum: '0', list: '[120, 80, 45]' });
      expect(await vars(runId, one, 1)).toMatchObject({ bills: '[120, 80, 45]' });
      expect(await vars(runId, one)).not.toHaveProperty('require');
      const list = (await call('code.vars', { runId, frame: one.frames[0]!.id })).vars.find((v) => v.name === 'list')!;
      expect((await call('code.vars', { runId, frame: one.frames[0]!.id, ref: list.ref! })).vars.map((v) => v.value)).toEqual(['120', '80', '45', '3']);
      expect(await call('code.say', { runId, frame: one.frames[0]!.id, text: 'sum + n * 2' })).toMatchObject({ value: '240', bad: false });
      expect(await call('code.say', { runId, frame: one.frames[0]!.id, text: 'nope' })).toMatchObject({ bad: true });
      await call('code.step', { runId, do: 'over' });
      expect(await paused()).toMatchObject({ why: 'step' });
      await call('code.stops', { runId, stops: [{ path: file, line: 12 }] });
      await call('code.step', { runId, do: 'go' });
      const end = await paused();
      expect(end).toMatchObject({ why: 'line', frames: [{ path: file, line: 12 }] });
      expect(await vars(runId, end)).toMatchObject({ answer: '245' });
      await call('code.step', { runId, do: 'go' });
      await until(() => ended !== null, 'it ended');
      expect(ended).toBe(0);
      expect(shown()).toContain('245');
      expect(shown()).not.toMatch(/ebugger/);
      expect(states.at(-1)).toMatchObject({ state: 'ended' });
    }, 30_000);
  }
  it('finds its lines in a folder that goes by another name', async () => {
    // Windows gives long names a short one as well, and people keep projects behind links.
    const link = join(top, 'link');
    symlinkSync(join(top, FOLDER), link, 'junction');
    repoId = store.repos.create({ name: 'linked', remoteUrl: link, defaultBranch: 'main', kind: 'local' }).id;
    for (const [path, line] of [['src/total.js', 6], ...(python ? [['src/total.py', 9] as const] : [])] as const) {
      ended = null;
      const { run } = await call('code.run', { way: 'file', path, debug: true, stops: [{ path, line }] });
      expect(await paused()).toMatchObject({ why: 'line', frames: [{ name: 'total', path, line }, { path }] });
      await call('code.stop', { runId: run.terminalId });
      await until(() => ended !== null, 'it stopped');
    }
    // Each language may take the 30 seconds the app gives it to start.
  }, 90_000);
  it('with nowhere to stop, starts at the first line; and stops where a program breaks', async () => {
    writeFileSync(join(top, FOLDER, 'src/broken.js'), "const user = null;\nconsole.log('before');\nconsole.log(user.name);\n");
    const { run } = await call('code.run', { way: 'file', path: 'src/broken.js', debug: true });
    expect(await paused()).toMatchObject({ why: 'start', frames: [{ line: 1 }] });
    await call('code.step', { runId: run.terminalId, do: 'go' });
    expect(await paused()).toMatchObject({ why: 'error', text: expect.stringContaining('Cannot read') as string, frames: [{ line: 3 }] });
    await call('code.stop', { runId: run.terminalId });
    await until(() => ended !== null, 'it stopped');
  }, 30_000);
  it('says so when a language can’t be debugged', async () => {
    await expect(call('code.run', { way: 'npm::start', debug: true })).rejects.toThrow(/Debug works for/);
  });

  it.skipIf(!python)('does the same for Python, with nothing installed', async () => {
    const file = 'src/total.py';
    const { run } = await call('code.run', { way: 'file', path: file, debug: true, stops: [{ path: file, line: 9 }] });
    const runId = run.terminalId;
    const one = await paused();
    expect(one).toMatchObject({ why: 'line', frames: [{ name: 'total', path: file, line: 9 }, { path: file, line: 13 }] });
    expect(await vars(runId, one)).toMatchObject({ n: '120', answer: '0', bills: "{'a': 120, 'b': 80}" });
    expect(await call('code.say', { runId, frame: one.frames[0]!.id, text: 'answer + n' })).toMatchObject({ value: '120' });
    expect(await vars(runId, one, 1)).toHaveProperty('total');
    await call('code.stops', { runId, stops: [] });
    await call('code.step', { runId, do: 'over' });
    expect((await paused()).frames[0]!.line).toBe(8);
    await call('code.step', { runId, do: 'out' });
    expect(await paused()).toMatchObject({ frames: [{ name: 'top of the file', line: 13 }] });
    await call('code.step', { runId, do: 'go' });
    await until(() => ended !== null, 'it ended');
    expect(ended).toBe(0);
    expect(shown()).toContain('Total 200');
  }, 60_000);
  it.skipIf(!python)('stops where Python breaks, then prints only the program’s own lines', async () => {
    writeFileSync(join(top, FOLDER, 'src/broken.py'), 'def go(x):\n    return x["no"]\n\n\ngo({})\n');
    const { run } = await call('code.run', { way: 'file', path: 'src/broken.py', debug: true, stops: [{ path: 'src/broken.py', line: 5 }] });
    await paused();
    await call('code.step', { runId: run.terminalId, do: 'go' });
    expect(await paused()).toMatchObject({ why: 'error', text: "KeyError: 'no'", frames: [{ name: 'go', line: 2 }, { line: 5 }] });
    await call('code.step', { runId: run.terminalId, do: 'go' });
    await until(() => ended !== null, 'it ended');
    expect(ended).toBe(1);
    /* On Windows the last of what it prints can come after its end does. */
    await until(() => shown().includes('KeyError'), 'it said what broke');
    expect(shown()).not.toContain('bdb');
  }, 60_000);
  it.skipIf(!python)('can be paused, and given a line to stop at while it runs', async () => {
    writeFileSync(join(top, FOLDER, 'src/loop.py'), 'import time\n\ni = 0\nwhile True:\n    i += 1\n    time.sleep(0.01)\n');
    const { run } = await call('code.run', { way: 'file', path: 'src/loop.py', debug: true, stops: [{ path: 'src/loop.py', line: 3 }] });
    const runId = run.terminalId;
    await paused();
    await call('code.step', { runId, do: 'go' });
    await until(() => states.at(-1)?.state === 'running', 'it went on');
    await call('code.step', { runId, do: 'pause' });
    expect(await paused()).toMatchObject({ why: 'asked' });
    await call('code.step', { runId, do: 'go' });
    await call('code.stops', { runId, stops: [{ path: 'src/loop.py', line: 5 }] });
    expect(await paused()).toMatchObject({ why: 'line', frames: [{ line: 5 }] });
  }, 30_000);
});
