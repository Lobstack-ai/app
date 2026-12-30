import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id } from '@harness/core';
import { astac, createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { actsOf, actsOfCall, money, type AskedFor } from './agentActs.js';
import { astacDir } from './astacTools.js';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { astacRulesHandlers } from './rpcAstacRules.js';
import type { RpcDeps } from './rpc.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acts-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ask = (over: Partial<AskedFor>): AskedFor => ({ kind: 'custom_tool', target: '', detail: '', server: null, args: null, ...over });
const said = (over: Partial<AskedFor>, at = { roots: [dir], home: '/home/dana' }) => actsOf(ask(over), at);

describe('a request in the rules’ own words', () => {
  it('an app’s action, whichever way its server spells it', () => {
    const args = { channel: '#customers', text: 'Hi' };
    const act = { do: 'slack.post_message', args: [], with: args };
    expect(said({ kind: 'mcp', server: 'slack', target: 'slack.slack_post_message', args })).toEqual([act]);
    expect(said({ kind: 'mcp', server: 'slack', target: 'slack_post_message', args })).toEqual([act]);
    expect(said({ kind: 'mcp', server: 'stripe-hosted', target: 'create_refund' })).toEqual([{ do: 'stripe.create_refund', args: [], with: {} }]);
  });

  it('a file is named from the folder the agent works in, however it was written', () => {
    writeFileSync(join(dir, 'a.md'), 'x');
    expect(said({ kind: 'write', target: 'a.md', detail: '+y' })).toEqual([{ do: 'files.write', args: ['a.md', '+y'] }]);
    expect(said({ kind: 'write', target: join(dir, 'new.md') })[0]).toMatchObject({ do: 'files.save', args: ['new.md', ''] });
    expect(said({ kind: 'write', target: 'notes/../pay/b.md' })[0]!.args[0]).toBe(join('pay', 'b.md'));
    expect(said({ kind: 'write', target: 'a.md', args: { delete: true } })).toEqual([{ do: 'files.delete', args: ['a.md'] }]);
    expect(said({ kind: 'write', target: 'a.md, b.md' }).map((a) => a.args[0])).toEqual(['a.md', 'b.md']);
    expect(said({ kind: 'files', target: 'file:/home/dana/Documents/Plan.md' })).toEqual([{ do: 'files.read', args: [join('Documents', 'Plan.md')] }]);
    expect(said({ kind: 'files', target: 'save:/etc/hosts', args: { text: 'x' } })[0]!.args).toEqual(['/etc/hosts', 'x']);
  });

  it('a payment: who, how much, and never less than it is', () => {
    const card = (n: string) => `Plan pay_1: pay ${n} USDC to 0xabc (api.example.com) on Base, from this agent's wallet 0xme.\nWhy: Search credits`;
    expect(said({ kind: 'payment', target: 'pay_1', detail: card('12.5') })).toEqual([
      { do: 'pay.send', args: ['api.example.com', '12.50', 'Search credits'] },
      { do: 'pay.send', args: ['0xabc', '12.50', 'Search credits'] },
    ]);
    expect(money(0.0001)).toBe('0.01');
    expect(money(50)).toBe('50.00');
    expect(money(50.000001)).toBe('50.01');
    expect(Number(said({ kind: 'payment', target: 'pay_1', detail: 'something else' })[0]!.args[1])).toBeGreaterThan(1e6);
    expect(said({ kind: 'payment', target: 'x', detail: 'No payment needed: ok', args: { url: 'https://a.example' } })).toEqual([{ do: 'web.read', args: ['https://a.example'] }]);
  });

  it('commands, pushes, pages, mail and jobs for other agents', () => {
    const does = (over: Partial<AskedFor>) => said(over).map((a) => a.do);
    expect(does({ kind: 'shell', target: 'npm test' })).toEqual(['code.run']);
    expect(does({ kind: 'shell', target: 'cd x && git -C . push -f' })).toEqual(['code.run', 'code.push']);
    expect(does({ kind: 'shell', target: 'git status; echo push' })).toEqual(['code.run']);
    expect(does({ kind: 'mcp', server: 'browser', target: 'browser_navigate', args: { url: 'https://a.example' } })).toEqual(['web.read']);
    expect(does({ target: 'send_email', args: { to: 'a@b.c' } })).toEqual(['mail.send']);
    expect(said({ target: 'split_work', args: { tasks: [{ bot: 'Ops', task: 'A' }, { bot: 'Triage', task: 'B' }] } }).map((a) => a.args[0])).toEqual(['Ops', 'Triage']);
    expect(does({ target: 'harness.ask_teammate', server: 'harness', args: { bot: 'Ops', message: 'Hi' } })).toEqual(['helper.ask']);
    expect(does({ target: 'remember', args: {} })).toEqual([]);
  });

  it('the same from the record of a call, and a broken record is nothing', () => {
    const call = (server: string, tool: string, args: unknown) => actsOfCall({ server, tool, argsJson: JSON.stringify(args) }, { roots: [] }).map((a) => a.do);
    expect(call('builtin', 'Bash', { command: 'ls' })).toEqual(['code.run']);
    expect(call('builtin', 'str_replace_editor', { command: 'create', path: 'nowhere/a' })).toEqual(['files.save']);
    expect(call('harness', 'write_file', { path: 'nowhere/a' })).toEqual(['files.save']);
    expect(call('gmail', 'send_email', { to: 'a@b.c' })).toEqual(['gmail.send_email']);
    expect(actsOfCall({ server: 'gmail', tool: 'x', argsJson: '{' }, { roots: [] })).toEqual([]);
  });

  it('every one of them is something the language can judge', () => {
    astac.keepRules(dir, 'rule "Nothing" {\n  on files.write(path)\n  refuse when path == "never"\n}');
    const all = [
      ...said({ kind: 'payment', target: 'p', detail: 'x' }), ...said({ kind: 'write', target: 'a.md' }), ...said({ kind: 'write', target: 'a.md', args: { delete: true } }), ...said({ kind: 'read', target: 'a' }),
      ...said({ kind: 'files', target: 'folder:/a' }), ...said({ kind: 'files', target: 'save:/a' }), ...said({ kind: 'shell', target: 'git push' }), ...said({ kind: 'url', target: 'https://a.example' }),
      ...said({ kind: 'payment', target: 'p', detail: 'No payment needed', args: { url: 'https://a.example', method: 'POST' } }),
      ...['send_email', 'read_my_mail', 'read_my_calendar', 'save_calendar_event', 'ask_teammate', 'handoff_to_bot', 'give_job'].flatMap((target) => said({ target, args: {} })),
      ...said({ target: 'split_work', args: { tasks: [{}] } }), ...said({ kind: 'mcp', server: 'mock-mail', target: 'send_message', args: { to: ['a@b.c'], n: 1, deep: { x: null } } }),
    ];
    for (const a of all) expect([a.do, astac.judgeAll(dir, [a], { who: 'Ops', day: '2026-12-30', time: '09:00' })]).toEqual([a.do, { say: 'fine' }]);
  });
});

describe('a workspace’s rules, on an agent that isn’t a program', () => {
  let store: Store;
  let orchestrator: Orchestrator;
  let stop: () => Promise<void>;
  let botId: Id;
  let threadId: Id;
  let rulesAt: string;

  beforeEach(async () => {
    store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const bus = new EventBus();
    const runtime = createMockRuntime({ speed: 0 });
    await runtime.start();
    orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
    seedIfEmpty(store, bus);
    const bot = store.bots.findByName('Ops')!;
    botId = bot.id;
    store.bots.update(botId, { approvalPolicy: 'ask_on_write' });
    threadId = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' }).id;
    rulesAt = astacDir(dir);
    mkdirSync(rulesAt, { recursive: true });
    stop = async () => {
      await orchestrator.shutdown();
      await runtime.stop();
      store.close();
    };
  });
  afterEach(() => stop());

  const rule = (name: string, on: string, then: string) => `rule "${name}" {\n  on ${on}\n  ${then}\n}`;
  const OUT = rule('Nobody emails outside', 'mail.send(to)', 'refuse when not all_at(to, "northwind.co")');
  const run = async (prompt: string) => {
    const { runId } = await orchestrator.startRun({ threadId, botId, prompt });
    for (let i = 0; i < 400; i++) {
      const rows = store.approvals.listByRun(runId);
      if (rows.some((a) => a.state === 'pending') || store.runs.get(runId)?.endedAt) return { runId, rows };
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('it never stopped');
  };
  const kept = (a: { detailJson: string | null }) => JSON.parse(a.detailJson ?? '{}') as Record<string, unknown>;

  it('stops an email before anybody is asked, says whose rule it was, and counts it', async () => {
    astac.keepRules(rulesAt, OUT);
    const { rows } = await run('send the note');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'denied', decidedBy: 'policy' });
    expect(kept(rows[0]!)).toMatchObject({ workspaceRule: 'Nobody emails outside', reason: expect.stringContaining('Your rule "Nobody emails outside" doesn\'t allow this.') });
    expect(store.approvals.stoppedByRule('2020-01-01')).toEqual({ 'Nobody emails outside': 1 });
    expect(store.approvals.stoppedByRule('2999-01-01')).toEqual({});
  });

  it('stops it on "Never ask" too, and leaves everything else alone', async () => {
    store.bots.update(botId, { approvalPolicy: 'auto' });
    astac.keepRules(rulesAt, OUT);
    expect((await run('send the note')).rows[0]!.state).toBe('denied');
    expect((await run('write the note')).rows[0]!.state).toBe('granted');
  });

  it('a rule that says ask makes a card out of a yes, says why, and offers no "always"', async () => {
    store.bots.update(botId, { approvalPolicy: 'auto' });
    astac.keepRules(rulesAt, rule('Ask me before notes change', 'files.save(path)', 'ask when path.starts_with("notes/")'));
    const { rows } = await run('write the note');
    expect(rows[0]!.state).toBe('pending');
    expect(kept(rows[0]!)).toMatchObject({ canRememberForSession: false, workspaceRule: 'Ask me before notes change', cameAfter: 'Asked because of your rule “Ask me before notes change”' });
    await orchestrator.decideApproval(rows[0]!.id, 'approve_once');
    expect(store.approvals.get(rows[0]!.id)!.state).toBe('granted');
  });

  it('a rule set while a card waits holds that card, and it can still be declined', async () => {
    const { rows } = await run('send the note');
    expect(rows[0]!.state).toBe('pending');
    astac.keepRules(rulesAt, OUT);
    await expect(orchestrator.decideApproval(rows[0]!.id, 'approve_once')).rejects.toThrow('Nobody emails outside');
    expect(store.approvals.get(rows[0]!.id)!.state).toBe('pending');
    await orchestrator.decideApproval(rows[0]!.id, 'deny');
    expect(store.approvals.get(rows[0]!.id)!.state).toBe('denied');
  });

  it('the rule behind "Ask Me Before Commands" is one the language reads, and it holds', async () => {
    store.bots.update(botId, { approvalPolicy: 'auto' });
    astac.keepRules(rulesAt, 'rule "Ask me before any command runs" {\n  on code.run\n  ask always\n}');
    const { rows } = await run('approve the push');
    expect(rows[0]).toMatchObject({ kind: 'shell', state: 'pending' });
  });

  it('rules nobody can read stop what they might have been about', async () => {
    writeFileSync(join(rulesAt, 'rules.astc'), 'rule {');
    store.bots.update(botId, { approvalPolicy: 'auto' });
    const { rows } = await run('write the note');
    expect(rows[0]!.state).toBe('denied');
    expect(kept(rows[0]!).reason).toContain('can’t be read');
  });

  it('a rule tried first shows what these agents did, and which could get round it', async () => {
    store.bots.update(botId, { approvalPolicy: 'auto' });
    const { runId } = await run('write the note');
    await orchestrator.waitFor(runId);
    const deps = { store, orchestrator } as unknown as RpcDeps;
    const code = rule('No notes', 'files.save(path)', 'refuse when path.starts_with("notes/")');
    const r = await astacRulesHandlers['astacRules.look']({ code }, deps);
    expect(r).toMatchObject({ ok: true, runs: 1, refused: 1, such: [{ who: 'Ops', what: 'Save a new file, notes/draft.md' }], rule: { over: ['Triage', 'Research', 'Ops'], unseen: [], stopped: 0 } });
    expect(await astacRulesHandlers['astacRules.look']({ code: OUT }, deps)).toMatchObject({ ok: true, rule: { over: [] } });
  });
});
