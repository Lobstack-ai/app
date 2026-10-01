import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { TastePanel, plain } from './TastePanel.js';

describe('taste in the app', () => {
  it('lists suggestions with their evidence, and keeping one makes it kept taste', async () => {
    const transport = new FixtureTransport();
    const before = await transport.request('taste.list', { botId: 'bot_ledger' });
    expect(before.proposals.map((p) => p.text)).toContain('Keep it short: cut what is not needed.');
    expect(before.events.length).toBeGreaterThan(0);
    expect(before.kept.map((m) => plain(m.text))).toEqual(['Lead with the number, then the reason.']);
    await transport.request('taste.keep', { proposalId: 'tst_demo_short' });
    const after = await transport.request('taste.list', { botId: 'bot_ledger' });
    expect(after.proposals.find((p) => p.id === 'tst_demo_short')?.status).toBe('kept');
    expect(after.kept.map((m) => plain(m.text))).toContain('Keep it short: cut what is not needed.');
  });

  it('draws the panel', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <TastePanel botId="bot_ledger" who="Ledger" />
      </RuntimeProvider>,
    );
    expect(html).toContain('Look for Patterns Now');
  });
});
