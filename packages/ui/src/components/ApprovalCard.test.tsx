import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard } from './ApprovalCard.js';

/**
 * The card a bot's `create_trigger` raises. Persistent configuration: the
 * person must be able to read, in plain words, everything they are agreeing
 * to -- and "yes" must not quietly mean "and start it now".
 */

function render(approval: Approval): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [] });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalCard approval={approval} />
    </RuntimeProvider>,
  );
}

const base: Approval = {
  id: 'apr_t',
  runId: 'run_1',
  threadId: 'th_1',
  botId: 'bot_1',
  requestId: 'rq_1',
  kind: 'trigger',
  intention: 'Set up a trigger: New order',
  target: 'trigger:new:webhook:New order',
  detail: [
    'Name: New order',
    'When: A webhook sent to its own lobstack.ai address, signed by Stripe',
    'Filter: Only when json.type is “checkout.session.completed”',
    'Bot: Triage',
    'Posts to: #ops, a new conversation each time',
    'Limits: At most 6 a minute and 100 a day',
    'It runs with nobody watching: no commands, no clicks on websites, no payments.',
    '',
    'What the bot will be told:',
    'Say who ordered what.\n{{json.data}}',
  ].join('\n'),
  detailJson: JSON.stringify({ kind: 'trigger', canRememberForSession: false }),
  state: 'pending',
  initiator: 'person',
  decidedBy: null,
  rememberRule: null,
  decidedAt: null,
  createdAt: new Date().toISOString(),
};

describe('the create_trigger approval card', () => {
  it('lays out the source, filter, bot, where it posts and the limits as facts', () => {
    const html = render(base);
    for (const words of ['When', 'signed by Stripe', 'Filter', 'checkout.session.completed', 'Bot', 'Triage', 'Posts to', '#ops', 'Limits', 'At most 6 a minute']) {
      expect(html).toContain(words);
    }
    expect(html).toContain('What the agent will be told');
    expect(html).toContain('{{json.data}}');
    expect(html).toContain('no payments');
  });

  it('offers two strengths of yes, and no "Always allow"', () => {
    const html = render(base);
    expect(html).toContain('Approve and Turn It On');
    expect(html).toContain('Approve, Leave It Off');
    expect(html).not.toContain('Always allow');
    expect(html).toContain('Not Now');
  });

  it('does not show the internal target string', () => {
    expect(render(base)).not.toContain('trigger:new:webhook');
  });

  it('a change to an existing trigger has one yes', () => {
    const html = render({ ...base, intention: 'Turn off the trigger New order', target: 'trigger:trg_1' });
    expect(html).not.toContain('Approve and Turn It On');
    expect(html).toContain('>Approve<');
  });
});

describe('a tool approval card', () => {
  it('shows the arguments, not the daemon flags it already acts on', () => {
    const html = render({
      ...base,
      kind: 'mcp',
      intention: 'Send the follow-up',
      target: 'zapier/gmail_send_email',
      detail: JSON.stringify({ to: 'dana@acmefreight.example' }, null, 2),
      detailJson: JSON.stringify({ kind: 'mcp', server: 'zapier', target: 'zapier/gmail_send_email', readOnly: false, canRememberForSession: false }),
    });
    expect(html).toContain('dana@acmefreight.example');
    expect(html).not.toContain('readOnly');
    expect(html).not.toContain('canRememberForSession');
  });
});
