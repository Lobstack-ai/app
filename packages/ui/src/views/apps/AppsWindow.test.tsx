import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BotTemplate, ConnectorCatalogEntry, SkillLibraryEntry } from '@harness/core';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { runMenuCommand } from '../../lib/menuCommands.js';
import { crumbsFor, pageLabel } from '../../lib/breadcrumb.js';
import {
  COMMON_KINDS,
  appGroup,
  appItems,
  appsOpenFor,
  chipsFor,
  matchesSearch,
  askedFor,
  recommendedFor,
  searchItems,
  sectionsFor,
  skillItems,
  templateFor,
  type AppsOpen,
} from '../../lib/appsCatalog.js';
import { AddApp, AppsPage, AppsWindow, addPhaseFor } from './AppsWindow.js';

async function booted() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  // The fixtures start in Simple now; these assertions are about Advanced unless a test says so.
  store.set({ simple: false });
  await actions.refreshCatalog();
  const library = (await actions.skillLibrary())!;
  return { store, transport, actions, library };
}

type Booted = Awaited<ReturnType<typeof booted>>;

function render(b: Booted, open: AppsOpen, library: SkillLibraryEntry[] | null = b.library): string {
  b.store.set({ apps: open });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store: b.store, actions: b.actions, transport: b.transport }}>
      <AppsWindow open={open} library={library} />
    </RuntimeProvider>,
  );
}

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/** The rows' names in the order the grid draws them, per section. */
function sections(html: string): Array<{ title: string; rows: string[] }> {
  return [...html.matchAll(/<h3 class="ax-sect__title"[^>]*>(.*?)<\/h3>[^]*?<ul class="ax-grid">(.*?)<\/ul>/g)].map((m) => ({
    title: m[1]!.replace(/&amp;/g, '&'),
    rows: [...m[2]!.matchAll(/class="ax-row__name">(.*?)<\/span>/g)].map((r) => r[1]!),
  }));
}

/* ------------------------------------------------------------------ */

describe('Apps & Skills is a page (UX 10), and old links land on it', () => {
  it('Connectors and Skills (either tab) go to the Apps page, with its own breadcrumb', async () => {
    const { store } = await booted();
    store.setView({ kind: 'library' });
    store.setView({ kind: 'connectors' });
    expect(store.getSnapshot().view).toEqual({ kind: 'apps' });
    expect(store.getSnapshot().apps).toEqual({ filter: 'all' });
    expect(crumbsFor(store.getSnapshot()).map((c) => c.label).at(-1)).toBe('Apps & Skills');
    store.setView({ kind: 'skills', tab: 'library' });
    expect(store.getSnapshot().apps).toEqual({ filter: 'skills' });
    store.setView({ kind: 'skills', tab: 'installed' });
    expect(store.getSnapshot().apps).toEqual({ filter: 'skills' });
    // In Simple mode it is called Apps, as its rail row is.
    store.set({ simple: true });
    expect(crumbsFor(store.getSnapshot()).map((c) => c.label).at(-1)).toBe('Apps');
  });

  it('adding one app from somewhere else opens over that view, which stays', async () => {
    const { store } = await booted();
    store.setView({ kind: 'library' });
    store.setDrawer({ kind: 'connector_add', connectorKind: 'linear' });
    expect(store.getSnapshot().drawer).toBeNull();
    expect(store.getSnapshot().apps).toEqual({ filter: 'all', sheet: { kind: 'add', connectorKind: 'linear' } });
    expect(store.getSnapshot().view).toEqual({ kind: 'library' });
    expect(pageLabel(store.getSnapshot())).toBe('Library');
    store.closeApps();
    expect(store.getSnapshot().apps).toBeNull();
  });

  it('on the Apps page, adding an app is the page’s own sheet, and the page does not close', async () => {
    const { store } = await booted();
    store.setView({ kind: 'apps' });
    store.setDrawer({ kind: 'connector_add', connectorKind: 'linear' });
    expect(store.getSnapshot().view).toEqual({ kind: 'apps' });
    expect(store.getSnapshot().apps?.sheet).toEqual({ kind: 'add', connectorKind: 'linear' });
    store.closeApps();
    expect(store.getSnapshot().apps).not.toBeNull();
    store.setAppsSheet(null);
    expect(store.getSnapshot().apps?.sheet).toBeNull();
  });

  it('maps each link with appsOpenFor', () => {
    expect(appsOpenFor({ kind: 'connectors' })).toEqual({ filter: 'all' });
    expect(appsOpenFor({ kind: 'skills' })).toEqual({ filter: 'skills' });
    expect(appsOpenFor({ kind: 'connector_add', connectorKind: 'x' })).toEqual({ filter: 'all', sheet: { kind: 'add', connectorKind: 'x' } });
  });

  it('the menu’s Apps & Skills, and the old Tools room id, open it', async () => {
    const { store, actions } = await booted();
    await runMenuCommand('go.apps', { actions });
    expect(store.getSnapshot().apps).toEqual({ filter: 'all' });
    store.closeApps();
    await runMenuCommand('go.section.tools', { actions });
    expect(store.getSnapshot().apps).toEqual({ filter: 'all' });
  });

  it('a skill saved from a thread opens on its own page', async () => {
    const { store, actions, transport } = await booted();
    const skill = { ...store.getSnapshot().skills[0]!, id: 'skl_saved', slug: 'from-the-thread', title: 'From the thread' };
    const request = transport.request.bind(transport);
    (transport as { request: unknown }).request = (method: string, params: unknown) =>
      method === 'skill.saveFromThread' ? Promise.resolve(skill) : request(method as never, params as never);
    await actions.saveSkillFromThread('th_any', 'From the thread');
    expect(store.getSnapshot().apps).toEqual({ filter: 'skills', page: { kind: 'skill', skillId: 'skl_saved' } });
  });

  it('leaving the page for a view clears it; the window over a view closes for a drawer, the palette and Settings', async () => {
    const { store } = await booted();
    store.openApps();
    store.setView({ kind: 'spend' });
    expect(store.getSnapshot().apps).toBeNull();
    store.openAppsOver({ filter: 'all' });
    store.setDrawer({ kind: 'bot', botId: store.getSnapshot().bots[0]!.id });
    expect(store.getSnapshot().apps).toBeNull();
    store.openAppsOver({ filter: 'all' });
    store.setPalette(true);
    expect(store.getSnapshot().apps).toBeNull();
    store.openAppsOver({ filter: 'all' });
    store.openSettings('general');
    expect(store.getSnapshot().apps).toBeNull();
    store.openAppsOver({ filter: 'all' });
    expect(store.getSnapshot().settings).toBeNull();
  });

  it('a chip or a page keeps the window, and a chip leaves the page', async () => {
    const { store } = await booted();
    store.openApps({ filter: 'all', page: { kind: 'connected' } });
    store.setAppsFilter('group:code');
    expect(store.getSnapshot().apps).toEqual({ filter: 'group:code', page: null, sheet: null });
    store.setAppsSheet({ kind: 'add', connectorKind: 'github' });
    store.setAppsPage({ kind: 'paste' });
    expect(store.getSnapshot().apps).toEqual({ filter: 'group:code', page: { kind: 'paste' }, sheet: null });
  });
});

/* ------------------------------------------------------------------ */

describe('search', () => {
  it('reads the name, the category and group, the blurb, the examples and the tools, though rows show only the name', async () => {
    const { store } = await booted();
    const apps = appItems(store.getSnapshot().catalog, store.getSnapshot().connectors);
    const github = apps.find((a) => a.key === 'github')!;
    expect(matchesSearch(github, 'github')).toBe(true);
    expect(matchesSearch(github, 'code dev')).toBe(true); // Code & Dev Tools, its fine category
    expect(matchesSearch(github, 'pull requests')).toBe(true); // the blurb
    expect(matchesSearch(github, 'issue')).toBe(true); // a sample tool
    expect(matchesSearch(github, 'github slack')).toBe(false); // every word
  });

  it('looks across apps and skills whatever chip is on, names first', async () => {
    const { store, library } = await booted();
    const s = store.getSnapshot();
    const apps = appItems(s.catalog, s.connectors);
    const skills = skillItems(library, s.skills);
    const out = sectionsFor({ filter: 'group:code', query: 'invoice', apps, skills, recommended: [] });
    expect(out.map((x) => x.title)).toEqual(['Apps', 'Skills']);
    expect(out[0]!.items.map((i) => i.key)).toContain('stripe-hosted');
    expect(out[1]!.items.map((i) => i.name)).toContain('Invoice follow-up');
    const ranked = searchItems(apps, 'linear');
    expect(ranked[0]!.name).toBe('Linear');
  });

  it('draws the results, and a way to a custom app when nothing matches', async () => {
    const b = await booted();
    const html = render(b, { filter: 'all', query: 'invoice' });
    expect(sections(html).map((s) => s.title)).toEqual(['Apps', 'Skills']);
    const none = render(b, { filter: 'all', query: 'zzzz' });
    expect(text(none)).toContain('Nothing matches “zzzz”.');
    expect(none).toContain('Add it as a custom app');
  });
});

/* ------------------------------------------------------------------ */

describe('tabs', () => {
  it('All and Skills, three plain groups, then More with the rest (Brandon, 2026-10-29: like Grok Bot)', async () => {
    const { store, library } = await booted();
    const apps = appItems(store.getSnapshot().catalog, store.getSnapshot().connectors);
    const skills = skillItems(library, store.getSnapshot().skills);
    const chips = chipsFor(apps, skills);
    expect(chips.head.map((c) => c.label)).toEqual(['All', 'Skills', 'Productivity', 'Communication', 'Code']);
    expect(chips.more.map((c) => c.label)).toEqual(['Writing', 'Marketing', 'Sales & Support', 'Research', 'Design', 'Data', 'Finance']);
    // Few enough that the More menu never scrolls or clips.
    expect(chips.head.length + chips.more.length).toBeLessThanOrEqual(12);
    // Every app sits in one of them.
    const shown = new Set([...chips.head, ...chips.more].map((c) => c.id));
    for (const a of apps) expect(shown.has(`group:${appGroup(a)}`), a.key).toBe(true);
  });

  it('a group’s tab is its apps in full, then its skills; Skills is your skills, then the library by group', async () => {
    const b = await booted();
    const html = render(b, { filter: 'group:communication' });
    const got = sections(html);
    expect(got[0]!.title).toBe('Apps');
    expect(got[0]!.rows).toEqual(expect.arrayContaining(['Slack', 'Discord', 'Telegram', 'Gmail']));
    expect(html).toMatch(/class="segmented__btn is-on" aria-pressed="true">Communication</);
    const finance = sections(render(b, { filter: 'group:finance' }));
    expect(finance.map((s) => s.title)).toEqual(['Apps', 'Skills']);
    expect(finance[1]!.rows).toContain('Invoice follow-up');

    const skills = sections(render(b, { filter: 'skills' }));
    expect(skills[0]!.title).toBe('Your skills');
    expect(skills[0]!.rows).toContain('Release notes');
    const titles = skills.map((s) => s.title);
    expect(titles).toContain('Writing');
    expect(titles).not.toContain('Engineering');
    expect(titles).not.toContain('Operations');
    // In words a person uses; the file paste is behind it.
    expect(render(b, { filter: 'skills' })).toContain('Add your own skill');
    expect(render(b, { filter: 'skills' })).not.toContain('SKILL.md');
  });

  it('a tab from More shows beside the others while it is on', async () => {
    const b = await booted();
    const html = render(b, { filter: 'group:finance' });
    expect(html).toMatch(/is-on" aria-pressed="true">Finance</);
    expect(sections(html)[0]!.rows).toEqual(expect.arrayContaining(['Stripe']));
  });
});

/* ------------------------------------------------------------------ */

const TEMPLATE = (over: Partial<BotTemplate>): BotTemplate =>
  ({ id: 't', name: 'T', role: 'does a job', connectorKinds: [], moreConnectorKinds: [], skillSlugs: [], ...over }) as BotTemplate;

describe('recommended for you', () => {
  it('the jobs’ apps first, then the common ones; never one added, coming, or custom', async () => {
    const { store, library } = await booted();
    const s = store.getSnapshot();
    const apps = appItems(s.catalog, s.connectors);
    const skills = skillItems(library, s.skills);
    const templates = [TEMPLATE({ role: 'files the bugs', connectorKinds: ['linear', 'github'], moreConnectorKinds: ['vercel', 'stdio-mcp'], skillSlugs: ['decision-memo'] })];
    const bots = [{ name: 'Triage', role: 'Files the bugs', archived: false }];
    const out = recommendedFor({ apps, skills, bots, catalog: s.catalog, templates });
    const keys = out.map((i) => i.key);
    // GitHub is already connected; Vercel is coming; stdio-mcp is custom.
    expect(keys[0]).toBe('linear');
    expect(keys).not.toContain('github');
    expect(keys).not.toContain('vercel');
    expect(keys).not.toContain('stdio-mcp');
    expect(keys).not.toContain('slack'); // connected in the fixture
    expect(keys).toContain('zapier'); // Gmail and Calendar go through Zapier
    expect(keys.at(-1)).toBe('decision-memo');
    for (const k of keys) expect(COMMON_KINDS.includes(k) || k === 'linear' || k === 'decision-memo').toBe(true);
  });

  it('finds an agent’s job by its role, then by its name', () => {
    const templates = [TEMPLATE({ id: 'a', name: 'Ledger', role: 'keeps the books' }), TEMPLATE({ id: 'b', name: 'Other', role: 'reviews code' })];
    expect(templateFor({ name: 'X', role: 'Reviews code' }, templates)?.id).toBe('b');
    expect(templateFor({ name: 'ledger', role: '' }, templates)?.id).toBe('a');
    expect(templateFor({ name: 'Nobody', role: 'nothing' }, templates)).toBeUndefined();
  });

  it('All is sorted by need: what your agents need, then what is connected, then skills, then every other app -- no group headings repeating the tabs', async () => {
    const b = await booted();
    const got = sections(render(b, { filter: 'all' }));
    expect(got.map((s) => s.title)).toEqual(['Your agents need these', 'Connected', 'Skills', 'More apps', 'Answer from elsewhere']);
    for (const g of ['Productivity', 'Communication', 'Finance']) expect(got.map((s) => s.title)).not.toContain(g);
    // Each needed app names the agent whose job needs it, and opens its conversation.
    const html = render(b, { filter: 'all' });
    expect(html).toMatch(/class="ax-row__asked"><span>For <button[^>]*title="Open [^"]+’s conversation"/);
    // Nothing connected is offered again, and nothing is listed twice.
    const all = got.flatMap((s) => s.rows);
    expect(new Set(all).size).toBe(all.length);
  });

  it('asks the agents’ own jobs, never a guess: a job’s apps not yet connected, with who needs each', async () => {
    const { store } = await booted();
    const s = store.getSnapshot();
    const apps = appItems(s.catalog, s.connectors);
    const templates = [TEMPLATE({ role: 'files the bugs', connectorKinds: ['linear', 'github'], moreConnectorKinds: ['vercel'] })];
    const out = askedFor({ apps, bots: [{ id: 'b1', name: 'Triage', role: 'Files the bugs', archived: false }], catalog: s.catalog, templates });
    expect(out.items.map((i) => i.key)).toEqual(['linear']); // GitHub is connected; "more" apps are not needs
    expect(out.by.linear).toEqual(['b1']);
  });
});

/* ------------------------------------------------------------------ */

describe('the window', () => {
  it('is a labelled modal with the count of what is connected, one search and a close; no link out to templates', async () => {
    const b = await booted();
    const html = render(b, { filter: 'all' });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="ax-title"');
    expect(html).toContain('id="ax-title">Apps &amp; Skills</h2>');
    expect(text(html)).toContain(`${b.store.getSnapshot().connectors.length} connected`);
    expect(html).toContain('placeholder="Search across apps and skills"');
    expect(text(html)).not.toContain('Agent templates');
    expect(html).toContain('aria-label="Close Apps &amp; Skills"');
  });

  it('rows are a logo, a name and one pill: Add, Added, or Soon', async () => {
    const b = await booted();
    const html = render(b, { filter: 'group:communication' });
    expect(html).toContain('aria-label="Gmail: added, open it"');
    expect(html).toContain('aria-label="Google Calendar: coming soon"');
    expect(html).toContain('aria-label="Add Calendly"');
    // No blurbs on the rows.
    expect(html).not.toContain('Your calendars and events');
  });

  it('says agents, never bots, and uses no gold', async () => {
    const b = await booted();
    for (const open of [{ filter: 'all' }, { filter: 'skills' }, { filter: 'all', page: { kind: 'connected' } }] as AppsOpen[]) {
      const html = render(b, open);
      expect(text(html)).not.toMatch(/\bbots?\b/i);
      expect(html).not.toMatch(/D9B779|--gold|approved/i);
    }
  });

  it('shows the grid’s shape while the catalogue is read', async () => {
    const b = await booted();
    b.store.set({ catalog: [] });
    const html = render(b, { filter: 'all' });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('ax-row--skel');
  });

  it('lists what is connected, with its state and who has it', async () => {
    const b = await booted();
    const html = render(b, { filter: 'all', page: { kind: 'connected' } });
    expect(html).toContain('Back to Apps &amp; Skills');
    for (const c of b.store.getSnapshot().connectors) expect(html).toContain(c.label.replace(/&/g, '&amp;'));
    expect(text(html)).toMatch(/Used by|No agent has it yet/);
    b.store.set({ connectors: [] });
    expect(text(render(b, { filter: 'all', page: { kind: 'connected' } }))).toContain('Nothing connected yet.');
  });

  it('opens an added app on its page, with the old drawer’s editor', async () => {
    const b = await booted();
    const slack = b.store.getSnapshot().connectors.find((c) => c.kind === 'slack')!;
    const html = render(b, { filter: 'all', page: { kind: 'app', connectorId: slack.id } });
    for (const part of ['Status', 'What it gives an agent', 'Given to', 'Settings', 'Remove app', 'Add another']) expect(text(html)).toContain(part);
  });

  it('opens a skill on its page: who has it, and the editor', async () => {
    const b = await booted();
    const skill = b.store.getSnapshot().skills[0]!;
    const html = render(b, { filter: 'skills', page: { kind: 'skill', skillId: skill.id } });
    expect(text(html)).toContain('Give it to:');
    expect(text(html)).toContain('When to use it');
    expect(text(html)).toContain('Instructions');
  });

  it('pastes a SKILL.md on a page of its own', async () => {
    const b = await booted();
    expect(text(render(b, { filter: 'skills', page: { kind: 'paste' } }))).toContain('Add skill');
  });

  it('calls a custom server a custom tool, under Productivity', async () => {
    const b = await booted();
    const html = render(b, { filter: 'group:productivity' });
    expect(html).toContain('Custom tool (command on this computer)');
    expect(html).not.toContain('Any MCP server');
  });
});

/* ------------------------------------------------------------------ */

describe('adding an app, in a sheet over the grid', () => {
  it('knows which part of the flow it is in', () => {
    expect(addPhaseFor(undefined, null)).toBe('missing');
    expect(addPhaseFor({ status: 'available' }, null)).toBe('connect');
    expect(addPhaseFor({ status: 'requested' }, null)).toBe('soon');
    expect(addPhaseFor({ status: 'available' }, 'con_1')).toBe('added');
  });

  it('a key app shows its fields in the sheet, not on another page', async () => {
    const b = await booted();
    const html = render(b, { filter: 'all', sheet: { kind: 'add', connectorKind: 'discord' } });
    expect(html).toMatch(/class="ax-sheet__card"[^>]*role="dialog"[^>]*aria-modal="true"/);
    expect(html).toContain('id="ax-sheet-title">Discord</h3>');
    expect(html).toContain('type="password"');
    expect(text(html)).toContain('Connect Discord');
  });

  it('a hosted app signs in, with a key folded under it', async () => {
    const b = await booted();
    const entry = b.store.getSnapshot().catalog.find((e) => e.kind === 'sentry-hosted') as ConnectorCatalogEntry;
    expect(entry).toBeTruthy();
    const html = render(b, { filter: 'all', sheet: { kind: 'add', connectorKind: entry.kind } });
    expect(text(html)).toMatch(/Sign in with Sentry/);
  });

  it('one that is coming says what it waits on, and has no way to add it', async () => {
    const b = await booted();
    const html = render(b, { filter: 'all', sheet: { kind: 'add', connectorKind: 'google-calendar' } });
    expect(text(html)).toContain('Waiting on Lobstack’s app');
    expect(text(html)).toContain('Zapier reaches Google Calendar');
    expect(html).not.toContain('type="password"');
    expect(text(html)).not.toMatch(/Sign in with/);
  });

  it('once added: ✓ Added, how it is doing, and "Give it to:" with the agents as chips', async () => {
    const b = await booted();
    const slack = b.store.getSnapshot().connectors.find((c) => c.kind === 'slack')!;
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store: b.store, actions: b.actions, transport: b.transport }}>
        <AddApp kind="slack" initialAdded={slack.id} />
      </RuntimeProvider>,
    );
    expect(text(html)).toContain('Added');
    expect(text(html)).toContain('Give it to:');
    const bots = b.store.getSnapshot().bots.filter((x) => !x.archived);
    expect(html.match(/class="ax-agent/g)?.length).toBe(bots.length);
    const has = bots.filter((x) => x.connectorIds.includes(slack.id)).length;
    expect(html.match(/aria-pressed="true"/g)?.length ?? 0).toBe(has);
    expect(text(html)).toContain('Done');
  });

  it('a library skill opens a sheet with its description and Add skill', async () => {
    const b = await booted();
    const slug = b.library.find((e) => !b.store.getSnapshot().skills.some((s) => s.slug === e.slug))!.slug;
    const html = render(b, { filter: 'skills', sheet: { kind: 'skill', slug } });
    expect(text(html)).toContain('Add skill');
  });
});

describe('the Apps page (UX 10)', () => {
  it('is a page, not a dialog: a heading of its own, no X, and it says agents ask when they need an app', async () => {
    const b = await booted();
    b.store.setView({ kind: 'apps' });
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store: b.store, actions: b.actions, transport: b.transport }}>
        <AppsPage />
      </RuntimeProvider>,
    );
    expect(html).toContain('<h1 class="ax-top__title" id="ax-title">Apps &amp; Skills</h1>');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('Close Apps');
    expect(html).toContain('When a task needs an app, the agent asks in its conversation');
  });

  it('the window over a view is still a dialog, for adding one app', async () => {
    const b = await booted();
    const html = render(b, { filter: 'all' });
    expect(html).toContain('role="dialog"');
    expect(html).toContain('<h2 class="ax-top__title" id="ax-title">');
  });
});
