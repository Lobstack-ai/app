import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Rail } from './Rail.js';

/**
 * Rendered, not mounted -- the same trick ProviderPanel.test.tsx uses, and for
 * the same reason: this package has no DOM, and the properties worth asserting
 * here are all in the markup.
 */
function render(channels: Channel[], bots: Bot[] = [], reposLoaded = true): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', channels, bots, repos: [], reposLoaded });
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
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds: ['bot_repo'],
    archived: false,
    createdAt: new Date().toISOString(),
    ...patch,
  };
}

function bot(patch: Partial<Bot> = {}): Bot {
  return {
    id: 'bot_repo',
    workspaceId: 'ws',
    name: 'Repo Watcher',
    role: 'Watches the repo',
    systemPrompt: '',
    profileMd: '',
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
    connectorIds: [],
    skillIds: [],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 20,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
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
    expect(html).toContain('No channels yet');
    // The heading's own `+`, named for anything that cannot see a glyph.
    expect(html).toContain('aria-label="New channel"');
  });

  /*
   * The add button is in the heading, not under the list.
   *
   * Under the list its position depended on how many channels you had, and
   * past about eight it was below the fold -- so the way to make the ninth was
   * the one control you had to scroll to find.
   */
  it('keeps the way to add one in the heading, whatever the list is doing', () => {
    const withMany = render([
      channel({ id: 'ch_1', name: 'one' }),
      channel({ id: 'ch_2', name: 'two' }),
      channel({ id: 'ch_3', name: 'three' }),
    ]);
    expect(withMany).toContain('aria-label="New channel"');
    // And it sits inside the heading row rather than after the rows.
    expect(withMany.indexOf('aria-label="New channel"')).toBeLessThan(withMany.indexOf('>one<'));
  });

  it('lists a channel without repeating the hash the glyph already draws', () => {
    const html = render([channel()]);
    expect(html).toContain('>eng<');
    expect(html).not.toContain('#eng');
    expect(html).not.toContain('No channels yet');
  });

  /* A DM is a bot row, not a channel row; it must not appear in both. */
  it('leaves DMs out of the channel list', () => {
    const html = render([channel({ id: 'ch_dm', kind: 'dm', name: 'Repo Watcher' })]);
    expect(html).toContain('No channels yet');
  });

  /*
   * A deleted channel is flagged, not dropped -- its threads and messages
   * stay in the store for anyone who still has them open -- so the rail has
   * to filter it out itself rather than trusting an empty list back.
   */
  it('leaves an archived channel out of the rail', () => {
    const html = render([channel({ archived: true })]);
    expect(html).toContain('No channels yet');
    expect(html).not.toContain('>eng<');
  });
});

describe('the rail, bots', () => {
  /*
   * Same story as channels: `bot.archive` flags the row so its threads stay
   * readable, so the rail is what has to know an archived bot no longer
   * belongs in the list a right-click "Delete" was chosen from.
   */
  it('leaves an archived bot out of the rail', () => {
    const html = render([], [bot({ archived: true })]);
    expect(html).not.toContain('Repo Watcher');
    expect(html).toContain('No agents yet');
  });

  it('lists an active bot', () => {
    const html = render([], [bot()]);
    expect(html).toContain('Repo Watcher');
  });
});

describe('a bot that is not ready', () => {
  /* Bound to a repository that is gone: it cannot run the commands it was set
     up for, and the rail says so before anybody asks it to. */
  it('shows a not-ready ring in the rail instead of the idle dot', () => {
    const html = render([], [bot({ repoId: 'repo_gone' })]);
    expect(html).toContain('pip--blocked');
    expect(html).toContain('Not ready');
  });

  /* The same bot before the repository list has arrived is unknown, not
     broken: the cold-start bug marked every bound bot "Not ready" here. */
  it('does not call a bound bot not ready before the repository list has arrived', () => {
    const html = render([], [bot({ repoId: 'repo_gone' })], false);
    expect(html).not.toContain('pip--blocked');
    expect(html).not.toContain('Not ready');
  });

  it('shows the ordinary idle dot for a bot with nothing wrong', () => {
    const html = render([], [bot()]);
    expect(html).not.toContain('pip--blocked');
  });
});
