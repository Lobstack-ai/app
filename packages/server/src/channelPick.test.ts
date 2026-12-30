import { describe, expect, it } from 'vitest';
import type { AgentRuntime, RuntimeEvent } from '@harness/core';
import { openStore } from '@harness/store';
import { pickAnswerer } from './channelPick.js';

/** An engine whose every side call answers `reply` (or never, for null). */
function answering(reply: string | null): AgentRuntime & { prompts: string[] } {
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
          if (reply === null) return;
          handler({ type: 'message', text: reply } as RuntimeEvent);
          handler({ type: 'idle' } as RuntimeEvent);
        },
        close: async () => undefined,
      };
    },
  } as unknown as AgentRuntime & { prompts: string[] };
}

function team() {
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const ledger = store.bots.create({ name: 'Ledger', role: 'keeps the books', systemPrompt: '' });
  const pipeline = store.bots.create({ name: 'Pipeline', role: 'finds leads', systemPrompt: '' });
  const channel = store.channels.create({ kind: 'channel', name: 'sales', memberBotIds: [ledger.id, pipeline.id], leadBotId: pipeline.id });
  const thread = store.threads.create({ channelId: channel.id, botId: ledger.id });
  return { store, ledger, pipeline, channel, thread };
}

describe('pickAnswerer: the light model when the rules are not sure', () => {
  it('asks the lead’s model with the roster and takes its answer', async () => {
    const t = team();
    const runtime = answering('{"agent":"Ledger","why":"Budget question"}');
    const picked = await pickAnswerer({ store: t.store, runtime }, { thread: t.thread, channel: t.channel, text: 'What should we do about the offsite next month?' }, 500);
    expect(picked).toEqual({ botId: t.ledger.id, source: 'model', why: 'Budget question' });
    expect(runtime.prompts[0]).toContain('- Pipeline — finds leads — apps: none');
    t.store.close();
  });

  it('keeps several together for the team run, starting with the first', async () => {
    const t = team();
    const runtime = answering('{"agents":["Pipeline","Ledger"],"together":true,"why":"Leads, then billing"}');
    const picked = await pickAnswerer({ store: t.store, runtime }, { thread: t.thread, channel: t.channel, text: 'Plan the offsite with everybody' }, 500);
    expect(picked).toMatchObject({ botId: t.pipeline.id, source: 'model', together: true, agents: [t.pipeline.id, t.ledger.id] });
    t.store.close();
  });

  it('gives it to the lead when the model is slow or says nothing useful', async () => {
    const t = team();
    const slow = await pickAnswerer({ store: t.store, runtime: answering(null) }, { thread: t.thread, channel: t.channel, text: 'What should we do about the offsite next month?' }, 20);
    expect(slow).toEqual({ botId: t.pipeline.id, source: 'lead', why: 'Leads this channel' });
    const stranger = await pickAnswerer({ store: t.store, runtime: answering('{"agent":"Somebody"}') }, { thread: t.thread, channel: t.channel, text: 'What should we do about the offsite next month?' }, 500);
    expect(stranger?.source).toBe('lead');
    t.store.close();
  });

  it('does not pick in a DM or a channel of one', async () => {
    const t = team();
    const solo = t.store.channels.create({ kind: 'channel', name: 'solo', memberBotIds: [t.ledger.id] });
    const runtime = answering('{"agent":"Ledger"}');
    expect(await pickAnswerer({ store: t.store, runtime }, { thread: t.thread, channel: solo, text: 'hello there' }, 500)).toBeNull();
    const dm = t.store.channels.dmFor(t.ledger.id, t.ledger.name);
    expect(await pickAnswerer({ store: t.store, runtime }, { thread: t.thread, channel: dm, text: 'hello there' }, 500)).toBeNull();
    expect(runtime.prompts).toHaveLength(0);
    t.store.close();
  });
});
