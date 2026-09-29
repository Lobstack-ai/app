import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { BotIntro, ReadinessList } from './Readiness.js';

const bot: Bot = {
  id: 'bot_a',
  workspaceId: 'ws',
  name: 'Ada',
  role: 'reviews pull requests',
  systemPrompt: '',
  profileMd: '',
  modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
  connectorIds: [],
  skillIds: [],
  approvalPolicy: 'ask_on_write',
  budgetUsd: 0,
  repoId: null,
  avatar: null,
  archived: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function render(node: JSX.Element, authenticated: boolean): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    bots: [bot],
    auth: { authenticated, method: authenticated ? 'byok' : 'none', detail: authenticated ? 'OpenAI' : 'No key is set.' },
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>,
  );
}

describe('the readiness list', () => {
  it('names a signed-out engine as the block, with a button to fix it', () => {
    const html = render(<ReadinessList bot={bot} />, false);
    expect(html).toContain('ready--block');
    expect(html).toContain('No key is set.');
    expect(html).toContain('Set up engine');
  });

  it('reads as ready when nothing is wrong, and the compact form then shows nothing', () => {
    expect(render(<ReadinessList bot={bot} />, true)).toContain('Ada is ready to work');
    expect(render(<ReadinessList bot={bot} compact />, true)).toBe('');
  });
});

describe('a new conversation', () => {
  it('opens on who the bot is, what it can do, and things to ask', () => {
    const html = render(<BotIntro bot={bot} />, true);
    expect(html).toContain('reviews pull requests');
    expect(html).toContain('What it can do');
    expect(html).toContain('Try asking');
    expect(html).toContain('class="starter"');
    // Nothing bound, so it says so and offers the way to change that.
    expect(html).toContain('can search and read the web, but can&#x27;t touch your tools yet');
  });
});
