import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Channel, ChannelOverview } from '@harness/core';
import type { ReactNode } from 'react';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ChannelTeamBarView } from '../components/ChannelTeam.js';
import { ChannelHome } from './ChannelPage.js';

/*
 * A channel's home (agent channels, step 6), and the team strip and tray in
 * a channel conversation's header (steps 7-8). Rendered from the fixtures'
 * #ops, whose overview has one approval and one question waiting, Ledger and
 * Inbox Triage at work, Repo Watcher stopped on you and Pipeline free.
 */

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

async function ops(simple: boolean): Promise<{ html: (node: (o: ChannelOverview, c: Channel) => ReactNode) => string; overview: ChannelOverview }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.applyBootstrap(await transport.request('system.bootstrap', {}));
  store.set({ ready: true, status: 'open', simple, view: { kind: 'channel', channelId: 'ch_ops' } });
  const overview = await transport.request('channel.overview', { channelId: 'ch_ops' });
  const channel = store.getSnapshot().channels.find((c) => c.id === 'ch_ops')!;
  return {
    overview,
    html: (node) =>
      renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node(overview, channel)}</RuntimeProvider>),
  };
}

describe("the fixtures' #ops overview", () => {
  it('has an approval and a question waiting, and one member of each kind', async () => {
    const { overview } = await ops(true);
    expect(overview.waiting.map((w) => w.kind)).toEqual(['approval', 'question']);
    const status = Object.fromEntries(overview.members.map((m) => [m.botId, m.activity?.state ?? (m.waiting ? 'waiting' : 'free')]));
    expect(status).toEqual({ bot_repo: 'waiting', bot_triage: 'working', bot_ledger: 'working', bot_sales: 'free' });
    /* Pipeline's offer in "Who is late paying?" is not a question waiting on you. */
    expect(overview.waiting.some((w) => w.kind === 'question' && w.botId === 'bot_sales')).toBe(false);
  });
});

describe('a channel home', () => {
  it('says what the team is for, and has a box to ask it', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toContain('#ops');
    expect(html).toContain('Keep the money side of Northwind running');
    expect(html).toContain('placeholder="Ask the team…"');
    expect(html).toContain('The agent whose job it is answers, Ledger otherwise.');
  });

  it('draws each member with its live line, the lead marked', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    for (const name of ['Ledger', 'Inbox Triage', 'Repo Watcher', 'Pipeline']) expect(html, name).toContain(name);
    expect(html).toContain('>Lead<');
    expect(html).toContain('Working on Kettle &amp; Co want a later due date');
    /* Its latest step, in plain words (stepLabel reads update_brief's arguments). */
    expect(html).toContain('Added an open question');
    expect(html).toContain('Waiting on you');
    expect(html).toContain('>Free<');
  });

  it('lists what is waiting on you: the approval card and the question with its way to answer', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toContain('Re-run Tuesday’s payout export');
    expect(html).toContain('Want me to re-run Tuesday’s export and draft the two replies?');
    expect(html).toContain('placeholder="Answer Ledger…"');
  });

  it('shows the brief, with who wrote each note in Advanced only', async () => {
    const simple = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(simple).toContain('Invoice copies go out as a Stripe link');
    expect(simple).toContain('Add a decision');
    expect(simple).not.toContain('brief-item__by');
    const advanced = (await ops(false)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(advanced).toContain('brief-item__by');
    expect(advanced).toMatch(/>You · /);
  });

  it('has the speak-up switch, on for #ops, and its conversations', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toMatch(/aria-label="Agents speak up"[^>]*checked=""|checked=""[^>]*aria-label="Agents speak up"/);
    expect(html).toContain('Who is late paying?');
    expect(html).toContain('Month-end check');
  });

  it('has the daily summary switch, on for #ops, and yesterday’s summary among its conversations', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toMatch(/aria-label="Daily summary"[^>]*checked=""|checked=""[^>]*aria-label="Daily summary"/);
    expect(html).toContain('Nothing is posted on a quiet day.');
    expect(html).toContain('Daily summary for #ops');
  });

  /*
   * The daemon will create a memberless channel and the CLI or another client
   * can, so this screen has to make sense of one -- and it cannot offer a box
   * nobody could answer.
   */
  it('says plainly when nobody is on the team, and the ask box is off', () => {
    const channel: Channel = {
      id: 'ch_x',
      workspaceId: 'ws',
      kind: 'channel',
      name: 'incidents',
      ...CHANNEL_TEAM_DEFAULTS,
      memberBotIds: [],
      archived: false,
      createdAt: new Date().toISOString(),
    };
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({ ready: true, status: 'open', bots: [bot('bot_a', 'Ada')], channels: [channel], view: { kind: 'channel', channelId: channel.id } });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ChannelHome channel={channel} overview={{ channel, threads: [], waiting: [], members: [] }} />
      </RuntimeProvider>,
    );
    expect(html).toContain('#incidents');
    expect(html).toContain('Nobody is on this team yet');
    expect(html).toContain('Add an agent to this team first.');
    expect(html).toContain('disabled=""');
    expect(html).toContain('Say what this team is for');
  });
});

describe('the team strip in a channel conversation', () => {
  it('one face per member with what it is doing, and "Waiting on you (2)"', async () => {
    const html = (await ops(true)).html((o) => <ChannelTeamBarView overview={o} />);
    expect(html).toContain('aria-label="Repo Watcher, needs you"');
    expect(html).toContain('aria-label="Ledger, working"');
    expect(html).toContain('aria-label="Pipeline, free"');
    expect(html).toContain('Waiting on you (2)');
  });

  it("a member's card says what it is doing, where, and opens it", async () => {
    const html = (await ops(true)).html((o) => <ChannelTeamBarView overview={o} initialOpen="bot_triage" />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Working on Kettle &amp; Co want a later due date');
    expect(html).toContain('Added an open question');
    expect(html).toContain('>Open<');
    expect(html).toContain('Message Inbox Triage directly');
  });

  it('the tray holds the same items as the home', async () => {
    const html = (await ops(true)).html((o) => <ChannelTeamBarView overview={o} initialOpen="tray" />);
    expect(html).toContain('Waiting on you in #ops');
    expect(html).toContain('Re-run Tuesday’s payout export');
    expect(html).toContain('Want me to re-run Tuesday’s export and draft the two replies?');
  });

  it('overflows past four faces as "+N"', async () => {
    const { overview, html } = await ops(true);
    const many = { ...overview, members: [...overview.members, { botId: 'bot_x', activity: null, waiting: 0 }] };
    const out = html(() => <ChannelTeamBarView overview={many} />);
    expect(out).toContain('+2');
    expect(out.match(/team-strip__face/g)).toHaveLength(3);
  });
});
