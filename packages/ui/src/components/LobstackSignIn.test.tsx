import { describe, expect, it } from 'vitest';
import type { AuthStatus, ProviderView } from '@harness/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import {
  IDLE,
  WELCOME_LINE,
  afterResult,
  balanceLines,
  connectedLine,
  creditLine,
  waitingFor,
  type SignInPhase,
} from '../lib/lobstackSignIn.js';
import { LobstackSignIn, LobstackSignInView } from './LobstackSignIn.js';

const noop = (): void => undefined;

const HANDLERS = {
  onStart: noop,
  onOpen: noop,
  onCopy: noop,
  onCancel: noop,
  onRetry: noop,
  onUseGateway: noop,
  onSignOut: noop,
  onSignOutCancel: noop,
  onSignOutConfirm: noop,
};

function view(
  phase: SignInPhase,
  variant: 'hero' | 'inline' | 'compact' = 'hero',
  extra: Partial<Parameters<typeof LobstackSignInView>[0]> = {},
): string {
  return renderToStaticMarkup(<LobstackSignInView phase={phase} variant={variant} {...HANDLERS} {...extra} />);
}

const WAITING = waitingFor({
  claimId: 'dev_1',
  url: 'https://www.lobstack.ai/device?claim=abc',
  code: 'K7F-2QD',
  expiresAt: '2026-09-28T12:10:00.000Z',
});

describe('the Log In with Lobstack button', () => {
  it('leads with one button and the line about what it costs', () => {
    const html = view(IDLE);
    expect(html).toContain('Log In with Lobstack');
    expect(html).toContain(WELCOME_LINE);
    // Pricing v2: one $5, then free on your own key or Copilot. No weekly credit.
    expect(WELCOME_LINE).toBe('LobstackOS is free. Use a plan you already have, your own key, or a model on this computer. Lobstack’s own models come with a paid plan.');
    expect(WELCOME_LINE).not.toMatch(/a week/);
  });

  it('waits with the code large, a way back to the page, and a way out', () => {
    const html = view(WAITING);
    expect(html).toContain('Approve in your browser');
    expect(html).toContain('K7F-2QD');
    expect(html).toContain('lsi__code');
    expect(html).toContain('Code on the page');
    expect(html).toContain('If the page shows a different code, close it');
    expect(html).toContain('Copy link');
    expect(html).toContain('Open the page again');
    expect(html).toContain('Cancel');
    expect(html).not.toContain('Log In with Lobstack');
  });

  it('says who it connected to, and the credit when there is some', () => {
    const html = view({
      kind: 'connected',
      orgName: 'Northwind',
      credit: { usd: 5, expiresAt: '2026-10-28T12:00:00.000Z' },
      note: null,
    });
    expect(html).toContain('Connected to Northwind.');
    expect(html).toContain('$5 of AI credit');
  });

  it('shows a failure beside a Try again, with the key as a way round it', () => {
    const failed: SignInPhase = { kind: 'failed', message: 'Could not reach Lobstack at https://www.lobstack.ai: offline' };
    const html = view(failed, 'inline', { onUseKey: noop });
    expect(html).toContain('Could not reach Lobstack');
    expect(html).toContain('Try again');
    expect(html).toContain('Use an API key instead');
    expect(html).not.toContain(WELCOME_LINE);
    // No way round offered where there is nowhere to go.
    expect(view(failed, 'inline')).not.toContain('Use an API key instead');
  });

  it('says the window comes back only inside the app, which is the only place it does', () => {
    expect(view(WAITING, 'inline', { desktop: true })).toContain('this window comes back when you’re done');
    expect(view(WAITING, 'inline', { desktop: false })).toContain('then come back to this tab');
  });

  it('puts the link on screen, with Copy, when the browser would not open', () => {
    const html = view({ ...WAITING, openFailed: true } as SignInPhase);
    expect(html).toContain('Your browser didn’t open');
    expect(html).toContain('https://www.lobstack.ai/device?claim=abc');
    expect(html).toContain('Copy link');
  });

  it('renders inside the app, idle, against the fixture daemon', () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <LobstackSignIn />
      </RuntimeProvider>,
    );
    expect(html).toContain('Log In with Lobstack');
    transport.close();
  });
});

describe('how a result moves the button', () => {
  it('connects on its own claim', () => {
    const next = afterResult(WAITING, {
      claimId: 'dev_1',
      status: 'ready',
      orgName: 'Northwind',
      credit: null,
      switched: true,
    });
    expect(next).toEqual({ kind: 'connected', orgName: 'Northwind', credit: null, note: null });
  });

  it('ignores somebody else’s claim', () => {
    expect(afterResult(WAITING, { claimId: 'dev_other', status: 'denied' })).toBe(WAITING);
    expect(afterResult(IDLE, { claimId: 'dev_1', status: 'ready' })).toBe(IDLE);
  });

  it('keeps the daemon’s reason when the key was stored but the switch had to wait', () => {
    const next = afterResult(WAITING, {
      claimId: 'dev_1',
      status: 'ready',
      orgName: 'Northwind',
      switched: false,
      message: 'A bot is working right now.',
    });
    expect(next).toMatchObject({ kind: 'connected', note: 'A bot is working right now.' });
  });

  it('fails in words on a denial, an expiry or an error', () => {
    for (const status of ['denied', 'expired', 'error'] as const) {
      expect(afterResult(WAITING, { claimId: 'dev_1', status }).kind).toBe('failed');
    }
  });
});

describe('the credit line', () => {
  it('says nothing when there is no credit', () => {
    expect(creditLine(null)).toBeNull();
    expect(creditLine(undefined)).toBeNull();
    expect(connectedLine('Acme', null)).toBe('Connected to Acme.');
    expect(connectedLine('', null)).toBe('Connected to Lobstack.');
  });

  it('names the amount and the day it ends', () => {
    expect(creditLine({ usd: 5, expiresAt: '2026-10-28T12:00:00.000Z' }, 'en-GB')).toBe(
      '$5 of AI credit added, good until 28 Oct.',
    );
  });
});

/* ── Already signed in, and one sign-in for the whole window ─────────────── */

const VIEW = (over: Partial<ProviderView['lobstack']> = {}): ProviderView => ({
  engine: 'lobstack',
  configured: 'lobstack',
  overridden: false,
  lobstack: { baseUrl: '', hasKey: true, keyHint: '••••f80a', orgName: 'Northwind', signIn: null, ...over },
  byok: { vendor: 'openai', baseUrl: '', hasKey: false, keyHint: '' },
});
const YES: AuthStatus = { authenticated: true, method: 'lobstack', detail: 'Lobstack Gateway, key ••••f80a' };
const NO: AuthStatus = { authenticated: false, method: 'none', detail: 'fetch failed: getaddrinfo ENOTFOUND' };

function inApp(
  setup: (store: Store) => void,
  node: JSX.Element = <LobstackSignIn />,
): { html: string; store: Store; actions: Actions; transport: FixtureTransport } {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  setup(store);
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>,
  );
  return { html, store, actions, transport };
}

describe('the signed-in card', () => {
  it('replaces the button when a key is stored and the Gateway says yes', () => {
    const { html, transport } = inApp((s) => {
      s.setProvider(VIEW());
      s.set({ engine: 'lobstack', auth: YES });
    });
    transport.close();
    expect(html).toContain('Logged in to Lobstack');
    expect(html).toContain('Northwind');
    expect(html).toContain('••••f80a');
    expect(html).toContain('Switch account');
    expect(html).toContain('Log Out');
    expect(html).not.toContain('Log In with Lobstack');
    expect(html).not.toContain('btn--primary');
  });

  it('names nobody when the key was pasted, rather than guessing', () => {
    const { html, transport } = inApp((s) => {
      s.setProvider(VIEW({ orgName: '' }));
      s.set({ engine: 'lobstack', auth: YES });
    });
    transport.close();
    expect(html).toContain('your Lobstack account');
  });

  it('is not shown without a key: the button is', () => {
    const { html, transport } = inApp((s) => {
      s.setProvider(VIEW({ hasKey: false, keyHint: '', orgName: '' }));
      s.set({ engine: 'lobstack', auth: NO });
    });
    transport.close();
    expect(html).toContain('Log In with Lobstack');
    expect(html).not.toContain('Logged in to Lobstack');
  });

  it('does not claim "signed in" when the check failed -- and offers Retry, not a new key', () => {
    const { html, transport } = inApp((s) => {
      s.setProvider(VIEW());
      s.set({ engine: 'lobstack', auth: NO });
    });
    transport.close();
    expect(html).not.toContain('Logged in to Lobstack');
    expect(html).toContain('Lobstack didn’t answer');
    expect(html).toContain('ENOTFOUND');
    expect(html).toContain('Retry');
    expect(html).not.toContain('Log In with Lobstack');
  });

  it('says the saved key is idle while another engine runs', () => {
    const { html, transport } = inApp((s) => {
      s.setProvider({ ...VIEW(), engine: 'copilot', configured: 'copilot' });
      s.set({ engine: 'copilot', auth: YES });
    });
    transport.close();
    expect(html).toContain('Lobstack key saved');
    expect(html).toContain('Use the Lobstack Gateway');
    expect(html).not.toContain('Log In with Lobstack');
  });

  it('announces a fresh connection with its credit', () => {
    const html = view(
      { kind: 'connected', orgName: 'Northwind', credit: { usd: 5, expiresAt: '2026-10-28T12:00:00.000Z' }, note: null },
      'inline',
      { account: { kind: 'signed-in', orgName: 'Northwind', keyHint: '••••f80a', detail: '' } },
    );
    expect(html).toContain('Connected to Northwind');
    expect(html).toContain('$5 of AI credit added');
  });

  it('is one line on the Home checklist', () => {
    const html = view(IDLE, 'compact', {
      account: { kind: 'signed-in', orgName: 'Northwind', keyHint: '••••f80a', detail: '' },
    });
    expect(html).toContain('Logged in to Lobstack as');
    expect(html).not.toContain('Log Out');
  });

  it('shows the pending code, with where the old key lives, while switching account', () => {
    const html = view(WAITING, 'inline', {
      account: { kind: 'signed-in', orgName: 'Northwind', keyHint: '••••f80a', detail: '' },
    });
    expect(html).toContain('K7F-2QD');
    expect(html).toContain('Your current key stays listed in the');
    expect(html).not.toContain('Logged in to Lobstack');
  });
});

describe('one sign-in for the whole window', () => {
  it('shows the same pending code in every place that offers it', async () => {
    const { store, actions, transport } = inApp((s) => {
      s.setProvider(VIEW({ hasKey: false, keyHint: '', orgName: '' }));
      s.set({ engine: 'lobstack', auth: NO });
    });
    await actions.engineSignIn();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <LobstackSignIn variant="hero" />
        <LobstackSignIn />
      </RuntimeProvider>,
    );
    transport.close();
    expect(html.match(/K7F-2QD<\/p>/g) ?? []).toHaveLength(2);
    expect(html).not.toContain('Log In with Lobstack');
  });

  it('starts one sign-in however fast the button is pressed', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    const asked: string[] = [];
    const request = transport.request.bind(transport);
    transport.request = ((method: string, params: unknown) => {
      asked.push(method);
      return request(method as never, params as never);
    }) as typeof transport.request;

    await Promise.all([actions.engineSignIn(), actions.engineSignIn(), actions.engineSignIn()]);
    await actions.engineSignIn(); // and once more, while it waits
    transport.close();
    expect(asked.filter((m) => m === 'provider.signIn')).toHaveLength(1);
    expect(store.getSnapshot().engineSignIn.kind).toBe('waiting');
  });

  it('picks up a sign-in another window started', () => {
    const store = new Store();
    store.handle('provider.signInStarted', {
      claimId: 'dev_9',
      url: 'https://www.lobstack.ai/device?claim=x',
      code: 'ABC-123',
      expiresAt: '2026-09-29T12:10:00.000Z',
    });
    expect(store.getSnapshot().engineSignIn).toMatchObject({ kind: 'waiting', code: 'ABC-123' });
    // ...and lets go of it when that window cancels.
    store.handle('provider.signInResult', { claimId: 'dev_9', status: 'cancelled' });
    expect(store.getSnapshot().engineSignIn).toEqual(IDLE);
  });

  it('shows a sign-in already waiting when the window opens mid-way', () => {
    const store = new Store();
    store.setProvider(VIEW({ hasKey: false, signIn: { claimId: 'dev_7', url: 'https://x.test/d', code: 'QQQ-777', expiresAt: '' } }));
    expect(store.getSnapshot().engineSignIn).toMatchObject({ kind: 'waiting', claimId: 'dev_7' });
  });

  it('cancels for every place at once', async () => {
    const { store, actions, transport } = inApp(() => undefined);
    await actions.engineSignIn();
    actions.engineSignInCancel();
    transport.close();
    expect(store.getSnapshot().engineSignIn).toEqual(IDLE);
  });
});

describe('the balance on the signed-in card (0.11.9)', () => {
  const SIGNED_IN = { kind: 'signed-in' as const, orgName: 'Northwind', keyHint: '••••f80a', detail: '' };
  const PAID = {
    welcome: null,
    weekly: null,
    included: { usd: 10, usedUsd: 3.2, resetsAt: '2026-11-01T00:00:00.000Z' },
    creditUsd: 25,
    topUps: true,
  };

  it('prints included usage and credit as two lines, never one sum, with the reset day in UTC', () => {
    expect(balanceLines(PAID)).toEqual([
      'Included usage: $3.20 of $10 used · resets Nov 1',
      'Credit: $25 left · does not expire',
    ]);
  });

  it('leaves out what the Gateway did not send, rather than printing $0', () => {
    expect(balanceLines(null)).toEqual([]);
    expect(balanceLines({ ...PAID, creditUsd: null })).toEqual(['Included usage: $3.20 of $10 used · resets Nov 1']);
    expect(balanceLines({ ...PAID, included: { ...PAID.included, resetsAt: null }, creditUsd: null })).toEqual([
      'Included usage: $3.20 of $10 used',
    ]);
  });

  it('shows Free its welcome credit and when it ends (pricing v2)', () => {
    expect(
      balanceLines({
        welcome: { remainingUsd: 4.12, expiresAt: '2026-11-12T00:00:00.000Z' },
        weekly: null,
        included: null,
        creditUsd: 0,
        topUps: false,
      }),
    ).toEqual(['Free credit: $4.12 of $5 left · until Nov 12']);
    // Used up: no line, rather than "$0 of $5".
    expect(balanceLines({ welcome: null, weekly: null, included: null, creditUsd: 0, topUps: false })).toEqual([]);
  });

  it('shows a weekly credit granted before v2 until it ends, never as topping up', () => {
    const lines = balanceLines({
      welcome: null,
      weekly: { amountUsd: 1, remainingUsd: 0.4, resetsAt: '2026-10-19T00:00:00.000Z' },
      included: null,
      creditUsd: null,
      topUps: false,
    });
    expect(lines).toEqual(['Weekly credit: $0.40 of $1 left · ends Oct 19']);
    expect(lines.join(' ')).not.toMatch(/tops up|this week/);
  });

  it('shows the lines and a Top up button on a plan that can top up', () => {
    const html = view(IDLE, 'inline', { account: SIGNED_IN, balance: PAID });
    expect(html).toContain('Included usage: $3.20 of $10 used · resets Nov 1');
    expect(html).toContain('Credit: $25 left · does not expire');
    expect(html).toContain('Top up');
  });

  it('has no Top up button for a plan that cannot, or when no balance was read', () => {
    expect(view(IDLE, 'inline', { account: SIGNED_IN, balance: { ...PAID, topUps: false } })).not.toContain('Top up');
    const none = view(IDLE, 'inline', { account: SIGNED_IN });
    expect(none).not.toContain('Top up');
    expect(none).not.toContain('Included usage');
  });
});
