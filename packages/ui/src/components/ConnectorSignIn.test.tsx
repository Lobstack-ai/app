import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import type { ConnectorCatalogEntry } from '@harness/core';
import { BotBrowserSignIn, ConnectorSignIn } from './ConnectorSignIn.js';

const hosted = (over: Partial<ConnectorCatalogEntry> = {}): ConnectorCatalogEntry => ({
  kind: 'notion-hosted',
  label: 'Notion',
  blurb: 'Pages and databases.',
  transport: 'http',
  url: 'https://mcp.notion.com/mcp',
  fields: [],
  sampleTools: [],
  category: 'work',
  auth: 'signin',
  status: 'available',
  useCases: ['operations'],
  risk: 'writes',
  tier: 'core',
  examples: ['a', 'b', 'c'],
  ...over,
});

function render(el: JSX.Element, catalog: ConnectorCatalogEntry[] = []): string {
  const store = new Store();
  store.setCatalog(catalog);
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
}

describe('signing in to a connector', () => {
  it('offers the GitHub CLI login even before the relay has answered', () => {
    const html = render(<ConnectorSignIn kind="github" onDone={() => undefined} />);
    expect(html).toContain('Use my GitHub CLI login');
  });

  it('offers nothing for a kind with no sign-in, so the token form stands alone', () => {
    expect(render(<ConnectorSignIn kind="stripe" onDone={() => undefined} />)).toBe('');
  });

  it('offers standard sign-in for a hosted server, with no relay to ask', () => {
    const html = render(<ConnectorSignIn kind="notion-hosted" onDone={() => undefined} />, [hosted()]);
    expect(html).toContain('Sign in with Notion');
  });

  it('holds the button until a required setting is filled in, and says which', () => {
    const html = render(
      <ConnectorSignIn kind="notion-hosted" blocked="Fill in Project ref first." onDone={() => undefined} />,
      [hosted()],
    );
    expect(html).toContain('disabled');
    expect(html).toContain('Fill in Project ref first.');
  });

  it('offers no sign-in for a hosted server still waiting on its vendor', () => {
    const html = render(<ConnectorSignIn kind="vercel" onDone={() => undefined} />, [
      hosted({ kind: 'vercel', label: 'Vercel', status: 'requested', pendingNote: 'Waiting.' }),
    ]);
    expect(html).toBe('');
  });

  it('signs one bot in to a website from its own profile, with no connector', () => {
    const html = render(<BotBrowserSignIn bot={{ id: 'bot_1', name: 'Research' }} />);
    expect(html).toContain('Sign in to a website');
    expect(html).toContain('as Research');
    expect(html).not.toMatch(/connector/i);
  });
});
