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
