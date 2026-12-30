import { afterEach, describe, expect, it, vi } from 'vitest';
import { Actions } from '../state/app.js';
import { Store, realChannels } from '../state/store.js';
import { FixtureTransport } from './fixtures.js';

/**
 * The fixture transport, held to the daemon's behaviour.
 *
 * `channel.create` and `channel.update` used to return `channels[0]` and change
 * nothing, which made a UI wired to them look like it worked: the form
 * submitted, a channel came back, and nothing existed. These tests are the
 * reason that cannot come back -- every one of them would still pass against a
 * stub if it only checked the reply, so each one reads the workspace again
 * afterwards.
 */
function runtime(): { store: Store; actions: Actions; transport: FixtureTransport } {
  const store = new Store();
  const transport = new FixtureTransport();
  return { store, actions: new Actions(store, transport), transport };
}

/** What the daemon would tell a client that reconnected. */
async function channelsOnTheServer(transport: FixtureTransport): Promise<
  { id: string; name: string; memberBotIds: string[] }[]
> {
  const b = await transport.request('system.bootstrap', {});
  return b.channels.map((c) => ({ id: c.id, name: c.name, memberBotIds: [...c.memberBotIds] }));
}

describe('channel.create through the fixture', () => {
  it('actually creates one, and it survives a re-read of the workspace', async () => {
    const { store, actions, transport } = runtime();
    const result = await actions.createChannel('incident-response', ['bot_repo', 'bot_triage']);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.channel.name).toBe('incident-response');
    expect(result.channel.memberBotIds).toEqual(['bot_repo', 'bot_triage']);

    const after = await channelsOnTheServer(transport);
    const stored = after.find((c) => c.id === result.channel.id);
    expect(stored).toBeDefined();
    expect(stored?.memberBotIds).toEqual(['bot_repo', 'bot_triage']);

    // And it is in the rail without a bootstrap: there is no `channel.created`
    // event, so the reply is the only thing that can put it there.
    expect(realChannels(store.getSnapshot()).map((c) => c.id)).toContain(result.channel.id);
    expect(store.getSnapshot().view).toEqual({ kind: 'channel', channelId: result.channel.id });
  });

  it('strips the leading hash exactly as the daemon does', async () => {
    const { actions } = runtime();
    const result = await actions.createChannel('#hashed', ['bot_repo']);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.channel.name).toBe('hashed');
  });

  /*
   * The one refusal the daemon has. The client's own rule stops this long
   * before the wire, but a fixture that accepted it would hide the case where
   * some other path does not.
   */
  it('refuses an empty name, in the words the daemon uses', async () => {
    const { actions } = runtime();
    const result = await actions.createChannel('   ', ['bot_repo']);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('A channel needs a name.');
  });

  /*
   * The daemon accepts a channel with no members -- it validates only the name
   * -- and the UI is what refuses it. The fixture must accept it too, or the
   * fixture would be enforcing a rule the real thing does not and the UI's own
   * guard would look redundant.
   */
  it('accepts a memberless channel, because the daemon does', async () => {
    const { actions } = runtime();
    const result = await actions.createChannel('empty-room', []);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.channel.memberBotIds).toEqual([]);
  });
});

describe('channel.update through the fixture', () => {
  it('round-trips a membership change', async () => {
    const { store, actions, transport } = runtime();
    const made = await actions.createChannel('round-trip', ['bot_repo']);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const id = made.channel.id;

    const added = await actions.setChannelMembers(id, ['bot_repo', 'bot_ledger']);
    expect(added?.memberBotIds).toEqual(['bot_repo', 'bot_ledger']);
    expect(
      realChannels(store.getSnapshot()).find((c) => c.id === id)?.memberBotIds,
    ).toEqual(['bot_repo', 'bot_ledger']);
    expect((await channelsOnTheServer(transport)).find((c) => c.id === id)?.memberBotIds).toEqual([
      'bot_repo',
      'bot_ledger',
    ]);

    // Removal is the half a stub would have got away with: the reply looks the
    // same either way, and only the second read shows whether anything moved.
    const removed = await actions.setChannelMembers(id, ['bot_ledger']);
    expect(removed?.memberBotIds).toEqual(['bot_ledger']);
    expect((await channelsOnTheServer(transport)).find((c) => c.id === id)?.memberBotIds).toEqual([
      'bot_ledger',
    ]);
  });

  it('changes only the channel it was given', async () => {
    const { transport, actions } = runtime();
    const before = await channelsOnTheServer(transport);
    const seeded = before.find((c) => c.name === '#eng');
    expect(seeded).toBeDefined();

    const made = await actions.createChannel('somewhere-else', ['bot_repo']);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    await actions.setChannelMembers(made.channel.id, ['bot_triage']);

    const after = await channelsOnTheServer(transport);
    expect(after.find((c) => c.id === seeded?.id)?.memberBotIds).toEqual(seeded?.memberBotIds);
  });

  it('reports an unknown channel rather than quietly changing the first one', async () => {
    const { transport } = runtime();
    await expect(
      transport.request('channel.update', { channelId: 'ch_nope', memberBotIds: [] }),
    ).rejects.toThrow('channel not found');
  });
});

/**
 * `thread.list` is what the channel page reads, and it was already in the
 * protocol -- this is the check that it answers per channel rather than
 * handing back everything.
 */
describe('threads in a channel', () => {
  it('lists only the threads in that channel, newest activity first', async () => {
    const { actions } = runtime();
    const threads = await actions.threadsIn('ch_eng');
    expect(threads).not.toBeNull();
    if (!threads) return;
    expect(threads.length).toBeGreaterThan(0);
    for (const t of threads) expect(t.channelId).toBe('ch_eng');
    const times = threads.map((t) => Date.parse(t.lastActiveAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
});

/*
 * THE WINDOW AND THE DAEMON HAVE TO AGREE ABOUT THE WIRE.
 *
 * On a real machine a 0.4.x window reached a 0.3.1 daemon -- the shell attaches
 * to whatever is already listening on the daemon port, and a stale install was.
 * The only symptom was `attachments is not iterable` in a toast, four times,
 * over a window still rendering the previous conversation. Nothing anywhere
 * said the two halves were different versions, which was the one fact that
 * explained everything.
 *
 * `protocolVersion` had been in the bootstrap since the first release, sent
 * faithfully and read by nobody, and it said 1 on both sides because it was
 * never bumped when `ThreadView` gained a required field in 0.4.0. It is 2 now,
 * and this is what reads it.
 */
describe('a daemon that does not speak this window’s protocol', () => {
  /** The bootstrap a 0.3.1 daemon sends: protocol 1, and it names itself. */
  function oldDaemon(transport: FixtureTransport): void {
    const real = transport.request.bind(transport);
    transport.request = (async (method: string, params: unknown) => {
      const result = await real(method as never, params as never);
      if (method === 'system.bootstrap') {
        return { ...(result as object), protocolVersion: 1, daemonVersion: '0.3.1' };
      }
      return result;
    }) as typeof transport.request;
  }

  it('refuses to boot, and says which versions disagree', async () => {
    const { store, actions, transport } = runtime();
    oldDaemon(transport);

    await actions.boot();

    const state = store.getSnapshot();
    expect(state.bootError).toBeTruthy();
    // The daemon's own release, not "an older version": it is the thing the
    // person has to go and quit.
    expect(state.bootError).toContain('0.3.1');
    expect(state.bootError).toContain('different versions');
  });

  it('applies nothing from a bootstrap it does not trust', async () => {
    const { store, actions, transport } = runtime();
    oldDaemon(transport);

    await actions.boot();

    // Half-applying a payload from a daemon we have just declared incompatible
    // is how you get a window that looks like it works.
    const state = store.getSnapshot();
    expect(state.bots).toEqual([]);
    expect(state.channels).toEqual([]);
    expect(state.workspace).toBeNull();
  });

  it('boots normally when the versions agree', async () => {
    const { store, actions } = runtime();
    await actions.boot();

    const state = store.getSnapshot();
    expect(state.bootError).toBeNull();
    expect(state.bots.length).toBeGreaterThan(0);
  });
});

/*
 * `?fixtures=1&ws=home`: Alex Morgan's personal workspace, the website's
 * everyday footage. The module reads the URL once, when it loads, so each test
 * loads a fresh copy of it under that URL.
 */
describe('the personal workspace (?ws=home)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function personal(): Promise<FixtureTransport> {
    vi.stubGlobal('location', { search: '?fixtures=1&ws=home' });
    vi.resetModules();
    const mod = await import('./fixtures.js');
    return new mod.FixtureTransport();
  }

  it('has exactly its five agents, and nothing of Northwind', async () => {
    const transport = await personal();
    const b = await transport.request('system.bootstrap', {});
    expect(b.workspace.name).toBe('Personal');
    expect(b.workspaces.map((w) => w.name)).toEqual(['Personal']);
    expect(b.bots.map((bot) => bot.name)).toEqual(['Inbox', 'Calendar', 'Writer', 'Research', 'Bills']);
    // One conversation per agent, and no shared channels.
    expect(b.channels.every((c) => c.kind === 'dm' && c.memberBotIds.length === 1)).toBe(true);
    expect(b.channels).toHaveLength(5);
    expect(b.routines).toEqual([]);
    expect(b.connectors.map((c) => c.kind)).toEqual(['zapier', 'tavily']);
    const text = JSON.stringify(b);
    expect(text).not.toMatch(/Repo Watcher|Ledger|Inbox Triage|Pipeline/);
  });

  it('has five approvals waiting, one per agent, each on its own thread', async () => {
    const transport = await personal();
    const b = await transport.request('system.bootstrap', {});
    const waiting = await transport.request('approval.list', {});
    expect(waiting).toHaveLength(5);
    expect(new Set(waiting.map((a) => a.botId))).toEqual(new Set(b.bots.map((bot) => bot.id)));
    const byAgent = Object.fromEntries(
      waiting.map((a) => [b.bots.find((bot) => bot.id === a.botId)!.name, { kind: a.kind, target: a.target }]),
    );
    expect(byAgent).toEqual({
      Inbox: { kind: 'mcp', target: 'zapier/gmail_send_email' },
      Calendar: { kind: 'mcp', target: 'zapier/google_calendar_create_detailed_event' },
      Writer: { kind: 'artifact', target: 'post_document Planning meeting, October 20: summary' },
      Research: { kind: 'mcp', target: 'zapier/gmail_send_email' },
      Bills: { kind: 'mcp', target: 'zapier/gmail_send_email' },
    });
    for (const a of waiting) {
      const view = await transport.request('thread.get', { threadId: a.threadId });
      expect(view.messages.map((m) => m.authorKind)).toEqual(['human', 'bot']);
      expect(view.runs.map((r) => r.status)).toEqual(['awaiting_approval']);
      // The reading happened; only the step that changes something waits.
      expect(view.toolCalls.length).toBeGreaterThan(0);
      expect(view.toolCalls.every((t) => t.isReadOnly)).toBe(true);
    }
  });

  it('writes every email as To, Subject and the message, to made-up addresses', async () => {
    const transport = await personal();
    const waiting = await transport.request('approval.list', {});
    const mail = waiting.filter((a) => a.target === 'zapier/gmail_send_email');
    expect(mail).toHaveLength(3);
    for (const a of mail) {
      const args = JSON.parse(a.detail ?? '{}') as Record<string, string>;
      expect(Object.keys(args)).toEqual(expect.arrayContaining(['to', 'subject', 'body']));
      expect(args['to']).toMatch(/@[\w.-]+\.example$/);
    }
    const invite = waiting.find((a) => a.target.includes('google_calendar'))!;
    for (const addr of (JSON.parse(invite.detail!) as Record<string, string>)['attendees']!.split(', ')) {
      expect(addr).toMatch(/@[\w.-]+\.example$/);
    }
  });

  it('leaves Northwind as it was without the parameter', async () => {
    vi.stubGlobal('location', { search: '?fixtures=1' });
    vi.resetModules();
    const mod = await import('./fixtures.js');
    const b = await new mod.FixtureTransport().request('system.bootstrap', {});
    expect(b.workspace.name).toBe('Northwind');
    expect(b.bots.map((bot) => bot.name)).not.toContain('Writer');
  });
});

/*
 * UX 18: the daemon recomputes presence on every change to a run, so an agent
 * answering says Working in the sidebar. The fixtures left it as seeded --
 * Ledger read as Ready while it answered -- which is the artefact this holds.
 */
describe('presence during a reply, as the daemon has it', () => {
  afterEach(() => vi.useRealTimers());

  it('the counts beside each agent are its pending approvals, as Approvals counts them', async () => {
    const { store, actions } = runtime();
    await actions.boot();
    const s = store.getSnapshot();
    for (const b of s.bots) {
      const mine = s.pendingApprovals.filter((a) => a.botId === b.id).length;
      expect(s.presence[b.id]?.pendingApprovals ?? 0).toBe(mine);
      if (mine > 0) expect(s.presence[b.id]?.state).toBe('needs_you');
    }
  });

  it('working while it answers, at rest once it has', async () => {
    const { store, actions, transport } = runtime();
    await actions.boot();
    vi.useFakeTimers();
    const seen: string[] = [];
    transport.on('presence.updated', ({ presence }) => {
      const p = presence.find((x) => x.botId === 'bot_studio');
      if (p) seen.push(p.state);
    });
    expect(store.getSnapshot().presence['bot_studio']?.state).toBe('idle');
    const sent = transport.request('message.send', { threadId: 'th_studio_sunset', body: 'Make the poster a little warmer?' });
    await vi.advanceTimersByTimeAsync(100);
    await sent;
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.at(-1)).toBe('working');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(seen.at(-1)).toBe('idle');
  });
});

describe('the sample knowledge reads as facts', () => {
  it('has headings and bullets only: no guidance sentence that the export would show as a fact', async () => {
    const t = new FixtureTransport();
    const b = await t.request('system.bootstrap', {});
    const { HOUSEHOLD_WORKSPACE } = await import('./fixtures/household.js');
    for (const md of [b.workspace!.knowledgeMd, HOUSEHOLD_WORKSPACE.knowledgeMd]) {
      const prose = md.split('\n').filter((l) => l.trim() && !/^\s*(#|[-*+]\s)/.test(l));
      expect(prose).toEqual([]);
    }
    const out = await t.request('memory.export', {});
    expect(out.markdown).toContain('## About your business');
    expect(out.markdown).not.toMatch(/Anything every agent should know/);
  });
});
