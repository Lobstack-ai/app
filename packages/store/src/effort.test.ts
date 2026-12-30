import { describe, expect, it } from 'vitest';
import { openStore } from './store.js';
import { REASONING_CAP } from './repos/steps.js';

function runIn(effort: 'quick' | 'deep' | null) {
  const store = openStore({ file: ':memory:' });
  const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
  const ch = store.channels.dmFor(bot.id, bot.name);
  const th = store.threads.create({ channelId: ch.id, botId: bot.id });
  const msg = store.messages.create({ threadId: th.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  const run = store.runs.create({ threadId: th.id, botId: bot.id, messageId: msg.id, prompt: 'p', initiator: 'person', effort });
  return { store, run };
}

describe('the thinking dial in the store', () => {
  it('round-trips the effort a run used', () => {
    const { store, run } = runIn('deep');
    expect(store.runs.get(run.id)!.effort).toBe('deep');
    expect(runIn(null).store.runs.get(runIn(null).run.id)?.effort ?? null).toBeNull();
  });

  it('keeps a reasoning stream whole, and cuts it once at the cap', () => {
    const { store, run } = runIn('deep');
    const step = store.steps.create({ runId: run.id, kind: 'think', summary: 'Thinking' });
    store.steps.appendReasoning(step.id, 'First, ');
    store.steps.appendReasoning(step.id, 'the ledger.');
    expect(store.steps.get(step.id)!.reasoning).toBe('First, the ledger.');

    store.steps.appendReasoning(step.id, 'x'.repeat(REASONING_CAP));
    const cut = store.steps.get(step.id)!.reasoning!;
    expect(cut.startsWith('First, the ledger.x')).toBe(true);
    expect(cut).toMatch(/Reasoning cut here/);
    store.steps.appendReasoning(step.id, 'more');
    expect(store.steps.get(step.id)!.reasoning).toBe(cut);
  });
});
