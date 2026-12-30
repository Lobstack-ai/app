import { describe, expect, it } from 'vitest';
import { openStore } from './store.js';

describe('migration 34: a message keeps how it was routed', () => {
  it('stores, reads back and clears a route; the workspace flag defaults off', () => {
    const store = openStore({ file: ':memory:' });
    expect(store.workspace.get().routeWithModel).toBe(false);
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const th = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
    const m = store.messages.create({ threadId: th.id, authorKind: 'human', authorId: 'user', bodyMd: 'make a deck' });
    expect(m.route ?? null).toBeNull();
    const routed = store.messages.setRoute(m.id, { intent: 'create', kind: 'deck', confidence: 0.92, source: 'rule', reason: 'x', runId: 'run_1' });
    expect(store.messages.get(m.id)!.route).toEqual(routed.route);
    expect(store.messages.listByThread(th.id)[0]!.route).toMatchObject({ intent: 'create', kind: 'deck', runId: 'run_1' });
    expect(store.messages.setRoute(m.id, null).route).toBeNull();
    expect(store.workspace.update({ routeWithModel: true }).routeWithModel).toBe(true);
  });
});
