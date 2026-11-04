import { describe, expect, it } from 'vitest';
import { Actions } from '../state/app.js';
import { Store, type View } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { VIEW_LABEL, crumbsFor, pageLabel } from './breadcrumb.js';

async function booted(): Promise<{ store: Store; actions: Actions }> {
  const store = new Store();
  const actions = new Actions(store, new FixtureTransport());
  await actions.boot();
  return { store, actions };
}

const labels = (store: Store): string[] => crumbsFor(store.getSnapshot()).map((c) => c.label);

describe('the breadcrumb', () => {
  it('reads workspace, then view, for every plain view', async () => {
    const { store } = await booted();
    const ws = store.getSnapshot().workspace!.name;
    const plain: View['kind'][] = [
      'library',
      'approvals',
      'first_bot',
      'new_channel',
      'new_workspace',
    ];
    for (const kind of plain) {
      store.setView({ kind } as View);
      expect(labels(store)).toEqual([ws, VIEW_LABEL[kind]]);
      // The workspace crumb goes Home from anywhere that is not Home.
      expect(crumbsFor(store.getSnapshot())[0]!.to).toEqual({ view: { kind: 'home' } });
    }
  });

  it("puts a room's page under the room's name: workspace › room › page", async () => {
    const { store } = await booted();
    const ws = store.getSnapshot().workspace!.name;
    const rooms: Array<[View['kind'], string]> = [
      ['routines', 'Automations'],
      ['triggers', 'Automations'],
      ['runs', 'Activity'],
      ['spend', 'Activity'],
      ['tables', 'Activity'],
    ];
    for (const [kind, room] of rooms) {
      store.setView({ kind } as View);
      expect(labels(store)).toEqual([ws, room, VIEW_LABEL[kind]]);
      // The phone bar still names the page, not the room.
      expect(pageLabel(store.getSnapshot())).toBe(VIEW_LABEL[kind]);
    }
  });

  /*
   * Skills and Triggers were missing from the table, so the phone bar called
   * both of them "Workspace".
   */
  it('names Events, and Apps & Skills (a page of its own since UX 10)', async () => {
    const { store } = await booted();
    store.setView({ kind: 'library' });
    store.setView({ kind: 'skills' });
    expect(pageLabel(store.getSnapshot())).toBe('Apps & Skills');
    expect(store.getSnapshot().apps).toEqual({ filter: 'skills' });
    store.setView({ kind: 'triggers' });
    expect(pageLabel(store.getSnapshot())).toBe('Events');
  });

  it('reads "Workspace › Home" on Home, and the workspace crumb goes nowhere there', async () => {
    const { store } = await booted();
    store.setView({ kind: 'home' });
    const crumbs = crumbsFor(store.getSnapshot());
    expect(crumbs.map((c) => c.label)).toEqual([store.getSnapshot().workspace!.name, 'Home']);
    expect(crumbs[0]!.to).toBeUndefined();
  });

  it('falls back to "Workspace" when the workspace has no name yet', async () => {
    const { store } = await booted();
    store.set({ workspace: null, view: { kind: 'home' } });
    expect(labels(store)).toEqual(['Workspace', 'Home']);
  });

  it('reads workspace › Bots › bot › title in a DM, and the bot opens its profile', async () => {
    const { store, actions } = await booted();
    await actions.openThread('th_fastify');
    const crumbs = crumbsFor(store.getSnapshot());
    expect(crumbs.map((c) => c.label)).toEqual([
      store.getSnapshot().workspace!.name,
      'Agents',
      'Repo Watcher',
      'Bump Fastify to 5 in api-gateway',
    ]);
    // "Bots" has no page of its own, so it is a label, not a link.
    expect(crumbs[1]!.to).toBeUndefined();
    expect(crumbs[2]!.to).toEqual({ drawer: { kind: 'bot', botId: 'bot_repo' } });
    expect(crumbs[2]!.botId).toBe('bot_repo');
    expect(crumbs[2]!.keepOnPhone).toBe(true);
  });

  it('reads workspace › #channel › title in a channel thread, and the channel opens its page', async () => {
    const { store, actions } = await booted();
    await actions.openThread('th_eng_flaky');
    const crumbs = crumbsFor(store.getSnapshot());
    expect(crumbs.map((c) => c.label)).toEqual([
      store.getSnapshot().workspace!.name,
      '#eng',
      'Flaky auth test on CI',
    ]);
    expect(crumbs[1]!.to).toEqual({ view: { kind: 'channel', channelId: 'ch_eng' } });
  });

  it('calls an untitled thread "New conversation" rather than leaving an empty crumb', async () => {
    const { store, actions } = await booted();
    await actions.openThread('th_fastify');
    const s = store.getSnapshot();
    store.set({ thread: { ...s.thread!, title: '  ' } });
    expect(pageLabel(store.getSnapshot())).toBe('New conversation');
  });

  it("reads workspace › #channel on a channel's own page", async () => {
    const { store } = await booted();
    store.setView({ kind: 'channel', channelId: 'ch_ops' });
    expect(labels(store)).toEqual([store.getSnapshot().workspace!.name, '#ops']);
  });
});
