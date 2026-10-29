import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Rail } from './Rail.js';

/**
 * The rail's order, top to bottom, after the 2026-10-01 rework.
 *
 * "More" folded eight rows and, open, pushed the channel list out of a
 * normal-height window. It is three rooms and Settings now, always visible,
 * and Approvals moved up under Home. These are the properties to keep.
 */

function render(): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', channels: [], bots: [] });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Rail />
    </RuntimeProvider>,
  );
}

const pos = (html: string, label: string): number => html.indexOf(`>${label}<`);

describe('the rail', () => {
  it('reads Home, Approvals, Library at the top', () => {
    const html = render();
    expect(pos(html, 'Home')).toBeGreaterThan(-1);
    expect(pos(html, 'Approvals')).toBeGreaterThan(pos(html, 'Home'));
    expect(pos(html, 'Library')).toBeGreaterThan(pos(html, 'Approvals'));
    // Above the lists, not at the foot of the rail.
    expect(pos(html, 'Approvals')).toBeLessThan(html.indexOf('Agents'));
  });

  it('ends in Apps & Skills, two rooms and Settings, with nothing folded', () => {
    const html = render();
    const foot = html.slice(html.indexOf('<footer'));
    expect(foot).not.toContain('>Tools<');
    for (const label of ['Apps &amp; Skills', 'Automations', 'Activity', 'Settings']) {
      expect(pos(foot, label)).toBeGreaterThan(-1);
    }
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
