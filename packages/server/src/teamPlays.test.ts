import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { TEAM_TEMPLATES, type Bot, type Channel, type Message, type Relay } from '@harness/core';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';
import { memoryVault } from './vault.js';
import { seedIfEmpty } from './seed.js';
import { loadConfig } from './config.js';
import { readVerdict, whatToFix } from './relay.js';

/**
 * A team's job, run for real through the protocol: who checks whom, what goes
 * back, what waits for a person, and what stops it. The stand-in model says
 * what `says` tells it to, by what it was asked.
 */

let store: Store;
let deps: RpcDeps;
let orchestrator: Orchestrator;
let dir: string;
let says: (prompt: string) => string;
const seen: string[] = [];
const call = <T>(method: string, params: unknown = {}): Promise<T> => dispatch(method, params, deps) as Promise<T>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'team-plays-'));
  seen.length = 0;
  says = () => 'Done.';
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const vault = memoryVault();
  const connectors = new ConnectorManager(store, vault);
  const runtime = createMockRuntime({
    speed: 0,
    persistDir: join(dir, 'sessions'),
    reply: (prompt) => {
      seen.push(prompt);
      return says(prompt);
    },
  });
  await runtime.start();
  orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: dir, attachmentDir: dir });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  seedIfEmpty(store, bus);
  deps = {
    store,
    runtime: new RuntimeHost(runtime),
    bus,
    orchestrator,
    dispatcher,
    connectors,
    scheduler: new Scheduler(store, orchestrator, bus, { intervalMs: 10_000 }),
    vault,
    config: loadConfig([`--data-dir=${dir}`, '--engine=mock']),
    daemonVersion: '0.0.0-test',
    repos: {} as unknown as RpcDeps['repos'],
    workspaceDir: dir,
    relayPlanTimeoutMs: 0,
    pickModelTimeoutMs: 0,
  };
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const settled = async (id: string): Promise<Relay> => {
  for (let i = 0; i < 400; i += 1) {
    const relay = store.messages.get(id)?.relay;
    if (relay && relay.state !== 'running') return relay;
    // The stand-in asks before it runs anything that reads like a command: the person says yes to those here.
    for (const a of store.approvals.listPending()) await call('approval.decide', { approvalId: a.id, decision: 'approve_once' });
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`still running: ${JSON.stringify(store.messages.get(id)?.relay)}`);
};
type Made = { channel: Channel; bots: Bot[] };
const finance = async (): Promise<Made & { by: (n: string) => string }> => {
  const made = await call<Made>('team.create', { templateId: 'finance' });
  return { ...made, by: (n) => made.bots.find((b) => b.name === n)!.id };
};
const checking = (p: string): boolean => p.includes('You check this work');
const job = async (t: Awaited<ReturnType<typeof finance>>, more: object = {}): Promise<Message> =>
  call('relay.start', {
    text: 'October',
    channelId: t.channel.id,
    steps: [
      { botId: t.by('Ledger'), part: 'Match every payment', ask: false },
      { botId: t.by('Spend'), part: 'Check the matching', ask: false, check: true },
      { botId: t.by('Ledger'), part: 'Write the month on one page', ask: false },
    ],
    ...more,
  });

describe('a team’s jobs', () => {
  it('come with the team, with its real agents in every step', async () => {
    const t = await finance();
    const template = TEAM_TEMPLATES.find((x) => x.id === 'finance')!;
    expect(t.channel.plays.map((x) => x.name)).toEqual(template.plays.map((x) => x.name));
    for (const play of store.channels.require(t.channel.id).plays) {
      expect(play.steps.every((s) => t.channel.memberBotIds.includes(s.botId))).toBe(true);
    }
  });

  it('can be changed by the person, and a job that could not run is refused in words', async () => {
    const t = await finance();
    const mine = { id: 'mine', name: 'Friday', line: '', about: '', capUsd: 2, steps: [{ botId: t.by('Ledger'), part: 'Look', ask: true, check: false }] };
    const ch = await call<Channel>('channel.update', { channelId: t.channel.id, plays: [mine] });
    expect(ch.plays).toEqual([mine]);
    const self = { ...mine, steps: [...mine.steps, { botId: t.by('Ledger'), part: 'Check it', ask: false, check: true }] };
    await expect(call('channel.update', { channelId: t.channel.id, plays: [self] })).rejects.toThrow(/can’t check its own work/);
    const outsider = store.bots.list().find((b) => !t.channel.memberBotIds.includes(b.id))!;
    await expect(call('channel.update', { channelId: t.channel.id, plays: [{ ...mine, steps: [{ botId: outsider.id, part: 'Look', ask: false, check: false }] }] })).rejects.toThrow(/on this team/);
    expect(store.channels.require(t.channel.id).plays).toEqual([mine]);
  });
});

describe('a check', () => {
  it('that passes lets the job go on, and says so on the record', async () => {
    says = (p) => (checking(p) ? 'Re-added all twelve.\n\nCheck: Passed' : 'All twelve match.');
    const relay = await settled((await job(await finance())).id);
    expect(relay.state).toBe('done');
    expect(relay.steps.map((s) => s.verdict ?? null)).toEqual([null, 'passed', null]);
    expect(seen).toHaveLength(3);
    // The last step gets the work itself, not only what the check said about it.
    expect(seen[2]).toContain('All twelve match.');
  });

  it('that sends it back gives the work to whoever did it, with what to fix, and looks again', async () => {
    let n = 0;
    says = (p) => {
      if (checking(p)) return (n += 1) === 1 ? '1. The refund on the 3rd is missing.\n\n**Check: Send back**' : 'Now it is there.\nCheck: Passed';
      return p.includes('This came back to you') ? 'With the refund.' : 'Without it.';
    };
    const relay = await settled((await job(await finance())).id);
    expect(relay.state).toBe('done');
    expect(relay.steps[1]).toMatchObject({ verdict: 'passed', sentBack: 1 });
    expect(seen).toHaveLength(5);
    expect(seen[2]).toContain('The refund on the 3rd is missing.');
    expect(seen[2]).toContain('Without it.');
    expect(seen[4]).toContain('With the refund.');
    expect(relay.steps[0]!.fix ?? null).toBeNull();
  });

  it('that keeps sending it back stops for a person, who can let it go on or send it back once more', async () => {
    says = (p) => (checking(p) ? 'Still wrong.\nCheck: Send back' : 'Same again.');
    const t = await finance();
    const a = await job(t);
    const held = await settled(a.id);
    expect(held).toMatchObject({ state: 'held', hold: 'back' });
    expect(held.steps[1]).toMatchObject({ verdict: 'back', sentBack: 2 });
    expect(held.steps[2]!.status).toBe('waiting');
    expect(seen).toHaveLength(6);
    await call('relay.continue', { messageId: a.id, retry: true });
    expect(await settled(a.id)).toMatchObject({ state: 'held', hold: 'back' });
    expect(seen).toHaveLength(8);
    await call('relay.continue', { messageId: a.id });
    const done = await settled(a.id);
    expect(done.state).toBe('done');
    // It never passed. The record says the person let it through.
    expect(done.steps[1]).toMatchObject({ verdict: 'back' });
    expect(done.steps[1]!.yesAt).toBeTruthy();
  });

  it('that never says which it was is a person’s to decide, never a pass', async () => {
    says = (p) => (checking(p) ? 'Looks fine to me overall.' : 'Done.');
    const held = await settled((await job(await finance())).id);
    expect(held).toMatchObject({ state: 'held', hold: 'unsure' });
    expect(held.steps[2]!.status).toBe('waiting');
  });

  it('can’t be given to the agent whose work it is, or stand first', async () => {
    const t = await finance();
    const step = (n: string, check = false): object => ({ botId: t.by(n), part: 'Look at it', ask: false, check });
    await expect(job(t, { steps: [step('Ledger'), step('Ledger', true)] })).rejects.toThrow(/can’t check its own work/);
    await expect(job(t, { steps: [step('Ledger', true)] })).rejects.toThrow(/step before it/);
    // Two checks in a row look at the same work, so the second may not be its maker either.
    await expect(job(t, { steps: [step('Ledger'), step('Spend', true), step('Ledger', true)] })).rejects.toThrow(/can’t check its own work/);
  });
});

describe('a person’s part', () => {
  it('a step that waits for a yes waits even when it sends, and the yes is on the record with its time', async () => {
    const t = await finance();
    const a = await job(t, { steps: [{ botId: t.by('Collections'), part: 'Send the reminders', ask: true }] });
    expect(await settled(a.id)).toMatchObject({ state: 'held', hold: 'yes' });
    expect(seen).toHaveLength(0);
    await call('relay.continue', { messageId: a.id });
    const done = await settled(a.id);
    expect(done.steps[0]!.yesAt).toBeTruthy();
  });

  it('a limit stops the next step from starting, and allowing more goes on', async () => {
    const t = await finance();
    says = (p) => (checking(p) ? 'Check: Passed' : 'Done.');
    const a = await job(t, { capUsd: 0.0000001 });
    const runs = (): number => store.runs.listByThread(a.threadId).reduce((n, r) => n + r.costUsd, 0);
    const held = await settled(a.id);
    expect(runs()).toBeGreaterThan(0);
    expect(held).toMatchObject({ state: 'held', hold: 'cap' });
    expect(held.spentUsd).toBeCloseTo(runs(), 8);
    expect(held.steps.map((s) => s.status)).toEqual(['done', 'waiting', 'waiting']);
    const on = await call<Message>('relay.continue', { messageId: a.id });
    expect(on.relay!.steps[1]!.status).toBe('working');
    await expect(job(t, { capUsd: -1 })).rejects.toThrow(/above zero/);
  });

  it('runs in the team’s own conversations, and only with agents who are on it', async () => {
    const t = await finance();
    const a = await job(t, { play: 'month-end' });
    expect(store.threads.get(a.threadId)!.channelId).toBe(t.channel.id);
    expect((await settled(a.id)).play).toEqual({ id: 'month-end', name: 'Month-End Close' });
    const outsider = store.bots.list().find((b) => !t.channel.memberBotIds.includes(b.id))!;
    await expect(job(t, { steps: [{ botId: outsider.id, part: 'Look', ask: false }] })).rejects.toThrow(/isn’t on this team/);
  });

  it('a check that ended while the app was closed looks again, rather than counting as passed', async () => {
    const t = await finance();
    says = (p) => (checking(p) ? 'Hmm.' : 'Done.');
    const a = await job(t);
    const held = await settled(a.id);
    store.messages.setRelay(a.id, { ...held, state: 'running', hold: null, steps: held.steps.map((s, i) => (i === 1 ? { ...s, status: 'working', verdict: null } : s)) });
    deps.dispatcher.reconcileRelaysOnBoot();
    const back = store.messages.get(a.id)!.relay!;
    expect(back.state).toBe('held');
    expect(back.steps.map((s) => s.status)).toEqual(['done', 'waiting', 'waiting']);
  });
});

describe('reading a check', () => {
  it('takes the last clear verdict, however it is dressed, and nothing else', () => {
    expect(readVerdict('ok\n**Check: Passed**')).toBe('passed');
    expect(readVerdict('`Check: Send back`')).toBe('back');
    expect(readVerdict('Check: send it back.')).toBe('back');
    expect(readVerdict('Check: Passed\nWait, no.\nCheck: Send back')).toBe('back');
    expect(readVerdict('I must end with Check: Passed or Check: Send back')).toBeNull();
    expect(readVerdict('The check passed')).toBeNull();
    expect(readVerdict('')).toBeNull();
  });
  it('hands on what to fix, without the verdict line', () => {
    expect(whatToFix('1. Add the refund\n\n**Check: Send back**')).toBe('1. Add the refund');
    expect(whatToFix('Check: Send back')).toBe('It did not say what.');
  });
});
