import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ChannelPage } from './ChannelPage.js';

function bot(id: string, name: string): Bot {
  return {
    id,
    workspaceId: 'ws',
    name,
    role: '',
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
  };
}

function render(memberBotIds: string[]): string {
  const channel: Channel = {
    id: 'ch_x',
    workspaceId: 'ws',
    kind: 'channel',
    name: 'incidents',
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds,
    archived: false,
    createdAt: new Date().toISOString(),
  };
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [bot('bot_a', 'Ada'), bot('bot_b', 'Iris')],
    channels: [channel],
    view: { kind: 'channel', channelId: channel.id },
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ChannelPage channelId={channel.id} />
    </RuntimeProvider>,
  );
}

describe('a channel page', () => {
  it('draws the name with one hash, whatever is stored', () => {
    expect(render(['bot_a'])).toContain('#incidents');
  });

  /*
   * Who is in the channel is the headline, because it is what decides who can
   * be spoken to: the daemon resolves an @mention against the member list and
   * nothing else.
   */
  it('names the members and what membership buys them', () => {
    const html = render(['bot_a', 'bot_b']);
    expect(html).toContain('Ada, Iris');
    expect(html).toContain('@mention');
    expect(html).toContain('No other agent can.');
  });

  /*
   * The daemon will create a memberless channel and the CLI or another client
   * can, so this screen has to make sense of one rather than pretend it cannot
   * exist -- and it cannot offer a thread nobody could start.
   */
  it('says plainly when nobody is in it, and offers no thread', () => {
    const html = render([]);
    expect(html).toContain('Nobody is in this channel');
    expect(html).toContain('disabled=""');
    expect(html).toContain('Add an agent to this channel first.');
  });
});
