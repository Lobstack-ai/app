import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard, moneyValue, plainFields } from './ApprovalCard.js';

/**
 * Simple mode's approval card: the fields a person decides on, in plain
 * words, and the JSON one click away -- never gone.
 */

const BODY = [
  'Hi Dana,',
  '',
  'Thanks for yesterday. Annual pricing for 40 seats is below, and the questionnaire link: https://example.com/security/questionnaire?company=acmefreight&contact=dana&ref=demo',
  '',
  'Best, Sam',
].join('\n');

const email: Approval = {
  id: 'apr_mail',
  runId: 'run_1',
  threadId: 'th_1',
  botId: 'bot_1',
  requestId: 'rq_1',
  kind: 'mcp',
  intention: 'Send the follow-up to Dana Reyes at Acme Freight',
  target: 'resend/send-email',
  detail: JSON.stringify({ to: 'dana@acmefreight.example', subject: 'Annual pricing for 40 seats', text: BODY }, null, 2),
  detailJson: JSON.stringify({ kind: 'mcp', server: 'resend', target: 'resend/send-email', readOnly: false, canRememberForSession: false }),
  state: 'pending',
  initiator: 'person',
  decidedBy: null,
  rememberRule: null,
  decidedAt: null,
  createdAt: '2026-10-25T09:00:00.000Z',
};

function render(approval: Approval, simple: boolean): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [], simple });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalCard approval={approval} />
    </RuntimeProvider>,
  );
}

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');

describe('an email on the approval card, in simple mode', () => {
  it('shows To, Subject and the whole message, plainly', () => {
    const html = render(email, true);
    expect(html).toContain('<dt>To</dt><dd>dana@acmefreight.example</dd>');
    expect(html).toContain('<dt>Subject</dt><dd>Annual pricing for 40 seats</dd>');
    expect(html).toContain('<dt>Message</dt>');
    // Every line of the message, not a preview of it.
    expect(text(html)).toContain('questionnaire?company=acmefreight&contact=dana&ref=demo');
    expect(text(html)).toContain('Best, Sam');
  });

  it('leads with its one plain sentence; the tool, by name or id, is behind Show details (UX 15)', () => {
    const html = render(email, true);
    expect(html).toContain('Send the follow-up to Dana Reyes at Acme Freight');
    expect(html).not.toContain('resend/send-email');
    expect(html).not.toContain('apr__target');
    expect(html).toMatch(/aria-expanded="false"[^>]*>Show details</);
  });

  it('keeps the JSON behind Show details, not on the card', () => {
    const html = render(email, true);
    expect(html).toContain('Show details');
    expect(html).not.toContain('>Arguments<');
    expect(html).not.toContain('&quot;to&quot;');
  });

  it('keeps Approve and Not Now', () => {
    const html = render(email, true);
    expect(html).toContain('Approve');
    expect(html).toContain('Not Now');
  });
});

describe('a call that is not a message, in simple mode', () => {
  const rerun: Approval = {
    ...email,
    id: 'apr_rerun',
    intention: 'Re-run Tuesday’s payout export',
    target: 'github/rerun_workflow',
    detail: JSON.stringify({ owner: 'northwind', repo: 'payouts', workflow: 'payout-export.yml', run: 'tue-22' }, null, 2),
    detailJson: JSON.stringify({ kind: 'mcp', server: 'github', target: 'github/rerun_workflow', readOnly: false }),
  };

  it('says what it does in one plain line; the arguments are folded behind Show details', () => {
    const html = render(rerun, true);
    expect(html).toContain('Re-run Tuesday’s payout export');
    expect(html).not.toContain('apr__target');
    expect(html).toMatch(/aria-expanded="false"[^>]*>Show details</);
    expect(html).not.toContain('<dt>Owner</dt>');
    expect(html).not.toContain('payout-export.yml');
  });

  it('an email still shows what it says, with only the JSON folded', () => {
    const html = render(email, true);
    expect(html).toContain('<dt>To</dt>');
    expect(html).toMatch(/aria-expanded="false"[^>]*>Show details</);
  });
});

describe('the same card in advanced mode', () => {
  it('keeps the raw target on the card, shows the labelled fields, and folds the Arguments block (A-06)', () => {
    const html = render(email, false);
    expect(html).toContain('resend/send-email');
    expect(html).toContain('apr__plain');
    expect(html).toContain('Show details');
    expect(html).not.toContain('>Arguments<');
  });
});

describe('the fields, for other kinds of call', () => {
  it('a message tool with HTML shows its words, never its markup', () => {
    const fields = plainFields('send_email', { to: ['a@x.co', 'b@x.co'], subject: 'Hi', html: '<p>One</p><p>Two &amp; three</p>' });
    expect(fields.find((f) => f.label === 'To')?.value).toBe('a@x.co, b@x.co');
    expect(fields.find((f) => f.label === 'Message')?.value).toBe('One\nTwo & three');
  });

  it('a Slack post names the channel as To', () => {
    const fields = plainFields('post_message', { channel: '#finance', text: 'Payouts reconciled.' });
    expect(fields.map((f) => f.label)).toEqual(['To', 'Message']);
  });

  it('a Stripe amount is said as money, with its currency, and the currency row goes', () => {
    expect(plainFields('create_refund', { charge: 'ch_1', amount: 48000, currency: 'usd' }, 'stripe')).toEqual([
      { label: 'Charge', value: 'ch_1', long: false },
      { label: 'Amount', value: '$480.00 USD', long: false },
    ]);
  });

  it('a zero-decimal currency is not divided, and an uncertain unit is left alone', () => {
    expect(moneyValue('amount', 5000, { currency: 'jpy' }, 'stripe')).toBe('¥5,000 JPY');
    expect(moneyValue('amount', 48000, { currency: 'usd' }, 'shopify')).toBeNull();
    expect(moneyValue('price_cents', 1999, {})).toBe('$19.99 USD');
  });

  it('anything else is its arguments with plain labels', () => {
    expect(plainFields('create_branch', { repo: 'api', from_branch: 'main' })).toEqual([
      { label: 'Repo', value: 'api', long: false },
      { label: 'From branch', value: 'main', long: false },
    ]);
  });
});

describe('long text on an approval card wraps, for everybody', () => {
  const css = readFileSync(fileURLToPath(new URL('./approval.css', import.meta.url)), 'utf8');

  it('the card can be narrower than its longest word', () => {
    expect(css).toMatch(/\.apr \{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
  });

  it('code and commands on the card wrap instead of scrolling off the edge', () => {
    expect(css).toMatch(/\.apr \.code,\s*\.apr \.cmd \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/);
  });

  it('the plain fields keep line breaks and wrap', () => {
    expect(css).toMatch(/\.apr__field dd \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/);
  });
});

describe('a document an agent made, on the approval card', () => {
  const doc: Approval = {
    ...email,
    id: 'apr_doc',
    kind: 'artifact',
    intention: 'Post “Planning meeting: summary” as a document',
    target: 'post_document Planning meeting: summary',
    detail: '# Planning meeting: summary\n\n**Decided**\n\n- The newsletter moves to April 2.',
    detailJson: null,
  };

  it('reads as the document in simple mode, with what it is under the title', () => {
    const html = render(doc, true);
    expect(html).toContain('Make a document');
    expect(html).not.toContain('post_document');
    expect(html).toContain('<strong>Decided</strong>');
    expect(text(html)).not.toContain('**Decided**');
    expect(html).toContain('Show details');
  });

  it('keeps the tool and the source in advanced mode', () => {
    const html = render(doc, false);
    expect(html).toContain('post_document Planning meeting: summary');
    expect(html).toContain('**Decided**');
  });
});
