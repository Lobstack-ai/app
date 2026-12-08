import { describe, expect, it } from 'vitest';
import { PERF_SNAPSHOT_VERSION, PerfCounters, perfDuration, perfMemory, perfSummary, toolSchemaChars, type PerfScope } from './perf.js';

/*
 * Speed and memory (perf.ts): the counters every database call, request and
 * run adds to, and the snapshot made from them.
 */

const MB = 1024 * 1024;
const sample = (rssMb: number) => ({ rssBytes: rssMb * MB, heapUsedBytes: 10 * MB, heapTotalBytes: 20 * MB, externalBytes: MB });

describe('the moments of a launch', () => {
  it('keeps the first time a mark is made, and turns consecutive marks into phases', () => {
    const p = new PerfCounters();
    p.mark('daemon.processStart', 1_000);
    p.mark('daemon.mainStart', 1_300);
    p.mark('daemon.listening', 1_400);
    p.mark('daemon.listening', 9_999);
    const { startup } = p.snapshot();
    expect(startup.marks).toEqual({ 'daemon.processStart': 1_000, 'daemon.mainStart': 1_300, 'daemon.listening': 1_400 });
    expect(startup.phases).toEqual([
      { from: 'daemon.processStart', to: 'daemon.mainStart', ms: 300 },
      { from: 'daemon.mainStart', to: 'daemon.listening', ms: 100 },
    ]);
    expect(startup.daemonReadyMs).toBe(400);
    expect(startup.launchMs, 'no window has said it could be used').toBeNull();
  });

  it('measures the whole launch from the earliest mark to a usable window', () => {
    const p = new PerfCounters();
    p.mark('shell.launch', 500);
    p.mark('daemon.processStart', 1_000);
    p.mark('daemon.listening', 1_400);
    p.mark('ui.firstPaint', 1_600);
    p.mark('ui.interactive', 2_100);
    expect(p.snapshot().startup.launchMs).toBe(1_600);
    expect(p.markedAt('ui.firstPaint')).toBe(1_600);
  });

  it('ignores a time that is not one, and leaves an out-of-order mark out of the phases', () => {
    const p = new PerfCounters();
    p.mark('daemon.processStart', Number.NaN);
    p.mark('daemon.processStart', -5);
    expect(p.snapshot().startup.marks).toEqual({});
    p.mark('daemon.listening', 5_000);
    p.mark('ui.interactive', 4_000);
    expect(p.snapshot().startup.phases).toEqual([]);
    expect(p.snapshot().startup.launchMs).toBeNull();
  });
});

describe('database time', () => {
  it('counts each call under its name and passes arguments, result, `this` and errors through', () => {
    const p = new PerfCounters();
    const repo = {
      base: 2,
      add: function (this: { base: number }, n: number) {
        return this.base + n;
      },
      boom: () => {
        throw new Error('no such row');
      },
    };
    repo.add = p.wrapDb('repo.add', repo.add);
    repo.boom = p.wrapDb('repo.boom', repo.boom);
    expect(repo.add(3)).toBe(5);
    expect(repo.add(4)).toBe(6);
    expect(() => repo.boom()).toThrow('no such row');
    const { db } = p.snapshot();
    expect(db.count).toBe(3);
    expect(db.busiest.find((s) => s.name === 'repo.add')?.count).toBe(2);
    expect(db.busiest.find((s) => s.name === 'repo.boom')?.count, 'a call that throws still took time').toBe(1);
    expect(db.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('adds a call made inside another call to its own name but not to the total twice', () => {
    const p = new PerfCounters();
    const inner = p.wrapDb('repo.inner', () => 1);
    const outer = p.wrapDb('store.tx', () => inner() + inner());
    expect(outer()).toBe(2);
    const { db } = p.snapshot();
    expect(db.count, 'one call from outside the store').toBe(1);
    expect(db.busiest.find((s) => s.name === 'repo.inner')?.count).toBe(2);
    expect(db.busiest.find((s) => s.name === 'store.tx')?.count).toBe(1);
  });

  it('charges a call to the request being answered, until that request is answered', () => {
    const p = new PerfCounters();
    const scope: PerfScope = { dbCount: 0, dbMs: 0, open: true };
    p.scope = () => scope;
    const call = p.wrapDb('threads.get', () => 'row');
    call();
    call();
    scope.open = false;
    call();
    expect(scope.dbCount, 'work left running after the answer is not the request’s').toBe(2);
    p.rpc('thread.get', 1.5, scope);
    const { rpc, startup } = p.snapshot();
    expect(rpc.count).toBe(1);
    expect(rpc.methods).toEqual([{ name: 'thread.get', count: 1, totalMs: 1.5, maxMs: 1.5, dbCount: 2, dbMs: expect.any(Number) }]);
    expect(startup.marks['daemon.firstRpc'], 'the first answer is a moment of the launch').toBeTypeOf('number');
  });
});

describe('a run', () => {
  it('has a time to first token, totals from the engine, and what it was offered', () => {
    const p = new PerfCounters();
    p.runStarted('run_1');
    p.runOffered('run_1', { tools: 63, connectors: 2, toolSchemaChars: 51_000, systemPromptChars: 14_000 });
    p.runEvent('run_1', { type: 'tool_start', toolCallId: 't1', server: 'builtin', tool: 'view', args: {} });
    expect(p.snapshot().runs.recent[0]?.firstTokenMs, 'a tool call is not a token').toBeNull();
    p.runEvent('run_1', { type: 'thinking_delta', text: 'hm' });
    p.runEvent('run_1', { type: 'text_delta', text: 'Hello' });
    p.runEvent('run_1', {
      type: 'usage',
      usage: { model: 'm', tokensIn: 900, tokensOut: 40, tokensCached: 100, costUsd: 0, costBasis: 'estimated', latencyMs: 5 },
    });
    p.runEvent('run_1', {
      type: 'usage',
      usage: { model: 'm', tokensIn: 300, tokensOut: 10, tokensCached: 0, costUsd: 0, costBasis: 'estimated', latencyMs: 5 },
    });
    expect(p.activeRuns).toBe(1);
    p.runFinished('run_1', 'done');
    expect(p.activeRuns).toBe(0);
    const { runs } = p.snapshot();
    expect(runs).toMatchObject({ started: 1, finished: 1 });
    expect(runs.recent[0]).toMatchObject({
      runId: 'run_1',
      status: 'done',
      modelCalls: 2,
      tokensIn: 1200,
      tokensOut: 50,
      tokensCached: 100,
      toolCalls: 1,
      toolsSent: 63,
      connectorsSent: 2,
      toolSchemaChars: 51_000,
      systemPromptChars: 14_000,
    });
    expect(runs.recent[0]?.firstTokenMs).toBeGreaterThanOrEqual(0);
    expect(runs.recent[0]?.totalMs).toBeGreaterThanOrEqual(runs.recent[0]?.firstTokenMs ?? 0);
    expect(runs.recent[0]).not.toHaveProperty('startedAt');
  });

  it('ignores events for a run it was never told about, and keeps only the latest fifty', () => {
    const p = new PerfCounters();
    p.runEvent('run_x', { type: 'text_delta', text: 'late' });
    p.runFinished('run_x', 'done');
    expect(p.snapshot().runs.recent).toEqual([]);
    for (let i = 0; i < 60; i += 1) {
      p.runStarted(`run_${i}`);
      p.runFinished(`run_${i}`, i % 2 ? 'failed' : 'done');
    }
    const { runs } = p.snapshot();
    expect(runs.finished).toBe(60);
    expect(runs.recent).toHaveLength(50);
    expect(runs.recent.at(-1)?.runId).toBe('run_59');
  });
});

describe('memory', () => {
  it('tells idle from a run, and keeps the peaks', () => {
    const p = new PerfCounters();
    p.sampleMemory(sample(120));
    p.runStarted('run_1');
    p.sampleMemory(sample(180));
    p.sampleMemory(sample(150));
    p.runFinished('run_1', 'done');
    p.sampleMemory(sample(130));
    const { memory, runs } = p.snapshot();
    expect(memory.idle?.rssBytes).toBe(130 * MB);
    expect(memory.now?.rssBytes).toBe(130 * MB);
    expect(memory.peakRssBytes).toBe(180 * MB);
    expect(memory.peakRunRssBytes).toBe(180 * MB);
    expect(memory.samples).toBe(4);
    expect(runs.recent[0]?.peakRssBytes).toBe(180 * MB);
  });
});

describe('the snapshot', () => {
  it('has every part, and nothing but names, counts and durations', () => {
    const p = new PerfCounters();
    const s = p.snapshot();
    expect(s.version).toBe(PERF_SNAPSHOT_VERSION);
    expect(Object.keys(s).sort()).toEqual(['db', 'memory', 'rpc', 'runs', 'startup', 'takenAt', 'uptimeMs', 'version']);
    expect(Object.keys(s.startup).sort()).toEqual(['daemonReadyMs', 'launchMs', 'marks', 'phases']);
    expect(Object.keys(s.db).sort()).toEqual(['busiest', 'count', 'slowest', 'totalMs']);
    expect(Object.keys(s.rpc).sort()).toEqual(['count', 'methods', 'totalMs']);
    expect(Object.keys(s.runs).sort()).toEqual(['finished', 'recent', 'started']);
    expect(Object.keys(s.memory).sort()).toEqual(['idle', 'now', 'peakRssBytes', 'peakRunRssBytes', 'samples']);
    expect(() => JSON.stringify(s)).not.toThrow();
  });

  it('starts again from nothing, with the wrapped calls still counting', () => {
    const p = new PerfCounters();
    const call = p.wrapDb('bots.list', () => []);
    call();
    p.mark('daemon.listening', 1_000);
    p.rpc('system.bootstrap', 3);
    p.reset({ keepMarks: true });
    expect(p.snapshot().db.count).toBe(0);
    expect(p.snapshot().rpc.count).toBe(0);
    expect(p.snapshot().startup.marks['daemon.listening']).toBe(1_000);
    call();
    expect(p.snapshot().db.busiest).toEqual([{ name: 'bots.list', count: 1, totalMs: expect.any(Number), maxMs: expect.any(Number) }]);
    p.reset();
    expect(p.snapshot().startup.marks).toEqual({});
  });
});

describe('in words', () => {
  it('says a duration and an amount of memory as a person would', () => {
    expect(perfDuration(420)).toBe('420 ms');
    expect(perfDuration(1_840)).toBe('1.8 seconds');
    expect(perfDuration(12_400)).toBe('12 seconds');
    expect(perfMemory(182 * MB)).toBe('182 MB');
    expect(perfMemory(1536 * MB)).toBe('1.5 GB');
  });

  it('Settings gets the launch when a window reported, the daemon’s start when not, and nothing before either', () => {
    const p = new PerfCounters();
    expect(perfSummary(p.snapshot())).toEqual({ startup: null, startupHint: null, memory: null, memoryHint: null });
    p.mark('daemon.processStart', 1_000);
    p.mark('daemon.listening', 1_400);
    p.sampleMemory(sample(131));
    expect(perfSummary(p.snapshot())).toMatchObject({
      startup: 'The background service started in 400 ms',
      memory: 'Using 131 MB of memory',
      memoryHint: 'The background service, not counting the window.',
    });
    p.mark('ui.interactive', 3_100);
    p.sampleMemory(sample(180));
    p.sampleMemory(sample(140));
    expect(perfSummary(p.snapshot())).toMatchObject({
      startup: 'Opened in 2.1 seconds',
      startupHint: '400 ms of that was the background service starting.',
      memory: 'Using 140 MB of memory',
      memoryHint: 'The most since it started was 180 MB.',
    });
  });

  it('measures tools by what is sent: name, description and schema', () => {
    expect(toolSchemaChars([])).toBe(0);
    const tool = { name: 'view', description: 'Read a file.', parameters: { type: 'object', properties: { path: { type: 'string' } } } };
    expect(toolSchemaChars([tool])).toBe('view'.length + 'Read a file.'.length + JSON.stringify(tool.parameters).length);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(toolSchemaChars([{ name: 'x', description: 'y', parameters: circular }])).toBe(2);
  });
});
