import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AuthStatus } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { NotSignedIn, needsSignIn } from './NotSignedIn.js';

const SIGNED_OUT: AuthStatus = {
  authenticated: false,
  method: 'none',
  detail: 'Not signed in to Lobstack yet.',
};

function render(engine: string): string {
  const store = new Store();
  store.set({ engine, auth: SIGNED_OUT });
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <NotSignedIn />
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

describe('the sign-in gate', () => {
  it('leads with Log In with Lobstack, before any other way', () => {
    const html = render('lobstack');
    const signIn = html.indexOf('Log In with Lobstack');
    const other = html.indexOf('Other ways to run your agents');
    expect(signIn).toBeGreaterThan(-1);
    expect(other).toBeGreaterThan(signIn);
    expect(html).toContain('LobstackOS is free. Use a plan you already have, your own key, or a model on this computer. Lobstack’s own models come with a paid plan.');
  });

  it('keeps Copilot and your own key behind a quiet disclosure on a new install', () => {
    const html = render('lobstack');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('GitHub Copilot, your own key');
    // Folded: the picker is not rendered until asked for.
    expect(html).not.toContain('role="radiogroup"');
    // No Copilot-first wording anywhere on the page.
    expect(html).not.toMatch(/run on GitHub Copilot/);
  });

  it('opens the other ways for an install already on Copilot, where its error is quoted', () => {
    const html = render('copilot');
    expect(html).toContain('This install runs on GitHub Copilot');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain(SIGNED_OUT.detail);
    // The panel's own sign-in button is off here: one button leads, not two.
    expect(html.match(/Log In with Lobstack<\/button>/g) ?? []).toHaveLength(1);
  });
});

describe('when the gate comes down', () => {
  it('stands only on a definite no', () => {
    expect(needsSignIn(null)).toBe(false);
    expect(needsSignIn(SIGNED_OUT)).toBe(true);
    expect(needsSignIn({ authenticated: true, method: 'lobstack', detail: 'ok' })).toBe(false);
    // A model on this computer has nothing to sign in to, even while it is not running.
    expect(needsSignIn({ authenticated: false, method: 'local', detail: 'The local model isn’t running.' })).toBe(false);
  });

  it('comes down when the daemon says the engine changed and is signed in', () => {
    const store = new Store();
    store.set({ engine: 'lobstack', auth: SIGNED_OUT });
    expect(needsSignIn(store.getSnapshot().auth)).toBe(true);
    // What the daemon emits once a sign-in has stored the key and switched.
    store.handle('provider.changed', {
      engine: 'lobstack',
      auth: { authenticated: true, method: 'lobstack', detail: 'Signed in to Lobstack Gateway' },
    });
    expect(needsSignIn(store.getSnapshot().auth)).toBe(false);
  });

  it('comes down in the demo two seconds after Sign in, the way the daemon does it', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    transport.on('provider.changed', (d) => store.handle('provider.changed', d));
    store.set({ engine: 'lobstack', auth: SIGNED_OUT });

    const results: string[] = [];
    actions.onEngineSignInResult((r) => results.push(r.status));
    await actions.engineSignIn();
    const phase = store.getSnapshot().engineSignIn;
    expect(phase.kind === 'waiting' && phase.code).toBe('K7F-2QD');
    await new Promise((r) => setTimeout(r, 2100));

    expect(results).toEqual(['ready']);
    expect(needsSignIn(store.getSnapshot().auth)).toBe(false);
    transport.close();
  });
});
