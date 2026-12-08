import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script module with no types; see scripts/perf-lib.mjs
import { budgetFor, budgetsFromRun, compare, median, METRICS, metricsFrom, metricsTable, percentile, PERF_RUN_VERSION } from '../../../scripts/perf-lib.mjs';

/*
 * The arithmetic behind scripts/perf-baseline.mjs and scripts/check-perf.mjs,
 * and the committed budgets file they read.
 */

const metric = (key: string) => METRICS.find((m: { key: string }) => m.key === key);

describe('the numbers', () => {
  it('median and percentile ignore what is not a number', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([null, undefined, Number.NaN])).toBeNull();
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([], 95)).toBeNull();
  });

  it('a budget gives times the most room, memory some, and counts little', () => {
    expect(budgetFor(metric('startup.later.readyMs'), 400)).toBe(1200);
    expect(budgetFor(metric('startup.later.vaultMs'), 4), 'a small time gets a floor, not three times nothing').toBe(54);
    expect(budgetFor(metric('memory.idleRssMb'), 130)).toBe(195);
    expect(budgetFor(metric('run.toolsSent'), 63)).toBe(79);
    expect(budgetFor(metric('run.toolsSent'), undefined)).toBeNull();
  });

  it('turns a snapshot and a stopwatch into the flat list of metrics', () => {
    const launchAt = (t0: number, load: number) => ({
      outsideMs: load + 120,
      marks: {
        'daemon.processStart': t0,
        'daemon.mainStart': t0 + load,
        'daemon.vaultOpen': t0 + load + 5,
        'daemon.engineStarted': t0 + load + 25,
        'daemon.workspacesOpen': t0 + load + 50,
        'daemon.listening': t0 + load + 60,
      },
    });
    const MB = 1024 * 1024;
    const run = (firstTokenMs: number, tokensIn: number, toolCalls = 1) => ({ firstTokenMs, totalMs: firstTokenMs + 300, tokensIn, toolCalls, toolsSent: 63, toolSchemaChars: 52_000, systemPromptChars: 14_800 });
    const m = metricsFrom({
      first: [launchAt(1_000, 400), launchAt(9_000, 420), launchAt(20_000, 380)],
      later: [launchAt(1_000, 300), launchAt(9_000, 280), launchAt(20_000, 320)],
      firstRpcMs: 81.74,
      idle: { memory: { now: { rssBytes: 130 * MB, heapUsedBytes: 36 * MB } } },
      final: {
        memory: { now: { rssBytes: 142 * MB }, peakRunRssBytes: 136 * MB },
        turnDb: { count: 240, totalMs: 30 },
        rpc: { methods: [{ name: 'thread.get', count: 20, totalMs: 8, dbCount: 160, dbMs: 7 }, { name: 'message.send', count: 3, totalMs: 60, dbCount: 90, dbMs: 9 }] },
      },
      bundleBytes: 5_775 * 1024,
      turnRuns: [run(77, 3732, 0), run(40, 199), run(50, 210), run(2, 205, 0)],
    });
    expect(m).toMatchObject({
      'startup.first.readyMs': 460,
      'startup.later.readyMs': 360,
      'startup.later.outsideMs': 420,
      'startup.later.loadMs': 300,
      'startup.later.vaultMs': 5,
      'startup.later.engineMs': 20,
      'startup.later.workspacesMs': 25,
      'startup.later.listenMs': 10,
      'startup.firstRpcMs': 81.7,
      'bundle.daemonKb': 5775,
      'memory.idleRssMb': 130,
      'memory.idleHeapMb': 36,
      'memory.peakRunRssMb': 136,
      'memory.afterRunsRssMb': 142,
      'run.firstTokenMs.median': 45,
      'run.firstTokenMs.first': 77,
      'run.firstTokenMs.warm': 2,
      'run.tokensIn.first': 3732,
      'run.tokensIn.median': 208,
      'run.toolsSent': 63,
      'run.toolSchemaChars': 52_000,
      'run.toolSchemaTokens': 13_000,
      'run.dbCallsPerTurn': 60,
      'run.dbMsPerTurn': 7.5,
      'rpc.threadGet.avgMs': 0.4,
      'rpc.threadGet.dbCalls': 8,
      'rpc.messageSend.avgMs': 20,
    });
    expect(m, 'a request the scenario never made has no number, not a zero').not.toHaveProperty('rpc.homeOverview.avgMs');
    expect(metricsTable(m)).toContain('Tools offered on every model request');
  });
});

describe('checking a run against the budgets', () => {
  const base = { version: PERF_RUN_VERSION, takenAt: '2026-12-07T00:00:00.000Z', daemon: 'bundle', turns: 20, machine: { platform: 'linux-x64', cpus: 2 } };
  const run = (metrics: Record<string, number>) => ({ ...base, metrics });
  const baseline = run({ 'startup.later.readyMs': 400, 'memory.idleRssMb': 130, 'run.toolsSent': 63, 'run.dbCallsPerTurn': 80 });
  const budgets = budgetsFromRun(baseline);

  it('the run the budgets came from is within them', () => {
    const out = compare(baseline, budgets);
    expect(out.ok).toBe(true);
    expect(out.rows.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
  });

  it('a slower machine is not a regression, and more tools on every request is', () => {
    const out = compare(run({ 'startup.later.readyMs': 1100, 'memory.idleRssMb': 150, 'run.toolsSent': 90, 'run.dbCallsPerTurn': 80 }), budgets);
    expect(out.ok).toBe(false);
    expect(out.regressions.map((r: { key: string }) => r.key)).toEqual(['run.toolsSent']);
  });

  it('says so when a number is missing, new, or much better, without failing', () => {
    const out = compare(run({ 'startup.later.readyMs': 100, 'memory.idleRssMb': 130, 'run.toolsSent': 20, 'run.firstTokenMs.median': 40 }), budgets);
    const by = new Map(out.rows.map((r: { key: string; status: string }) => [r.key, r.status]));
    expect(by.get('startup.later.readyMs'), 'a fast machine is not an improvement to record').toBe('ok');
    expect(by.get('run.toolsSent')).toBe('better');
    expect(by.get('run.dbCallsPerTurn')).toBe('missing');
    expect(by.get('run.firstTokenMs.median')).toBe('new');
    expect(out.ok).toBe(true);
  });

  it('refuses to compare a source-run daemon with budgets from the bundled one', () => {
    const out = compare({ ...baseline, daemon: 'source' }, budgets);
    expect(out.ok).toBe(false);
    expect(out.problems[0]).toMatch(/not comparable/);
  });
});

describe('perf/budgets.json', () => {
  const file = fileURLToPath(new URL('../../../perf/budgets.json', import.meta.url));

  it('is there, at the current version, and every budget has room above its baseline', () => {
    expect(existsSync(file)).toBe(true);
    const budgets = JSON.parse(readFileSync(file, 'utf8')) as {
      version: number;
      daemon: string;
      budgets: Record<string, { baseline: number; max: number; unit: string; kind: string }>;
    };
    expect(budgets.version).toBe(PERF_RUN_VERSION);
    expect(budgets.daemon).toBe('bundle');
    const keys = Object.keys(budgets.budgets);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      const known = metric(key);
      expect(known, `${key} is not a metric the baseline reports`).toBeTruthy();
      const b = budgets.budgets[key]!;
      expect(b.max, key).toBeGreaterThan(b.baseline);
      expect(b.unit, key).toBe(known.unit);
    }
    for (const key of ['startup.later.readyMs', 'memory.idleRssMb', 'run.firstTokenMs.median', 'run.toolsSent', 'run.dbCallsPerTurn']) {
      expect(keys, `${key} has a budget`).toContain(key);
    }
  });
});
