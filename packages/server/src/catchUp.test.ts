import { afterEach, describe, expect, it } from 'vitest';
import type { CatchUpPolicy, Id, Routine, Run } from '@harness/core';
import { makeKit, settle, type Kit } from './__fixtures__/triggerKit.js';
import { CATCH_UP_SPACING_MS, nextRunAt, Scheduler } from './routines.js';
import { attachNotifier, type Notification } from './notify.js';

/**
 * Missed runs (A4): what a routine does about the times its computer slept
 * through, by its own `catchUp` setting. On a fake clock, like routines.test.ts:
 * the routine is hourly, the laptop sleeps from 13:31 to 16:30, and 14:00,
 * 15:00 and 16:00 pass with nothing running.
 */

let kit: Kit;
let scheduler: Scheduler;
const clock = { now: new Date() };

afterEach(async () => {
  scheduler?.stop();
  await scheduler?.idle();
  await kit?.close();
});

async function setup(startIso: string, spacingMs = 0): Promise<void> {
  kit = await makeKit({ start: startIso });
  clock.now = new Date(startIso);
  scheduler = new Scheduler(kit.store, kit.orchestrator, kit.bus, {
    intervalMs: 3_600_000,
    now: () => clock.now,
    catchUpSpacingMs: spacingMs,
  });
}

function routine(catchUp: CatchUpPolicy, extra: Partial<Routine> = {}): Routine {
  const bot = kit.store.bots.findByName('Ops')!;
  const made = kit.store.routines.create({
    botId: bot.id,
    name: 'Hourly sweep',
    instructionMd: 'Tidy the inbox.',
    toolAllowlist: [],
    scheduleCron: '0 * * * *',
    timezone: 'UTC',
    catchUp,
    ...extra,
  });
  return kit.store.routines.update(made.id, { nextRunAt: nextRunAt('0 * * * *', clock.now, 'UTC') });
}

/** Sleep through 14:00, 15:00 and 16:00, wake at 16:30, and let any catch-up finish. */
async function sleepThroughThree(): Promise<Id[]> {
  clock.now = new Date('2026-09-30T13:31:00.000Z');
  await scheduler.tick();
  clock.now = new Date('2026-09-30T16:30:05.000Z');
  const fired = await scheduler.tick();
  await scheduler.idle();
  await settle(20);
  return fired;
}

const runsOf = (routineId: Id): Run[] =>
  kit.store.automationRuns
    .forRoutine(routineId, 200)
    .map((h) => kit.store.runs.require(h.runId!))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

const resolutions = (routineId: Id) =>
  kit.store.routineMisses.listOpen().filter((m) => m.routineId === routineId);

describe('catch-up', () => {
  it('ask (the default): nothing runs, the miss waits for the person', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const r = routine('ask');
    expect(await sleepThroughThree()).toHaveLength(0);
    expect(runsOf(r.id)).toHaveLength(0);
    expect(resolutions(r.id)).toHaveLength(1);
    expect(resolutions(r.id)[0]!.occurrences).toBe(3);
  });

  it('skip: noted and closed as dismissed, nothing runs, nobody is told to catch up', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const sent: Notification[] = [];
    attachNotifier(kit.bus, kit.store, { kind: 'test', send: async (n) => void sent.push(n) });
    const r = routine('skip');
    await sleepThroughThree();
    expect(runsOf(r.id)).toHaveLength(0);
    expect(resolutions(r.id)).toEqual([]);
    expect(sent).toEqual([]);
    // Back on schedule at the next hour.
    expect(kit.store.routines.require(r.id).nextRunAt).toBe('2026-09-30T17:00:00.000Z');
  });

  it('once: one run on waking, nobody watching, however many were missed', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const sent: Notification[] = [];
    attachNotifier(kit.bus, kit.store, { kind: 'test', send: async (n) => void sent.push(n) });
    const r = routine('once');
    await sleepThroughThree();
    const runs = runsOf(r.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ initiator: 'routine', startedBy: null, status: 'done' });
    expect(kit.store.messages.listByThread(runs[0]!.threadId)[0]!.bodyMd).toContain('missed 3 times');
    expect(resolutions(r.id)).toEqual([]);
    expect(sent.filter((n) => n.title.includes('missed'))).toEqual([]);
    expect(kit.store.routines.require(r.id).nextRunAt).toBe('2026-09-30T17:00:00.000Z');
  });

  it('all: each missed time, one after another, never two at once', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const r = routine('all');
    await sleepThroughThree();
    const runs = runsOf(r.id);
    expect(runs).toHaveLength(3);
    for (const run of runs) expect(run).toMatchObject({ initiator: 'routine', status: 'done' });
    for (let i = 1; i < runs.length; i += 1) expect(runs[i]!.startedAt >= runs[i - 1]!.endedAt!).toBe(true);
    expect(kit.store.messages.listByThread(runs[2]!.threadId)[0]!.bodyMd).toContain('Catching up, 3 of 3');
    expect(resolutions(r.id)).toEqual([]);
  });

  it('all: at most five, however long the computer slept', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const r = routine('all');
    clock.now = new Date('2026-09-30T13:31:00.000Z');
    await scheduler.tick();
    clock.now = new Date('2026-09-30T21:30:05.000Z'); // eight hours
    await scheduler.tick();
    await scheduler.idle();
    expect(runsOf(r.id)).toHaveLength(5);
    expect(kit.store.messages.listByThread(runsOf(r.id)[0]!.threadId)[0]!.bodyMd).toContain('1 of 5: missed 8 times');
  });

  /*
   * Wall-clock, because spacing is a claim about wall-clock (lesson: a
   * timeout is a claim about wall-clock; assert wall-clock). The default is a
   * minute; the test uses 150ms and checks the gap between one run ending and
   * the next starting is at least that.
   */
  it('all: spaced, counted from when the run before it finished', async () => {
    expect(CATCH_UP_SPACING_MS).toBe(60_000);
    await setup('2026-09-30T13:30:00.000Z', 150);
    const r = routine('all');
    await sleepThroughThree();
    const runs = runsOf(r.id);
    expect(runs).toHaveLength(3);
    for (let i = 1; i < runs.length; i += 1) {
      const gap = Date.parse(runs[i]!.startedAt) - Date.parse(runs[i - 1]!.endedAt!);
      expect(gap).toBeGreaterThanOrEqual(140);
    }
  });

  it('all: switched off part-way, it stops catching up', async () => {
    await setup('2026-09-30T13:30:00.000Z', 100);
    const r = routine('all');
    clock.now = new Date('2026-09-30T13:31:00.000Z');
    await scheduler.tick();
    clock.now = new Date('2026-09-30T16:30:05.000Z');
    await scheduler.tick();
    await settle(30);
    kit.store.routines.update(r.id, { enabled: false });
    await scheduler.idle();
    expect(runsOf(r.id)).toHaveLength(1);
  });

  it('at start-up, after the app was closed, by the same rules', async () => {
    await setup('2026-09-30T16:30:05.000Z');
    const once = routine('once', { name: 'Once' });
    const skip = routine('skip', { name: 'Skip' });
    const ask = routine('ask', { name: 'Ask' });
    for (const r of [once, skip, ask]) kit.store.routines.update(r.id, { nextRunAt: '2026-09-30T14:00:00.000Z' });
    scheduler.start(clock.now);
    await scheduler.idle();
    expect(runsOf(once.id)).toHaveLength(1);
    expect(runsOf(skip.id)).toHaveLength(0);
    expect(runsOf(ask.id)).toHaveLength(0);
    expect(kit.store.routineMisses.listOpen().map((m) => m.routineId)).toEqual([ask.id]);
  });

  it('a workflow catches up as one workflow run, its steps in order', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const r = routine('once', {
      steps: [
        { id: 'a', title: 'A', instructionMd: 'Collect.', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
        { id: 'b', title: 'B', instructionMd: 'Post.', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
      ],
    });
    await sleepThroughThree();
    const wfs = kit.store.workflowRuns.listByRoutine(r.id, 10);
    expect(wfs).toHaveLength(1);
    expect(wfs[0]!.status).toBe('done');
    expect(runsOf(r.id).map((x) => [x.workflowRunId, x.initiator])).toEqual([
      [wfs[0]!.id, 'routine'],
      [wfs[0]!.id, 'routine'],
    ]);
  });
});
