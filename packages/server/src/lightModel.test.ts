import { describe, expect, it } from 'vitest';
import type { AgentRuntime, Bot, RuntimeEvent, StartSessionSpec } from '@harness/core';
import { openStore } from '@harness/store';
import { askLightModel } from './lightModel.js';

/**
 * The app's own side calls -- routing a message, learning taste -- are billed
 * by the vendor like any other request. They used to go uncounted.
 */
function fakeRuntime(): AgentRuntime {
  return {
    async startSession(_spec: StartSessionSpec) {
      const handlers: Array<(e: RuntimeEvent) => void> = [];
      const emit = (e: RuntimeEvent) => handlers.forEach((h) => h(e));
      return {
        on(h: (e: RuntimeEvent) => void) {
          handlers.push(h);
          return () => undefined;
        },
        async send() {
          emit({ type: 'text_delta', text: '{"intent":"chat"}' });
          emit({
            type: 'usage',
            usage: { model: 'claude-haiku-4-5', tokensIn: 400, tokensOut: 12, tokensCached: 0, tokensCacheWrite: 0, costUsd: 0.00046, costBasis: 'estimated', latencyMs: 5 },
          });
          emit({ type: 'idle' });
        },
        async close() {},
      };
    },
  } as unknown as AgentRuntime;
}

describe('a side call to the light model', () => {
  it("is written to the request ledger, charged to the bot it was made for", async () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' }) as Bot;
    const text = await askLightModel(fakeRuntime(), { threadId: 'th_1', bot, prompt: 'p', system: 's' }, 2_000, { store, source: 'router' });
    expect(text).toBe('{"intent":"chat"}');

    const spend = store.spendSummary();
    expect(spend.requests).toBe(1);
    expect(spend.bySource).toEqual([{ source: 'router', usd: 0.00046, requests: 1 }]);
    expect(spend.byBot).toEqual([{ botId: bot.id, botName: 'Ada', usd: 0.00046, runs: 0, requests: 1, sideUsd: 0.00046 }]);
    expect(spend.totalUsd).toBeCloseTo(0.00046, 8);
    store.close();
  });

  it('is not made when the agent runs an outside agent: that is a whole program on the person’s own account', async () => {
    const store = openStore({ file: ':memory:' });
    const bot = { ...(store.bots.create({ name: 'Cody', role: '', systemPrompt: '' }) as Bot), modelPolicy: { primary: 'acp:claude-code', light: 'acp:claude-code' } };
    let started = 0;
    const runtime = { async startSession() { started += 1; throw new Error('must not start'); } } as unknown as AgentRuntime;
    expect(await askLightModel(runtime, { threadId: 'th_1', bot, prompt: 'p', system: 's' }, 2_000)).toBeNull();
    expect(started).toBe(0);
    store.close();
  });
});
