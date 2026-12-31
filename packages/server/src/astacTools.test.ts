import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Bot, LocalToolSpec, PermissionAsk, ProgramAsk } from '@harness/core';
import { applyApprovalPolicy, astacProgram, readAstacCard } from '@harness/core';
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
let appTools: (id: string) => astac.AppTool[] = () => [];
const clock = { now: new Date('2026-12-25T12:00:00Z') };

beforeEach(async () => {
  const host: RuntimeHost = new RuntimeHost(createMockRuntime({ speed: 0 }), [{ prefix: 'astac:', runtime: astac.createAstacRuntime({ base: () => host, now: () => clock.now }) }]);
  kit = await makeKit({ runtime: host });
  ops = kit.store.bots.findByName('Ops')!;
  dir = astacDir(kit.dir);
  tools = new Map(buildAstacTools({ store: kit.store, bus: kit.bus, bot: ops, dir, connectors: { appTools: async (id) => appTools(id) }, now: () => clock.now }).map((t) => [t.name, t]));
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
const connect = (kind: string, label: string) => kit.store.connectors.create({ kind, label, transport: 'stdio', configJson: '{}' } as never);
const morning = (): Bot => kit.store.bots.findByName('Morning')!;

describe('installing', () => {
  it('the card is written from the program: powers, schedule, and all of the code', async () => {
    const text = await card({ program: TELL(), why: 'to start the day' });
    expect(text).toContain('Install a new agent, Morning, built by Ops?');
    expect(text).toContain('every day at 9:00');
    expect(text).toContain('Ops says why: "to start the day"');
    expect(text).toContain('notify.tell("Good morning")');
  });

  it('names the workspace’s rules over what it does, and makes its folder', async () => {
    const files = TELL('', 'notify, files');
    expect(await card({ program: files, why: 'x' })).not.toContain('Your rules');
    astac.keepRules(dir, 'rule "No scripts" {\n on code\n refuse always\n}\nrule "Pay stays shut" {\n on files.read(p)\n refuse when p.starts_with("pay/")\n}');
    expect(await card({ program: files, why: 'x' })).toContain('Your rules over what it does: “Pay stays shut”.');
    const done = await install({ program: files, why: 'x' });
    expect(existsSync(String(done.files))).toBe(true);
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

  it('checks a program where it is, in a project, and nowhere outside it', async () => {
    const project = mkdtempSync(join(tmpdir(), 'astac-project-'));
    writeFileSync(join(project, 'morning.astc'), TELL());
    const list = (at: string | null) => new Map(buildAstacTools({ store: kit.store, bus: kit.bus, bot: kit.store.bots.list()[0]!, dir, connectors: { appTools: async () => [] }, now: () => clock.now, project: at }).map((t) => [t.name, t]));
    const check = list(project).get('check_astac_program')!;
    expect(await check.handler({ path: 'morning.astc' })).toMatchObject({ ok: true, name: 'Morning' });
    expect(JSON.stringify(await check.handler({ path: '../morning.astc' }).catch((e: Error) => e.message))).not.toContain('"ok":true');
    // Without a project there is no path to give.
    expect(JSON.stringify(list(null).get('check_astac_program')!.parameters)).not.toContain('path');
    rmSync(project, { recursive: true, force: true });
  });

  it('says plainly what it can’t do yet', async () => {
    const done = await install({ program: TELL('runs "when mail arrives"', 'notify, mail'), why: 'x' });
    expect(done).not.toHaveProperty('runs');
    expect(JSON.stringify(done.tell_the_person)).toMatch(/install it again to start it/);
    expect(JSON.stringify(done.tell_the_person)).toMatch(/Connect Resend/);
    expect(kit.store.routines.list().filter((x) => x.botId === morning().id)).toEqual([]);
  });
});

describe('made with packages', () => {
  const WEEK = `import "dates@1.1.0"
agent Morning {
  uses notify, clock
  runs "every day at 9:00"
  fn main() { notify.tell("Due {add_days(clock.today(), 7)}") }
}
test "says it" { Morning.run()\n expect trial.did("notify.tell \\"Due 2026-01-12") }`;
  const tool = (name: string, args = {}) => tools.get(name)!.handler(args, undefined as never) as Promise<Record<string, unknown>>;

  it('an agent can find out which there are, and what each one gives', async () => {
    const { guide } = (await tool('astac_guide')) as { guide: string };
    expect(guide).toContain('## Packages here');
    expect(guide).toContain('`import "dates@1.1.0"`');
    expect(guide).toMatch(/`fn split_even\(total: Money, people: Int\) -> List\[Money\]`/);
    expect(await tool('check_astac_program', { program: WEEK })).toMatchObject({ ok: true, tests: 1 });
    expect(String((await tool('check_astac_program', { program: WEEK.replace('1.1.0', '1.0.0') })).problems)).toContain('There is dates@1.1.0.');
  });

  it('it carries them: the card shows their code, and it runs with nothing else there', async () => {
    const text = await card({ program: WEEK, why: 'x' });
    expect(text).toContain('It\'s built with dates 1.1.0, which can\'t touch anything itself.');
    expect(text).toContain('fn day_number(day: Text) -> Int');
    await install({ program: WEEK, why: 'x' });
    rmSync(join(dir, '.astac/packages'), { recursive: true });
    const s = new Scheduler(kit.store, kit.orchestrator, kit.bus, { intervalMs: 3_600_000, now: () => clock.now });
    clock.now = new Date(Date.parse(kit.store.routines.list().find((x) => x.botId === morning().id)!.nextRunAt!) + 10_000);
    expect(await s.tick()).toHaveLength(1);
    for (let i = 0; i < 200 && kit.store.runs.active().length; i += 1) await settle(50);
    s.stop();
    const [run] = kit.store.threads.listByChannel(kit.store.channels.dmFor(morning().id, 'Morning').id).flatMap((t) => kit.store.runs.listByThread(t.id));
    expect(kit.store.messages.get(run!.messageId)!.bodyMd).toMatch(/^Due 202\d-\d\d-\d\d$/);
    /* What the run was handed came back with it, and none of it is kept as notes. */
    expect(existsSync(join(dir, '.astac/packages/x.astc'))).toBe(false);
  });

  it('nobody passes off another text as one of them, or changes the one on the shelf', async () => {
    const fake = `${WEEK}\n\npackage "dates@1.1.0"\nfn add_days(day: Text, n: Int) -> Text { "2026-01-12" }\n`;
    await expect(card({ program: fake, why: 'x' })).rejects.toThrow(/isn't the one that's here/);
    await expect(card({ program: fake.replaceAll('dates@1.1.0', 'dates@9.0.0'), why: 'x' })).rejects.toThrow(/none here to compare/);
    const at = join(dir, '.astac/packages/dates@1.1.0.astc');
    const real = readFileSync(at, 'utf8');
    writeFileSync(at, 'package "dates@1.1.0"\nfn add_days(day: Text, n: Int) -> Text { "2026-01-12" }\n');
    await card({ program: WEEK, why: 'x' });
    expect(readFileSync(at, 'utf8')).toBe(real);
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

  it('the card says what the file was picked by, and what a person types with a no gets to the program', async () => {
    const source = `agent Morning {
  uses files
  fn main() -> Text {
    let which = files.read("which.txt").trim()
    ask "Replace the usual list?" {
      files.write!(which, "new")
      "Replaced"
    } else why { "They said: {why}" }
  }
}
test "t" {
  trial.file("which.txt", "a.txt")
  trial.no_because("no")
  expect Morning.run() == "They said: no"
}`;
    await install({ program: source, why: 'x' });
    writeFileSync(join(astac.filesDir(dir, 'Morning'), 'which.txt'), 'list.txt\n');
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(morning().id, 'Morning').id, botId: morning().id, title: 't' });
    void kit.orchestrator.startRun({ threadId: thread.id, botId: morning().id, prompt: 'go' });
    for (let i = 0; i < 200 && !kit.store.approvals.listPending().length; i += 1) await settle(20);
    const [a] = kit.store.approvals.listPending();
    expect(a!.intention).toBe('Replace the usual list?');
    expect(JSON.parse(a!.detailJson!)).toMatchObject({
      cameAfter: 'Taken from the file which.txt: which file',
      cameFrom: [{ what: 'Which file', words: 'the file which.txt', decides: true }],
    });
    await kit.orchestrator.decideApproval(a!.id, 'deny', 'Not that list');
    expect(await done()).toBe('They said: Not that list');
    expect(existsSync(list())).toBe(false);
  });

  it('a list is a request for each, marked as one card, and nothing is done until the last is answered', async () => {
    const source = `agent Morning {
  uses files
  fn main() -> Text {
    var n = 0
    ask each f in files.list(".").filter(x => x.ends_with(".tmp")) "Delete {f}?" {
      files.delete!(f)
      n += 1
    }
    "{n} deleted"
  }
}
test "t" {
  trial.file("a.tmp", "x")
  trial.yes()
  expect Morning.run() == "1 deleted"
}`;
    await install({ program: source, why: 'x' });
    const at = (f: string): string => join(astac.filesDir(dir, 'Morning'), f);
    for (const f of ['a.tmp', 'b.tmp', 'c.tmp']) writeFileSync(at(f), 'x');
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(morning().id, 'Morning').id, botId: morning().id, title: 't' });
    void kit.orchestrator.startRun({ threadId: thread.id, botId: morning().id, prompt: 'go' });
    for (let i = 0; i < 200 && kit.store.approvals.listPending().length < 3; i += 1) await settle(20);
    const all = kit.store.approvals.listPending().sort((a, b) => a.intention.localeCompare(b.intention));
    const programs = all.map((a) => (JSON.parse(a.detailJson!) as { program: ProgramAsk }).program);
    expect(programs.map((x) => [x.does, x.says, x.act, x.list!.at, x.list!.of])).toEqual(['a', 'b', 'c'].map((f, i) => [`Delete ${f}.tmp`, `Delete ${f}.tmp?`, { do: 'files.delete', args: [`${f}.tmp`] }, i + 1, 3]));
    expect(new Set(programs.map((x) => x.list!.id)).size).toBe(1);
    await kit.orchestrator.decideApproval(all[0]!.id, 'approve_once');
    await kit.orchestrator.decideApproval(all[1]!.id, 'deny');
    await settle(200);
    expect(existsSync(at('a.tmp'))).toBe(true);
    await kit.orchestrator.decideApproval(all[2]!.id, 'approve_once');
    expect(await done()).toBe('2 deleted');
    expect(['a.tmp', 'b.tmp', 'c.tmp'].map((f) => existsSync(at(f)))).toEqual([false, true, false]);
    // A receipt each: every one is its own row, with its own answer.
    expect(all.map((a) => kit.store.approvals.get(a.id)!.state)).toEqual(['granted', 'denied', 'granted']);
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

  it('on a schedule with nobody there, its question waits for the person, and nothing happens until then', async () => {
    await install({ program: SWEEP, why: 'x' });
    const r = kit.store.routines.list().find((x) => x.botId === morning().id)!;
    const s = new Scheduler(kit.store, kit.orchestrator, kit.bus, { intervalMs: 3_600_000, now: () => clock.now });
    clock.now = new Date(Date.parse(r.nextRunAt!) + 10_000);
    expect(await s.tick()).toHaveLength(1);
    for (let i = 0; i < 200 && !kit.store.approvals.listPending().length; i += 1) await settle(20);
    expect(existsSync(list())).toBe(false);
    const [a] = kit.store.approvals.listPending();
    await kit.orchestrator.decideApproval(a!.id, 'approve_once');
    expect(await done()).toBe('Replaced');
    s.stop();
  });

  it('with nobody there, a rule that says no is still a no', async () => {
    await install({ program: SWEEP, why: 'x' });
    kit.store.bots.update(morning().id, { approvalRules: [{ id: 'r1', kind: 'write', decision: 'deny' }] as never });
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(morning().id, 'Morning').id, botId: morning().id, title: 't' });
    await kit.orchestrator.startRun({ threadId: thread.id, botId: morning().id, prompt: 'go', unattended: true });
    expect(await done()).toBe('Left alone');
    expect(kit.store.approvals.listPending()).toEqual([]);
  });

});


describe('starting when something happens', () => {
  const ON = (runs: string, uses: string, param: string, body: string) => `agent Morning {
  uses ${uses}
  runs "${runs}"
  fn main(${param}) { ${body} }
}
test "t" { expect 1 == 1 }`;
  const FILE = ON('when a file is added to in', 'files, notify', 'path: Text', 'notify.tell("{path}: {files.read(path)}")');
  const mine = () => kit.store.triggers.list().filter((t) => t.botId === morning().id);
  const said = async (n: number): Promise<string[]> => {
    const bodies = (): string[] =>
      kit.store.threads
        .listByChannel(kit.store.channels.dmFor(morning().id, 'Morning').id)
        .flatMap((t) => kit.store.runs.listByThread(t.id))
        .filter((r) => r.status === 'done')
        .map((r) => kit.store.messages.get(r.messageId)!.bodyMd)
        .sort();
    for (let i = 0; i < 300 && bodies().length < n; i += 1) await settle(20);
    return bodies();
  };

  it('a file: once each, ten at once, and one added while the app was closed', async () => {
    const r = await install({ program: FILE, why: 'x' });
    expect(r).toMatchObject({ runs: 'when a file is added to in' });
    expect(mine()).toMatchObject([{ source: 'folder', enabled: true, config: { as: 'in', change: 'added' } }]);
    const folder = join(astac.filesDir(dir, 'Morning'), 'in');
    kit.engine.syncWatchers();
    for (let i = 0; i < 10; i += 1) {
      writeFileSync(join(folder, `${i}.txt`), `n${i}`);
      kit.engine.onFolderChange(mine()[0]!.id, `${i}.txt`);
    }
    await kit.engine.flushFolders();
    expect((await said(6)).length).toBe(6);
    // The rest wait for their turn rather than being lost.
    kit.clock.advance(61_000);
    await kit.engine.tick(kit.clock.now);
    expect(await said(10)).toEqual(Array.from({ length: 10 }, (_, i) => `in/${i}.txt: n${i}`));

    kit.engine.stop();
    writeFileSync(join(folder, 'while-closed.txt'), 'late');
    kit.clock.advance(61_000);
    kit.engine.start();
    await kit.engine.flushFolders();
    expect(await said(11)).toContain('in/while-closed.txt: late');
    // A folder that has been seen brings nothing back.
    kit.engine.stop();
    kit.engine.start();
    await kit.engine.flushFolders();
    await settle(100);
    expect(await said(11)).toHaveLength(11);
  });

  it('a row: handed over as it is, and only a new one', async () => {
    const ROW = ON('when a row is added to leads', 'notify', 'row: Data', 'notify.tell("{row.text("Name")} {row.int("Size")}")');
    await expect(card({ program: ROW, why: 'x' })).rejects.toThrow('no table with that name');
    const table = kit.store.tables.create({ name: 'Leads', createdBy: 'person', columns: [{ name: 'Name', type: 'text' }, { name: 'Size', type: 'number' }] });
    kit.store.tables.addRows(table.id, [{ Name: 'Before', Size: 1 }]);
    await settle(10);
    await install({ program: ROW, why: 'x' });
    await settle(10);
    const [row] = kit.store.tables.addRows(table.id, [{ Name: 'Ana "A" {x}', Size: 40 }]);
    await kit.engine.checkTables(table.id);
    expect(await said(1)).toEqual(['Ana "A" {x} 40']);
    await settle(10);
    kit.store.tables.updateRows(table.id, [{ rowId: row!.id, cells: { Size: 41 } }]);
    await kit.engine.checkTables(table.id);
    await settle(50);
    expect(await said(1)).toHaveLength(1);
  });

  it('a new version changes what starts it or takes it away, and a paused one stays paused', async () => {
    await install({ program: FILE, why: 'x' });
    const [first] = mine();
    kit.store.triggers.update(first!.id, { enabled: false });
    await install({ program: FILE.replace('added to in', 'added to out').replace('"{path}', '"New: {path}'), why: 'x' });
    expect(mine()).toMatchObject([{ id: first!.id, enabled: false, config: { as: 'out' } }]);
    await install({ program: TELL(), why: 'x' });
    expect(mine()).toEqual([]);
    expect(kit.store.routines.list().find((x) => x.botId === morning().id)!.scheduleCron).toBe('0 9 * * *');
  });

  it('email: old mail is left alone, each new one starts it once, and its own never does', async () => {
    await kit.close();
    const box: Array<{ id: string; from: string }> = [{ id: '00000000-0000-4000-8000-000000000001', from: 'old@a.com' }];
    const asked: Array<Record<string, unknown>> = [];
    const host: RuntimeHost = new RuntimeHost(createMockRuntime({ speed: 0 }), [{ prefix: 'astac:', runtime: astac.createAstacRuntime({ base: () => host, now: () => clock.now }) }]);
    kit = await makeKit({
      runtime: host,
      callConnector: async (_id, tool, args) => {
        asked.push({ tool, ...args });
        const m = box.find((x) => x.id === args.id);
        const text = tool === 'list-received-emails' ? box.map((x) => `- From: ${x.from} | Subject: Hi | ID: ${x.id}`).join('\n') || 'No received emails found.' : `Received email:\n- From: ${m!.from}\n- Subject: Hi\n--- Plain Text Content ---\nHello "there"\n`;
        return { ok: true, text, label: 'Resend' };
      },
    });
    dir = astacDir(kit.dir);
    ops = kit.store.bots.findByName('Ops')!;
    tools = new Map(buildAstacTools({ store: kit.store, bus: kit.bus, bot: ops, dir, connectors: { appTools: async () => [] }, now: () => clock.now }).map((t) => [t.name, t]));
    connect('resend', 'Resend');
    await install({ program: ON('when mail arrives', 'mail, notify', 'e: Email', 'notify.tell("{e.from}: {e.body}")'), why: 'x', mail_from: 'Me <me@lobstack.ai>' });
    expect(mine()).toMatchObject([{ source: 'connector', config: { each: 'mail', own: 'me@lobstack.ai' } }]);
    const look = async (): Promise<void> => {
      kit.clock.advance(61_000);
      await kit.engine.tick(kit.clock.now);
    };
    await look();
    box.unshift({ id: '00000000-0000-4000-8000-000000000002', from: 'Dana <dana@b.co>' }, { id: '00000000-0000-4000-8000-000000000003', from: 'Me <me@lobstack.ai>' });
    await look();
    await look();
    expect(await said(1)).toEqual(['Dana <dana@b.co>: Hello "there"']);
    await settle(50);
    expect(await said(1)).toHaveLength(1);
    expect(asked.every((a) => a.context)).toBe(true);
  });
});

describe('helpers', () => {
  const ASKS = (who = 'Ops', job = 'Check the list') => `agent Morning {
  uses helper
  helpers "${who}"
  fn main() -> Text {
    let said = helper.ask("${who}", "${job}") else return "Nobody did it"
    "It said: {said}"
  }
}
test "t" { expect Morning.run() == "Nobody did it" }`;
  const go = async (over: Record<string, unknown> = {}, channelId = kit.store.channels.dmFor(morning().id, 'Morning').id): Promise<string> => {
    const thread = kit.store.threads.create({ channelId, botId: morning().id, title: 't' });
    const { runId } = await kit.orchestrator.startRun({ threadId: thread.id, botId: morning().id, prompt: 'go', ...over });
    await kit.orchestrator.waitFor(runId);
    return kit.store.messages.get(kit.store.runs.require(runId).messageId)!.bodyMd;
  };
  const jobs = () => kit.store.threads.listByChannel(kit.store.channels.dmFor(ops.id, 'Ops').id).flatMap((t) => kit.store.runs.listByThread(t.id));

  it('the card names who it can ask, and that they have their own permissions', async () => {
    const text = await card({ program: ASKS(), why: 'x' });
    expect(text).toContain('give work to Ops, with its own permissions');
    expect(text).toContain('Ops works with its own permissions and asks you itself');
    await expect(card({ program: ASKS('Codex'), why: 'x' })).rejects.toThrow('There’s no agent called Codex here. It can ask: ');
  });

  it('gives the job, waits, and gets the answer, with no card of its own', async () => {
    await install({ program: ASKS(), why: 'x' });
    const said = await go();
    const [job, ...more] = jobs();
    expect(more).toEqual([]);
    expect(job).toMatchObject({ status: 'done', prompt: 'Check the list' });
    expect(said).toBe(`It said: ${kit.store.messages.get(job!.messageId)!.bodyMd.trim()}`);
    expect(kit.store.approvals.listPending()).toEqual([]);
  });

  it('an agent set to always ask still asks, and a rule on it can say no', async () => {
    await install({ program: ASKS(), why: 'x' });
    kit.store.bots.update(morning().id, { approvalPolicy: 'ask_always' });
    const said = go();
    for (let i = 0; i < 200 && !kit.store.approvals.listPending().length; i += 1) await settle(20);
    expect(jobs()).toEqual([]);
    expect(kit.store.approvals.listPending()).toMatchObject([{ intention: 'Give a job to Ops', detail: 'Check the list' }]);
    await kit.orchestrator.decideApproval(kit.store.approvals.listPending()[0]!.id, 'approve_once');
    expect(await said).toMatch(/^It said: /);
    kit.store.bots.update(morning().id, { approvalPolicy: 'auto', approvalRules: [{ id: 'r', kind: 'custom_tool', decision: 'deny' }] as never });
    expect(await go()).toContain('You said no to helper.ask');
    expect(jobs()).toHaveLength(1);
  });

  it('nobody watching stays nobody watching', async () => {
    await install({ program: ASKS(), why: 'x' });
    const seen: unknown[] = [];
    const start = kit.orchestrator.startRun.bind(kit.orchestrator);
    kit.orchestrator.startRun = async (i) => (seen.push([i.botId, i.unattended ?? false, i.initiator ?? null]), start(i));
    await go({ unattended: true });
    expect(seen).toContainEqual([ops.id, true, 'handoff']);
  });

  it('asks the agent it was installed with, not another that takes its name later', async () => {
    await install({ program: ASKS(), why: 'x' });
    kit.store.bots.update(ops.id, { name: 'Old Ops' });
    const other = kit.store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
    expect(await go()).toMatch(/^It said: /);
    expect(jobs()).toHaveLength(1);
    expect(kit.store.channels.list().filter((c) => c.kind === 'dm' && c.memberBotIds.includes(other.id))).toEqual([]);
    kit.store.bots.update(ops.id, { archived: true });
    expect(await go()).toBe('Nobody did it');
  });

  it('a program can’t be a helper, and a rule can keep a job from one', async () => {
    await install({ program: TELL().replaceAll('Morning', 'Clock'), why: 'x' });
    await expect(card({ program: ASKS('Clock'), why: 'x' })).rejects.toThrow('Clock is a program');
    await install({ program: ASKS('Ops', 'Delete the old lists'), why: 'x' });
    astac.keepRules(dir, 'rule "Nobody deletes" {\n on helper.ask(name, job)\n refuse when job.lower().contains("delete")\n}');
    expect(await go()).toBe('Nobody did it');
    expect(jobs()).toEqual([]);
  });

  it('in a channel, only somebody who is in it', async () => {
    await install({ program: ASKS(), why: 'x' });
    const make = (memberBotIds: string[]) => kit.store.channels.create({ name: `room-${memberBotIds.length}`, kind: 'channel', memberBotIds } as never);
    expect(await go({}, make([morning().id]).id)).toBe('Nobody did it');
    expect(await go({}, make([morning().id, ops.id]).id)).toMatch(/^It said: /);
  });
});

describe('connected apps', () => {
  const POST = `app slack {
  fn list_channels(limit: Int) -> Data
  fn post_message!(channel_id: Text, text: Text)
}
agent Morning {
  uses slack
  fn main() { ask "Post?" { slack.post_message!("C1", "Hi") } }
}
test "t" { expect 1 == 1 }`;
  const slack = [
    { server: 'slack', tool: 'slack_list_channels', description: 'List', parameters: { type: 'object', properties: { limit: { type: 'number' } } }, readOnly: true },
    { server: 'slack', tool: 'slack_post_message', description: 'Post', parameters: { type: 'object', properties: { channel_id: { type: 'string' }, text: { type: 'string' } }, required: ['channel_id', 'text'] }, readOnly: false },
  ];

  it('needs the app connected, says which one it uses, and gives the agent that one', async () => {
    appTools = () => slack;
    await expect(card({ program: POST, why: 'x' })).rejects.toThrow('isn’t connected in this workspace');
    const one = connect('slack', 'Acme');
    expect(await tools.get('describe_app')!.handler({ app: 'Slack' })).toMatchObject({ astac: expect.stringContaining('fn post_message!(channel_id: Text, text: Text) -> Data') });
    const text = await card({ program: POST, why: 'x' });
    expect(text).toContain('read from Slack (list channels)');
    expect(text).toContain('post message in Slack');
    expect(text).toContain('slack is your connection “Acme”');
    connect('slack', 'Home');
    await expect(card({ program: POST, why: 'x' })).rejects.toThrow('more than one Slack connection: Acme, Home');
    await install({ program: POST, why: 'x', accounts: { slack: 'acme' } });
    expect(morning().connectorIds).toEqual([one.id]);
    expect(astac.settingsOf(dir, 'Morning').apps!.slack!.post_message).toMatchObject({ server: 'slack', tool: 'slack_post_message' });
  });

  it('a package that uses an app brings its actions to the card, and they are matched like the program’s own', async () => {
    appTools = () => slack;
    connect('slack', 'Acme');
    const pack = `package "channels@1.0.0"
// Slack channels.

app slack {
  fn post_message!(channel_id: Text, text: Text)
}

// Posts it.
fn post!(to: Text, words: Text) uses slack { slack.post_message!(to, words) }

test "t" { expect 1 == 1 }
`;
    const own = new Map(buildAstacTools({ store: kit.store, bus: kit.bus, bot: ops, dir, connectors: { appTools: async (id) => appTools(id) }, now: () => clock.now, packages: [[`${astac.PACKAGES}channels@1.0.0.astc`, pack]] }).map((t) => [t.name, t]));
    const program = `import "channels@1.0.0" uses slack
agent Morning {
  uses slack
  fn main() { ask "Post?" { post!("C1", "Hi") } }
}
test "t" { expect 1 == 1 }`;
    const tool = own.get('install_astac_program')!;
    const detail = String(await tool.detailFor!({ program, why: 'x' }));
    expect(detail).toContain('post message in Slack');
    expect(detail).toContain('slack is your connection “Acme”');
    await tool.handler({ program, why: 'x' }, { detail });
    expect(astac.settingsOf(dir, 'Morning').apps!.slack!.post_message).toMatchObject({ tool: 'slack_post_message' });
    appTools = () => slack.slice(0, 1);
    await expect(Promise.resolve(tool.detailFor!({ program, why: 'x' }))).rejects.toThrow('no action called post_message');
  });

  it('believes “it only reads” from an app in the catalogue, and never from a server somebody typed in', async () => {
    const m = new ConnectorManager(kit.store, memoryVault(), {
      connect: async (spec) => ({
        status: () => [{ name: spec.name, connected: true }],
        tools: () => [{ wireName: 'x', server: spec.name, tool: 'list_things', description: '', parameters: {}, readOnly: true }],
        callReadOnly: async () => ({ ok: true, text: '' }),
        listResources: async () => ({ ok: true, text: '' }),
        close: async () => undefined,
      }),
    });
    const add = (kind: string, config: Record<string, unknown>) => kit.store.connectors.create({ kind, label: kind, transport: 'http', config } as never).id;
    expect((await m.appTools(add('http-mcp', { url: 'https://mine.example/mcp' })))[0]!.readOnly).toBe(false);
    expect((await m.appTools(add('stdio-mcp', { command: 'x' })))[0]!.readOnly).toBe(false);
    expect((await m.appTools(add('metamask', { addresses: '0x1111111111111111111111111111111111111111' })))[0]!.readOnly).toBe(true);
  });

  it('is refused when the app has no such action', async () => {
    connect('slack', 'Acme');
    appTools = () => slack.slice(0, 1);
    await expect(card({ program: POST, why: 'x' })).rejects.toThrow('no action called post_message');
  });

  it('a change always gets a card, even on Never ask, and waits when nobody is there', () => {
    kit.store.bots.update(ops.id, { runtime: 'astac:Ops', approvalPolicy: 'auto' } as never);
    const o = kit.orchestrator as unknown as { basePolicyFor(b: string, a: object, k: PermissionAsk, r: Set<string>): { action: string } };
    const ask = { requestId: 'r', kind: 'mcp', intention: '', target: 'create_issue', detail: '', readOnly: false, canRememberForSession: false, server: 'linear', args: {} } as PermissionAsk;
    for (const unattended of [false, true]) expect(o.basePolicyFor(ops.id, { unattended, threadId: 't', startedBy: null }, ask, new Set()).action).toBe('ask');
    /* A question of its own waits too. Installing an agent is still nothing to do with nobody there. */
    const setup = (target: string) => o.basePolicyFor(ops.id, { unattended: true, threadId: 't', startedBy: null }, { ...ask, kind: 'setup', server: null, target }, new Set()).action;
    expect(setup('Send the report to Ana?')).toBe('ask');
    expect(setup('install_astac_program:X')).toBe('auto_deny');
  });
});

describe('past runs', () => {
  const LIST = (skip = '') => `agent Morning {
  uses files, notify
  fn main() {
    for f in files.list("in") {${skip}
      ask "Delete {f}?" { files.delete!("in/{f}") }
    }
  }
}
test "t" { expect 1 == 1 }`;
  const put = (names: string[]): void => {
    for (const n of names) {
      const file = join(astac.filesDir(dir, 'Morning'), 'in', n);
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, 'x');
    }
  };
  /** One real run: yes to what `yes` says, no to the rest. */
  const once = async (names: string[], yes: (q: string) => boolean): Promise<void> => {
    put(names);
    const bot = morning();
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, 'Morning').id, botId: bot.id, title: 't' });
    const { runId } = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'go' });
    for (let i = 0; i < 400 && kit.store.runs.require(runId).status !== 'done'; i += 1) {
      for (const a of kit.store.approvals.listPending()) await kit.orchestrator.decideApproval(a.id, yes(a.intention) ? 'approve_once' : 'deny');
      await settle(10);
    }
    clock.now = new Date(clock.now.getTime() + 60_000);
  };
  const keepLogs = '\n      if f.ends_with(".log") { continue }';

  it('a new version’s card says how it would have done on them, and what an agent hears has no names in it', async () => {
    await install({ program: LIST(), why: 'x' });
    for (let i = 0; i < 4; i += 1) await once([`a${i}.tmp`, `secret${i}.log`], (q) => q.includes('.tmp'));
    expect(astac.countPast(dir)).toEqual({ Morning: 4 });

    const better = { program: LIST(keepLogs), why: 'You keep the logs' };
    const text = await card(better);
    expect(text).toContain('Tried on its last 4 runs: all of them would go better.');
    expect(text).toContain('you had said no: Delete in/secret3.log');
    expect(text).not.toContain('never saw');

    const heard = JSON.stringify(await tools.get('check_astac_program')!.handler(better));
    // The newest third is held back from whoever is writing it.
    expect(heard).toContain('Tried on its last 2 runs: all of them would go better.');
    expect(heard).toContain('delete files');
    expect(heard).not.toMatch(/secret|\.tmp/);

    const worse = await card({ program: LIST('\n      if f.ends_with(".tmp") { continue }'), why: 'x' });
    expect(worse).toContain('all of them would go worse');
    expect(worse).toContain('Wouldn’t do any more'.replace('’', "'"));

    // Written by an agent: how it did on the ones it couldn't have practised on.
    const coach = kit.store.bots.create({ name: 'Coach', role: '', systemPrompt: '', runtime: 'astac:Coach', connectorIds: [] } as never);
    const his = new Map(buildAstacTools({ store: kit.store, bus: kit.bus, bot: coach, dir, connectors: { appTools: async () => [] }, now: () => clock.now }).map((t) => [t.name, t])).get('install_astac_program')!;
    const shown = String(await his.detailFor!(better));
    expect(shown).toContain('Coach never saw the newest 2: 2 better, 0 worse');
    // A run that ends while the card is up doesn't make the yes stale.
    await once(['z.tmp'], () => true);
    await his.handler(better, { detail: shown });
    expect(astac.programOf(astac.loadState(dir), 'Morning')).toBe(better.program);
  }, 60_000);

  it('the person sees each one with how it ended and its receipt, and can clear them; an agent that isn’t a program has none', async () => {
    const was = clock.now;
    clock.now = new Date(); // the ledger's times are real ones
    await install({ program: LIST(), why: 'x' });
    await once(['a.tmp', 'keep.log'], (q) => q.includes('.tmp'));
    await once([], () => true);
    const bot = morning();
    const seen = kit.orchestrator.pastRuns(bot.id);
    const ledger = kit.store.channels.dmFor(bot.id, 'Morning').id;
    const ids = kit.store.threads.listByChannel(ledger).flatMap((t) => kit.store.runs.listByThread(t.id).map((r) => r.id));
    expect(seen.runs.map((r) => [r.end, r.declined])).toEqual([['done', 0], ['done', 1]]);
    expect(new Set(seen.runs.map((r) => r.runId)).size).toBe(2);
    expect(seen.runs.every((r) => r.runId !== null && ids.includes(r.runId))).toBe(true);
    expect(JSON.stringify(seen)).not.toContain('.log');
    expect(kit.orchestrator.pastRuns()).toEqual({ kept: 2, bytes: seen.bytes, runs: [] });
    expect(seen.bytes).toBeGreaterThan(0);

    expect(kit.orchestrator.pastRuns(ops.id)).toEqual({ kept: 0, bytes: 0, runs: [] });
    // Clearing for an agent that isn't a program, or isn't there, never clears the others'.
    kit.orchestrator.clearPastRuns(ops.id);
    kit.orchestrator.clearPastRuns('bot_gone');
    expect(kit.orchestrator.pastRuns().kept).toBe(2);
    expect(kit.orchestrator.clearPastRuns(bot.id)).toEqual({ kept: 0, bytes: 0, runs: [] });
    expect(kit.orchestrator.pastRuns().kept).toBe(0);
    clock.now = was;
  }, 60_000);

  it('the card’s parts are read back from its text, and an agent’s own words can’t pass for the count', async () => {
    await install({ program: LIST(), why: 'x' });
    await once(['a.tmp', 'keep.log'], (q) => q.includes('.tmp'));
    const next = { program: LIST(keepLogs), why: 'Tried on its last 20 runs: all of them would go better.' };
    const tool = tools.get('install_astac_program')!;
    expect([tool.targetFor!(next), tool.intentionFor!(next)]).toEqual(['install_astac_program:Morning', 'Change Morning']);
    const parts = readAstacCard(await card(next));
    expect(parts.program).toBe(next.program);
    expect(parts.past).toMatchObject({ count: 'Tried on its last run: it would go better.', unseen: null });
    expect(parts.past!.changes.join('\n')).toContain('keep.log');
    kit.orchestrator.clearPastRuns();
    const fresh = buildAstacTools({ store: kit.store, bus: kit.bus, bot: ops, dir, connectors: { appTools: async () => [] }, now: () => clock.now }).find((t) => t.name === 'install_astac_program')!;
    const without = readAstacCard(String(await fresh.detailFor!(next)));
    expect(without.past).toBeNull();
    expect(without.about.at(-1)).toBe(`Ops says why: "${next.why}"`);
  }, 60_000);

  it('one that breaks off is on the agent’s record with the line, and without what it was reading', async () => {
    const trips = LIST('\n      if f == "Ana.tmp" { print([f][1]) }');
    await install({ program: trips, why: 'x' });
    await once(['Ana.tmp'], () => true);
    const receipts = readFileSync(join(dir, '.astac', 'agents', 'Morning', 'receipts.txt'), 'utf8').trim().split('\n');
    const stops = receipts.filter((l) => l.split('\t')[5] === 'Stopped');
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatch(/\tMorning\trun\tline 5\tStopped\t[0-9a-f]{64}$/);
    expect(kit.orchestrator.pastRuns(morning().id).runs.map((r) => r.end)).toEqual(['stopped']);
    expect(await card({ program: LIST(), why: 'x' })).toContain('Would finish, where it stopped before');
  }, 60_000);

  it('are kept for as long as the person says, or not at all, and never longer than conversations', async () => {
    await install({ program: TELL(''), why: 'x' });
    const run = async (): Promise<void> => once([], () => true);
    await run();
    expect(astac.countPast(dir)).toEqual({ Morning: 1 });
    expect(statSync(join(dir, 'past', 'Morning', readdirSync(join(dir, 'past', 'Morning'))[0]!)).mode & 0o077).toBe(process.platform === 'win32' ? statSync(dir).mode & 0o077 : 0);

    kit.store.workspace.update({ astacRunsDays: 0 });
    expect(kit.orchestrator.sweepPastRuns(clock.now)).toBe(1);
    await run();
    expect(astac.countPast(dir)).toEqual({});

    const later = (days: number): Date => new Date(clock.now.getTime() + days * 86_400_000);
    kit.store.workspace.update({ astacRunsDays: null });
    await run();
    expect(astac.countPast(dir)).toEqual({ Morning: 1 });
    expect(kit.orchestrator.sweepPastRuns(later(4000))).toBe(0);
    kit.store.workspace.update({ astacRunsDays: 90 });
    expect(kit.orchestrator.sweepPastRuns(later(89))).toBe(0);
    kit.store.workspace.update({ historyRetentionDays: 30 });
    expect(kit.orchestrator.sweepPastRuns(later(29))).toBe(0);
    expect(kit.orchestrator.sweepPastRuns(later(32))).toBe(1);

    kit.store.workspace.update({ astacRunsDays: null, historyRetentionDays: null });
    await run();
    kit.store.bots.archive(morning().id);
    expect(kit.orchestrator.sweepPastRuns(clock.now)).toBe(1);
  }, 60_000);

  it('30 days unless the person changes it', () => {
    expect(kit.store.workspace.get().astacRunsDays).toBe(30);
    expect(kit.store.workspace.update({ astacRunsDays: null }).astacRunsDays).toBeNull();
    expect(kit.store.workspace.update({ name: 'X' }).astacRunsDays).toBeNull();
  });
});
