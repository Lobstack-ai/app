import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEvent } from '@harness/core';
import { makeKit, type Kit } from './__fixtures__/triggerKit.js';
import { astacDir } from './astacTools.js';
import { repeatsHandlers as h } from './rpcRepeats.js';
import type { RpcDeps } from './rpc.js';

/** From a job done three times to a program that does it, on the real language, store and installer. The model's words are given here. */

let kit: Kit;
let deps: RpcDeps;
let replies: string[];
let asked: string[];

const model = {
  startSession: async () => {
    let on: (e: RuntimeEvent) => void = () => undefined;
    return { sessionId: 's', on: (f: typeof on) => ((on = f), () => undefined), decide() {}, interrupt: async () => {}, close: async () => {}, send: async (q: string) => { asked.push(q); const text = replies.shift(); if (text !== undefined) on({ type: 'message', text }); on({ type: 'idle' }); } };
  },
} as unknown as AgentRuntime;

const props = (o: object): object => ({ type: 'object', properties: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { type: v }])), required: Object.keys(o) });
const TOOLS: Record<string, unknown[]> = {
  'stripe-hosted': [{ tool: 'list_invoices', wireName: 'stripe_list', description: 'Invoices', parameters: props({ status: 'string' }), readOnly: true }],
  'linear-hosted': [{ tool: 'create_issue', wireName: 'linear_create', description: 'New issue', parameters: props({ title: 'string' }), readOnly: false }],
};
const CHASE = (title = 'Chase {id}'): string => `app stripe {
  fn list_invoices(status: Text) -> Data
}
app linear {
  fn create_issue!(title: Text)
}
agent ChaseUp {
  uses stripe, linear
  fn main() {
    for i in stripe.list_invoices("overdue").list("data") {
      let id = i.text("id")
      ask "Open an issue for {id}?" { linear.create_issue!("${title}") }
    }
  }
}
test "nothing late" {
  trial.app("stripe.list_invoices", """{"data":[]}""")
  ChaseUp.run()
}`;

function did(prompt: string, ids: string[], tool = 'create_issue'): string {
  const bot = kit.store.bots.list()[0]!;
  const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
  const m = kit.store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '', parentId: null, triggerDepth: 0 });
  const run = kit.store.runs.create({ messageId: m.id, threadId: thread.id, botId: bot.id, prompt, routineId: null, initiator: 'person' });
  for (const [server, t, args, result, isReadOnly] of [['stripe', 'list_invoices', { status: 'overdue' }, { data: ids.map((id) => ({ id })) }, true], ...ids.map((id) => ['linear', tool, { title: `Chase ${id}` }, { ok: true }, false])] as Array<[string, string, unknown, unknown, boolean]>) {
    const step = kit.store.steps.create({ runId: run.id, kind: 'tool', summary: t });
    const c = kit.store.toolCalls.create({ stepId: step.id, runId: run.id, server, tool: t, args, isReadOnly });
    kit.store.toolCalls.complete(c.id, { ok: true, result });
  }
  kit.store.runs.addUsage(run.id, { tokensIn: 1000, tokensOut: 100, tokensCached: 0, costUsd: 0.04 });
  kit.store.runs.finish(run.id, 'done');
  return run.id;
}

beforeEach(async () => {
  kit = await makeKit();
  replies = [];
  asked = [];
  const kinds = new Map(['stripe-hosted', 'linear-hosted'].map((kind) => [kit.store.connectors.create({ kind, label: kind.split('-')[0]!, transport: 'http', config: {}, enabledTools: null } as never).id, kind]));
  const dir = astacDir(kit.dir);
  deps = { store: kit.store, bus: kit.bus, runtime: model, connectors: { appTools: async (id: string) => TOOLS[kinds.get(id)!] ?? [] }, orchestrator: { astacPrograms: () => dir } } as unknown as RpcDeps;
});
afterEach(() => kit.close());

const offer = (runId: string) => (h['repeats.offer']({ runId }, deps) as { offer: { times: number; steps: string[] } | null }).offer;

describe('an agent offers to make a job a program', () => {
  it('the third time, in words, and never again for that kind of job once it was answered', () => {
    did('Chase the late invoices from March', ['A1']);
    const second = did('Chase the late invoices from April', ['B1', 'B2']);
    expect(offer(second)).toBeNull();
    const third = did('Chase the late invoices from May', ['C1']);
    expect(offer(third)).toMatchObject({ times: 3, steps: ['list invoices in Stripe', 'create issue in Linear'] });
    void h['repeats.no']({ runId: third }, deps);
    expect(offer(third)).toBeNull();
    expect(offer(did('Chase the late invoices from June', ['D1']))).toBeNull();
  });

  it('writes it again when it did something else, installs what the card said, and the agent hands the job over', async () => {
    const runs = [did('Chase the late invoices from March', ['A1']), did('Chase the late invoices from April', ['B1', 'B2']), did('Chase the late invoices from May', ['C1'])];
    const agent = kit.store.bots.list()[0]!.id;
    replies = [CHASE('Late {id}'), `\`\`\`astac\n${CHASE()}\n\`\`\``];
    const made = await h['repeats.try']({ runId: runs[2]! }, deps);
    expect(made).toMatchObject({ ok: true, name: 'ChaseUp', runs: 3, same: 3, different: 0, unknown: 0, usd: 0.04 });
    expect(asked[1]).toContain('It left out:');
    expect(kit.store.bots.findByName('ChaseUp')).toBeFalsy();
    if (!made.ok) return;
    await expect(Promise.resolve(h['repeats.install']({ runId: runs[2]!, program: CHASE('Late {id}'), card: made.card }, deps))).rejects.toThrow('Something changed');
    const { bot } = await h['repeats.install']({ runId: runs[2]!, program: made.program, card: made.card }, deps);
    expect(bot.runtime).toBe('astac:ChaseUp');
    expect(kit.store.memory.list({ scope: 'bot', scopeId: agent }).some((m) => m.text.includes('ChaseUp is a program'))).toBe(true);
    expect(offer(runs[2]!)).toBeNull();
  }, 60_000);

  it('says so when no program does the same, and leaves everything as it was', async () => {
    for (const [m, id] of [['March', 'A1'], ['April', 'B1']]) did(`Chase the late invoices from ${m}`, [id!]);
    const last = did('Chase the late invoices from May', ['C1']);
    replies = [CHASE('Late {id}'), CHASE('Later {id}'), 'I can’t'];
    expect(await h['repeats.try']({ runId: last }, deps)).toMatchObject({ ok: false, problem: expect.stringContaining('keeps doing it') });
    expect(offer(last)).not.toBeNull();
  }, 60_000);

  it('only the owner is asked', () => {
    expect(() => h['repeats.offer']({ runId: 'x' }, { ...deps, caller: { kind: 'person' } } as never)).toThrow('Only the person who owns');
  });
});
