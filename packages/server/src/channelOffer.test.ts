import { describe, expect, it } from 'vitest';
import type { AgentRuntime, Run, RuntimeEvent } from '@harness/core';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { offerAfter } from './channelOffer.js';

/** An engine whose every side call answers `reply`. */
function answering(reply: string): AgentRuntime & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    prompts,
    startSession: async () => {
      let handler: (e: RuntimeEvent) => void = () => undefined;
      return {
        on: (h: (e: RuntimeEvent) => void) => {
          handler = h;
        },
        send: async (prompt: string) => {
          prompts.push(prompt);
          handler({ type: 'message', text: reply } as RuntimeEvent);
          handler({ type: 'idle' } as RuntimeEvent);
        },
        close: async () => undefined,
      };
    },
  } as unknown as AgentRuntime & { prompts: string[] };
}

const YES = '{"offer":true,"line":"I can draft follow-ups to the two late customers. Want me to?"}';

/** #ops, proactive: a person asked who is late paying, Ledger answered. */
function answered(opts: { initiator?: Run['initiator']; status?: Run['status']; proactive?: boolean; answer?: string } = {}) {
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const ledger = store.bots.create({ name: 'Ledger', role: 'keeps the books: invoices and payments', systemPrompt: '' });
  const pipeline = store.bots.create({ name: 'Pipeline', role: 'follows up with customers and leads', systemPrompt: '' });
  const channel = store.channels.create({ kind: 'channel', name: 'ops', memberBotIds: [ledger.id, pipeline.id], leadBotId: ledger.id });
  if (opts.proactive !== false) store.channels.update(channel.id, { proactive: true });
  const thread = store.threads.create({ channelId: channel.id, botId: ledger.id });
  const human = store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: 'Which customers are late on their invoices?' });
  const answer = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: ledger.id, bodyMd: opts.answer ?? 'Kettle & Co and Northside Florist.', parentId: human.id, triggerDepth: 1 });
  const run = { id: 'run_x', messageId: answer.id, status: opts.status ?? 'done', initiator: opts.initiator ?? 'person' } as Run;
  return { store, ledger, pipeline, thread, human, answer, run };
}

describe('offerAfter', () => {
  it('posts the offer as the member, with the two choices, after the answer', async () => {
    const t = answered();
    const runtime = answering(YES);
    const offer = await offerAfter(
      { store: t.store, runtime, bus: new EventBus(), waitFor: async () => t.run },
      { messageId: t.human.id, runId: t.run.id, exclude: [t.ledger.id] },
      500,
    );
    expect(offer).toMatchObject({
      authorKind: 'bot',
      authorId: t.pipeline.id,
      bodyMd: 'I can draft follow-ups to the two late customers. Want me to?',
      ask: { question: 'I can draft follow-ups to the two late customers. Want me to?', choices: ['Yes, go ahead', 'Not now'], offer: true },
    });
    expect(t.store.messages.get(offer!.id)?.ask?.offer).toBe(true);
    expect(runtime.prompts[0]).toContain('You are Pipeline');
    t.store.close();
  });

  it('never for an unattended run, a run that did not finish, or with the switch off', async () => {
    for (const opts of [{ initiator: 'routine' as const }, { initiator: 'event' as const }, { status: 'failed' as const }, { proactive: false }]) {
      const t = answered(opts);
      const runtime = answering(YES);
      const offer = await offerAfter(
        { store: t.store, runtime, bus: new EventBus(), waitFor: async () => t.run },
        { messageId: t.human.id, runId: t.run.id, exclude: [t.ledger.id] },
        500,
      );
      expect(offer).toBeNull();
      expect(runtime.prompts).toHaveLength(0);
      t.store.close();
    }
  });

  it('not when the conversation moved on, or the answer asked something itself', async () => {
    const t = answered();
    t.store.messages.create({ threadId: t.thread.id, authorKind: 'human', authorId: 'user', bodyMd: 'never mind' });
    const runtime = answering(YES);
    expect(
      await offerAfter({ store: t.store, runtime, bus: new EventBus(), waitFor: async () => t.run }, { messageId: t.human.id, runId: t.run.id, exclude: [t.ledger.id] }, 500),
    ).toBeNull();
    t.store.close();

    const u = answered();
    u.store.messages.setAsk(u.answer.id, { question: 'Which one first?', choices: ['Kettle', 'Northside'] });
    expect(
      await offerAfter({ store: u.store, runtime, bus: new EventBus(), waitFor: async () => u.run }, { messageId: u.human.id, runId: u.run.id, exclude: [u.ledger.id] }, 500),
    ).toBeNull();
    expect(runtime.prompts).toHaveLength(0);
    u.store.close();

    /* Asked in prose, not on a card: the person's "Not now" is theirs to give to that question. */
    const v = answered({ answer: 'Kettle & Co and Northside Florist are late.\n\nWant me to chase them today?' });
    expect(
      await offerAfter({ store: v.store, runtime, bus: new EventBus(), waitFor: async () => v.run }, { messageId: v.human.id, runId: v.run.id, exclude: [v.ledger.id] }, 500),
    ).toBeNull();
    expect(runtime.prompts).toHaveLength(0);
    v.store.close();
  });

  it('a no, or a line that is not an offer, posts nothing', async () => {
    for (const reply of ['{"offer":false}', '{"offer":true,"line":"Follow-ups are a good idea."}']) {
      const t = answered();
      const offer = await offerAfter(
        { store: t.store, runtime: answering(reply), bus: new EventBus(), waitFor: async () => t.run },
        { messageId: t.human.id, runId: t.run.id, exclude: [t.ledger.id] },
        500,
      );
      expect(offer).toBeNull();
      expect(t.store.messages.listByThread(t.thread.id)).toHaveLength(2);
      t.store.close();
    }
  });
});
