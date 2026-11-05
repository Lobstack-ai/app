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
  return { store, actions, history: new NavHistory() };
}

const wide = { band: 'wide' as const, collapsed: false };

describe('the palette', () => {
  /* Triggers was reachable only through the rail's fold. */
  it('lists Events, with the rest of the views', async () => {
    const { store, actions, history } = await setup();
    const groups = paletteGroups(store.getSnapshot(), actions, history, wide, '');
    const goTo = groups.find((g) => g.heading === 'Go to')!.entries.map((e) => e.label);
    expect(goTo).toEqual([
      'Home',
      'Library',
      'Approvals',
      'Schedules',
      'Events',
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
    const next = [...store.getSnapshot().pendingApprovals].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))[0]!;
    expect(doable.map((e) => e.label)).toEqual([
      // UX 23: first, the request it approves, in its own words.
      `Approve: ${next.intention}`,
      'New agent',
      'Start a team',
      'Add an app',
      'Browse skills',
      'Connected apps',
      'Open settings',
      'Show simple',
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

  it('opens the Apps & Skills page on the Skills chip for "Browse skills"', async () => {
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
    expect(groups[0]!.entries.map((e) => e.label)).toEqual(['Events']);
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

  it('"approve" puts Approve next first, naming the request it approves', async () => {
    const { store, actions, history } = await setup();
    const s = store.getSnapshot();
    const next = [...s.pendingApprovals].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))[0]!;
    const groups = paletteGroups(s, actions, history, wide, 'approve');
    const row = groups[0]!.entries[0]!;
    expect(row.label).toBe(`Approve: ${next.intention}`);
    expect(row.hint).toContain(s.bots.find((b) => b.id === next.botId)!.name);
    expect(row.full).toBe(true);
    // Approvals itself is found by "approve" too.
    expect(labels(groups)).toContain('Approvals');
  });

  it('Approve next approves exactly the request it named, and nothing if that one was answered', async () => {
    const { store, actions, history } = await setup();
    const s = store.getSnapshot();
    const row = paletteGroups(s, actions, history, wide, 'approve')[0]!.entries[0]!;
    const named = [...s.pendingApprovals].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))[0]!;
    const calls: Array<[string, string]> = [];
    const decide = actions.decide.bind(actions);
    actions.decide = async (id, decision, feedback) => {
      calls.push([id, decision]);
      return decide(id, decision, feedback);
    };
    // A newer request arrives after the row was drawn: still the named one.
    store.set({ pendingApprovals: [{ ...named, id: 'apr_newer', createdAt: new Date(Date.now() + 60_000).toISOString() }, ...s.pendingApprovals] });
    row.run();
    expect(calls).toEqual([[named.id, 'approve_once']]);

    // Drawn, then answered elsewhere: running it approves nothing.
    const again = paletteGroups(store.getSnapshot(), actions, history, wide, 'approve')[0]!.entries[0]!;
    const target = again.id.replace('action-approve-next-', '');
    store.set({ pendingApprovals: store.getSnapshot().pendingApprovals.filter((a) => a.id !== target) });
    calls.length = 0;
    again.run();
    expect(calls).toEqual([]);
    expect(store.getSnapshot().toasts.at(-1)?.message).toBe('That request was already answered. Nothing was approved.');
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
    expect(first(paletteGroups(store.getSnapshot(), actions, history, wide, 'advanced'))).toBe('Show advanced');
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

