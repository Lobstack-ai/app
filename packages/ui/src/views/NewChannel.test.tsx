import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { NewChannel } from './NewChannel.js';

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

function render(bots: Bot[], channels: Channel[] = []): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots, channels, view: { kind: 'new_channel' } });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <NewChannel />
    </RuntimeProvider>,
  );
}

describe('the new-channel form', () => {
  /*
   * An empty form cannot be submitted, and the reason is on screen rather than
   * behind a disabled button: a name is required by the daemon, and a member is
   * required by what a channel is for.
   */
  it('cannot be created empty', () => {
    const html = render([bot('bot_a', 'Ada')]);
    expect(html).toContain('disabled="">Create channel</button>');
    expect(html).toContain('Lower case, no spaces');
  });

  /* Membership is the point of the screen, so it says what ticking one does. */
  it('says what putting a bot in a channel actually does', () => {
    const html = render([bot('bot_a', 'Ada'), bot('bot_b', 'Iris')]);
    expect(html).toContain('Who is in it');
    expect(html).toContain('Ada');
    expect(html).toContain('Iris');
    expect(html).toContain('will offer these agents and no others');
  });

  /* A channel needs somebody in it, and with no bots there is nobody. */
  it('says so when there are no bots to put in it', () => {
    const html = render([]);
    expect(html).toContain('No agents yet.');
    expect(html).toContain('cannot be addressed');
  });
});
