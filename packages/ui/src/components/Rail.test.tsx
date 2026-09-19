import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Channel } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Rail } from './Rail.js';

/**
 * Rendered, not mounted -- the same trick ProviderPanel.test.tsx uses, and for
 * the same reason: this package has no DOM, and the properties worth asserting
 * here are all in the markup.
 */
function render(channels: Channel[]): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', channels });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Rail />
    </RuntimeProvider>,
  );
}

function channel(patch: Partial<Channel> = {}): Channel {
  return {
    id: 'ch_eng',
    workspaceId: 'ws',
    kind: 'channel',
    name: '#eng',
    memberBotIds: ['bot_repo'],
    createdAt: new Date().toISOString(),
    ...patch,
  };
}

describe('the rail, channels', () => {
  /*
   * The section used to be hidden when the workspace had none, which made the
   * existence of channels something you could only learn by already having
   * one. Now that one can be made from here, empty is a state worth showing.
   */
  it('shows the section, and the way to make one, with no channels at all', () => {
    const html = render([]);
    expect(html).toContain('Channels');
    expect(html).toContain('No channels yet.');
    expect(html).toContain('New channel');
  });

  it('lists a channel without repeating the hash the glyph already draws', () => {
    const html = render([channel()]);
    expect(html).toContain('>eng<');
    expect(html).not.toContain('#eng');
    expect(html).not.toContain('No channels yet.');
  });

  /* A DM is a bot row, not a channel row; it must not appear in both. */
  it('leaves DMs out of the channel list', () => {
    const html = render([channel({ id: 'ch_dm', kind: 'dm', name: 'Repo Watcher' })]);
    expect(html).toContain('No channels yet.');
  });
});
