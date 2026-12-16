import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval, Bot } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalTrail } from './ApprovalTrail.js';

const bot = { id: 'bot_l', name: 'Ledger', archived: false } as unknown as Bot;

const asked = (over: Partial<Approval> = {}): Approval =>
  ({
    id: 'apr_1',
    runId: 'run_1',
    threadId: 'th_1',
    botId: 'bot_l',
    requestId: 'rq_1',
    kind: 'mcp',
    intention: 'Post “Monthly budget” to the Finance team',
    target: 'lobstack/post_to_channel',
    detail: '{}',
    detailJson: JSON.stringify({ kind: 'mcp', server: 'lobstack', target: 'lobstack/post_to_channel', readOnly: false }),
    state: 'pending',
    irreversible: false,
    initiator: 'person',
    decidedBy: null,
    decidedByName: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: new Date().toISOString(),
    ...over,
  }) as Approval;

function render(approvals: Approval[]): string {
  const store = new Store();
  store.set({ ready: true, status: 'open', bots: [bot] });
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalTrail approvals={approvals} />
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

/* The conversation design (approved 2026-12-15): a request in the conversation is one sentence and two answers. */
describe('a request in the conversation', () => {
  it('says who wants to do what, in a sentence, with gold Approve and Not now', () => {
    const html = render([asked()]);
    expect(html).toContain('Ledger wants to post “Monthly budget” to the Finance team.');
    expect(html).toMatch(/class="btn btn--yes apr-ask__yes"[^>]*>Approve</);
    expect(html).toMatch(/class="btn apr-ask__no"[^>]*>Not now</);
    // The whole card -- what it will send, the standing yes, Deny with a reason -- is one click away.
    expect(html).toMatch(/apr-ask__details" aria-expanded="false">Details</);
    expect(html).toContain('aria-label="Approval request"');
  });

  it('still says when it cannot be undone', () => {
    expect(render([asked({ irreversible: true })])).toContain('This can’t be undone.');
    expect(render([asked()])).not.toContain('This can’t be undone.');
  });

  it('keeps the whole card for a request that needs more than yes or no', () => {
    const html = render([asked({ kind: 'trigger', target: 'trigger:new:rt_1', intention: 'Set up an event' })]);
    expect(html).not.toContain('apr-ask');
    expect(html).toContain('Approve, leave it off');
  });
});
