import { afterEach, describe, expect, it } from 'vitest';
import { applyApprovalPolicy, type Approval, type Id, type PermissionAsk } from '@harness/core';
import { makeKit, settle, startFakeInbox, type FakeInbox, type Kit } from '../__fixtures__/triggerKit.js';
import { InboxClient } from './inbox.js';
import { buildTriggerTools } from './tools.js';

/**
 * A bot setting up a trigger. The rules, each held here:
 *
 *   - creating, changing or removing one ALWAYS asks, even on "Never ask",
 *     and "Always allow" is neither offered nor honoured;
 *   - a run with nobody watching cannot do it at all;
 *   - the card says, in plain words, the source, filter, bot, where it posts,
 *     the limits and the prompt;
 *   - a trigger a bot makes starts OFF unless "Approve and turn it on";
 *   - a webhook's address goes to the window, never back to the model.
 */

let kit: Kit;
let site: FakeInbox | null = null;
afterEach(async () => {
  await kit?.close();
  await site?.close();
  site = null;
});

const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
  requestId: 'rq',
  kind: 'trigger',
  intention: 'Set up a trigger: X',
  target: 'trigger:new:webhook:X',
  detail: '',
  readOnly: false,
  canRememberForSession: false,
  server: 'harness',
  args: null,
  ...over,
});

describe('the approval policy for triggers', () => {
  it('asks on every policy, including "Never ask"', () => {
    for (const policy of ['auto', 'ask_on_write', 'ask_always'] as const) {
      expect(applyApprovalPolicy(policy, ask(), new Set(), { unattended: false }).action).toBe('ask');
    }
  });

  it('asks even when the call claims to be read-only, and ignores an "always allow"', () => {
    expect(applyApprovalPolicy('auto', ask({ readOnly: true }), new Set(), { unattended: false }).action).toBe('ask');
    const remembered = new Set(['trigger|trigger:new:webhook:X', 'trigger:new:webhook:X']);
    expect(applyApprovalPolicy('ask_on_write', ask(), remembered, { unattended: false }).action).toBe('ask');
  });

  it('refuses in a run with nobody watching, whatever the bot is set to', () => {
    for (const policy of ['auto', 'ask_on_write', 'ask_always'] as const) {
      const out = applyApprovalPolicy(policy, ask(), new Set(), { unattended: true });
      expect(out.action).toBe('auto_deny');
    }
  });
});

/* ------------------------------------------------------------------ */

async function runPrompt(botName: string, prompt: string, unattended = false): Promise<Id> {
  const bot = kit.store.bots.findByName(botName)!;
  const channel = kit.store.channels.dmFor(bot.id, bot.name);
  const thread = kit.store.threads.create({ channelId: channel.id, botId: bot.id, title: 't' });
  kit.store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'me', bodyMd: prompt, triggerDepth: 0 });
  const { runId } = await kit.orchestrator.startRun({
    threadId: thread.id,
    botId: bot.id,
    prompt,
    unattended,
    initiator: unattended ? 'routine' : 'person',
  });
  return runId;
}

async function pendingApproval(): Promise<Approval> {
  for (let i = 0; i < 100; i += 1) {
    const [a] = kit.store.approvals.listPending();
    if (a) return a;
    await settle(10);
  }
  throw new Error('no approval was asked for');
}

const CREATE = (name: string, extra: Record<string, unknown> = {}) =>
  `use:create_trigger ${JSON.stringify({
    name,
    source: 'app',
    config: { event: 'spend_over', dollars: 5 },
    prompt: 'Spend passed {{limit}} today. Say which runs cost most.',
    filter: { match: 'all', conditions: [{ field: 'spent', op: 'gt', value: '6' }] },
    max_per_day: 20,
    ...extra,
  })}`;

describe('create_trigger, through a run', () => {
  it('asks a bot on "Never ask" too, with a card that says what it is in plain words', async () => {
    kit = await makeKit();
    const ops = kit.store.bots.findByName('Ops')!;
    kit.store.bots.update(ops.id, { approvalPolicy: 'auto' });
    await runPrompt('Ops', CREATE('Auth failures'));
    const approval = await pendingApproval();
    expect(approval.kind).toBe('trigger');
    expect(approval.intention).toBe('Set up a trigger: Auth failures');
    for (const words of [
      'When: Spend today passes $5.00',
      'Filter: Only when spent is more than “6”',
      'Agent: Ops',
      'Posts to: Ops’s direct messages',
      'Limits: At most 6 a minute and 20 a day',
      'no commands, no clicks on websites, no payments',
      'What the agent will be told:',
      'Spend passed {{limit}} today',
    ]) {
      expect(approval.detail).toContain(words);
    }
    expect(JSON.parse(approval.detailJson!).canRememberForSession).toBe(false);
    expect(kit.store.triggers.list()).toEqual([]);
  });

  it('approved without "turn it on", the trigger exists and is off, marked as made by a bot', async () => {
    kit = await makeKit();
    await runPrompt('Ops', CREATE('Off by default'));
    const approval = await pendingApproval();
    await kit.orchestrator.decideApproval(approval.id, 'approve_once');
    await settle(50);
    const [t] = kit.store.triggers.list();
    expect(t!.name).toBe('Off by default');
    expect(t!.enabled).toBe(false);
    expect(t!.createdBy).toBe('bot');
    expect(t!.maxPerDay).toBe(20);
  });

  it('"Approve and turn it on" makes it on', async () => {
    kit = await makeKit();
    await runPrompt('Ops', CREATE('On please'));
    const approval = await pendingApproval();
    await kit.orchestrator.decideApproval(approval.id, 'approve_once', undefined, undefined, undefined, 'turn_on');
    await settle(50);
    expect(kit.store.approvals.require(approval.id).choice).toBe('turn_on');
    expect(kit.store.triggers.list()[0]!.enabled).toBe(true);
  });

  it('denied, nothing is made', async () => {
    kit = await makeKit();
    await runPrompt('Ops', CREATE('No thanks'));
    const approval = await pendingApproval();
    await kit.orchestrator.decideApproval(approval.id, 'deny', 'not now');
    await settle(50);
    expect(kit.store.triggers.list()).toEqual([]);
  });

  it('a run with nobody watching cannot make one, and no card is shown', async () => {
    kit = await makeKit();
    const ops = kit.store.bots.findByName('Ops')!;
    kit.store.bots.update(ops.id, { approvalPolicy: 'auto' });
    const runId = await runPrompt('Ops', CREATE('Sneaky'), true);
    await settle(80);
    expect(kit.store.approvals.listPending()).toEqual([]);
    const decided = kit.store.approvals.listByRun(runId).filter((a) => a.kind === 'trigger');
    expect(decided.map((a) => [a.state, a.decidedBy])).toEqual([['denied', 'policy']]);
    expect(kit.store.triggers.list()).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */

describe('the tools, called directly', () => {
  function tools(unattended = false, runId: Id = 'run_none') {
    const ops = kit.store.bots.findByName('Ops')!;
    return Object.fromEntries(
      buildTriggerTools({
        store: kit.store,
        bus: kit.bus,
        botId: ops.id,
        runId: () => runId,
        unattended: () => unattended,
        host: { service: kit.service },
      }).map((t) => [t.name, t] as const),
    );
  }

  it('the handler refuses too when nobody is watching, in case an engine did not ask', async () => {
    kit = await makeKit();
    const out = (await tools(true).create_trigger!.handler({ name: 'x', source: 'app', config: { event: 'run_failed' }, prompt: 'p' })) as { ok: boolean; error?: string };
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/person is here/);
    expect(kit.store.triggers.list()).toEqual([]);
  });

  it('a webhook’s address goes to the window, never into what the model gets back', async () => {
    site = await startFakeInbox();
    const s = site;
    kit = await makeKit({ inbox: () => new InboxClient({ origin: s.origin, apiKey: s.apiKey }) });
    const result = await tools().create_trigger!.handler({
      name: 'Orders',
      source: 'webhook',
      config: { signature: 'none' },
      prompt: 'An order: {{body}}',
    });
    const issued = kit.events.filter((e) => e.event === 'trigger.issued').map((e) => e.data as { url: string; triggerId: string });
    expect(issued).toHaveLength(1);
    expect(issued[0]!.url).toContain('/api/hooks/');
    const text = JSON.stringify(result);
    expect(text).not.toContain(issued[0]!.url);
    expect(text).not.toContain('/api/hooks/');
    expect(text).toContain('shown to the person in the app');
    // And never into a thread either: no message carries it.
    const messages = kit.events.filter((e) => e.event === 'message.created').map((e) => JSON.stringify(e.data));
    expect(messages.some((m) => m.includes('/api/hooks/'))).toBe(false);
  });

  it('list_triggers is read-only and carries no secret, address or vault key', async () => {
    kit = await makeKit();
    await tools().create_trigger!.handler({ name: 'A', source: 'app', config: { event: 'spend_over', dollars: 5 }, prompt: 'p' });
    const list = tools().list_triggers!;
    expect(list.readOnly).toBe(true);
    const out = JSON.stringify(await list.handler({}));
    expect(out).toContain('"name":"A"');
    expect(out).not.toContain('secretRef');
    expect(out).not.toContain('trigger:tev');
  });

  it('update_trigger and delete_trigger are trigger-kind asks, and describe the change', async () => {
    kit = await makeKit();
    await tools().create_trigger!.handler({ name: 'B', source: 'app', config: { event: 'run_failed' }, prompt: 'p' });
    const [t] = kit.store.triggers.list();
    const all = tools();
    expect(all.update_trigger!.kind).toBe('trigger');
    expect(all.delete_trigger!.kind).toBe('trigger');
    expect(all.update_trigger!.intentionFor!({ trigger_id: t!.id, on: true })).toBe('Turn on the trigger B');
    expect(await all.update_trigger!.detailFor!({ trigger_id: t!.id, on: true })).toContain('After this it will be ON.');
    await all.update_trigger!.handler({ trigger_id: t!.id, on: true, max_per_minute: 99 });
    const after = kit.store.triggers.require(t!.id);
    expect(after.enabled).toBe(true);
    expect(after.maxPerMinute).toBe(6); // capped, not raised
    await all.delete_trigger!.handler({ trigger_id: t!.id });
    expect(kit.store.triggers.list()).toEqual([]);
  });

  it('bad settings come back as a sentence, and nothing is saved', async () => {
    kit = await makeKit();
    const out = (await tools().create_trigger!.handler({ name: 'C', source: 'folder', config: { path: 'relative/path' }, prompt: 'p' })) as { ok: boolean; error: string };
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/full path/);
    const out2 = (await tools().create_trigger!.handler({ name: 'D', source: 'github', config: {}, prompt: 'p' })) as { ok: boolean; error: string };
    expect(out2.ok).toBe(false);
    expect(kit.store.triggers.list()).toEqual([]);
  });
});
