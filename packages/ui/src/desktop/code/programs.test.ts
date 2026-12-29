import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AstacTried, CodeDebugState, CodeWay, TerminalInfo } from '@harness/core';
import type { Actions } from '../../state/app.js';
import { CodeSession } from './session.js';

/* What the window makes of a program running and standing still, with a service that is a list of answers. */

const way = (over: Partial<CodeWay> = {}): CodeWay => ({ id: 'file', label: 'Run total.js', note: 'Node 22', kind: 'file', debug: true, missing: null, ...over });
const info = (id: string, debug = false): TerminalInfo => ({ terminalId: id, title: '', cwd: '/p', shell: 'node', botId: null, threadId: null, createdAt: '', exited: false, exitCode: null, run: { repoId: 'r', way: 'file', label: 'Run total.js', path: 'src/total.js', debug } });

let told: Array<[string, unknown]>;
let hears: Map<string, Array<(e: never) => void>>;
let answers: Record<string, (p: never) => unknown>;
let s: CodeSession;
const emit = (event: string, data: unknown): void => hears.get(event)?.forEach((f) => f(data as never));
const kept = new Map<string, string>();

beforeEach(() => {
  told = [];
  hears = new Map();
  kept.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  answers = {};
  s = new CodeSession({ repoId: 'r' }, {
    listen: (e: string, f: (x: never) => void) => (hears.set(e, [...(hears.get(e) ?? []), f]), () => undefined),
    transport: { request: async (m: string, p: never) => (told.push([m, p]), answers[m]?.(p) ?? {}) },
    store: { toast: vi.fn() },
  } as unknown as Actions);
  s.openFile = vi.fn(async () => undefined);
});

describe('running', () => {
  it('keeps what a program said before the answer that names it came', async () => {
    answers['code.run'] = () => {
      emit('terminal.data', { terminalId: 't1', data: 'Total ' });
      emit('terminal.data', { terminalId: 'other', data: 'no' });
      return { run: info('t1') };
    };
    expect(await s.programs.start(way(), 'src/total.js', false)).toBe(true);
    emit('terminal.data', { terminalId: 't1', data: '245' });
    emit('terminal.exit', { terminalId: 't1', exitCode: 0 });
    expect(s.programs.current).toMatchObject({ text: 'Total 245', exit: 0 });
    emit('terminal.closed', { terminalId: 't1' });
    expect(s.programs.all).toEqual([]);
  });
  it('says what is missing instead of trying', async () => {
    expect(await s.programs.start(way({ missing: 'Python isn’t on this computer' }), 'a.py', false)).toBe(false);
    expect(told).toEqual([]);
  });
  it('runs the way picked, else the file in front, else the project’s first script; an Astac file has its own', async () => {
    const script = way({ id: 'npm::dev', label: 'npm run dev', kind: 'script' });
    answers['code.ways'] = () => ({ ways: [way(), script] });
    await s.programs.look('src/total.js');
    expect(s.programs.wayFor('src/total.js')?.id).toBe('file');
    expect(s.programs.wayFor('bills.astc')).toBeNull();
    s.programs.picked = 'npm::dev';
    expect(s.programs.wayFor('bills.astc')?.id).toBe('npm::dev');
  });
});

describe('debugging', () => {
  const at = (line: number, over: Partial<Extract<CodeDebugState, { state: 'paused' }>> = {}): CodeDebugState => ({ runId: 't1', state: 'paused', why: 'line', text: null, frames: [{ id: 'f0', name: 'total', path: 'src/total.js', line }, { id: 'f1', name: 'top of the file', path: 'src/total.js', line: 11 }], ...over });
  it('stands where the program does, reads its values once, and lets go when it ends', async () => {
    s.programs.toggle('src/total.js', 6);
    answers['code.run'] = () => (emit('code.debug', at(6)), { run: info('t1', true) });
    answers['code.vars'] = () => ({ vars: [{ name: 'n', value: '120', ref: null, group: 'here' }] });
    await s.programs.start(way(), 'src/total.js', true);
    expect(told.at(-1)).toMatchObject(['code.run', { debug: true, stops: [{ path: 'src/total.js', line: 6 }] }]);
    expect(s.programs.halt).toMatchObject({ why: 'line' });
    expect(s.programs.spot).toEqual({ path: 'src/total.js', line: 6, top: true });
    expect(s.programs.vars()).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.programs.vars()).toMatchObject([{ name: 'n', value: '120' }]);
    expect(told.filter(([m]) => m === 'code.vars')).toHaveLength(1);
    s.programs.pickFrame(1);
    expect(s.programs.spot).toEqual({ path: 'src/total.js', line: 11, top: false });
    emit('code.debug', { runId: 't1', state: 'running' });
    expect(s.programs.halt).toBeNull();
    expect(s.programs.busy).toBe(true);
    emit('code.debug', { runId: 't1', state: 'ended' });
    expect(s.programs.busy).toBe(false);
  });
  it('keeps breakpoints for the next time, and tells a program that is running', async () => {
    answers['code.run'] = () => ({ run: info('t1', true) });
    await s.programs.start(way(), 'src/total.js', true);
    s.programs.toggle('src/total.js', 8);
    s.programs.toggle('src/total.js', 4);
    expect(told.at(-1)).toEqual(['code.stops', { runId: 't1', stops: [{ path: 'src/total.js', line: 4 }, { path: 'src/total.js', line: 8 }] }]);
    expect(new CodeSession({ repoId: 'r' }, s.actions).programs.stops).toHaveLength(2);
    s.programs.toggle('src/total.js', 8);
    s.programs.toggle('src/total.js', 4);
    expect(s.programs.stops).toEqual([]);
  });
});

describe('an Astac try-out, line by line', () => {
  const step = (line: number, out: number): NonNullable<AstacTried['trace']>['steps'][number] => ({ line, stack: ['A.main'], vars: [['n', String(line)]], out, receipts: 0 });
  it('shows only what had happened by the line it stands at, and goes on after a yes from there', async () => {
    s.docs.set('a.astc', { model: { getValue: () => '', getAlternativeVersionId: () => 1, isDisposed: () => false } } as never);
    answers['code.astacTry'] = (p: { answers: string; trace?: boolean }) =>
      p.answers === 'y'
        ? { ok: true, problems: [], agents: [], who: 'A', out: ['one', 'two'], receipts: [], ask: null, stopped: null, trace: { steps: [step(2, 0), step(3, 1), step(4, 1), step(5, 2)], full: false } }
        : { ok: true, problems: [], agents: [], who: 'A', out: ['one'], receipts: [], ask: { question: 'Pay?', who: 'A', acts: [], all: true, allows: [], stops: null }, stopped: null, trace: { steps: [step(2, 0), step(3, 1), step(4, 1)], full: false } };
    await s.bench.start('a.astc', true);
    expect(told.at(-1)).toMatchObject(['code.astacTry', { trace: true }]);
    expect(s.programs.halt).toMatchObject({ why: 'start', frames: [{ line: 2 }] });
    expect(s.bench.far).toMatchObject({ out: 0 });
    await s.programs.step('over');
    expect(s.programs.vars()).toMatchObject([{ name: 'n', value: '3' }]);
    await s.programs.step('back');
    expect(s.programs.halt).toMatchObject({ frames: [{ line: 2 }] });
    await s.programs.step('go');
    expect(s.programs.halt).toMatchObject({ why: 'ask', text: 'Pay?', frames: [{ line: 4 }] });
    expect(s.bench.far).toBeNull();
    s.programs.toggle('a.astc', 5);
    await s.bench.answer(true);
    expect(s.programs.halt).toMatchObject({ why: 'line', frames: [{ line: 5 }] });
    await s.programs.step('go');
    expect(s.programs.busy).toBe(false);
    expect(s.bench.run?.result?.out).toEqual(['one', 'two']);
  });
});
