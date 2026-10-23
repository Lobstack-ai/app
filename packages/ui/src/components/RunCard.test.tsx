import { describe, expect, it } from 'vitest';
import { FREE_CREDIT_USED, outOfCreditMessage, type Run } from '@harness/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { RunCard } from './RunCard.js';

function failed(error: string): Run {
  return {
    id: 'run_1',
    messageId: 'msg_1',
    threadId: 'thr_1',
    botId: 'bot_1',
    status: 'failed',
    prompt: 'hi',
    error,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    startedAt: '2026-10-13T12:00:00.000Z',
    endedAt: '2026-10-13T12:00:01.000Z',
    routineId: null,
    initiator: 'person',
  };
}

function render(run: Run): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <RunCard run={run} />
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

describe('what a run out of money offers (pricing v2)', () => {
  it('Free with its credit used: your own key or Copilot, or the plans, and no Top up', () => {
    const html = render(failed(`${FREE_CREDIT_USED} (request req_1)`));
    expect(html).toContain('Add your own key or Copilot');
    expect(html).toContain('See plans');
    expect(html).not.toContain('Top up');
  });

  it('a paid plan out of credit: Top up, as before', () => {
    const html = render(failed(`${outOfCreditMessage(null)} (request req_1)`));
    expect(html).toContain('Top up');
    expect(html).not.toContain('See plans');
  });
});

describe('why this model, under a finished reply', () => {
  const done = (route: Run['route']): Run => ({ ...failed(''), status: 'done', error: null, route });

  it('says the model, the Gateway’s reason, and links the receipt', () => {
    const html = render(
      done({ engine: 'lobstack', model: 'claude-haiku-4-5', requested: 'auto', routed: true, tier: 'small', complexity: 30, tools: 0, requestId: 'req_9' }),
    );
    expect(html).toContain('Routed to Claude Haiku 4.5');
    expect(html).toContain(' — simple request, cheapest model that fits');
    expect(html).toContain('Receipt');
  });

  it('says only the model on Copilot and your own key, with no receipt', () => {
    const html = render(done({ engine: 'copilot', model: 'claude-sonnet-5' }));
    expect(html).toContain('Answered by Claude Sonnet 5');
    expect(html).not.toContain('Receipt');
    expect(html).not.toContain(' — ');
  });

  it('says nothing for a run from before it was recorded, or one that failed', () => {
    expect(render(done(null))).not.toContain('run__why');
    expect(render({ ...failed('boom'), route: { engine: 'lobstack', model: 'x' } })).not.toContain('run__why');
  });
});
