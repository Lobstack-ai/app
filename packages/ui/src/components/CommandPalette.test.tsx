import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { NavHistory, placeKey } from '../lib/navHistory.js';
import { paletteGroups } from './CommandPalette.js';
import { TopBarActions } from './TopBar.js';

async function setup(): Promise<{ store: Store; actions: Actions; history: NavHistory }> {
  const store = new Store();
  const actions = new Actions(store, new FixtureTransport());
  await actions.boot();
  return { store, actions, history: new NavHistory() };
}

const wide = { band: 'wide' as const, collapsed: false };

describe('the palette', () => {
  /* Triggers was reachable only through the rail's fold. */
  it('lists Triggers, with the rest of the views', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, '');
    const goTo = groups.find((g) => g.heading === 'Go to')!.entries.map((e) => e.label);
    expect(goTo).toEqual([
      'Home',
      'Library',
      'Approvals',
      'Routines',
      'Triggers',
      'Apps & Skills',
      'Tables',
      'Runs',
      'Spend',
      'Performance',
      'Jobs',
      'Settings',
    ]);
  });

  it('offers the actions, with their keys where they have one', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, '');
    const doable = groups.find((g) => g.heading === 'Actions')!.entries;
    expect(doable.map((e) => e.label)).toEqual([
      'New agent',
      'New channel',
      'Add an app',
      'Browse skills',
      'Connected apps',
      'Open settings',
      'Toggle terminal',
      'New terminal',
      'Toggle canvas',
      // Not in a conversation, so every repository that can be read.
      'Open code: api-gateway',
      'Collapse sidebar',
    ]);
    expect(doable.find((e) => e.label === 'Collapse sidebar')!.kbd).toBe('rail');
    expect(doable.find((e) => e.label === 'Toggle canvas')!.kbd).toBe('canvas');
    const views = groups.find((g) => g.heading === 'Go to')!.entries;
    expect(views.find((e) => e.label === 'Home')!.kbd).toBe('home');
    expect(views.find((e) => e.label === 'Approvals')!.kbd).toBe('approvals');
  });

  it('opens Apps & Skills on the Skills chip for "Browse skills", over the view', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, 'browse');
    groups.find((g) => g.heading === 'Actions')!.entries[0]!.run();
    expect(store.getSnapshot().view).toEqual({ kind: 'home' });
    expect(store.getSnapshot().apps).toEqual({ filter: 'skills' });
    expect(store.getSnapshot().paletteOpen).toBe(false);
  });

  it('has no sidebar toggle on a phone, where there is no icon rail', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, { band: 'phone', collapsed: false }, '');
    const labels = groups.flatMap((g) => g.entries.map((e) => e.label));
    expect(labels.some((l) => /sidebar/i.test(l))).toBe(false);
  });

  it('puts the last places first, without the one you are on, and offers back once there is one', async () => {
    const { store, actions, history } = await setup();
    for (const view of [{ kind: 'library' }, { kind: 'skills' }, { kind: 'spend' }] as const) {
      history.visit({ key: placeKey(view), view, label: view.kind });
    }
    store.setView({ kind: 'spend' });
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, '');
    expect(groups[0]!.heading).toBe('Recent');
    expect(groups[0]!.entries.map((e) => e.label)).toEqual(['skills', 'library']);
    const doable = groups.find((g) => g.heading === 'Actions')!.entries.map((e) => e.label);
    expect(doable).toContain('Go back');
    expect(doable).not.toContain('Go forward');
  });

  it('drops Recent once something is typed, and filters the rest', async () => {
    const { store, actions, history } = await setup();
    history.visit({ key: 'library', view: { kind: 'library' }, label: 'Library' });
    store.setView({ kind: 'home' });
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, 'trig');
    expect(groups.map((g) => g.heading)).toEqual(['Go to']);
    expect(groups[0]!.entries.map((e) => e.label)).toEqual(['Triggers']);
  });
});

describe('the top bar’s actions slot', () => {
  /* A view rendered on its own, with no bar to hand its buttons to, keeps them. */
  it('renders a view’s actions in place when there is no bar', async () => {
    const { store, actions } = await setup();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport: actions.transport }}>
        <TopBarActions>
          <button type="button">New routine</button>
        </TopBarActions>
      </RuntimeProvider>,
    );
    expect(html).toContain('New routine');
  });
});

describe('settings tabs in the palette', () => {
  it('finds Labs by name once you type, and leaves the short list alone before', async () => {
    const { store, actions, history } = await setup();
    const goTo = (q: string): string[] =>
      paletteGroups(store.getSnapshot(), actions, history, wide, q).find((g) => g.heading === 'Go to')?.entries.map((e) => e.label) ?? [];
    expect(goTo('labs')).toContain('Settings › Early features');
    expect(goTo('keys')).toContain('Settings › Vault');
    expect(goTo('phone')).toContain('Settings › Devices');
    expect(goTo('')).not.toContain('Settings › Early features');
  });
});
