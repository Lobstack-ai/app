import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Channel } from '@harness/core';
import type { ReactNode } from 'react';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Rail } from './Rail.js';
import { railState } from '../lib/railState.js';
import { TopBar, TopBarProvider } from './TopBar.js';
import { AdvancedSection } from '../views/Settings.js';
import { roomLabel } from '../lib/sections.js';

/**
 * What simple mode hides, and that advanced mode hides none of it: the same
 * screens rendered both ways.
 */

const channel: Channel = {
  id: 'ch_eng',
  workspaceId: 'ws',
  kind: 'channel',
  name: '#eng',
  ...CHANNEL_TEAM_DEFAULTS,
  memberBotIds: [],
  archived: false,
  createdAt: '2026-10-25T09:00:00.000Z',
};

function render(node: ReactNode, simple: boolean, channels: Channel[] = [channel]): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', channels, bots: [], repos: [], reposLoaded: true, simple });
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

describe('the rail', () => {
  /* "Teams" with its "+" even before there is one: starting a team has one obvious way in, in both modes. */
  it('in simple mode: agents, Teams with a way to start one, and one Apps row in place of Tools', () => {
    railState.choose('teams');
    const html = render(<Rail />, true, []);
    expect(html).toContain('Agents');
    expect(html).toContain('>Teams<');
    expect(html).toContain('aria-label="Start a team"');
    expect(html).not.toContain('Channels');
    // "Apps", not "Connect Apps" with suggested marks: agents ask for an app when a task needs one (UX 10).
    expect(html).toContain('aria-label="Apps &amp; Skills"');
    expect(html).not.toContain('Connect Apps');
    expect(html).not.toContain('rail-apps');
    expect(html).not.toContain('>Tools<');
    // Automations, Activity and Settings stay.
    for (const label of ['Automations', 'Activity', 'Settings', 'Home', 'Approvals', 'Library']) expect(html, label).toContain(label);
  });

  /* A channel is a team with a home (agent channels, step 6): the ones you have are one click away, and the "+" starts another. */
  it('in simple mode: the teams that exist, and the way to start one', () => {
    railState.choose('teams');
    const html = render(<Rail />, true);
    expect(html).toContain('>Teams<');
    expect(html).toContain('>eng<');
    expect(html).toContain('aria-label="Start a team"');
    expect(html).not.toContain('No teams yet');
  });

  it('in advanced mode: Teams, and Apps & Skills where Tools was', () => {
    const html = render(<Rail />, false);
    expect(html).toContain('>Teams<');
    expect(html).toContain('aria-label="Apps &amp; Skills"');
    expect(html).not.toContain('>Tools<');
    expect(html).not.toContain('Connect Apps');
  });
});

describe('the top bar', () => {
  it('has no Terminal or Canvas button in simple mode, and both in advanced', () => {
    const bar = (
      <TopBarProvider>
        <TopBar />
      </TopBarProvider>
    );
    expect(render(bar, true)).not.toContain('Terminal');
    expect(render(bar, true)).not.toContain('Canvas');
    expect(render(bar, false)).toContain('Terminal');
    expect(render(bar, false)).toContain('Canvas');
  });
});

describe('Settings → Show advanced', () => {
  it('is off in simple mode and on in advanced', () => {
    expect(render(<AdvancedSection />, true)).toContain('aria-checked="false"');
    expect(render(<AdvancedSection />, false)).toContain('aria-checked="true"');
    expect(render(<AdvancedSection />, true)).toContain('Show advanced');
  });
});

describe('rooms keep their names in simple mode', () => {
  it('relabels only Runs, which in Simple is the timeline of what got done (UX 15)', () => {
    expect(roomLabel('automations', 'Automations', true)).toBe('Automations');
    expect(roomLabel('runs', 'Runs', true)).toBe('What got done');
    expect(roomLabel('runs', 'Runs', false)).toBe('Runs');
  });
});
