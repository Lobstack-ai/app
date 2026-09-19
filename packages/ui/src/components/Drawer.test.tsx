import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Drawer } from './Drawer.js';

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
    memberBotIds,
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
    drawer: { kind: 'channel', channelId: channel.id },
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Drawer />
    </RuntimeProvider>,
  );
}

describe('the channel drawer', () => {
  it('offers every bot, ticked according to membership', () => {
    const html = render(['bot_a', 'bot_b']);
    expect(html).toContain('#incidents');
    expect(html).toContain('2 bots in it');
    expect(html).toContain('Ada');
    expect(html).toContain('Iris');
    expect((html.match(/type="checkbox" checked=""/g) ?? []).length).toBe(2);
  });

  /* The checkbox is not decoration, so the copy says what it decides. */
  it('says what being in the channel is worth', () => {
    const html = render(['bot_a']);
    expect(html).toContain('@mention');
    expect(html).toContain('answered by nobody');
  });

  /*
   * `channel.update` would accept an empty member list -- the daemon has no
   * opinion -- and the result would be a channel nobody can be reached in, for
   * good, because no method deletes one. So the last member is held.
   */
  it('will not let the last member be removed', () => {
    const html = render(['bot_a']);
    expect(html).toContain('The last member stays.');
    expect(html).toContain('disabled="" checked=""');
  });
});
