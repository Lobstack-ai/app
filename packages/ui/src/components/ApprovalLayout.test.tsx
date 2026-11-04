import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard, ApprovalHead } from './ApprovalCard.js';

/** UX 16: one approval card design -- who in their colour, what, why, a true warning, Approve · secondary · Deny. */

async function card(pick: (a: Approval[]) => Approval, edit?: (a: Approval) => Approval): Promise<{ html: string; store: Store; approval: Approval }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const approval = (edit ?? ((a) => a))(pick(store.getSnapshot().pendingApprovals));
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalCard approval={approval} />
    </RuntimeProvider>,
  );
  return { html, store, approval };
}

const byId = (id: string) => (list: Approval[]) => list.find((a) => a.id === id)!;

describe('one approval card (UX 16)', () => {
  it('leads with the agent’s own Lob in its colour, not a grey one', async () => {
    const { html } = await card(byId('apr_write'));
    const head = html.slice(html.indexOf('<header class="apr__head">'), html.indexOf('</header>'));
    expect(head).toContain('sigil--lob');
    expect(head).toMatch(/data-colour="(?!neutral)[a-z]+"/);
    expect(head).toContain('Repo Watcher');
    expect(head).toContain('wants to change a file');
  });

  it('then what, then why: the task the request is part of, when the run is known', async () => {
    const { html, store, approval } = await card(byId('apr_write'));
    expect(html).toContain('class="apr__intent"');
    const run = store.getSnapshot().liveRuns[approval.runId];
    if (run?.prompt.trim()) expect(html).toContain('class="apr__why"');
  });

  it('gold on Approve only: the second yes and Deny are plain buttons', async () => {
    const { html } = await card(byId('apr_write'));
    expect(html.match(/btn--yes\b/g)?.length).toBe(1);
    expect(html).not.toContain('btn--yes-quiet');
    expect(html).toContain('btn--deny');
  });

  it('says "This can’t be undone" for a send, and only then', async () => {
    const send = await card(byId('apr_write'), (a) => ({ ...a, kind: 'mcp', target: 'resend/send-email', detailJson: null }));
    expect(send.html).toContain('class="apr__warn"');
    expect(send.html).toContain('This can’t be undone.');
    const change = await card(byId('apr_write'));
    expect(change.html).not.toContain('apr__warn');
  });

  it('the plan card draws the same head', () => {
    const html = renderToStaticMarkup(<ApprovalHead botId="bot_repo" name="Repo Watcher" ask="Has a plan for you to approve" when="just now" />);
    expect(html).toContain('apr__head');
    expect(html).toContain('has a plan for you to approve');
  });
});
