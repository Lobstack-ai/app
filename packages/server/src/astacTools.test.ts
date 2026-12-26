import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Bot, LocalToolSpec, PermissionAsk } from '@harness/core';
import { applyApprovalPolicy, astacProgram } from '@harness/core';
import { astac, createMockRuntime } from '@harness/runtime';
import { makeKit, settle, type Kit } from './__fixtures__/triggerKit.js';
import { carryOnRuns } from './astacRuns.js';
import { astacDir, buildAstacTools } from './astacTools.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { memoryVault } from './vault.js';
import { Scheduler } from './routines.js';
import { RuntimeHost } from './runtimeHost.js';

/** From "install this" to a program running itself on the right minute: real store, orchestrator, scheduler and language. */

let kit: Kit;
let ops: Bot;
let dir: string;
let tools: Map<string, LocalToolSpec>;
const clock = { now: new Date('2026-12-25T12:00:00Z') };

beforeEach(async () => {
  const host: RuntimeHost = new RuntimeHost(createMockRuntime({ speed: 0 }), [{ prefix: 'astac:', runtime: astac.createAstacRuntime({ base: () => host, now: () => clock.now }) }]);
  kit = await makeKit({ runtime: host });
  ops = kit.store.bots.findByName('Ops')!;
  dir = astacDir(kit.dir);
  tools = new Map(buildAstacTools({ store: kit.store, bus: kit.bus, bot: ops, dir, now: () => clock.now }).map((t) => [t.name, t]));
});
afterEach(() => kit.close());

const TELL = (when = 'runs "every day at 9:00"', extra = 'notify') => `agent Morning {
  uses ${extra}
  ${when}
  fn main() { notify.tell("Good morning") }
}
test "says it" { Morning.run()\n expect trial.did("notify.tell") }`;

const card = async (args: Record<string, unknown>): Promise<string> => String(await tools.get('install_astac_program')!.detailFor!(args));
const install = async (args: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const detail = await card(args);
  return (await tools.get('install_astac_program')!.handler(args, { detail })) as Record<string, unknown>;
};
const morning = (): Bot => kit.store.bots.findByName('Morning')!;

describe('installing', () => {
  it('the card is written from the program: powers, schedule, and all of the code', async () => {
    const text = await card({ program: TELL(), why: 'to start the day' });
    expect(text).toContain('Install a new agent, Morning, built by Ops?');
    expect(text).toContain('every day at 9:00');
    expect(text).toContain('Ops says why: "to start the day"');
    expect(text).toContain('notify.tell("Good morning")');
  });

  it('always asks, even on Never ask, and never on a schedule', () => {
    const ask = { requestId: 'r', kind: 'setup', intention: '', target: 'Morning', detail: '', readOnly: false, canRememberForSession: true, server: null, args: null } as PermissionAsk;
    expect(tools.get('install_astac_program')!.kind).toBe('setup');
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: false }).action).toBe('ask');
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true }).action).toBe('auto_deny');
  });

  it('makes an agent that starts at the right minute, by itself, and says its piece', async () => {
    const done = await install({ program: TELL(), why: 'x' });
    expect(done).toMatchObject({ installed: 'Morning', runs: 'every day at 9:00' });
    expect(astacProgram(morning().runtime)).toBe('Morning');
    const r = kit.store.routines.list().find((x) => x.botId === morning().id)!;
    expect(r.scheduleCron).toBe('0 9 * * *');

    const s = new Scheduler(kit.store, kit.orchestrator, kit.bus, { intervalMs: 3_600_000, now: () => clock.now });
    clock.now = new Date(Date.parse(r.nextRunAt!) - 60_000);
    expect(await s.tick()).toHaveLength(0);
    clock.now = new Date(Date.parse(r.nextRunAt!) + 10_000);
    expect(await s.tick()).toHaveLength(1);
    for (let i = 0; i < 200 && kit.store.runs.active().length; i += 1) await settle(50);
    s.stop();
    const runs = kit.store.threads.listByChannel(kit.store.channels.dmFor(morning().id, 'Morning').id).flatMap((t) => kit.store.runs.listByThread(t.id));
    expect(runs.map((x) => x.status)).toEqual(['done']);
    expect(kit.store.messages.get(runs[0]!.messageId)!.bodyMd).toBe('Good morning');
  });

  it('a new version changes the schedule, or takes it away, and keeps the same agent', async () => {
    await install({ program: TELL(), why: 'x' });
    const id = morning().id;
    const mine = () => kit.store.routines.list().filter((x) => x.botId === id);
    await install({ program: TELL('runs "every Friday at 16:00"'), why: 'later' });
    expect(mine().map((x) => x.scheduleCron)).toEqual(['0 16 * * 5']);
    await install({ program: TELL(''), why: 'by hand' });
    expect(mine().map((x) => [x.scheduleCron, x.nextRunAt])).toEqual([[null, null]]);
    expect(morning().id).toBe(id);
  });

  it('refuses a yes to a card that no longer says the truth', async () => {
    const first = { program: TELL(), why: 'x' };
    const shown = { detail: await card(first) };
    await install({ program: TELL('runs "every day at 8:00"'), why: 'other' });
    await expect(tools.get('install_astac_program')!.handler(first, shown)).rejects.toThrow('Something changed');
    await expect(tools.get('install_astac_program')!.handler(first)).rejects.toThrow('Something changed');
  });

  it('never takes over an agent that isn’t a program', async () => {
    await expect(card({ program: TELL().replaceAll('Morning', 'Ops'), why: 'x' })).rejects.toThrow('already an agent called Ops');
  });

  it('refuses a broken program, a made-up wallet and a bad address, with what to fix', async () => {
    const check = tools.get('check_astac_program')!;
    expect(await check.handler({ program: 'agent X {\n uses mail\n fn main() { mail.send!("a@b.co", "", "") }\n}' })).toMatchObject({ ok: false, problems: expect.stringMatching(/ask/) });
    expect(await check.handler({ program: TELL() })).toMatchObject({ ok: true, name: 'Morning', runs: 'every day at 9:00' });
    await expect(card({ program: TELL(), why: 'x', payees: { Figma: 'figma.com' } })).rejects.toThrow('wallet address');
    await expect(card({ program: TELL(), why: 'x', mail_from: 'nope' })).rejects.toThrow('email address');
  });

  it('says plainly what it can’t do yet', async () => {
    const done = await install({ program: TELL('runs "when mail arrives"', 'notify, mail'), why: 'x' });
    expect(done).not.toHaveProperty('runs');
    expect(JSON.stringify(done.tell_the_person)).toMatch(/Nothing starts it for that yet/);
    expect(JSON.stringify(done.tell_the_person)).toMatch(/Connect Resend/);
    expect(kit.store.routines.list().filter((x) => x.botId === morning().id)).toEqual([]);
  });
});

describe('its approvals are the app’s', () => {
  const SWEEP = `agent Morning {
  uses files
  runs "every day at 9:00"
  fn main() -> Text {
    ask "Replace the list?" { files.write!("list.txt", "new")
      return "Replaced" }
    "Left alone"
  }
}
test "t" { expect Morning.run() == "Left alone" }`;
  const list = (): string => join(astac.filesDir(dir, 'Morning'), 'list.txt');
  const last = () => kit.store.threads.listByChannel(kit.store.channels.dmFor(morning().id, 'Morning').id).flatMap((t) => kit.store.runs.listByThread(t.id)).at(-1)!;
  const done = async (): Promise<string> => {
    for (let i = 0; i < 200 && kit.store.runs.active().length; i += 1) await settle(50);
    return kit.store.messages.get(last().messageId)!.bodyMd;
  };

  it('a person sees one card, with the program’s question and the real change, and nothing happens before the yes', async () => {
    await install({ program: SWEEP, why: 'x' });
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(morning().id, 'Morning').id, botId: morning().id, title: 't' });
    void kit.orchestrator.startRun({ threadId: thread.id, botId: morning().id, prompt: 'go' });
    for (let i = 0; i < 200 && !kit.store.approvals.listPending().length; i += 1) await settle(20);
    const [a, ...more] = kit.store.approvals.listPending();
    expect(more).toEqual([]);
    expect(a).toMatchObject({ kind: 'write', intention: 'Replace the list?', target: 'list.txt' });
    expect(existsSync(list())).toBe(false);
    await kit.orchestrator.decideApproval(a!.id, 'approve_once');
    expect(await done()).toBe('Replaced');
    expect(readFileSync(list(), 'utf8')).toBe('new');
  });

  it('waits across a restart: the same run, the same terms, one card, and it happens once', async () => {
    await install({ program: SWEEP, why: 'x' });
    const bot = morning();
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, 'Morning').id, botId: bot.id, title: 't' });
    const { runId } = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'go', startedBy: 'Dana' });
    for (let i = 0; i < 200 && !kit.store.approvals.listPending().length; i += 1) await settle(20);
    await kit.orchestrator.shutdown();
    expect(kit.store.runs.require(runId).status).toBe('failed');

    const host: RuntimeHost = new RuntimeHost(createMockRuntime({ speed: 0 }), [{ prefix: 'astac:', runtime: astac.createAstacRuntime({ base: () => host, now: () => clock.now }) }]);
    const again = new Orchestrator(kit.store, host, kit.bus, new ConnectorManager(kit.store, memoryVault()), { workDir: kit.dir, attachmentDir: kit.dir });
    again.reconcileOnBoot();
    const [next] = await again.carryOn(clock.now);
    expect(kit.store.runs.require(next!)).toMatchObject({ prompt: 'go', startedBy: 'Dana', threadId: thread.id });
    expect(kit.store.messages.get(kit.store.runs.require(runId).messageId)!.bodyMd).toContain('It carries on below');
    for (let i = 0; i < 200 && !kit.store.approvals.listPending().length; i += 1) await settle(20);
    const pending = kit.store.approvals.listPending();
    expect(pending.map((a) => a.intention)).toEqual(['Replace the list?']);
    expect(existsSync(list())).toBe(false);
    await again.decideApproval(pending[0]!.id, 'approve_once');
    await again.waitFor(next!);
    expect(kit.store.messages.get(kit.store.runs.require(next!).messageId)!.bodyMd).toBe('Replaced');
    expect(await again.carryOn(clock.now)).toEqual([]);
    await again.shutdown();
  });

  it('leaves alone a run from more than a week ago, or whose agent is gone', async () => {
    await install({ program: SWEEP, why: 'x' });
    const bot = morning();
    const start = async (): Promise<void> => {
      const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, 'Morning').id, botId: bot.id, title: 't' });
      await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'go' });
    };
    await start();
    await start();
    for (let i = 0; i < 200 && kit.store.approvals.listPending().length < 2; i += 1) await settle(20);
    await kit.orchestrator.shutdown();
    const begun: unknown[] = [];
    const carry = (now: Date) => carryOnRuns({ store: kit.store, bus: kit.bus, dir, now, start: async (i) => (begun.push(i), { runId: 'run_x' }) });
    const [one] = astac.RunFile.unfinished(dir);
    expect(await carry(new Date(clock.now.getTime() + 8 * 86_400_000))).toEqual([]);
    expect(one!.run.read()).toBeNull();
    expect(astac.RunFile.unfinished(dir)).toEqual([]);
    expect(begun).toEqual([]);
  });

  it('on a schedule with nobody there, the answer is no and the program carries on', async () => {
    await install({ program: SWEEP, why: 'x' });
    const r = kit.store.routines.list().find((x) => x.botId === morning().id)!;
    const s = new Scheduler(kit.store, kit.orchestrator, kit.bus, { intervalMs: 3_600_000, now: () => clock.now });
    clock.now = new Date(Date.parse(r.nextRunAt!) + 10_000);
    expect(await s.tick()).toHaveLength(1);
    await settle(50);
    expect(await done()).toBe('Left alone');
    s.stop();
    expect(existsSync(list())).toBe(false);
  });
});

