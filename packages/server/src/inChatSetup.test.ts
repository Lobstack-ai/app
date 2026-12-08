/**
 * In-chat setup (2026-10-27): an app or a skill the agent asks for with one
 * card, finished in the card, and the run carries on by itself.
 *
 *   request_connector   give (in the workspace) / connect (not) / no card
 *                       (not offered yet), once per app per run, a no
 *                       remembered for the conversation, never unattended,
 *                       and nothing secret in what the model reads back
 *   attach_skill        the same rules, and a yes reopens the run with it
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SUGGEST_APPS_AND_SKILLS, type AgentRuntime, type Approval, type RuntimeSession, type StartSessionSpec } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { buildConnectorTools } from './connectorTools.js';
import { offeredCatalog } from './connectors/catalog.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { buildSetupTools, resolveService, SetupRefusal, UNATTENDED_SETUP_REQUEST } from './setupTools.js';
import { buildSkillTools } from './skillTools.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'inchat-'));
  dirs.push(d);
  return d;
};

const SECRET = 'rk_live_do_not_leak_9f3a';

function world(over: { unattended?: boolean } = {}) {
  const store = openStore({ file: ':memory:' });
  const bot = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
  const asked = new Set<string>();
  const gained: string[] = [];
  let runId = 'run_1';
  const real = (name: string): string => runRow(store, { bot, thread }, name);
  const emitted: string[] = [];
  const tools = buildSetupTools({
    store,
    botId: bot.id,
    botName: 'Ledger',
    threadId: thread.id,
    runId: () => real(runId),
    unattended: () => over.unattended === true,
    askedThisRun: () => asked,
    onChanged: (g) => void gained.push(g ?? ''),
    bus: { emit: (e: string) => void emitted.push(e) } as never,
  });
  const tool = tools.find((t) => t.name === 'request_connector')!;
  return {
    store,
    bot,
    thread,
    tool,
    asked,
    gained,
    emitted,
    nextRun: (id: string) => {
      runId = id;
      asked.clear();
    },
  };
}

/** A person's "Not now" on an earlier card in this thread, as the store keeps it. */
function declined(store: Store, w: { bot: { id: string }; thread: { id: string } }, target: string, runId = 'run_0'): Approval {
  const a = store.approvals.create({
    runId: runRow(store, w, runId),
    threadId: w.thread.id,
    botId: w.bot.id,
    requestId: `rq_${target}`,
    kind: 'setup',
    intention: 'x',
    target,
    detail: '',
    detailJson: null,
    initiator: 'person',
  } as never);
  return store.approvals.decide(a.id, 'denied', 'person');
}

/** Approvals belong to a real run; the tools see the run by id. Returns the id the store gave it. */
const runIds = new Map<string, string>();
function runRow(store: Store, w: { bot: { id: string }; thread: { id: string } }, name: string): string {
  const key = `${w.thread.id}:${name}`;
  const known = runIds.get(key);
  if (known) return known;
  const m = store.messages.create({ threadId: w.thread.id, authorKind: 'bot', authorId: w.bot.id, bodyMd: '' } as never);
  const r = store.runs.create({ messageId: m.id, threadId: w.thread.id, botId: w.bot.id, prompt: '', initiator: 'person' } as never);
  runIds.set(key, r.id);
  return r.id;
}

const LINEAR = resolveService('Linear').kind;

describe('request_connector: three outcomes', () => {
  it('is a setup approval, offered with the other one-click fixes', () => {
    const w = world();
    expect(w.tool.kind).toBe('setup');
    expect(w.tool.readOnly).toBe(false);
  });

  it('in the workspace, not this agent’s: "Give Ledger access to Stripe", and a yes ticks it', async () => {
    const w = world();
    const vault = memoryVault();
    await vault.put('v:stripe', { apiKey: SECRET });
    const stripe = w.store.connectors.create({ kind: 'stripe', label: 'Stripe', transport: 'stdio', config: { account: SECRET }, credentialRef: 'v:stripe' });
    const args = { service: 'stripe', reason: 'To check this week’s payouts.' };
    expect(w.tool.targetFor!(args)).toBe(`request_connector:grant:${resolveService('Stripe').kind}`);
    expect(w.tool.intentionFor!(args)).toBe('Give Ledger access to Stripe');
    const card = await w.tool.detailFor!(args);
    expect(card).toMatch(/^To check this week’s payouts\.\n\nStripe is already connected in this workspace\. Approve to give it to Ledger/);

    const out = await w.tool.handler(args);
    expect(out).toMatchObject({ ok: true, app: 'Stripe' });
    expect(w.store.bots.get(w.bot.id)?.connectorIds).toEqual([stripe.id]);
    expect(w.gained).toEqual(['Stripe']);
    expect(w.emitted).toContain('bot.updated');
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(JSON.stringify(out)).not.toContain('v:stripe');
  });

  it('not connected: the card connects it; a yes after connecting gives the new one, and says nothing secret', async () => {
    const w = world();
    const args = { service: 'Linear', reason: 'To file the bugs from this thread.' };
    expect(w.tool.targetFor!(args)).toBe(`request_connector:connect:${LINEAR}`);
    expect(w.tool.intentionFor!(args)).toBe('Connect Linear');
    expect(await w.tool.detailFor!(args)).toMatch(/Connect Linear here\. Ledger never sees the sign-in or any key/);

    /* A yes with nothing connected changes nothing, and says so. */
    const early = (await w.tool.handler(args)) as { ok: boolean; text: string };
    expect(early.ok).toBe(false);
    expect(early.text).toMatch(/Linear was not connected, so nothing changed/);
    expect(w.gained).toEqual([]);

    /* What the window does: connector.add with the person's key, straight to the vault. */
    const vault = memoryVault();
    await vault.put('v:linear', { apiKey: SECRET });
    const linear = w.store.connectors.create({ kind: LINEAR, label: 'Linear', transport: 'http', config: {}, credentialRef: 'v:linear' });
    const out = await w.tool.handler(args);
    expect(out).toMatchObject({ ok: true, app: 'Linear' });
    expect(w.store.bots.get(w.bot.id)?.connectorIds).toEqual([linear.id]);
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(Object.keys(out as object).sort()).toEqual(['app', 'ok', 'text']);
  });

  it('not offered yet: no card, the plain reason, so the agent can suggest the way that works', () => {
    const w = world();
    const pending = offeredCatalog().find((e) => e.kind === 'gmail')!;
    expect(pending.status).toBe('requested');
    expect(() => w.tool.detailFor!({ service: 'Gmail', reason: 'x' })).toThrow(SetupRefusal);
    expect(() => w.tool.detailFor!({ service: 'Gmail', reason: 'x' })).toThrow(/Gmail cannot be connected yet: .+No card was shown/);
    expect(w.asked.size).toBe(0);
  });

  it('already yours, unknown, or ambiguous: no card, a sentence', () => {
    const w = world();
    const s = w.store.connectors.create({ kind: 'stripe', label: 'Stripe', transport: 'stdio', config: {}, credentialRef: null });
    w.store.bots.update(w.bot.id, { connectorIds: [s.id] });
    expect(() => w.tool.detailFor!({ service: 'Stripe', reason: 'x' })).toThrow(/You already have Stripe\. Use its tools/);
    expect(() => w.tool.detailFor!({ service: 'Frobnicator 3000', reason: 'x' })).toThrow(/Nothing in the app library is called "Frobnicator 3000"/);
    expect(() => w.tool.detailFor!({ service: '', reason: 'x' })).toThrow(/Say which app/);
    expect(resolveService('google calendar').kind).toBe('google-calendar');
  });
});

describe('request_connector: once, a no is remembered, never unattended', () => {
  it('one card per app per run', async () => {
    const w = world();
    await w.tool.detailFor!({ service: 'Linear', reason: 'x' });
    expect(() => w.tool.detailFor!({ service: 'linear', reason: 'again' })).toThrow(/already asked the person for this in this run/);
    w.nextRun('run_2');
    await expect(Promise.resolve(w.tool.detailFor!({ service: 'Linear', reason: 'x' }))).resolves.toMatch(/Connect Linear/);
  });

  it('a no in this conversation is not asked again, in any later run', () => {
    const w = world();
    declined(w.store, w, `request_connector:connect:${LINEAR}`);
    w.nextRun('run_9');
    expect(() => w.tool.detailFor!({ service: 'Linear', reason: 'x' })).toThrow(/said no to Linear earlier in this conversation/);
    /* Even once it is in the workspace (added the old way), so the card would have been the other kind. */
    w.store.connectors.create({ kind: 'linear', label: 'Linear', transport: 'stdio', config: {}, credentialRef: null });
    expect(w.tool.targetFor!({ service: 'Linear' })).toBe(`request_connector:grant:${LINEAR}`);
    expect(() => w.tool.detailFor!({ service: 'Linear', reason: 'x' })).toThrow(/said no to Linear/);
    /* A refusal by policy is nobody's no. */
    const policy = w.store.approvals.create({ runId: runRow(w.store, w, 'run_0'), threadId: w.thread.id, botId: w.bot.id, requestId: 'rq_p', kind: 'setup', intention: 'x', target: 'request_connector:connect:notion', detail: '', detailJson: null, initiator: 'person' } as never);
    w.store.approvals.decide(policy.id, 'denied', 'policy');
    expect(() => w.tool.detailFor!({ service: 'Notion', reason: 'x' })).not.toThrow();
  });

  it('after a no to one suggestion, no other in the same run', () => {
    const w = world();
    declined(w.store, w, 'attach_skill:weekly-status-report', 'run_1');
    expect(() => w.tool.detailFor!({ service: 'Notion', reason: 'x' })).toThrow(/already said no to a suggestion in this run/);
  });

  it('a run nobody is watching cannot ask', () => {
    const w = world({ unattended: true });
    expect(() => w.tool.detailFor!({ service: 'Linear', reason: 'x' })).toThrow(UNATTENDED_SETUP_REQUEST);
  });
});

describe('list_connectors points to the card, not to steps', () => {
  it('with somebody watching: request_connector; nobody watching: the steps, to report', async () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    store.connectors.create({ kind: 'stripe', label: 'Stripe', transport: 'stdio', config: {}, credentialRef: null });
    let attended = true;
    const [tool] = buildConnectorTools({ store, bot, canRequest: () => attended });
    expect(tool!.description).toMatch(/call request_connector/);
    const a = (await tool!.handler({ search: 'linear' })) as { notGivenToYou: Array<{ howToGetIt: string }>; search: Array<{ howToGetIt?: string }> };
    expect(a.notGivenToYou[0]!.howToGetIt).toBe('Call request_connector with service "Stripe": one card, and your run carries on.');
    expect(a.search[0]!.howToGetIt).toMatch(/^Call request_connector with service "Linear"/);
    attended = false;
    const b = (await tool!.handler({ search: 'linear' })) as { search: Array<{ howToGetIt?: string }> };
    expect(b.search[0]!.howToGetIt).toMatch(/^The person opens Connectors, chooses Linear/);
  });
});

describe('skills: found by the job, added through the card', () => {
  function skills(over: { unattended?: boolean } = {}) {
    const store = openStore({ file: ':memory:' });
    const bus = new EventBus();
    const bot = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
    const asked = new Set<string>();
    const gained: string[] = [];
    const list = buildSkillTools({
      store,
      bus,
      botId: bot.id,
      threadId: thread.id,
      setup: { runId: () => runRow(store, { bot, thread }, 'run_1'), unattended: () => over.unattended === true, asked: () => asked, onChanged: (g) => void gained.push(g ?? '') },
    });
    const by = new Map(list.map((t) => [t.name, t]));
    return { store, bot, thread, by, gained, asked };
  }

  it('list_skills with search finds a library skill by what it is for', async () => {
    const s = skills();
    const out = (await s.by.get('list_skills')!.handler({ search: 'payout reconciliation' })) as { inLibrary: Array<{ name: string }> };
    expect(out.inLibrary.map((e) => e.name)).toContain('payout-reconciliation');
    const none = (await s.by.get('list_skills')!.handler({ search: 'zzzz-nothing' })) as { note?: string };
    expect(none.note).toMatch(/No skill fits/);
  });

  it('attach_skill: the card, once per run; a yes installs, binds and reopens the run with it', async () => {
    const s = skills();
    const tool = s.by.get('attach_skill')!;
    const card = await tool.detailFor!({ skill: 'payout-reconciliation' });
    expect(card).toMatch(/\(from the library\)\n/);
    expect(() => tool.detailFor!({ skill: 'payout-reconciliation' })).toThrow(/already asked/);
    const out = (await tool.handler({ skill: 'payout-reconciliation' })) as { ok: boolean; text: string };
    expect(out.ok).toBe(true);
    expect(out.text).toMatch(/in your instructions from the next turn of this run/);
    const added = s.store.skills.bySlug('payout-reconciliation')!;
    expect(s.store.bots.get(s.bot.id)?.skillIds).toContain(added.id);
    expect(s.gained).toEqual([`the skill ${added.title}`]);
  });

  it('attach_skill: a no is remembered for the conversation; unattended cannot ask', () => {
    const s = skills();
    declined(s.store, s, 'attach_skill:payout-reconciliation', 'run_0');
    expect(() => s.by.get('attach_skill')!.detailFor!({ skill: 'payout-reconciliation' })).toThrow(/said no to the skill "payout-reconciliation"/);
    const u = skills({ unattended: true });
    expect(() => u.by.get('attach_skill')!.detailFor!({ skill: 'payout-reconciliation' })).toThrow(UNATTENDED_SETUP_REQUEST);
  });
});

describe('the prompt', () => {
  it('says the suggestion rules Brandon chose', () => {
    expect(SUGGEST_APPS_AND_SKILLS).toMatch(/when the job\nneeds it, or when it would clearly save steps/);
    expect(SUGGEST_APPS_AND_SKILLS).toMatch(/At most ONE suggestion per run/);
    expect(SUGGEST_APPS_AND_SKILLS).toMatch(/After a no, never suggest it again in this conversation/);
    expect(SUGGEST_APPS_AND_SKILLS).toMatch(/one short line/);
    expect(SUGGEST_APPS_AND_SKILLS).toMatch(/No menus, no\n {2}"Option A \/ Option B"/);
  });
});

/* ------------------------------------------------------------------ */
/* End to end: the run carries on by itself                             */
/* ------------------------------------------------------------------ */

async function harness() {
  const dir = tmp();
  const store = openStore({ file: ':memory:', workspaceName: 'Northwind' });
  const vault = memoryVault();
  const mock = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await mock.start();
  const sent: string[] = [];
  const prompts: string[] = [];
  const spy = (s: RuntimeSession): RuntimeSession => {
    const send = s.send.bind(s);
    s.send = (prompt, ...rest) => {
      sent.push(prompt);
      return send(prompt, ...rest);
    };
    return s;
  };
  const runtime: AgentRuntime = Object.assign(Object.create(mock) as AgentRuntime, {
    startSession: async (spec: StartSessionSpec) => (prompts.push(spec.systemPrompt), spy(await mock.startSession({ ...spec, mcpServers: [] }))),
    resumeSession: async (id: string, spec: StartSessionSpec) => (prompts.push(spec.systemPrompt), spy(await mock.resumeSession(id, { ...spec, mcpServers: [] }))),
  });
  const bus = new EventBus();
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir, vault });
  const bot = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '', approvalPolicy: 'auto' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
  const deps = { store, bus, orchestrator, vault } as unknown as RpcDeps;
  const card = async (): Promise<Approval | undefined> => {
    for (let i = 0; i < 100; i += 1) {
      const c = store.approvals.listPending()[0];
      if (c) return c;
      await new Promise((r) => setTimeout(r, 20));
    }
    return undefined;
  };
  const stop = async (): Promise<void> => {
    await orchestrator.shutdown();
    await mock.stop();
  };
  return { store, vault, orchestrator, bot, thread, deps, card, sent, prompts, stop };
}

describe('a yes on the card carries the run on', () => {
  it('connect: the card, the person connects it, approves, the session reopens with it, and the run finishes by itself', async () => {
    const h = await harness();
    const started = await h.orchestrator.startRun({
      threadId: h.thread.id,
      botId: h.bot.id,
      prompt: 'file these bugs: use:request_connector {"service":"Linear","reason":"To file the bugs from this thread."}',
    });
    const c = await h.card();
    expect(c).toMatchObject({ kind: 'setup', intention: 'Connect Linear', target: `request_connector:connect:${LINEAR}` });
    expect(h.prompts[0]).toMatch(/## Recommending an app or a skill/);
    expect(h.prompts[0]).toMatch(/Apps and skills: an app you do not have/);

    /* The window: connector.add with the key (to the vault), then the yes. */
    await h.vault.put('v:lin', { apiKey: SECRET });
    const linear = h.store.connectors.create({ kind: LINEAR, label: 'Linear', transport: 'http', config: {}, credentialRef: 'v:lin' });
    await dispatch('approval.decide', { approvalId: c!.id, decision: 'approve_once' }, h.deps);
    await h.orchestrator.waitFor(started.runId);

    expect(h.store.bots.get(h.bot.id)?.connectorIds).toEqual([linear.id]);
    expect(h.sent.at(-1)).toMatch(/^\[Lobstack\] The person said yes\. This run now has Linear/);
    expect(h.store.runs.get(started.runId)?.status).toBe('done');
    /* Nothing secret anywhere the model reads: tool results, steps, the reply. */
    const results = h.store.toolCalls.listByRun(started.runId).map((t) => `${t.argsJson} ${t.resultJson ?? ''}`).join('\n');
    expect(results).toMatch(/Linear is connected and given to you/);
    expect(results + h.sent.join('\n')).not.toContain(SECRET);
    await h.stop();
  });

  it('a "Not now" is remembered: the next run in the conversation gets the reason, not a second card', async () => {
    const h = await harness();
    const ask = 'file these bugs: use:request_connector {"service":"Linear","reason":"To file the bugs."}';
    const first = await h.orchestrator.startRun({ threadId: h.thread.id, botId: h.bot.id, prompt: ask });
    const c = await h.card();
    await dispatch('approval.decide', { approvalId: c!.id, decision: 'deny' }, h.deps);
    await h.orchestrator.waitFor(first.runId);

    const second = await h.orchestrator.startRun({ threadId: h.thread.id, botId: h.bot.id, prompt: ask });
    await h.orchestrator.waitFor(second.runId);
    expect(h.store.approvals.listPending()).toHaveLength(0);
    const result = h.store.toolCalls.listByRun(second.runId).find((t) => t.tool.endsWith('request_connector'));
    expect(`${result?.resultJson ?? ''} ${h.sent.join('\n')}`).toMatch(/said no to Linear earlier in this conversation/);
    await h.stop();
  });

  it('a run nobody is watching has no card to show', async () => {
    const h = await harness();
    const run = await h.orchestrator.startRun({
      threadId: h.thread.id,
      botId: h.bot.id,
      prompt: 'file these bugs: use:request_connector {"service":"Linear","reason":"x"}',
      unattended: true,
    } as never);
    await h.orchestrator.waitFor(run.runId);
    expect(h.store.approvals.listPending()).toHaveLength(0);
    expect(h.prompts[0]).not.toMatch(/Recommending an app/);
    expect(h.store.bots.get(h.bot.id)?.connectorIds).toEqual([]);
    await h.stop();
  });

  it('skill: a yes adds it and the reopened session has it in its instructions', async () => {
    const h = await harness();
    const started = await h.orchestrator.startRun({
      threadId: h.thread.id,
      botId: h.bot.id,
      prompt: 'reconcile the payouts: use:attach_skill {"skill":"payout-reconciliation"}',
    });
    const c = await h.card();
    expect(c).toMatchObject({ kind: 'setup', target: 'attach_skill:payout-reconciliation' });
    await dispatch('approval.decide', { approvalId: c!.id, decision: 'approve_once' }, h.deps);
    await h.orchestrator.waitFor(started.runId);
    const title = h.store.skills.bySlug('payout-reconciliation')!.title;
    expect(h.prompts.at(-1)).toContain(`### ${title}`);
    expect(h.sent.at(-1)).toMatch(new RegExp(`This run now has the skill ${title}`));
    expect(h.store.runs.get(started.runId)?.status).toBe('done');
    await h.stop();
  });
});
