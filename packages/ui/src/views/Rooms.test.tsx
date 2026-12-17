import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { Run, Step } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store, landingFor } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { AgentsPage } from './Agents.js';
import { TeamsPage } from './Teams.js';
import { Library } from './Library.js';
import { HOME_NEEDS_SHOWN, HomePage } from './Home.js';
import { replyReceipt } from '../lib/receipt.js';
import { crewCount, crewLine } from '../lib/crew.js';
import { leashWords } from '../lib/policy.js';
import { appsOpenFor } from '../lib/appsCatalog.js';
import { libraryFilter } from '../lib/libraryFilter.js';
import { readFileSync } from 'node:fs';

/**
 * The 2026-12 sweep's rooms (Lane A): the rail's Agents and Teams open pages,
 * the merged rooms land old links, Home lists the top three, and every reply
 * has a receipt. Rendered, not mounted, as the rest of this package does.
 */

async function booted(simple = true): Promise<{ store: Store; actions: Actions; transport: FixtureTransport }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  store.set({ simple });
  return { store, actions, transport };
}

async function render(node: ReactNode, setup?: (s: Store) => void): Promise<string> {
  const { store, actions, transport } = await booted();
  setup?.(store);
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

describe('the rail’s Agents and Teams open pages (P0-2)', () => {
  it('Agents: a card per agent with its face, its job and what it is doing; waiting on you said in words', async () => {
    const html = await render(<AgentsPage />);
    expect(html).toContain('<h1 class="page__title">Agents</h1>');
    expect(html).toContain('Repo Watcher');
    expect(html).toMatch(/class="crew-card__state is-needs_you">Waiting on you · \d+ decisions?</);
    expect(html).toContain('>Details<');
  });

  it('Teams: crews of Lob faces with plain names (no #), and who is working or waiting on you', async () => {
    const html = await render(<TeamsPage />);
    expect(html).toContain('<h1 class="page__title">Teams</h1>');
    expect(html).toContain('class="team-card__name">Ops<');
    expect(html).not.toMatch(/>#\w/);
    expect(html).toContain('class="crew-mark"');
    expect(html).toMatch(/waiting on you|working|Nobody is working right now/);
  });
});

describe('old links land on the merged rooms', () => {
  it('Runs, Performance and Background tasks on Spend; Events on Automations; Tables in Library', () => {
    expect(landingFor({ kind: 'runs', client: 'Acme' })).toEqual({ kind: 'spend', client: 'Acme' });
    expect(landingFor({ kind: 'runs' })).toEqual({ kind: 'spend' });
    expect(landingFor({ kind: 'performance' })).toEqual({ kind: 'spend' });
    expect(landingFor({ kind: 'jobs' })).toEqual({ kind: 'spend' });
    expect(landingFor({ kind: 'triggers' })).toEqual({ kind: 'routines' });
    expect(landingFor({ kind: 'tables', tableId: 'tbl_1' })).toEqual({ kind: 'library', tableId: 'tbl_1' });
    expect(landingFor({ kind: 'tables' })).toEqual({ kind: 'library', tableId: '' });
    expect(landingFor({ kind: 'home' })).toEqual({ kind: 'home' });
  });

  it('Telegram setup from Settings lands on Apps & Skills › Telegram', () => {
    expect(appsOpenFor({ kind: 'connector_add', connectorKind: 'telegram' })).toEqual({ filter: 'all', page: { kind: 'telegram' } });
    expect(appsOpenFor({ kind: 'connector_add', connectorKind: 'slack' })).toEqual({ filter: 'all', sheet: { kind: 'add', connectorKind: 'slack' } });
  });
});

describe('Library holds Tables now', () => {
  it('has a Tables collection beside the files, and the search is wide enough to read whole', async () => {
    libraryFilter.reset();
    const html = await render(<Library />);
    expect(html).toMatch(/role="radio"[^>]*>Tables</);
    expect(html).toContain('placeholder="Search by name"');
    const css = readFileSync(new URL('./library.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.lib-search \{[^}]*min-width: 13rem/);
    libraryFilter.set({ kind: 'tables' });
    const tables = await render(<Library />);
    expect(tables).toContain('class="lib-tables"');
    expect(tables).not.toContain('placeholder="Search by name"');
    libraryFilter.reset();
  });
});

describe('Home lists the top three; Approvals has the rest', () => {
  it('three, then "See all N in Approvals"', async () => {
    const { store, actions, transport } = await booted();
    const overview = await transport.request('home.overview', {});
    const n = store.getSnapshot().pendingApprovals.length;
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <HomePage data={overview} />
      </RuntimeProvider>,
    );
    expect(HOME_NEEDS_SHOWN).toBe(3);
    if (n > 3) expect(html).toContain(`See all ${n} in Approvals`);
    expect(html).not.toContain('Coming up');
    expect(html).not.toMatch(/spent today/);
  });
});

describe('the receipt under every reply', () => {
  const run = { startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:00:12.000Z', costUsd: 0.02 } as Pick<Run, 'startedAt' | 'endedAt' | 'costUsd'>;
  const step = (kind: Step['kind']): Step => ({ kind }) as Step;
  it('steps · approvals · cost · time', () => {
    expect(replyReceipt(run, [step('tool'), step('tool'), step('think'), step('tool'), step('message')], 1)).toBe('4 steps · 1 approval · $0.02 · 12s');
  });
  it('says money in cents, and under a cent as that, never "$0.00"', () => {
    expect(replyReceipt({ ...run, costUsd: 0.021 }, [step('tool')], 0)).toBe('1 step · no approvals · $0.02 · 12s');
    expect(replyReceipt({ ...run, costUsd: 0.0031 }, [step('tool')], 0)).toBe('1 step · no approvals · under $0.01 · 12s');
  });
  it('says none plainly, and leaves out a cost it does not have', () => {
    expect(replyReceipt({ ...run, costUsd: 0 }, [], 0)).toBe('No steps · no approvals · 12s');
  });
});

describe('the words', () => {
  it('a team’s line says who is working and who waits on you', () => {
    expect(crewLine(['Ledger'], ['Counsel'])).toBe('Ledger is working · Counsel is waiting on you');
    expect(crewLine(['A', 'B', 'C'], [])).toBe('A and 2 others are working');
    expect(crewLine([], [])).toBe('Nobody is working right now');
    expect(crewCount(2, 1)).toBe('2 working · 1 waiting on you');
  });
  it('the composer says the agent’s approval setting, not a thinking dial', () => {
    expect(leashWords('ask_on_write')).toBe('Asks before it changes anything');
    expect(leashWords('ask_always')).toBe('Asks before every step');
    expect(leashWords('auto')).toBe('Doesn’t ask first');
  });
  it('the demo conversations type no @-mentions', () => {
    const src = readFileSync(new URL('../client/fixtures.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/bodyMd:[^\n]*@(Ledger|Inbox Triage|Repo Watcher)/);
  });
});
