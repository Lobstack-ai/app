import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import {
  IDLE,
  WELCOME_LINE,
  afterResult,
  connectedLine,
  creditLine,
  waitingFor,
  type SignInPhase,
} from '../lib/lobstackSignIn.js';
import { LobstackSignIn, LobstackSignInView } from './LobstackSignIn.js';

const noop = (): void => undefined;

function view(phase: SignInPhase, variant: 'hero' | 'inline' = 'hero'): string {
  return renderToStaticMarkup(
    <LobstackSignInView phase={phase} variant={variant} onStart={noop} onReopen={noop} onCancel={noop} />,
  );
}

const WAITING = waitingFor({
  claimId: 'dev_1',
  url: 'https://www.lobstack.ai/device?claim=abc',
  code: 'K7F-2QD',
  expiresAt: '2026-09-28T12:10:00.000Z',
});

describe('the Sign in with Lobstack button', () => {
  it('leads with one button and the line about what it costs', () => {
    const html = view(IDLE);
    expect(html).toContain('Sign in with Lobstack');
    expect(html).toContain(WELCOME_LINE);
    // Phrased as what new accounts get: the credit can be withheld past a cap.
    expect(WELCOME_LINE).toMatch(/^Free to start — new accounts get/);
  });

  it('waits with the code large, a way back to the page, and a way out', () => {
    const html = view(WAITING);
    expect(html).toContain('Finish in your browser');
    expect(html).toContain('K7F-2QD');
    expect(html).toContain('lsi__code');
    expect(html).toContain('Check it matches the code on the page');
    expect(html).toContain('Open the page again');
    expect(html).toContain('Cancel');
    expect(html).not.toContain('Sign in with Lobstack');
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

  it('shows a failure beside the button, which stays pressable', () => {
    const html = view({ kind: 'failed', message: 'Could not reach Lobstack at https://www.lobstack.ai: offline' });
    expect(html).toContain('Could not reach Lobstack');
    expect(html).toContain('Sign in with Lobstack');
    expect(html).not.toContain(WELCOME_LINE);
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
    expect(html).toContain('Sign in with Lobstack');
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
