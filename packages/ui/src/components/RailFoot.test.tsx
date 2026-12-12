import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Rail } from './Rail.js';
import { railState } from '../lib/railState.js';

/**
 * The rail's order, top to bottom (docs/design/dual-side-nav.md).
 *
 * "More" folded eight rows and, open, pushed the channel list out of a
 * normal-height window (2026-10-01). Since the dual side nav the rail is
 * eight places that never move -- the agent and team lists are in the panel
 * beside it -- and Settings at the foot. These are the properties to keep.
 */

function render(): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', channels: [], bots: [] });
  railState.choose('home');
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Rail />
    </RuntimeProvider>,
  );
}

const pos = (html: string, label: string): number => html.indexOf(`aria-label="${label}"`);

describe('the rail', () => {
  it('reads Home, Approvals, Agents, Teams, Library, Automations, Activity, Apps & Skills, in that order', () => {
    const rail = render().split('class="navpanel')[0]!;
    const order = ['Home', 'Approvals', 'Agents', 'Teams', 'Library', 'Automations', 'Activity', 'Apps &amp; Skills'];
    for (let i = 1; i < order.length; i += 1) {
      expect(pos(rail, order[i]!), order[i]).toBeGreaterThan(pos(rail, order[i - 1]!));
    }
  });

  it('ends in Settings, with nothing folded', () => {
    const html = render();
    const foot = html.slice(html.indexOf('class="rail-foot"'), html.indexOf('class="navpanel'));
    expect(pos(foot, 'Settings')).toBeGreaterThan(-1);
    expect(foot).not.toContain('>Tools<');
    expect(foot).not.toContain('>More<');
    expect(foot).not.toContain('aria-expanded');
  });

  it('no longer draws the mark: the menu bar is the window edge now', () => {
    expect(render()).not.toContain('rail-head');
  });

  it('no longer offers Repositories as a destination', () => {
    expect(render()).not.toContain('>Repositories<');
  });
});
