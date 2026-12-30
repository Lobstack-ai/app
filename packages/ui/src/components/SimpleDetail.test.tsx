import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { NavHistory } from '../lib/navHistory.js';
import { shortcutsSheet } from '../lib/shortcutsSheet.js';
import { paletteGroups } from './CommandPalette.js';
import { ShortcutsSheet } from './ShortcutsSheet.js';
import { ApprovalCard } from './ApprovalCard.js';
import { PlanMeta } from './JobCard.js';
import { LobstackSignIn, accountLineSimple } from './LobstackSignIn.js';
import { runColumns } from '../views/Runs.js';
import { Spend } from '../views/Spend.js';
import { crumbsFor } from '../lib/breadcrumb.js';

/**
 * UX 15: Simple mode hides the engineer's detail -- folds it, or leaves it to
 * Advanced -- and Advanced keeps every bit of it. Each screen both ways.
 */

async function booted(simple: boolean): Promise<{ store: Store; actions: Actions; transport: FixtureTransport }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  store.set({ simple });
  return { store, actions, transport };
}

async function render(node: ReactNode, simple: boolean): Promise<string> {
  const { store, actions, transport } = await booted(simple);
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

describe('Spend: one page where Runs, Spend, Performance and Budgets were four (2026-12 sweep)', () => {
  it('leads with the total, then each agent against its cap, then the runs; the detail tables only in Advanced', async () => {
    const simple = await render(<Spend />, true);
    expect(simple).toContain('>Work<');
    expect(simple).toContain('>Each agent<');
    expect(simple).toContain('>Runs<');
    // Each agent: one row, spend against its cap -- By agent and Budgets were the same agents twice.
    expect(simple.match(/>Each agent</g)).toHaveLength(1);
    expect(simple).not.toContain('>By agent<');
    expect(simple).not.toContain('>Budgets<');
    // The detail (by model, tokens, savings, performance) is folded, and only in Advanced.
    expect(simple).not.toContain('>Details<');
    const advanced = await render(<Spend />, false);
    expect(advanced).toContain('>Details<');
    expect(advanced).not.toContain('>Cache write<'); // folded shut
  });

  it('ends with Plan and usage, moved in from Settings, both ways', async () => {
    for (const simple of [true, false]) {
      const html = await render(<Spend />, simple);
      expect(html.match(/>Plan and usage</g)).toHaveLength(1);
      expect(html).toContain('Manage plan');
      expect(html.lastIndexOf('>Plan and usage<')).toBeGreaterThan(html.lastIndexOf('>Runs<'));
    }
  });

  it('old pages land on it: Runs (with its client), Performance and Background tasks', () => {
    const store = new Store();
    store.setView({ kind: 'runs', client: 'Acme' });
    expect(store.getSnapshot().view).toEqual({ kind: 'spend', client: 'Acme' });
    store.setView({ kind: 'performance' });
    expect(store.getSnapshot().view).toEqual({ kind: 'spend' });
    store.setView({ kind: 'jobs' });
    expect(store.getSnapshot().view).toEqual({ kind: 'spend' });
  });

  it('calls a run’s trail Receipts › Receipt, and the way back is one click', async () => {
    const { store } = await booted(true);
    store.set({ view: { kind: 'run', runId: 'run_x' } });
    const crumbs = crumbsFor(store.getSnapshot());
    expect(crumbs.map((c) => c.label).slice(1)).toEqual(['Receipts', 'Receipt']);
    expect(crumbs[1]!.to).toEqual({ view: { kind: 'receipts' } });
  });

  it('the run table fits its columns to what it shows, so Cost ends on the page’s edge at 1280px', () => {
    expect(runColumns({ client: false, tokens: false }).split(' ').length).toBeLessThan(runColumns({ client: true, tokens: true }).split(' ').length);
    // Text columns flex; no fixed sum wider than the page.
    expect(runColumns({ client: true, tokens: true })).toContain('1fr');
  });
});

describe('approval cards in Simple lead with one plain sentence', () => {
  async function card(id: string, simple: boolean): Promise<string> {
    const { store, actions, transport } = await booted(simple);
    const approval = store.getSnapshot().pendingApprovals.find((a) => a.id === id) as Approval;
    expect(approval).toBeTruthy();
    return renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ApprovalCard approval={approval} />
      </RuntimeProvider>,
    );
  }

  it('a code change: the sentence on the card, the files and the diff behind Show details', async () => {
    const html = await card('apr_write', true);
    expect(html).toContain('Bump fastify');
    expect(html).not.toContain('2 files in services/api-gateway');
    expect(html).not.toContain('diff');
    expect(html).toMatch(/aria-expanded="false"[^>]*>Show details</);
  });

  it('a command: the command itself is behind Show details', async () => {
    const html = await card('apr_shell', true);
    expect(html).not.toContain('class="cmd"');
    expect(html).toMatch(/aria-expanded="false"[^>]*>Show details</);
  });

  it('Advanced keeps everything it had: the target and the diff on the card', async () => {
    const html = await card('apr_write', false);
    expect(html).toContain('2 files in services/api-gateway');
    expect(html).toContain('diff');
    expect(await card('apr_shell', false)).toContain('class="cmd"');
  });

  it('a delegated plan keeps its tool names behind Show details in Simple only', async () => {
    const simple = await render(<PlanMeta estimate="About ten minutes" tools={['shell', 'post_spreadsheet']} />, true);
    expect(simple).toContain('About ten minutes');
    expect(simple).not.toContain('post_spreadsheet');
    expect(simple).toContain('Show details');
    const adv = await render(<PlanMeta estimate="About ten minutes" tools={['shell', 'post_spreadsheet']} />, false);
    expect(adv).toContain('Uses shell, post_spreadsheet');
  });
});

describe('Settings › Account in Simple', () => {
  it('says who you are signed in with, not the state of a key', async () => {
    expect(accountLineSimple('signed-in')).toBe('Logged in · your agents use Lobstack');
    expect(accountLineSimple('stored', 'GitHub Copilot')).toBe('Logged in · your agents use GitHub Copilot right now');
    const simple = await render(<LobstackSignIn variant="row" />, true);
    expect(simple).toMatch(/Logged in/);
    expect(simple).not.toContain('lsi-row__key');
    expect(simple).not.toContain('Key saved');
    expect(simple).not.toMatch(/Gateway|Console|not in use/);
    const adv = await render(<LobstackSignIn variant="row" />, false);
    expect(adv).not.toMatch(/Gateway|Console|not in use/);
  });
});

describe('the terminal is Advanced’s', () => {
  const wide = { band: 'wide' as const, collapsed: false };

  it('the palette offers no terminal in Simple, and both entries in Advanced', async () => {
    for (const simple of [true, false]) {
      const { store, actions } = await booted(simple);
      const labels = paletteGroups(store.getSnapshot(), actions, new NavHistory(), wide, 'terminal').flatMap((g) => g.entries.map((e) => e.label));
      if (simple) expect(labels.filter((l) => /terminal/i.test(l))).toEqual([]);
      else expect(labels).toEqual(expect.arrayContaining(['Toggle terminal', 'New terminal']));
    }
  });

  it('the shortcuts sheet leaves the terminal out in Simple', async () => {
    shortcutsSheet.open();
    try {
      expect(await render(<ShortcutsSheet />, true)).not.toContain('>Terminal<');
      expect(await render(<ShortcutsSheet />, false)).toContain('<span>Terminal</span>');
    } finally {
      shortcutsSheet.close();
    }
  });
});
