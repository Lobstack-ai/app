import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { NavHistory, placeKey } from '../lib/navHistory.js';
import { CommandPalette, paletteGroups } from './CommandPalette.js';
import { readFileSync } from 'node:fs';
import { TopBarActions } from './TopBar.js';

async function setup(): Promise<{ store: Store; actions: Actions; history: NavHistory }> {
  const store = new Store();
  const actions = new Actions(store, new FixtureTransport());
  await actions.boot();
  // The fixtures start in Simple now; these lists are Advanced's.
  store.set({ simple: false });
  return { store, actions, history: new NavHistory() };
}

const wide = { band: 'wide' as const, collapsed: false };

describe('the palette', () => {
  /* The merged rooms are one entry each; their old names still find them (keywords). */
  it('lists every place the rail has, once', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, '');
    const goTo = groups.find((g) => g.heading === 'Go to')!.entries.map((e) => e.label);
    expect(goTo).toEqual([
      'Home',
      'Library',
      'Approvals',
      'Agents',
      'Teams',
      'Automations',
      'Store',
      'Tables',
      'Work',
      'Settings',
    ]);
  });

  it('offers the actions, with their keys where they have one', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, '');
    const doable = groups.find((g) => g.heading === 'Actions')!.entries;
    const next = [...store.getSnapshot().pendingApprovals].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))[0]!;
    expect(doable.map((e) => e.label)).toEqual([
      // First, the request waiting, in its own words: it opens the card.
      `Review: ${next.intention}`,
      'New agent',
      'Start a team',
      'Add an app',
      'Browse skills',
      'Connected apps',
      'Open settings',
      'Show simple',
      'Toggle terminal',
      'New terminal',
      'Show or hide the workbench',
      // Not in a conversation, so every repository that can be read.
      'Open code: api-gateway',
      'Open code: Northwind Agents',
      'Collapse sidebar',
    ]);
    expect(doable.find((e) => e.label === 'Collapse sidebar')!.kbd).toBe('rail');
    expect(doable.find((e) => e.label === 'Show or hide the workbench')!.kbd).toBe('canvas');
    const views = groups.find((g) => g.heading === 'Go to')!.entries;
    expect(views.find((e) => e.label === 'Home')!.kbd).toBe('home');
    expect(views.find((e) => e.label === 'Approvals')!.kbd).toBe('approvals');
  });

  it('opens the Store on the Skills chip for "Browse skills"', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, 'browse');
    groups.find((g) => g.heading === 'Actions')!.entries[0]!.run();
    expect(store.getSnapshot().view).toEqual({ kind: 'apps' });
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
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, 'even');
    expect(groups.map((g) => g.heading)).toEqual(['Go to']);
    // "Events" is a word that still finds Automations.
    expect(groups[0]!.entries.map((e) => e.label)).toEqual(['Automations']);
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

describe('the command bar (UX 23)', () => {
  const first = (groups: ReturnType<typeof paletteGroups>): string => groups[0]!.entries[0]!.label;
  const labels = (groups: ReturnType<typeof paletteGroups>): string[] => groups.flatMap((g) => g.entries.map((e) => e.label));

  const reviewRow = (groups: ReturnType<typeof paletteGroups>) => groups.flatMap((g) => g.entries).find((e) => e.id.startsWith('action-review-next-'))!;

  it('"approve" finds Review next, naming the request it opens', async () => {
    const { store, actions, history } = await setup();
    const s = store.getSnapshot();
    const next = [...s.pendingApprovals].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))[0]!;
    const groups = paletteGroups(s, actions, history, wide, 'approve');
    const row = reviewRow(groups);
    expect(row.label).toBe(`Review: ${next.intention}`);
    expect(row.hint).toContain(s.bots.find((b) => b.id === next.botId)!.name);
    expect(row.full).toBe(true);
    // Approvals itself is found by "approve" too.
    expect(labels(groups)).toContain('Approvals');
  });

  it('Review next opens the card it named and decides nothing, even for a payment', async () => {
    const { store, actions, history } = await setup();
    const s = store.getSnapshot();
    const named = [...s.pendingApprovals].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))[0]!;
    const calls: string[] = [];
    actions.decide = async (id) => {
      calls.push(id);
      return true;
    };
    // A newer request arrives after the row was drawn: still the named one opens.
    const row = reviewRow(paletteGroups(s, actions, history, wide, 'approve'));
    store.set({ pendingApprovals: [{ ...named, id: 'apr_newer', createdAt: new Date(Date.now() + 60_000).toISOString() }, ...s.pendingApprovals] });
    row.run();
    expect(calls).toEqual([]);
    expect(store.getSnapshot().view).toEqual({ kind: 'approvals', focus: named.id });

    // "pay" finds a payment's row; running it still only opens the card.
    const pay = { ...named, id: 'apr_pay', kind: 'payment', irreversible: true, intention: 'Pay Acme Supplies $4,800', createdAt: new Date(Date.now() + 120_000).toISOString() } as typeof named;
    store.set({ pendingApprovals: [pay, ...store.getSnapshot().pendingApprovals] });
    const payRow = reviewRow(paletteGroups(store.getSnapshot(), actions, history, wide, 'pay'));
    expect(payRow.label).toBe('Review: Pay Acme Supplies $4,800');
    expect(payRow.hint).toContain('This can’t be undone.');
    payRow.run();
    expect(calls).toEqual([]);
    expect(store.getSnapshot().view).toEqual({ kind: 'approvals', focus: 'apr_pay' });

    // Drawn, then answered elsewhere: running it says so and opens Approvals.
    const again = reviewRow(paletteGroups(store.getSnapshot(), actions, history, wide, 'approve'));
    const target = again.id.replace('action-review-next-', '');
    store.set({ pendingApprovals: store.getSnapshot().pendingApprovals.filter((a) => a.id !== target) });
    again.run();
    expect(calls).toEqual([]);
    expect(store.getSnapshot().toasts.at(-1)?.message).toBe('That request was already answered.');
    expect(store.getSnapshot().view).toEqual({ kind: 'approvals' });
  });

  it('"theme" lists the themes first, and "dark" finds Theme: Dark', async () => {
    const { store, actions, history } = await setup();
    const theme = paletteGroups(store.getSnapshot(), actions, history, wide, 'theme');
    expect(theme[0]!.entries.slice(0, 3).map((e) => e.label)).toEqual(['Theme: Light', 'Theme: Dark', 'Theme: Match the system']);
    expect(first(paletteGroups(store.getSnapshot(), actions, history, wide, 'dark'))).toBe('Theme: Dark');
    expect(first(paletteGroups(store.getSnapshot(), actions, history, wide, 'light'))).toBe('Theme: Light');
  });

  it('has Open Settings, Show advanced, Message <agent> and Connect <app>', async () => {
    const { store, actions, history } = await setup();
    expect(labels(paletteGroups(store.getSnapshot(), actions, history, wide, 'settings'))).toContain('Open settings');
    const msg = paletteGroups(store.getSnapshot(), actions, history, wide, 'message ledger');
    expect(first(msg)).toBe('Message Ledger');
    store.set({ simple: true });
    expect(first(paletteGroups(store.getSnapshot(), actions, history, wide, 'show advanced'))).toBe('Show advanced');
    // Settings has a part called Advanced too, and both are offered.
    expect(labels(paletteGroups(store.getSnapshot(), actions, history, wide, 'advanced'))).toEqual(
      expect.arrayContaining(['Show advanced', 'Settings › Advanced']),
    );
    await actions.refreshCatalog();
    const s = store.getSnapshot();
    const free = s.catalog.find((e) => !e.legacy && !e.builtIn && e.status !== 'requested' && !s.connectors.some((c) => c.kind === e.kind));
    expect(free).toBeTruthy();
    const connect = paletteGroups(s, actions, history, wide, `connect ${free!.label}`);
    expect(first(connect)).toBe(`Connect ${free!.label}`);
    connect[0]!.entries[0]!.run();
    expect(store.getSnapshot().view).toEqual({ kind: 'apps' });
    expect(store.getSnapshot().apps?.sheet).toEqual({ kind: 'add', connectorKind: free!.kind });
  });

  it('keeps the theme, message and connect rows out of the short list before you type', async () => {
    const { store, actions, history } = await setup();
    const all = labels(paletteGroups(store.getSnapshot(), actions, history, wide, ''));
    expect(all.some((l) => l.startsWith('Theme:') || l.startsWith('Message ') || l.startsWith('Connect '))).toBe(false);
  });

  it('draws the first row selected from the start, and says so to a screen reader', async () => {
    const { store, actions } = await setup();
    store.setPalette(true);
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport: actions.transport }}>
        <CommandPalette />
      </RuntimeProvider>,
    );
    const firstRow = /<button[^>]*role="option"[^>]*>/.exec(html)?.[0] ?? '';
    expect(firstRow).toContain('id="palette-opt-0"');
    expect(firstRow).toContain('aria-selected="true"');
    expect(firstRow).toContain('is-active');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-activedescendant="palette-opt-0"');
  });

  it('shows the selected row in the light theme too: not the palette’s own grey', () => {
    const css = readFileSync(new URL('./palette.css', import.meta.url), 'utf8');
    const rule = /\.palette__row\.is-active \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).not.toContain('--surface-hover');
    expect(rule).toContain('--surface-active');
    expect(rule).not.toMatch(/gold|#D9B779|--approve/i);
  });
});

