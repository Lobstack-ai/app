import { afterEach, describe, expect, it } from 'vitest';
import { PERF_SNAPSHOT_VERSION, perf, type PerfSnapshot } from '@harness/core';
import { markProcessStart, perfSnapshot, resetPerfForTests, sampleMemory, timedRequest } from './perf.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { makeKit, type Kit } from './__fixtures__/triggerKit.js';

/*
 * Speed and memory, the daemon's half (perf.ts, rpcPerf.ts): which request a
 * database call belongs to, the launch's moments, a run's numbers from a real
 * run, and the snapshot a window is handed.
 */

afterEach(() => resetPerfForTests());

const deps = (kit: Kit): RpcDeps => ({ store: kit.store, runtime: kit.runtime, daemonVersion: '0.11.28' }) as unknown as RpcDeps;

describe('a request and its database time', () => {
  it('counts the request, and the store calls made while answering it, across an await', async () => {
    const kit = await makeKit();
    try {
      resetPerfForTests();
      const out = await timedRequest('test.method', async () => {
        kit.store.bots.list();
        await new Promise((r) => setTimeout(r, 5));
        kit.store.bots.list();
        return 'answer';
      });
      expect(out).toBe('answer');
      const method = perf.snapshot().rpc.methods.find((m) => m.name === 'test.method');
      expect(method).toMatchObject({ count: 1, dbCount: 2 });
      expect(method?.totalMs).toBeGreaterThanOrEqual(4);
      expect(method?.dbMs).toBeLessThan(method?.totalMs ?? 0);
    } finally {
      await kit.close();
    }
  });

  it('does not charge a request for work it started and left running', async () => {
    const kit = await makeKit();
    try {
      resetPerfForTests();
      let later: Promise<void> = Promise.resolve();
      await timedRequest('test.fireAndForget', () => {
        kit.store.bots.list();
        later = new Promise((r) => setTimeout(r, 10)).then(() => {
          kit.store.bots.list();
          kit.store.bots.list();
        });
        return 'started';
      });
      await later;
      const snap = perf.snapshot();
      expect(snap.rpc.methods.find((m) => m.name === 'test.fireAndForget')?.dbCount).toBe(1);
      expect(snap.db.count, 'the later calls are still counted, just not as the request’s').toBe(3);
    } finally {
      await kit.close();
    }
  });

  it('keeps two requests answered at the same time apart', async () => {
    const kit = await makeKit();
    try {
      resetPerfForTests();
      const one = timedRequest('test.one', async () => {
        await new Promise((r) => setTimeout(r, 5));
        kit.store.bots.list();
      });
      const two = timedRequest('test.two', async () => {
        kit.store.bots.list();
        kit.store.bots.list();
        await new Promise((r) => setTimeout(r, 10));
        kit.store.bots.list();
      });
      await Promise.all([one, two]);
      const by = new Map(perf.snapshot().rpc.methods.map((m) => [m.name, m.dbCount]));
      expect(by.get('test.one')).toBe(1);
      expect(by.get('test.two')).toBe(3);
    } finally {
      await kit.close();
    }
  });

  it('passes an error through, and still counts the request', async () => {
    await expect(
      timedRequest('test.fails', () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(perf.snapshot().rpc.methods.find((m) => m.name === 'test.fails')?.count).toBe(1);
  });

  it('every method the daemon answers goes through it', async () => {
    const kit = await makeKit();
    try {
      resetPerfForTests();
      await dispatch('thread.list', { channelId: 'chn_none' }, deps(kit));
      await expect(dispatch('no.such.method', {}, deps(kit))).rejects.toThrow(/Unknown method/);
      const snap = perf.snapshot();
      expect(snap.rpc.methods.map((m) => m.name)).toEqual(['thread.list']);
      expect(snap.rpc.methods[0]?.dbCount).toBe(1);
      expect(snap.startup.marks['daemon.firstRpc']).toBeTypeOf('number');
    } finally {
      await kit.close();
    }
  });
});

describe('the launch', () => {
  it('takes the shell’s two times from the environment, and only when they are times from this launch', () => {
    const now = Date.now();
    markProcessStart({ HARNESS_SHELL_STARTED_MS: String(now - 900), HARNESS_SHELL_SPAWN_MS: String(now - 600) });
    const marks = perf.snapshot().startup.marks;
    expect(marks['shell.launch']).toBe(now - 900);
    expect(marks['shell.daemonSpawn']).toBe(now - 600);
    expect(marks['daemon.processStart']).toBeTypeOf('number');

    resetPerfForTests();
    markProcessStart({ HARNESS_SHELL_STARTED_MS: 'yesterday', HARNESS_SHELL_SPAWN_MS: '1' });
    expect(Object.keys(perf.snapshot().startup.marks)).toEqual(['daemon.processStart']);

    resetPerfForTests();
    markProcessStart({ HARNESS_SHELL_STARTED_MS: String(now - 3 * 24 * 60 * 60 * 1000) });
    expect(perf.snapshot().startup.marks['shell.launch'], 'a stale variable is not this launch').toBeUndefined();
  });

  it('a window may add its two moments, soon after the daemon is listening, and nothing else', async () => {
    const kit = await makeKit();
    try {
      resetPerfForTests();
      const now = Date.now();
      await dispatch('perf.mark', { name: 'ui.interactive', at: now }, deps(kit));
      expect(perf.markedAt('ui.interactive'), 'before the daemon is listening there is no launch to add to').toBeUndefined();

      perf.mark('daemon.processStart', now - 500);
      perf.mark('daemon.listening', now - 100);
      await dispatch('perf.mark', { name: 'daemon.listening', at: now - 90_000 }, deps(kit));
      await dispatch('perf.mark', { name: 'made.up', at: now }, deps(kit));
      await dispatch('perf.mark', { name: 'ui.firstPaint', at: Number.NaN }, deps(kit));
      await dispatch('perf.mark', { name: 'ui.firstPaint', at: now + 60 * 60 * 1000 }, deps(kit));
      expect(perf.markedAt('daemon.listening'), 'the daemon’s own marks are not a window’s to write').toBe(now - 100);
      expect(perf.markedAt('ui.firstPaint'), 'a tab opened an hour later is not the launch').toBeUndefined();

      expect(await dispatch('perf.mark', { name: 'ui.firstPaint', at: now + 200 }, deps(kit))).toEqual({ ok: true });
      await dispatch('perf.mark', { name: 'ui.interactive', at: now + 700 }, deps(kit));
      await dispatch('perf.mark', { name: 'ui.interactive', at: now + 5_000 }, deps(kit));
      const snap = (await dispatch('perf.snapshot', {}, deps(kit))) as PerfSnapshot;
      expect(snap.startup.marks['ui.firstPaint']).toBe(now + 200);
      expect(snap.startup.marks['ui.interactive'], 'the first one wins').toBe(now + 700);
      expect(snap.startup.launchMs).toBe(1_200);
      expect(snap.startup.daemonReadyMs).toBe(400);
    } finally {
      await kit.close();
    }
  });
});

describe('a real run', () => {
  it('is measured: first token, total, tokens, and the tools the model was offered', async () => {
    const kit = await makeKit();
    try {
      resetPerfForTests();
      sampleMemory();
      const bot = kit.store.bots.list()[0]!;
      const channel = kit.store.channels.dmFor(bot.id, bot.name);
      const thread = kit.store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Hello' });
      const { runId } = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Please read the notes', initiator: 'person' });
      expect(perf.activeRuns).toBe(1);
      const run = await kit.orchestrator.waitFor(runId);
      expect(run.status).toBe('done');
      expect(perf.activeRuns).toBe(0);

      const measured = perf.snapshot().runs.recent.find((r) => r.runId === runId);
      expect(measured).toMatchObject({ runId, status: 'done' });
      expect(measured?.firstTokenMs).toBeGreaterThanOrEqual(0);
      expect(measured?.totalMs).toBeGreaterThanOrEqual(measured?.firstTokenMs ?? 0);
      expect(measured?.modelCalls).toBeGreaterThanOrEqual(1);
      expect(measured?.tokensIn, 'the same input tokens the run recorded').toBe(run.tokensIn);
      expect(measured?.toolCalls, 'the read').toBeGreaterThanOrEqual(1);
      expect(measured?.toolsSent).toBeGreaterThan(10);
      expect(measured?.toolSchemaChars).toBeGreaterThan(1_000);
      expect(measured?.systemPromptChars).toBeGreaterThan(100);
      expect(measured?.peakRssBytes).toBeGreaterThan(0);
      expect(perf.snapshot().memory.peakRunRssBytes).toBeGreaterThan(0);
    } finally {
      await kit.close();
    }
  });
});

describe('the snapshot a window is handed', () => {
  it('has the counters, the memory as of now, and what the daemon runs on; nothing about the person', async () => {
    const kit = await makeKit();
    try {
      resetPerfForTests();
      const bot = kit.store.bots.list()[0]!;
      kit.store.bots.update(bot.id, { name: 'Private Agent Name' });
      const snap = perfSnapshot({ daemonVersion: '0.11.28', engine: 'mock' });
      expect(snap.version).toBe(PERF_SNAPSHOT_VERSION);
      expect(Object.keys(snap).sort()).toEqual(['db', 'memory', 'process', 'rpc', 'runs', 'startup', 'takenAt', 'uptimeMs', 'version']);
      expect(snap.process).toEqual({
        daemonVersion: '0.11.28',
        node: process.version,
        platform: `${process.platform}-${process.arch}`,
        cpus: expect.any(Number),
        packaged: false,
        engine: 'mock',
      });
      expect(snap.memory.now?.rssBytes).toBeGreaterThan(0);
      expect(snap.memory.now?.heapUsedBytes).toBeGreaterThan(0);
      const text = JSON.stringify(snap);
      expect(text).not.toContain('Private Agent Name');
      expect(text).not.toContain(kit.dir);
    } finally {
      await kit.close();
    }
  });
});
