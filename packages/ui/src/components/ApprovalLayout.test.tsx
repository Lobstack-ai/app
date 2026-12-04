import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard, ApprovalHead } from './ApprovalCard.js';

/** UX 16: one approval card design -- who in their colour, what, why, a true warning, Approve · secondary · Deny. */

async function card(pick: (a: Approval[]) => Approval, edit?: (a: Approval) => Approval, grouped = false): Promise<{ html: string; store: Store; approval: Approval }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const approval = (edit ?? ((a) => a))(pick(store.getSnapshot().pendingApprovals));
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalCard approval={approval} grouped={grouped} />
    </RuntimeProvider>,
  );
  return { html, store, approval };
}

const byId = (id: string) => (list: Approval[]) => list.find((a) => a.id === id)!;

describe('one approval card (UX 16)', () => {
  it('leads with the agent’s own face, not a grey placeholder', async () => {
    const { html } = await card(byId('apr_write'));
    const head = html.slice(html.indexOf('<header class="apr__head">'), html.indexOf('</header>'));
    expect(head).toContain('sigil--lob');
    expect(head).toMatch(/data-face="[a-z]+"/);
    expect(head).toContain('/avatars/');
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

  it('says "This can’t be undone" when the daemon says so, and only then', async () => {
    const send = await card(byId('apr_write'), (a) => ({ ...a, kind: 'mcp', target: 'resend/send-email', detailJson: null, irreversible: true }));
    expect(send.html).toContain('class="apr__warn"');
    expect(send.html).toContain('This can’t be undone.');
    const change = await card(byId('apr_write'));
    expect(change.html).not.toContain('apr__warn');
    // The daemon's "no" stands, whatever the tool is called.
    const said = await card(byId('apr_write'), (a) => ({ ...a, kind: 'mcp', target: 'resend/send-email', detailJson: null, irreversible: false }));
    expect(said.html).not.toContain('apr__warn');
  });

  it('names where a request came from in one plain line, when the agent had read outside content first', async () => {
    const after = await card(byId('apr_write'), (a) => ({
      ...a,
      kind: 'mcp',
      target: 'resend/send-email',
      irreversible: true,
      detailJson: JSON.stringify({ server: 'resend', cameAfter: 'This came after reading a web page.' }),
    }));
    expect(after.html).toContain('class="apr__why apr__from"');
    expect(after.html).toContain('This came after reading a web page.');
    // Said once, as a sentence -- not again as a row of the call's details.
    expect(after.html.match(/This came after reading a web page\./g)).toHaveLength(1);
    // Plain, not the red warning: that stays for "can't be undone" alone.
    expect(after.html).not.toMatch(/apr__warn[^>]*>This came after/);
    const plain = await card(byId('apr_write'));
    expect(plain.html).not.toContain('apr__from');
  });

  it('an older daemon sends no flag: the tool’s name decides, as before', async () => {
    const old = await card(byId('apr_write'), (a) => ({ ...a, kind: 'mcp', target: 'resend/send-email', detailJson: null, irreversible: undefined }));
    expect(old.html).toContain('class="apr__warn"');
  });

  it('the fixtures carry the flag, as a current daemon does', async () => {
    const { store } = await card(byId('apr_write'));
    for (const a of store.getSnapshot().pendingApprovals) expect(typeof a.irreversible).toBe('boolean');
  });

  it('inside an agent’s group, the card drops the face and name the group header shows', async () => {
    const { html } = await card(byId('apr_write'), undefined, true);
    const head = html.slice(html.indexOf('<header class="apr__head'), html.indexOf('</header>'));
    expect(head).toContain('apr__head--grouped');
    expect(head).not.toContain('sigil');
    expect(head).not.toContain('Repo Watcher');
    expect(head).toContain('Wants to change a file');
  });

  it('the plan card draws the same head', () => {
    const html = renderToStaticMarkup(<ApprovalHead botId="bot_repo" name="Repo Watcher" ask="Has a plan for you to approve" when="just now" />);
    expect(html).toContain('apr__head');
    expect(html).toContain('has a plan for you to approve');
  });
});
