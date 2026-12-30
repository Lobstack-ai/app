import { CHANNEL_TEAM_DEFAULTS, type Bot, type Thread } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { CrumbRename, TopBar, TopBarProvider } from './TopBar.js';

const ISO = '2026-11-04T09:00:00.000Z';
const bot = { id: 'bot_1', workspaceId: 'ws', name: 'Help Desk', archived: false, createdAt: ISO, updatedAt: ISO } as unknown as Bot;
const thread: Thread = {
  id: 'th_1',
  channelId: 'ch_1',
  title: '',
  runtimeSessionId: null,
  botId: 'bot_1',
  status: 'open',
  createdAt: ISO,
  lastActiveAt: ISO,
  skillHintDismissedAt: null,
};

function render(node: JSX.Element): string {
  const transport = new FixtureTransport();
  const store = new Store();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [bot],
    channels: [{ id: 'ch_1', workspaceId: 'ws', kind: 'dm', name: bot.name, ...CHANNEL_TEAM_DEFAULTS, memberBotIds: [bot.id], archived: false, createdAt: ISO }],
    view: { kind: 'thread', threadId: thread.id },
  });
  store.openThreadView({ thread, messages: [], runs: [], steps: [], toolCalls: [], approvals: [], artifacts: [], attachments: [] });
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <TopBarProvider>{node}</TopBarProvider>
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

describe('the agent name in the conversation header (UX 7)', () => {
  it('is a rename button, with the mark beside it still opening the profile', () => {
    const html = render(<TopBar />);
    expect(html).toContain('aria-label="Rename Help Desk"');
    expect(html).toContain('title="Click to rename"');
    expect(html).toContain('aria-label="Open Help Desk’s profile"');
  });

  it('turns into a field holding the current name', () => {
    const html = render(<CrumbRename crumb={{ id: 'bot', label: 'Help Desk', botId: 'bot_1' }} initialEditing />);
    expect(html).toContain('class="crumbs__input"');
    expect(html).toContain('value="Help Desk"');
    expect(html).toContain('aria-label="Agent name"');
  });
});
