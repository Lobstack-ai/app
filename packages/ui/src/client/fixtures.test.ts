import { describe, expect, it } from 'vitest';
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
    expect(state.bootError).toContain('protocol');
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
