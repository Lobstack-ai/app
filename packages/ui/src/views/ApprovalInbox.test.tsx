import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalInbox } from './ApprovalInbox.js';

async function render(): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  store.set({ view: { kind: 'approvals' } });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalInbox />
    </RuntimeProvider>,
  );
}

describe('the Approvals inbox', () => {
  it('names the agent once per group: its cards have no face or name of their own', async () => {
    const html = await render();
    const groups = html.split('<section class="inbox-group inbox-fold').slice(1);
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) {
      expect(g).toContain('inbox-group__name');
      // Every generic card in the group draws the grouped head, never the full one.
      expect(g).not.toContain('<header class="apr__head">');
    }
    expect(html).toContain('apr__head--grouped');
  });

  it('says its keys under the title, where they are seen on arrival (UX 23)', async () => {
    const html = await render();
    const head = html.slice(html.indexOf('<header class="page__head">'), html.indexOf('</header>', html.indexOf('<header class="page__head">')));
    expect(head).toContain('aria-label="Keyboard shortcuts"');
    expect(head).toContain('<kbd>j</kbd><kbd>k</kbd> move');
    expect(head).toContain('<kbd>a</kbd> approve');
    expect(head).toContain('<kbd>d</kbd> deny');
    expect(html).not.toContain('<footer class="keys"');
  });
});

