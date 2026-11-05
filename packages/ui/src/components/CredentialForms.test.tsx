import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { SECRETS_PROMISE, checkoutDetailText, type Approval, type ToolCall } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { finishedSecureRequest, secureRequests } from '../lib/secureRequests.js';
import { ApprovalCard } from './ApprovalCard.js';
import { CardForm, SecureRequestCards, groupCardNumber } from './CredentialForms.js';
import { VAULT_FILTERS, VaultTab, filterVault, vaultCounts, vaultItems } from '../views/Credentials.js';
import { settingsOpenFor } from '../lib/settingsSections.js';

/*
 * The secure forms for keys, cards and bank accounts; the checkout approval;
 * a command's card that names the keys it can read; Settings › Passwords & keys.
 */

function wrap(node: JSX.Element): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [] });
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

const call = (over: Partial<ToolCall>): ToolCall => ({
  id: 'tc_1',
  stepId: 'stp_1',
  runId: 'run_1',
  server: 'harness',
  tool: 'request_secret',
  argsJson: JSON.stringify({ name: 'STRIPE_KEY', reason: 'x' }),
  resultJson: null,
  isReadOnly: true,
  ok: true,
  injection: null,
  createdAt: new Date().toISOString(),
  ...over,
});

const approval = (over: Partial<Approval>): Approval => ({
  id: 'apr_1',
  runId: 'run_1',
  threadId: 'th_1',
  botId: 'bot_1',
  requestId: 'rq_1',
  kind: 'payment',
  intention: 'Pay for one pass — with Visa ending 4242',
  target: 'checkout:card:crd_1',
  detail: checkoutDetailText({ merchant: 'checkout.lumen-goods.example', page: 'https://checkout.lumen-goods.example/pay', platform: null, statedAmount: '$48.00', pageAmount: '$48.00', method: 'Visa ending 4242', needsCvc: false }),
  detailJson: JSON.stringify({ kind: 'payment', canRememberForSession: false, movesMoney: true }),
  state: 'pending',
  initiator: 'person',
  decidedBy: null,
  rememberRule: null,
  decidedAt: null,
  createdAt: new Date().toISOString(),
  ...over,
});

afterEach(() => secureRequests.set([]));

describe('the secure form cards in a conversation', () => {
  it('a key asked for: "Add STRIPE_KEY", "Opens a secure form", Not now and Open', () => {
    secureRequests.set([
      { id: 'scq_1', kind: 'secret', botId: 'b', runId: 'run_1', threadId: 't', name: 'STRIPE_KEY', reason: 'To read payouts.', whereFrom: null, at: '', expiresAt: '' },
    ]);
    const html = wrap(<SecureRequestCards runId="run_1" toolCalls={[call({})]} />);
    expect(html).toContain('Add STRIPE_KEY');
    expect(html).toContain('Opens a secure form');
    expect(html).toContain('Not now');
    expect(html).toContain('>Open<');
    expect(html).toContain('To read payouts.');
    expect(wrap(<SecureRequestCards runId="run_2" toolCalls={[]} />)).toBe('');
  });

  it('once saved: the name, or the nickname and last 4 -- nothing that is not in the result', () => {
    const key = call({ resultJson: JSON.stringify({ ok: true, outcome: 'saved', name: 'STRIPE_KEY', use: '$STRIPE_KEY' }) });
    expect(wrap(<SecureRequestCards runId="run_1" toolCalls={[key]} />)).toContain('Saved · your agent uses it by name');
    const card = call({
      tool: 'request_payment_method',
      argsJson: JSON.stringify({ kind: 'card', reason: 'x' }),
      resultJson: JSON.stringify({ ok: true, outcome: 'saved', kind: 'card', methodId: 'crd_1', nickname: 'Work Visa', brand: 'Visa', last4: '4242' }),
    });
    const html = wrap(<SecureRequestCards runId="run_1" toolCalls={[card]} />);
    expect(html).toContain('Work Visa');
    expect(html).toContain('Saved · Visa •••• 4242');
    expect(finishedSecureRequest('request_payment_method', JSON.stringify({ kind: 'bank' }), JSON.stringify({ outcome: 'skipped' }))).toEqual({ state: 'skipped', kind: 'bank', name: null });
  });

  it('the card form keeps no security code, and groups the number as it is typed', () => {
    const html = wrap(<CardForm title="Add a card" initial={{}} onSave={async () => ({ ok: true })} onClose={() => undefined} />);
    expect(html).toContain('No security code is saved');
    expect(html).not.toMatch(/name="cvc"|autocomplete="cc-csc"/i);
    expect(groupCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(groupCardNumber('378282246310005')).toBe('3782 822463 10005');
  });

  it('no red, and no gold: the forms are neutral', () => {
    const css = readFileSync(new URL('./credentials.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/--yes|--danger|#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});

describe('the checkout approval', () => {
  it('shows the page’s site, the amount and the card’s last 4; offers Fill card, never "always"', () => {
    const html = wrap(<ApprovalCard approval={approval({})} />);
    expect(html).toContain('checkout.lumen-goods.example');
    expect(html).toContain('$48.00');
    expect(html).toContain('Visa ending 4242');
    expect(html).toContain('wants to fill a saved card at a checkout');
    expect(html).toContain('Fill card');
    expect(html).toContain('does not press Pay');
    expect(html).toContain('checkout.lumen-goods.example receives your full card details as soon as they’re filled, even if nothing is paid.');
    expect(html).not.toContain('Allow in this conversation');
    expect(html).not.toContain('Always for this agent');
    expect(html).not.toContain('checkout:card:crd_1');
    /* The same amount twice is said once, and there is no security code box when the page asks for none. */
    expect(html).not.toContain('The page shows');
    expect(html).not.toContain('Security code');
  });

  it('when the page’s total differs from the agent’s, both are shown; a CVC box when the page asks', () => {
    const detail = checkoutDetailText({ merchant: 'checkout.lumen-goods.example', page: 'https://checkout.lumen-goods.example/pay', platform: null, statedAmount: '$48.00', pageAmount: '$52.40', method: 'Visa ending 4242', needsCvc: true });
    const html = wrap(<ApprovalCard approval={approval({ detail })} />);
    expect(html).toContain('The page shows $52.40, not $48.00');
    expect(html).toContain('Security code');
    expect(html).toContain('never saved');
  });

  it('on a platform many sellers share, says the site is not who gets paid', () => {
    const detail = checkoutDetailText({ merchant: 'checkout.stripe.com', page: 'https://checkout.stripe.com/c/pay/cs_test_1', platform: 'Stripe Checkout', statedAmount: '$48.00', pageAmount: '$48.00', method: 'Visa ending 4242', needsCvc: false });
    const html = wrap(<ApprovalCard approval={approval({ detail })} />);
    expect(html).toContain('checkout.stripe.com is Stripe Checkout, used by many sellers. It does not tell you who gets paid');
  });

  it('a bank account fill says so', () => {
    const detail = checkoutDetailText({ merchant: 'payroll.northwind.example', page: 'https://payroll.northwind.example/deposit', platform: null, statedAmount: 'not stated', pageAmount: null, method: 'Bank account ending 6789', needsCvc: false });
    const html = wrap(<ApprovalCard approval={approval({ target: 'checkout:bank:bnk_1', detail })} />);
    expect(html).toContain('wants to fill a saved bank account');
    expect(html).toContain('Fill account');
    expect(html).toContain('Bank account ending 6789');
  });
});

describe('a command that can read saved keys', () => {
  it('names them on its card, and marks the first use', () => {
    const html = wrap(
      <ApprovalCard
        approval={approval({
          kind: 'shell',
          intention: 'List payouts',
          target: 'curl -u "$STRIPE_KEY:" https://api.stripe.example/v1/payouts',
          detail: 'curl -u "$STRIPE_KEY:" https://api.stripe.example/v1/payouts',
          detailJson: JSON.stringify({ kind: 'shell', canRememberForSession: true, secrets: [{ name: 'STRIPE_KEY', first: true }] }),
        })}
      />,
    );
    expect(html).toContain('Gets your saved key');
    expect(html).toContain('This command can send it anywhere');
    expect(html).toContain('STRIPE_KEY · first time');
  });
});

describe('review: "Use the saved one" says who it gives the key to', () => {
  it('names the key, the agent already using it, and the agent asking', async () => {
    const { SecretForm } = await import('./CredentialForms.js');
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({ ready: true, status: 'open', bots: [{ id: 'bot_a', name: 'Repo Watcher' }, { id: 'bot_b', name: 'Ledger' }] as never });
    /* The form reads the saved list after it mounts; render the line as it reads once loaded. */
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <SecretForm title="Add STRIPE_KEY" initial={{ name: 'STRIPE_KEY' }} offerSaved forAgentId="bot_b" onSave={async () => ({ ok: true })} onClose={() => undefined} />
      </RuntimeProvider>,
    );
    expect(html).toContain('Add STRIPE_KEY');
    const src = readFileSync(new URL('./CredentialForms.tsx', import.meta.url), 'utf8');
    expect(src).toContain('“Use the saved one” gives it to {to} too.');
    expect(src).toContain("and used by ${others.join(', ')}");
  });
});

describe('Settings › Vault', () => {
  const lists = {
    logins: [{ id: 'l1', site: 'https://www.github.com', username: 'dana', includeSubdomains: false, allowUnattended: false, agents: [], lastUsedAt: null }],
    keys: [
      { id: 'k1', name: 'STRIPE_KEY', description: 'test mode', agents: ['bot_a'], allCommands: false, connectors: [], lastUsedAt: null },
      { id: 'k2', name: 'SENTRY_TOKEN', description: '', agents: [], allCommands: false, connectors: [], lastUsedAt: null },
    ],
    cards: [{ id: 'c1', nickname: 'Work Visa', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2034, lastUsedAt: null }],
    banks: [],
  } as unknown as Parameters<typeof vaultItems>[0];

  it('is reached by every old id: logins and Passwords & keys land on the Vault', () => {
    expect(settingsOpenFor('logins')).toEqual({ section: 'vault' });
    expect(settingsOpenFor('vault')).toEqual({ section: 'vault' });
  });

  it('is one list with a filter per kind, each with its count', () => {
    expect(VAULT_FILTERS.map((f) => f.label)).toEqual(['All', 'Logins', 'Keys', 'Cards', 'Bank accounts']);
    const items = vaultItems(lists, (id) => (id === 'bot_a' ? 'Repo Watcher' : null));
    expect(vaultCounts(items)).toEqual({ all: 4, login: 1, key: 2, card: 1, bank: 0 });
    expect(filterVault(items, 'key', '').map((i) => i.title)).toEqual(['STRIPE_KEY', 'SENTRY_TOKEN']);
    expect(filterVault(items, 'all', 'git').map((i) => i.title)).toEqual(['github.com']);
    expect(filterVault(items, 'card', '4242').map((i) => i.title)).toEqual(['Work Visa']);
    expect(filterVault(items, 'bank', '')).toEqual([]);
  });

  it('says a name and a masked line, never more than the last 4 digits', () => {
    const items = vaultItems(lists, (id) => (id === 'bot_a' ? 'Repo Watcher' : null));
    expect(items.find((i) => i.id === 'c1')?.sub).toBe('Visa •••• 4242 · Expires 12/34');
    expect(items.find((i) => i.id === 'k1')?.sub).toBe('test mode · used by Repo Watcher');
    expect(items.find((i) => i.id === 'k2')?.sub).toBe('no agent yet');
    expect(items.find((i) => i.id === 'l1')?.sub).toBe('dana');
  });

  it('renders the filter tabs, the search and New item in the title row', () => {
    const html = wrap(<VaultTab />);
    expect(html).toContain('>Vault</h2>');
    expect(html).toContain('New item');
    expect(html).toContain('aria-label="Search the vault"');
    for (const f of VAULT_FILTERS) expect(html).toContain(`>${f.label}<`);
    expect(html).toContain(SECRETS_PROMISE);
  });

  it('says "agents", never "bots", in its words', () => {
    for (const f of ['../views/Credentials.tsx', './CredentialForms.tsx']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      const copy = [...src.matchAll(/>([^<>{}]*[a-z][^<>{}]*)</g), ...src.matchAll(/'([^'\n]{12,})'/g)].map((m) => m[1]!).join('\n');
      expect(copy).not.toMatch(/\bbots?\b/i);
    }
  });
});
