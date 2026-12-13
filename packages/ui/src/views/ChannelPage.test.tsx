import { CHANNEL_TEAM_DEFAULTS, teamTemplate } from '@harness/core';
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

async function ops(simple: boolean): Promise<{ html: (node: (o: ChannelOverview, c: Channel) => ReactNode) => string; overview: ChannelOverview; store: Store; transport: FixtureTransport }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.applyBootstrap(await transport.request('system.bootstrap', {}));
  store.set({ ready: true, status: 'open', simple, view: { kind: 'channel', channelId: 'ch_ops' } });
  const overview = await transport.request('channel.overview', { channelId: 'ch_ops' });
  const channel = store.getSnapshot().channels.find((c) => c.id === 'ch_ops')!;
  return {
    overview,
    store,
    transport,
    html: (node) =>
      renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node(overview, channel)}</RuntimeProvider>),
  };
}

describe("the fixtures' #ops overview", () => {
  it('has an approval and two questions waiting (one with choices), and one member of each kind', async () => {
    const { overview } = await ops(true);
    expect(overview.waiting.map((w) => w.kind)).toEqual(['approval', 'question', 'question']);
    expect(overview.waiting.some((w) => w.kind === 'question' && w.choices.length === 3)).toBe(true);
    const status = Object.fromEntries(overview.members.map((m) => [m.botId, m.activity?.state ?? (m.waiting ? 'waiting' : 'ready')]));
    expect(status).toEqual({ bot_repo: 'waiting', bot_triage: 'working', bot_ledger: 'working', bot_sales: 'ready' });
    /* Pipeline's offer in "Who is late paying?" is not a question waiting on you. */
    expect(overview.waiting.some((w) => w.kind === 'question' && w.botId === 'bot_sales')).toBe(false);
  });
});

describe('a channel home', () => {
  it('says what the team is for, and has a box to ask it', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toContain('#ops');
    expect(html).toContain('Keep the money side of Northwind running');
    expect(html).toContain('placeholder="Ask your team anything…"');
    expect(html).toContain('If it’s nobody’s job in particular, Ledger does.');
  });

  it('draws each member with its live line, the lead marked', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    for (const name of ['Ledger', 'Inbox Triage', 'Repo Watcher', 'Pipeline']) expect(html, name).toContain(name);
    expect(html).toContain('>Lead<');
    expect(html).toContain('Working on “Kettle &amp; Co want a later due date”');
    /* Its latest step, in plain words (stepLabel reads update_brief's arguments). */
    expect(html).toContain('Added an open question');
    expect(html).toContain('Waiting on you');
    expect(html).toContain('>Ready<');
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

  it('has the offer-to-help switch, on for #ops, and its conversations', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toMatch(/aria-label="Agents offer to help"[^>]*checked=""|checked=""[^>]*aria-label="Agents offer to help"/);
    expect(html).toContain('Who is late paying?');
    expect(html).toContain('Month-end check');
  });

  it('has the daily summary switch, on for #ops, and yesterday’s summary among its conversations', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toMatch(/aria-label="Daily summary"[^>]*checked=""|checked=""[^>]*aria-label="Daily summary"/);
    expect(html).toContain('Nothing is posted on a quiet day.');
    expect(html).toContain('Daily summary for #ops');
  });

  /* Add and remove where the team is, not in a checklist drawer (UX pass, 2026-10-30). */
  it('manages the team on its cards: a "⋯" per agent and an "Add an agent" place', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    expect(html).toContain('aria-label="Ledger: more"');
    expect(html).toContain('aria-label="Add an agent to the team"');
    expect(html).toContain('Add an agent');
    expect(html).not.toContain('>Members<');
  });

  it('says an approval waiting on you in plain words in Advanced too', async () => {
    const html = (await ops(false)).html((o, c) => <ChannelHome channel={c} overview={o} />);
    // UX 15: the plain card leads with its sentence; the tool is behind Show details.
    expect(html).toContain('Show details');
    expect(html).not.toContain('github/rerun_workflow');
    expect(html).toContain('Open the conversation');
  });

  it('leaves "Waiting on you" out when nothing is', async () => {
    const html = (await ops(true)).html((o, c) => <ChannelHome channel={c} overview={{ ...o, waiting: [] }} />);
    expect(html).not.toContain('aria-label="Waiting on you"');
    expect(html).toContain('Team notes');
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
    expect(html).toContain('>Incidents<');
    expect(html).toContain('Nobody is on this team yet');
    expect(html).toContain('Add an agent to this team first.');
    expect(html).toContain('disabled=""');
    expect(html).toContain('Say what this team is for');
  });
});

describe('the team strip in a channel conversation', () => {
  it('one face per member with what it is doing, and "Waiting on you" with its count', async () => {
    const html = (await ops(true)).html((o) => <ChannelTeamBarView overview={o} />);
    expect(html).toContain('aria-label="Repo Watcher, needs you"');
    expect(html).toContain('aria-label="Ledger, working"');
    expect(html).toContain('aria-label="Pipeline, ready"');
    expect(html).toContain('aria-label="Waiting on you: 3"');
    expect(html).toContain('<span class="team-waiting__n">3</span>');
  });

  it("a member's card says what it is doing, where, and opens it", async () => {
    const html = (await ops(true)).html((o) => <ChannelTeamBarView overview={o} initialOpen="bot_triage" />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Working on “Kettle &amp; Co want a later due date”');
    expect(html).toContain('Added an open question');
    expect(html).toContain('>Open<');
    expect(html).toContain('Message Inbox Triage directly');
  });

  it('a card has Open even for the conversation it is working in, and puts a title in quotes', async () => {
    const { overview, html, store, transport } = await ops(true);
    const triage = overview.members.find((m) => m.botId === 'bot_triage')!;
    const repo = overview.members.find((m) => m.botId === 'bot_repo')!;
    /* In the very conversation Inbox Triage is working in. */
    store.openThreadView(await transport.request('thread.get', { threadId: triage.activity!.threadId }));
    expect(store.getSnapshot().thread?.id).toBe(triage.activity!.threadId);
    const here = html(() => <ChannelTeamBarView overview={overview} initialOpen="bot_triage" />);
    expect(here).toContain('>Open<');
    const waiting = html(() => <ChannelTeamBarView overview={overview} initialOpen="bot_repo" />);
    expect(waiting).toMatch(/In “[^”]+”/);
    expect(triage.activity?.threadId).toBeTruthy();
    expect(repo.activity?.state).toBe('waiting');
  });

  it('the tray holds the same items as the home', async () => {
    const html = (await ops(true)).html((o) => <ChannelTeamBarView overview={o} initialOpen="tray" />);
    expect(html).toContain('Waiting on you in Ops');
    // Who is working and who waits on you, in words; the faces carry no presence dots of their own.
    expect(html).toContain('2 working · 1 waiting on you');
    expect(html).not.toContain('team-pip');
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

/* Last: it changes the fixtures' module-level data (a new message and run in #ops). */
describe('answering a question with choices from Waiting on you', () => {
  it('draws the choices, and a click sends it to that agent and takes it off the list', async () => {
    const { overview, html, store, transport } = await ops(true);
    const q = overview.waiting.find((w) => w.kind === 'question' && w.choices.length > 0);
    if (!q || q.kind !== 'question') throw new Error('no question with choices in #ops');
    const out = html((o, c) => <ChannelHome channel={c} overview={o} />);
    for (const choice of q.choices) expect(out).toContain(`>${choice}</button>`);

    /* What a choice's click does (QuestionItem: actions.answerIn to the agent that asked). */
    const actions = new Actions(store, transport);
    expect(await actions.answerIn(q.threadId, q.choices[0]!, q.botId)).toBe(true);
    const thread = await transport.request('thread.get', { threadId: q.threadId });
    const mine = thread.messages.filter((m) => m.authorKind === 'human').at(-1)!;
    expect(mine.bodyMd).toBe(q.choices[0]);
    expect(thread.messages.at(-1)!.authorId).toBe(q.botId);
    const after = await transport.request('channel.overview', { channelId: 'ch_ops' });
    expect(after.waiting.some((w) => w.kind === 'question' && w.messageId === q.messageId)).toBe(false);
  });
});

describe('what to ask next (UX 8)', () => {
  it("a new team's home offers its template's next questions under the Ask box", async () => {
    const { html } = await ops(true);
    const sales: Channel = { ...CHANNEL_TEAM_DEFAULTS, id: 'ch_sales', workspaceId: 'ws', kind: 'channel', name: 'sales', memberBotIds: ['bot_ledger'], archived: false, createdAt: new Date().toISOString(), purpose: teamTemplate('sales')!.purpose };
    const out = html((o) => <ChannelHome channel={sales} overview={{ ...o, channel: sales, threads: [], waiting: [] }} />);
    expect(out).toContain('aria-label="Things to ask"');
    for (const q of teamTemplate('sales')!.next) expect(out).toContain(`>${q}</button>`);
  });

  it('hides them once the team has conversations, and while they are loading', async () => {
    const { html } = await ops(true);
    const sales: Channel = { ...CHANNEL_TEAM_DEFAULTS, id: 'ch_sales', workspaceId: 'ws', kind: 'channel', name: 'sales', memberBotIds: ['bot_ledger'], archived: false, createdAt: new Date().toISOString() };
    const busy = html((o) => <ChannelHome channel={sales} overview={{ ...o, channel: sales }} />);
    expect(busy).not.toContain('Things to ask');
    const loading = html(() => <ChannelHome channel={sales} overview={null} />);
    expect(loading).not.toContain('Things to ask');
  });
});
