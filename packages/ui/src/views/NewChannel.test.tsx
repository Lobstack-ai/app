import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { NewChannel } from './NewChannel.js';
import { TEAM_TEMPLATES, teamAgentNames } from '@harness/core';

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

function render(bots: Bot[], channels: Channel[] = [], simple = false): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots, channels, simple, view: { kind: 'new_channel' } });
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

describe('start from a team (agent channels, step 9)', () => {
  it('offers the four teams above the blank form, each with its agents', () => {
    const html = render([bot('bot_a', 'Ada')]);
    expect(html).toContain('Start from a team');
    for (const team of TEAM_TEMPLATES) {
      expect(html).toContain(`>${team.name}</span>`);
      for (const n of teamAgentNames(team)) expect(html).toContain(n);
    }
    expect(html.indexOf('Start from a team')).toBeLessThan(html.indexOf('Or make an empty channel'));
    expect(html).not.toMatch(/\bbots?\b/i);
  });

  it('is only the teams in Simple mode', () => {
    const html = render([bot('bot_a', 'Ada')], [], true);
    expect(html).toContain('Start a team');
    expect(html).toContain('Finance');
    expect(html).not.toContain('Create channel');
    expect(html).not.toContain('Who is in it');
  });

  it('team.create in the fixtures makes the channel the daemon would', async () => {
    const transport = new FixtureTransport();
    const made = await transport.request('team.create', { templateId: 'finance' });
    expect(made.channel).toMatchObject({ kind: 'channel', name: 'finance', proactive: true, leadBotId: made.bots[0]!.id });
    expect(made.bots[0]!.name).toBe('Ledger');
    expect(made.channel.brief?.facts.map((f) => f.text)).toEqual(TEAM_TEMPLATES[1]!.facts);
    const again = await transport.request('team.create', { templateId: 'finance' });
    expect(again.channel.name).toBe('finance-2');
    expect(again.bots.map((b) => b.id)).toEqual(made.bots.map((b) => b.id));
  });
});
