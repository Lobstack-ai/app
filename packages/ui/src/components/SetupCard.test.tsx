import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval, Bot, Connector, ConnectorCatalogEntry } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard } from './ApprovalCard.js';
import { ApprovalTrail } from './ApprovalTrail.js';
import { isInChatSetup, reasonOf, setupAskOf, skillOf } from './SetupCard.js';

/**
 * In-chat setup cards (SetupCard.tsx): an app to connect or give, a skill to
 * add. Plain in simple mode, the same shape in advanced, and never the
 * generic approval card with its internal target and "Always allow".
 */

const linear: ConnectorCatalogEntry = {
  kind: 'linear',
  label: 'Linear',
  blurb: 'Issues, projects and cycles.',
  transport: 'http',
  fields: [
    { key: 'team', label: 'Team key', placeholder: 'NW', secret: false, required: true },
    { key: 'api_key', label: 'API key', placeholder: 'lin_api_...', secret: true, required: true, link: { url: 'https://linear.app/settings/api', label: 'Linear API settings' } },
  ],
  sampleTools: [],
  category: 'projects',
  auth: 'token',
  status: 'available',
  examples: [],
} as unknown as ConnectorCatalogEntry;
const stripe = { ...linear, kind: 'stripe-hosted', label: 'Stripe', blurb: 'Payments.', fields: [] } as ConnectorCatalogEntry;
const stripeRow = { id: 'con_s', kind: 'stripe-hosted', label: 'Stripe — Northwind', status: 'ready' } as unknown as Connector;

function render(approval: Approval, opts: { simple?: boolean; trail?: boolean } = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [{ id: 'bot_1', name: 'Triage', connectorIds: [], skillIds: [] } as unknown as Bot],
    catalog: [linear, stripe],
    connectors: [stripeRow],
    simple: opts.simple === true,
  } as never);
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      {opts.trail ? <ApprovalTrail approvals={[approval]} /> : <ApprovalCard approval={approval} />}
    </RuntimeProvider>,
  );
}

const base: Approval = {
  id: 'apr_1',
  runId: 'run_1',
  threadId: 'th_1',
  botId: 'bot_1',
  requestId: 'rq_1',
  kind: 'setup',
  intention: 'Connect Linear',
  target: 'request_connector:connect:linear',
  detail: 'To file the five bugs as issues.\n\nConnect Linear here. Triage never sees the sign-in or any key.',
  detailJson: null,
  state: 'pending',
  initiator: 'person',
  decidedBy: null,
  rememberRule: null,
  decidedAt: null,
  createdAt: new Date().toISOString(),
};
const give: Approval = { ...base, intention: 'Give Triage access to Stripe', target: 'request_connector:grant:stripe-hosted', detail: 'To match refunds.\n\nStripe is connected.' };
const skill: Approval = {
  ...base,
  intention: 'Start using the skill customer-reply',
  target: 'attach_skill:customer-reply',
  detail: 'Customer reply (from the library)\nDraft a reply to a customer in their register.',
};

describe('reading a setup approval', () => {
  it('knows its cards by target, and nothing else', () => {
    expect(setupAskOf(base)).toEqual({ type: 'connect', kind: 'linear' });
    expect(setupAskOf(give)).toEqual({ type: 'grant', kind: 'stripe-hosted' });
    expect(setupAskOf(skill)).toEqual({ type: 'skill', slug: 'customer-reply' });
    expect(isInChatSetup({ kind: 'setup', target: 'request_connector_writes:github' })).toBe(false);
    expect(isInChatSetup({ kind: 'mcp', target: 'request_connector:connect:linear' })).toBe(false);
    expect(reasonOf(base.detail)).toBe('To file the five bugs as issues.');
    expect(skillOf(skill.detail, 'customer-reply')).toEqual({ title: 'Customer reply', description: 'Draft a reply to a customer in their register.', fromLibrary: true });
  });
});

describe('the connect card', () => {
  for (const simple of [false, true]) {
    it(`connects in the card with the entry's own fields (${simple ? 'simple' : 'advanced'})`, () => {
      const html = render(base, { simple });
      expect(html).toContain('Connect Linear');
      expect(html).toContain('To file the five bugs as issues.');
      expect(html).toContain('Team key');
      expect(html).toContain('API key');
      expect(html).toContain('Linear API settings');
      expect(html).toContain('type="password"');
      expect(html).toContain('Connect Linear</button>');
      expect(html).toContain('Not now');
      expect(html).toContain('never sees the key');
      /* Not the generic card: no internal target, no standing yes. */
      expect(html).not.toContain('request_connector');
      expect(html).not.toContain('Always allow');
      expect(html).not.toMatch(/\bbots?\b/i);
    });
  }

  it('done: Connected, in the yes colour; a no says Not now', () => {
    const yes = render({ ...base, state: 'granted', decidedBy: 'person', decidedAt: new Date().toISOString() });
    expect(yes).toContain('stc--yes');
    expect(yes).toContain('Connected and given to Triage');
    expect(render({ ...base, state: 'granted', decidedAt: new Date().toISOString() }, { simple: true })).toContain('Connected. Triage is carrying on');
    const no = render({ ...base, state: 'denied', decidedBy: 'person' });
    expect(no).toContain('Not now');
    expect(no).not.toContain('stc--yes');
    expect(no).not.toContain('type="password"');
  });
});

describe('the give-access card', () => {
  it('is one click, and says the app is already here', () => {
    const advanced = render(give);
    expect(advanced).toContain('Give Triage access to Stripe');
    expect(advanced).toContain('Stripe — Northwind is connected in this workspace.');
    expect(advanced).toContain('Give access');
    expect(advanced).not.toContain('type="password"');
    const simple = render(give, { simple: true });
    expect(simple).toContain('Stripe is already connected. Triage carries on once you say yes.');
  });
});

describe('the skill card', () => {
  it('names the skill and what it does', () => {
    const advanced = render(skill);
    expect(advanced).toContain('Add the skill Customer reply');
    expect(advanced).toContain('Draft a reply to a customer in their register.');
    expect(advanced).toContain('From the skill library');
    expect(advanced).toContain('Add skill');
    const simple = render(skill, { simple: true });
    expect(simple).toContain('Add the skill Customer reply');
    expect(simple).not.toContain('From the skill library');
    expect(render({ ...skill, state: 'granted', decidedAt: new Date().toISOString() }, { simple: true })).toContain('Added. Triage follows it now');
  });
});

describe('in the thread', () => {
  it('a decided setup card is never folded into the approvals line', () => {
    const html = render({ ...give, state: 'granted', decidedAt: new Date().toISOString() }, { trail: true });
    expect(html).toContain('Give Triage access to Stripe');
    expect(html).not.toContain('aprtrail');
  });
});
