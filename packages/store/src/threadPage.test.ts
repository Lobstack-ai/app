import { describe, expect, it } from 'vitest';
import { openStore } from './store.js';
import type { Store } from './types.js';

/* A conversation, a piece at a time (#213). */

function long(n: number): { store: Store; threadId: string; botId: string; ids: string[] } {
  const store = openStore({ file: ':memory:' });
  const bot = store.bots.create({ name: 'Kestrel', role: '', systemPrompt: '' });
  const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 'Long' });
  /* Written as fast as it goes: many share a millisecond, which is what the second half of the order is for. */
  const ids = Array.from({ length: n }, (_, i) => store.messages.create({ threadId: thread.id, authorKind: i % 2 ? 'bot' : 'human', authorId: i % 2 ? bot.id : 'user', bodyMd: `m${i}` }).id);
  return { store, threadId: thread.id, botId: bot.id, ids };
}

describe('a page of a conversation', () => {
  it('gives the newest part, and says how much comes before it', () => {
    const { store, threadId, ids } = long(25);
    const page = store.threadPage(threadId, { limit: 10 });
    expect(page.messages.map((m) => m.id)).toEqual(ids.slice(15));
    expect(page.earlier).toBe(15);
  });

  it('walks back to the first message without missing or repeating one', () => {
    const { store, threadId, ids } = long(47);
    let page = store.threadPage(threadId, { limit: 10 });
    const read = page.messages.map((m) => m.id);
    while (page.earlier > 0) {
      page = store.threadPage(threadId, { limit: 10, before: read[0]! });
      read.unshift(...page.messages.map((m) => m.id));
    }
    expect(read).toEqual(ids);
  });

  it('goes back as far as the message that was asked for', () => {
    const { store, threadId, ids } = long(40);
    const page = store.threadPage(threadId, { limit: 10, reach: ids[7]! });
    expect(page.messages[0]!.id).toBe(ids[7]);
    expect(page.earlier).toBe(7);
  });

  it('brings only the work that belongs to those messages', () => {
    const { store, threadId, botId, ids } = long(30);
    const run = (i: number): string => {
      const r = store.runs.create({ messageId: ids[i]!, threadId, botId, prompt: '', initiator: 'person' });
      store.runs.finish(r.id, 'done');
      return r.id;
    };
    const old = run(1);
    const recent = run(29);
    expect(store.threadPage(threadId, { limit: 10 }).runs.map((r) => r.id)).toEqual([recent]);
    expect(store.threadPage(threadId, { limit: 10, before: ids[10]! }).runs.map((r) => r.id)).toEqual([old]);
  });

  it('reaches back to work that is still going, so its question can be answered', () => {
    const { store, threadId, botId, ids } = long(60);
    store.runs.create({ messageId: ids[5]!, threadId, botId, prompt: '', initiator: 'person' });
    const page = store.threadPage(threadId, { limit: 10 });
    expect(page.messages[0]!.id).toBe(ids[5]);
    expect(page.runs).toHaveLength(1);
  });

  it('is empty for a message from another conversation, never the wrong part', () => {
    const { store, threadId } = long(5);
    expect(store.threadPage(threadId, { limit: 10, before: 'nope' })).toMatchObject({ messages: [], runs: [], earlier: 0 });
  });
});
