import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { Approval, LedgerRun, LedgerSummary } from '@harness/core';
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
import { WhatGotDoneView, doneByDay } from '../views/Runs.js';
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

describe('Activity in Simple: what got done, and one spend total', () => {
  const run = (id: string, status: LedgerRun['status'], endedAt: string, prompt = `Task ${id}`): LedgerRun => ({
    runId: id,
    botId: 'bot_ledger',
    botName: 'Ledger',
    client: 'Acme',
    status,
    startedAt: endedAt,
    endedAt,
    tokensIn: 1200,
    tokensOut: 300,
    tokensCached: 0,
    costUsd: 0.04,
    costLabel: 'estimated',
    steps: 3,
    prompt,
  });
  const now = new Date(2026, 10, 4, 15, 0);
  const runs = [
    run('a', 'done', new Date(2026, 10, 4, 9, 30).toISOString(), 'Reconcile the supplier invoices'),
    run('b', 'failed', new Date(2026, 10, 4, 10, 0).toISOString()),
    run('c', 'done', new Date(2026, 10, 3, 17, 0).toISOString()),
    run('d', 'done', new Date(2026, 10, 1, 8, 0).toISOString()),
  ];
  const ledger = { runs, totalUsd: 1.02, totalRuns: 4, truncated: false, byClient: [], clients: ['Acme'] } as unknown as LedgerSummary;

  it('groups finished work by day, today first; what did not finish is not "done"', () => {
    const days = doneByDay(runs, now);
    expect(days.map((d) => d.day.split(',')[0])).toEqual(['Today', 'Yesterday', expect.any(String)]);
    expect(days[0]!.runs.map((r) => r.runId)).toEqual(['a']);
  });

  it('shows the timeline and one total; no table, tokens, clients or CSV', () => {
    const html = renderToStaticMarkup(<WhatGotDoneView ledger={ledger} onOpen={() => undefined} onAdvanced={() => undefined} now={now} />);
    expect(html).toContain('What got done');
    expect(html).toContain('$1.02</span> spent this month');
    expect(html).toContain('Reconcile the supplier invoices');
    for (const engineer of ['>Export CSV<', '>By client<', 'Tokens', 'role="table"', 'Acme']) expect(html).not.toContain(engineer);
    // Nothing is deleted: the ledger is one switch away.
    expect(html).toContain('Show advanced');
  });

  it('calls the page "What got done" in Simple, and "Runs" in Advanced', async () => {
    const simple = await booted(true);
    simple.store.set({ view: { kind: 'runs' } });
    expect(crumbsFor(simple.store.getSnapshot()).at(-1)!.label).toBe('What got done');
    const adv = await booted(false);
    adv.store.set({ view: { kind: 'runs' } });
    expect(crumbsFor(adv.store.getSnapshot()).at(-1)!.label).toBe('Runs');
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
