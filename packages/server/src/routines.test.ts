import { afterEach, describe, expect, it } from 'vitest';
import type { Id, Routine } from '@harness/core';
import { makeKit, settle, type Kit } from './__fixtures__/triggerKit.js';
import { LATE_GRACE_MS, nextRunAt, Scheduler } from './routines.js';
import { attachNotifier, type Notification } from './notify.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { loadConfig } from './config.js';
import { ConnectorManager } from './connectors/manager.js';

/**
 * Routines, on a fake clock.
 *
 * Every test here moves time by hand and calls `tick(now)` the way the
 * minute timer would, so "does it fire at the right minute" is a statement
 * about a specific minute: across a daylight-saving change in the person's
 * zone, after the computer slept for five minutes or for three hours, with
 * the last run still going, with its bot deleted.
 */

let kit: Kit;
let scheduler: Scheduler;
const clock = { now: new Date() };

afterEach(async () => {
  scheduler?.stop();
  await kit?.close();
});

async function setup(startIso: string, reply?: (prompt: string) => string): Promise<void> {
  kit = await makeKit({ start: startIso, ...(reply ? { reply } : {}) });
  clock.now = new Date(startIso);
  scheduler = new Scheduler(kit.store, kit.orchestrator, kit.bus, {
    intervalMs: 3_600_000,
    now: () => clock.now,
  });
}

function routine(cron: string, timezone: string, extra: Partial<Routine> = {}): Routine {
  const bot = kit.store.bots.findByName('Ops')!;
  const made = kit.store.routines.create({
    botId: bot.id,
    name: 'Morning digest',
    instructionMd: 'Summarise overnight mail.',
    toolAllowlist: [],
    scheduleCron: cron,
    timezone,
    ...extra,
  });
  return kit.store.routines.update(made.id, { nextRunAt: nextRunAt(cron, clock.now, timezone) });
}

async function at(iso: string): Promise<Id[]> {
  clock.now = new Date(iso);
  const fired = await scheduler.tick();
  await settle(20);
  return fired;
}

const next = (id: Id): string | null => kit.store.routines.require(id).nextRunAt;

describe('the right minute, in the person’s own zone', () => {
  it('9am in Chicago stays 9am across the spring clock change (15:00Z, then 14:00Z)', async () => {
    await setup('2026-03-07T14:50:00.000Z'); // 08:50 CST, Saturday
    const r = routine('0 9 * * *', 'America/Chicago');
    expect(next(r.id)).toBe('2026-03-07T15:00:00.000Z');
    expect(await at('2026-03-07T14:59:30.000Z')).toHaveLength(0);
    expect(await at('2026-03-07T15:00:20.000Z')).toHaveLength(1);
    // Sunday is the change: 9am CDT is 14:00Z.
    expect(next(r.id)).toBe('2026-03-08T14:00:00.000Z');
    expect(await at('2026-03-08T13:59:40.000Z')).toHaveLength(0);
    expect(await at('2026-03-08T14:00:15.000Z')).toHaveLength(1);
    expect(next(r.id)).toBe('2026-03-09T14:00:00.000Z');
  });

  it('and across the autumn change (14:00Z, then 15:00Z), once, not twice', async () => {
    await setup('2026-10-31T13:55:00.000Z');
    const r = routine('0 9 * * *', 'America/Chicago');
    expect(await at('2026-10-31T14:00:30.000Z')).toHaveLength(1);
    expect(next(r.id)).toBe('2026-11-01T15:00:00.000Z');
    expect(await at('2026-11-01T14:00:30.000Z')).toHaveLength(0);
    expect(await at('2026-11-01T15:00:30.000Z')).toHaveLength(1);
  });

  it('1:30am, which happens twice when the clocks go back, runs once', async () => {
    await setup('2026-11-01T06:00:00.000Z');
    const r = routine('30 1 * * *', 'America/Chicago');
    expect(await at('2026-11-01T06:30:10.000Z')).toHaveLength(1);
    expect(await at('2026-11-01T07:30:10.000Z')).toHaveLength(0);
    expect(next(r.id)).toBe('2026-11-02T07:30:00.000Z');
  });

  it('2:30am, which does not exist on the spring day, runs once that day rather than being skipped', async () => {
    await setup('2026-03-08T07:00:00.000Z');
    const r = routine('30 2 * * *', 'America/Chicago');
    expect(next(r.id)).toBe('2026-03-08T08:30:00.000Z');
    expect(await at('2026-03-08T08:30:10.000Z')).toHaveLength(1);
  });

  it('reads the schedule in its own zone whatever zone the daemon is in', async () => {
    await setup('2026-09-30T20:00:00.000Z');
    const tokyo = routine('0 9 * * *', 'Asia/Tokyo');
    expect(next(tokyo.id)).toBe('2026-10-01T00:00:00.000Z');
    const london = routine('0 9 * * *', 'Europe/London');
    expect(next(london.id)).toBe('2026-10-01T08:00:00.000Z');
  });
});

describe('sleep and wake', () => {
  it('a laptop that woke a few minutes late still runs it, once, and goes back on schedule', async () => {
    await setup('2026-09-30T13:58:00.000Z');
    const r = routine('0 9 * * *', 'America/Chicago'); // 14:00Z
    expect(await at('2026-09-30T13:59:00.000Z')).toHaveLength(0);
    // Asleep from 13:59 to 14:04. The timer fires once, late.
    expect(await at('2026-09-30T14:04:30.000Z')).toHaveLength(1);
    expect(next(r.id)).toBe('2026-10-01T14:00:00.000Z');
    expect(await at('2026-09-30T14:05:30.000Z')).toHaveLength(0);
  });

  it('asleep through several runs: nothing runs by itself; the misses are recorded with Catch up', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const r = routine('0 * * * *', 'America/Chicago');
    expect(await at('2026-09-30T13:31:00.000Z')).toHaveLength(0);
    // Asleep 13:31 -> 16:30. 14:00, 15:00, 16:00 passed.
    const fired = await at('2026-09-30T16:30:05.000Z');
    expect(fired).toHaveLength(0);
    const misses = kit.store.routineMisses.listOpen();
    expect(misses).toHaveLength(1);
    expect(misses[0]!.occurrences).toBe(3);
    expect(misses[0]!.firstAt).toBe('2026-09-30T14:00:00.000Z');
    expect(next(r.id)).toBe('2026-09-30T17:00:00.000Z');
    // Catching up is one attended run.
    const { runId } = await scheduler.catchUp(misses[0]!.id);
    expect(kit.store.runs.require(runId).initiator).toBe('person');
    expect(kit.store.routineMisses.listOpen()).toEqual([]);
    await settle(80);
    // And the schedule carries on at the right minute.
    expect(await at('2026-09-30T17:00:20.000Z')).toHaveLength(1);
  });

  it('the grace is ten minutes: at eleven it is a miss, not a run', async () => {
    await setup('2026-09-30T13:55:00.000Z');
    routine('0 9 * * *', 'America/Chicago');
    expect(LATE_GRACE_MS).toBe(10 * 60_000);
    expect(await at('2026-09-30T14:11:00.000Z')).toHaveLength(0);
    expect(kit.store.routineMisses.listOpen()).toHaveLength(1);
  });
});

describe('the awkward cases', () => {
  it('a routine whose last run is still going skips this time and says so', async () => {
    await setup('2026-09-30T13:55:00.000Z');
    const r = routine('*/5 * * * *', 'UTC');
    const [first] = await at('2026-09-30T14:00:10.000Z');
    kit.store.runs.setStatus(first!, 'running');
    const again = await at('2026-09-30T14:05:10.000Z');
    expect(again).toHaveLength(0);
    expect(next(r.id)).toBe('2026-09-30T14:10:00.000Z');
    const notices = kit.events.filter((e) => e.event === 'notice').map((e) => (e.data as { message: string }).message);
    expect(notices.some((m) => m.includes('last run is still going'))).toBe(true);
    // Run now is refused too, in words.
    await expect(scheduler.run(r.id, { unattended: false })).rejects.toThrow(/still running/);
  });

  it('a routine whose bot was deleted is paused once, with a sentence, not failed every minute', async () => {
    await setup('2026-09-30T13:55:00.000Z');
    const r = routine('* * * * *', 'UTC');
    kit.store.bots.archive(r.botId);
    expect(await at('2026-09-30T14:00:10.000Z')).toHaveLength(0);
    const after = kit.store.routines.require(r.id);
    expect(after.enabled).toBe(false);
    expect(after.nextRunAt).toBeNull();
    expect(await at('2026-09-30T14:01:10.000Z')).toHaveLength(0);
    const notices = kit.events.filter((e) => e.event === 'notice').map((e) => (e.data as { message: string }).message);
    expect(notices.filter((m) => m.includes('was deleted'))).toHaveLength(1);
    await expect(scheduler.run(r.id)).rejects.toThrow(/was deleted/);
  });

  it('two ticks at once fire a due routine once', async () => {
    await setup('2026-09-30T13:59:00.000Z');
    routine('0 * * * *', 'UTC');
    clock.now = new Date('2026-09-30T14:00:05.000Z');
    const [a, b] = await Promise.all([scheduler.tick(), scheduler.tick()]);
    expect(a!.length + b!.length).toBe(1);
  });

  it('posts in its channel when it has one and the bot is in it', async () => {
    await setup('2026-09-30T13:59:00.000Z');
    const bot = kit.store.bots.findByName('Ops')!;
    const channel = kit.store.channels.create({ kind: 'channel', name: 'digests', memberBotIds: [bot.id] });
    routine('0 * * * *', 'UTC', { postChannelId: channel.id });
    const [runId] = await at('2026-09-30T14:00:05.000Z');
    const run = kit.store.runs.require(runId!);
    expect(kit.store.threads.require(run.threadId).channelId).toBe(channel.id);
    // Removed from the channel, it falls back to its DMs rather than posting where it no longer belongs.
    kit.store.channels.setMembers(channel.id, []);
    const [second] = await at('2026-09-30T15:00:05.000Z');
    const dm = kit.store.channels.dmFor(bot.id, bot.name);
    expect(kit.store.threads.require(kit.store.runs.require(second!).threadId).channelId).toBe(dm.id);
  });
});

/* ------------------------------------------------------------------ */

function deps(): RpcDeps {
  return {
    store: kit.store,
    bus: kit.bus,
    orchestrator: kit.orchestrator,
    scheduler,
    vault: kit.vault,
    connectors: new ConnectorManager(kit.store, kit.vault),
    config: loadConfig([`--data-dir=${kit.dir}`, '--engine=mock']),
    daemonVersion: '0.0.0-test',
    repos: {} as unknown as RpcDeps['repos'],
    workspaceDir: kit.dir,
    runtime: {} as unknown as RpcDeps['runtime'],
    dispatcher: {} as unknown as RpcDeps['dispatcher'],
  } as RpcDeps;
}

describe('through the protocol', () => {
  it('create stores the person’s zone and arms from it; an unknown zone is refused in words', async () => {
    await setup(new Date().toISOString());
    const bot = kit.store.bots.findByName('Ops')!;
    const made = (await dispatch('routine.create', { botId: bot.id, name: 'x', instructionMd: 'y', scheduleCron: '0 9 * * *', timezone: 'Asia/Tokyo' }, deps())) as Routine;
    expect(made.timezone).toBe('Asia/Tokyo');
    expect(new Date(made.nextRunAt!).getUTCHours()).toBe(0);
    await expect(dispatch('routine.create', { botId: bot.id, name: 'x', instructionMd: 'y', scheduleCron: '0 9 * * *', timezone: 'Mars/Olympus' }, deps())).rejects.toThrow(/not a time zone/);
    await expect(dispatch('routine.create', { botId: bot.id, name: 'x', instructionMd: 'y', scheduleCron: '0 0 9 * * *' }, deps())).rejects.toThrow(/5 fields/);
  });

  it('switched back on after a week off, it arms from now rather than firing last week’s time', async () => {
    await setup(new Date().toISOString());
    const bot = kit.store.bots.findByName('Ops')!;
    const made = (await dispatch('routine.create', { botId: bot.id, name: 'x', instructionMd: 'y', scheduleCron: '0 9 * * *', timezone: 'UTC' }, deps())) as Routine;
    await dispatch('routine.update', { routineId: made.id, patch: { enabled: false } }, deps());
    kit.store.routines.update(made.id, { nextRunAt: '2020-01-01T09:00:00.000Z' });
    const back = (await dispatch('routine.update', { routineId: made.id, patch: { enabled: true } }, deps())) as Routine;
    expect(new Date(back.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
    // A client cannot set its own next-run time.
    const sneaky = (await dispatch('routine.update', { routineId: made.id, patch: { nextRunAt: '2020-01-01T00:00:00.000Z' } }, deps())) as Routine;
    expect(sneaky.nextRunAt).toBe(back.nextRunAt);
  });

  it('a routine of a deleted bot cannot be switched on until it is moved', async () => {
    await setup(new Date().toISOString());
    const bot = kit.store.bots.findByName('Ops')!;
    const made = (await dispatch('routine.create', { botId: bot.id, name: 'x', instructionMd: 'y', scheduleCron: '0 9 * * *' }, deps())) as Routine;
    kit.store.routines.update(made.id, { enabled: false });
    kit.store.bots.archive(bot.id);
    await expect(dispatch('routine.update', { routineId: made.id, patch: { enabled: true } }, deps())).rejects.toThrow(/was deleted/);
    const other = kit.store.bots.list().find((b) => b.id !== bot.id)!;
    const moved = (await dispatch('routine.update', { routineId: made.id, patch: { botId: other.id, enabled: true } }, deps())) as Routine;
    expect(moved.enabled).toBe(true);
  });

  it('deleting one tells every window', async () => {
    await setup(new Date().toISOString());
    const bot = kit.store.bots.findByName('Ops')!;
    const made = (await dispatch('routine.create', { botId: bot.id, name: 'x', instructionMd: 'y' }, deps())) as Routine;
    await dispatch('routine.remove', { routineId: made.id }, deps());
    expect(kit.events.some((e) => e.event === 'routine.removed' && (e.data as { routineId: string }).routineId === made.id)).toBe(true);
  });
});

describe('notifications', () => {
  it('a missed routine is worth a notification; catching up is not', async () => {
    await setup('2026-09-30T13:30:00.000Z');
    const sent: Notification[] = [];
    attachNotifier(kit.bus, kit.store, { kind: 'test', send: async (n) => void sent.push(n) });
    routine('0 * * * *', 'UTC');
    await at('2026-09-30T13:31:00.000Z');
    await at('2026-09-30T16:30:05.000Z');
    expect(sent.map((n) => n.title)).toEqual(['A schedule was missed']);
    expect(sent[0]!.body).toContain('Morning digest');
    await scheduler.catchUp(kit.store.routineMisses.listOpen()[0]!.id);
    expect(sent).toHaveLength(1);
  });

  it('a failure with nobody watching is reported even when failure notifications are off', async () => {
    await setup(new Date().toISOString());
    const sent: Notification[] = [];
    attachNotifier(kit.bus, kit.store, { kind: 'test', send: async (n) => void sent.push(n) }, { onFailure: false });
    const run = { id: 'r1', botId: kit.store.bots.findByName('Ops')!.id, threadId: 't', status: 'failed', error: 'no', initiator: 'routine' };
    kit.bus.emit('run.updated', { run: run as never });
    kit.bus.emit('run.updated', { run: { ...run, id: 'r2', botId: 'other', initiator: 'person' } as never });
    expect(sent.map((n) => n.title)).toEqual(['Ops could not finish']);
  });
});

describe('a run with nothing to post', () => {
  /* The mock answers NOTHING to an instruction that says "quiet", and its own summary otherwise. */
  const quiet = (prompt: string): string => (prompt.includes('quiet') ? '  nothing \n' : 'Done: two invoices sent.');

  /* A channel's daily summary: the only routine whose NOTHING hides its conversation. */
  const digestOf = (r: Routine): void => {
    const bot = kit.store.bots.findByName('Ops')!;
    const channel = kit.store.channels.create({ kind: 'channel', name: `team-${r.id.slice(-6)}`, memberBotIds: [bot.id] });
    kit.store.channels.update(channel.id, { digestRoutineId: r.id });
  };

  it('answered NOTHING on schedule: its conversation is out of sight, and the run still counts', async () => {
    await setup('2026-09-30T13:50:00.000Z', quiet);
    const r = routine('0 14 * * *', 'UTC', { instructionMd: 'Summarise the day; reply NOTHING if it was quiet.' });
    digestOf(r);
    const [runId] = await at('2026-09-30T14:00:10.000Z');
    await scheduler.idle();
    const run = kit.store.runs.require(runId!);
    expect(run.status).toBe('done');
    expect(run.routineId).toBe(r.id);
    const thread = kit.store.threads.require(run.threadId);
    expect(thread.status).toBe('archived');
    expect(kit.events.some((e) => e.event === 'thread.updated' && (e.data as { thread: { id: string; status: string } }).thread.status === 'archived')).toBe(true);
    /* Spend counts it: the run row is still there, with its bot. */
    expect(kit.store.spendSummary().byBot.find((b) => b.botId === run.botId)?.runs).toBeGreaterThanOrEqual(1);
    expect(kit.store.routines.require(r.id).lastRunAt).toBeTruthy();
  });

  it('any other answer, or a run started by hand, stays where it is', async () => {
    await setup('2026-09-30T13:50:00.000Z', quiet);
    const busy = routine('0 14 * * *', 'UTC', { instructionMd: 'Summarise the day.' });
    const [runId] = await at('2026-09-30T14:00:10.000Z');
    await scheduler.idle();
    expect(kit.store.threads.require(kit.store.runs.require(runId!).threadId).status).toBe('open');

    const byHand = routine('0 15 * * *', 'UTC', { instructionMd: 'Reply NOTHING if it was quiet.' });
    const started = await scheduler.run(byHand.id, { unattended: false });
    await kit.orchestrator.waitFor(started.runId);
    await scheduler.idle();
    expect(kit.store.threads.require(kit.store.runs.require(started.runId).threadId).status).toBe('open');
    expect(busy.id).not.toBe(byHand.id);
  });

  it("a routine that is not a channel's summary keeps its NOTHING", async () => {
    await setup('2026-09-30T13:50:00.000Z', quiet);
    routine('0 14 * * *', 'UTC', { instructionMd: 'Reply NOTHING if it was quiet.' });
    const [runId] = await at('2026-09-30T14:00:10.000Z');
    await scheduler.idle();
    expect(kit.store.runs.require(runId!).status).toBe('done');
    expect(kit.store.threads.require(kit.store.runs.require(runId!).threadId).status).toBe('open');
  });

  it('a summary thread a person wrote in stays, NOTHING or not', async () => {
    await setup('2026-09-30T13:50:00.000Z', quiet);
    const r = routine('0 14 * * *', 'UTC', { instructionMd: 'Summarise the day; reply NOTHING if it was quiet.' });
    digestOf(r);
    /* The person writes in the conversation as soon as the schedule opens it. */
    const off = kit.bus.onAny((event, data) => {
      const m = (data as { message?: { threadId: Id; authorKind: string } }).message;
      if (event === 'message.created' && m?.authorKind === 'system') {
        kit.store.messages.create({ threadId: m.threadId, authorKind: 'human', authorId: 'user', bodyMd: 'Anything on Acme?' });
      }
    });
    const [runId] = await at('2026-09-30T14:00:10.000Z');
    off();
    await scheduler.idle();
    expect(kit.store.threads.require(kit.store.runs.require(runId!).threadId).status).toBe('open');
  });
});
