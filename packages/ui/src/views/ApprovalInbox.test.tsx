import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalInbox } from './ApprovalInbox.js';

async function render(): Promise<{ html: string; store: Store }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  store.set({ view: { kind: 'approvals' } });
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalInbox />
    </RuntimeProvider>,
  );
  return { html, store };
}

describe('the Approvals inbox', () => {
  it('says what the page is for, and how many wait (the approved design, 2026-12-15)', async () => {
    const { html, store } = await render();
    expect(html).toContain('<h1 class="page__title">Approvals</h1>');
    expect(html).toContain('Your agents wait here before they spend money, send anything or change your work.');
    expect(html).toContain(`Waiting for you · ${store.getSnapshot().pendingApprovals.length}`);
  });

  it('one card per request: who asks on what, what it wants, one line more, and three answers', async () => {
    const { html } = await render();
    const cards = html.split('<article class="inbox-card').slice(1).map((c) => c.slice(0, c.indexOf('</article>')));
    expect(cards.length).toBeGreaterThan(3);
    for (const c of cards) {
      // The agent's Lob wearing the mark of what it runs on, then its name, then "Team · on <runtime> · <time>".
      expect(c).toContain('class="agent-on"');
      expect(c).toContain('class="agent-on__badge"');
      expect(c).toMatch(/class="inbox-card__meta">[^<]*on [A-Z][^<]*·/);
      expect(c).toContain('class="inbox-card__what"');
      // Approve is the only gold; Not now and See what it did are not.
      expect(c.match(/btn--yes/g)).toHaveLength(1);
      expect(c).toMatch(/class="btn btn--yes inbox-card__yes"[^>]*>Approve</);
      expect(c).toMatch(/class="btn inbox-card__no"[^>]*>Not Now</);
      expect(c).toMatch(/class="btn btn--quiet"[^>]*>See What It Did</);
    }
  });

  it('a request that is more than yes or no keeps its whole card', async () => {
    const { html } = await render();
    // A new trigger asks on or off (fixtures: "Set up an event: New shop order").
    expect(html).toContain('Approve, Leave It Off');
    expect(html).toContain('Approve and Turn It On');
  });

  it('has no row of keys above the cards: j/k, a, d and Enter are on the shortcuts sheet', async () => {
    const { html } = await render();
    expect(html).not.toContain('aria-label="Keyboard shortcuts"');
    expect(html).not.toContain('<kbd>a</kbd> approve');
    expect(html).not.toContain('<footer class="keys"');
  });
});

