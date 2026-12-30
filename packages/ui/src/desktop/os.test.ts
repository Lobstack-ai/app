import { describe, expect, it } from 'vitest';
import type { Bot, FileEntry, LedgerRun, RunSummary } from '@harness/core';
import type { AppState, View } from '../state/store.js';
import { APP_IDS } from './windows.js';
import { DESK_APPS, FIRST_PLACES, movePlace, ownerOf, PLACED } from './apps.js';
import { doing, jobsNow } from './agentsNow.js';
import { agentFor } from './ask.js';
import { finishedBy } from './os/HomePage.js';
import { byDay } from './os/ReceiptsPage.js';
import { sorted, whenChanged } from './os/files/look.js';
import { usdOf } from './os/WalletApp.js';
import { layoutFor, wantsDesktop } from './useDesktop.js';

const run = (botId: string, title: string, status = 'done'): RunSummary => ({ run: { id: `${botId}-${title}`, botId, prompt: '', status }, threadTitle: title }) as unknown as RunSummary;

describe('one home for each job', () => {
  it('lists every window once, in the dock’s order', () => {
    expect(DESK_APPS.map((a) => a.id)).toEqual(APP_IDS.filter((id) => id !== 'ext' && !id.startsWith('viewer')));
  });

  it('opens the window that owns a place', () => {
    const at = (view: View): string => ownerOf(view);
    expect(at({ kind: 'approvals' })).toBe('lobstack');
    expect(at({ kind: 'receipts' })).toBe('lobstack');
    expect(at({ kind: 'run', runId: 'r' })).toBe('lobstack');
    expect(at({ kind: 'agent', botId: 'b' })).toBe('agents');
    expect(at({ kind: 'routines' })).toBe('agents');
    expect(at({ kind: 'library' })).toBe('files');
    expect(at({ kind: 'spend' })).toBe('work');
    expect(at({ kind: 'apps' })).toBe('store');
  });

  it('starts each window that follows the store somewhere it owns', () => {
    for (const id of PLACED) expect(ownerOf(FIRST_PLACES[id].view), id).toBe(id);
  });

  it('moves only the window that owns the place, and nothing when nothing moved', () => {
    const spend: View = { kind: 'spend' };
    const next = movePlace(FIRST_PLACES, { view: spend, apps: null });
    expect(next.work.view).toBe(spend);
    expect(next.lobstack).toBe(FIRST_PLACES.lobstack);
    expect(movePlace(next, { view: spend, apps: null })).toBe(next);
  });

  it('shows the phone’s screens when there is no room for windows, and one page only when asked', () => {
    expect(layoutFor(1440, '')).toBe('windows');
    expect(layoutFor(390, '')).toBe('phone');
    expect(layoutFor(899, '?fixtures=1')).toBe('phone');
    expect(layoutFor(390, '?layout=page')).toBe('page');
    expect(layoutFor(1440, '?layout=page')).toBe('page');
  });

  it('is a desktop from 900 wide, and one page when asked', () => {
    expect(wantsDesktop(1440, '')).toBe(true);
    expect(wantsDesktop(899, '')).toBe(false);
    expect(wantsDesktop(1440, '?layout=page')).toBe(false);
  });
});

describe('what an agent is doing', () => {
  const bot = { id: 'a', name: 'Pipeline' } as unknown as Bot;
  const says = (state: string, pendingApprovals = 0): string => doing({ presence: { a: { botId: 'a', state, pendingApprovals, activeRuns: 0, spendMtdUsd: 0, budgetPaused: false } }, bots: [bot] } as unknown as AppState, bot).words;

  it('says an approval is needed only when there is one to give', () => {
    expect(says('needs_you', 1)).toBe('Needs your approval');
    expect(says('stuck')).toBe('Stopped by a problem');
    expect(says('needs_you')).toBe('Waiting for you');
    expect(says('idle')).toBe('Ready');
  });
});

describe('Home', () => {
  it('says what each agent finished, once each, and leaves out what failed', () => {
    const got = finishedBy([run('a', 'Payouts'), run('b', 'Broke', 'failed'), run('a', 'Invoices'), run('c', 'Poster')]);
    expect(got).toEqual([
      { botId: 'a', job: 'Payouts', more: 1, runId: 'a-Payouts' },
      { botId: 'c', job: 'Poster', more: 0, runId: 'c-Poster' },
    ]);
  });

  it('doesn’t call a plan that still waits for a yes finished', () => {
    const r = run('a', 'Payouts');
    expect(finishedBy([r], new Set([r.run.threadId]))).toEqual([]);
  });

  it('gives a job to the agent it names, and to the first when none stands out', () => {
    const bots = [
      { id: 'w', name: 'Repo Watcher', role: 'watches pull requests', systemPrompt: '' },
      { id: 'l', name: 'Ledger', role: 'reconciles Stripe payouts against invoices', systemPrompt: '' },
    ] as unknown as Bot[];
    expect(agentFor('Reconcile the invoices against Stripe payouts', bots)?.id).toBe('l');
    expect(agentFor('hello', bots)?.id).toBe('w');
    expect(agentFor('hello', [])).toBeUndefined();
  });

  it('names what each agent is on by its newest job', () => {
    expect([...jobsNow([run('a', 'New'), run('a', 'Old'), run('b', ' ')])]).toEqual([['a', 'New']]);
  });
});

describe('Receipts', () => {
  it('groups by day, newest first', () => {
    const now = new Date(2026, 11, 26, 9);
    const at = (d: Date): LedgerRun => ({ runId: d.toISOString(), startedAt: d.toISOString(), endedAt: d.toISOString() }) as unknown as LedgerRun;
    const days = byDay([at(new Date(2026, 11, 26, 8)), at(new Date(2026, 11, 26, 0, 5)), at(new Date(2026, 11, 25, 23)), at(new Date(2026, 11, 20, 12))], now);
    expect(days.map((d) => d.runs.length)).toEqual([2, 1, 1]);
    expect(days.slice(0, 2).map((d) => d.day)).toEqual(['Today', 'Yesterday']);
  });
});

describe('Files', () => {
  const f = (name: string, kind: 'file' | 'folder', size: number | null, modifiedAt: string): FileEntry => ({ name, path: name, kind, size, modifiedAt, hidden: false });
  const all = [f('b2.txt', 'file', 5, '2026-01-02'), f('b10.txt', 'file', 9, '2026-01-01'), f('Zed', 'folder', null, '2025-01-01')];
  it('keeps folders first, whatever it sorts by', () => {
    expect(sorted(all, 'name').map((e) => e.name)).toEqual(['Zed', 'b2.txt', 'b10.txt']);
    expect(sorted(all, 'size').map((e) => e.name)).toEqual(['Zed', 'b10.txt', 'b2.txt']);
    expect(sorted(all, 'date').map((e) => e.name)).toEqual(['Zed', 'b2.txt', 'b10.txt']);
  });
  it('says nothing about a date it does not know', () => {
    expect(whenChanged(null)).toBe('');
    expect(whenChanged(new Date(2020, 1, 2).toISOString(), new Date(2026, 1, 2))).toContain('2020');
  });
});

describe('Wallet', () => {
  it('never counts a balance it could not read', () => {
    const w = (...on: object[]): number | null => usdOf({ on } as never);
    expect(w({ usdc: '1204.5', native: null }, { usdc: '2', native: null })).toBe(1206.5);
    expect(w({ usdc: null, native: null })).toBeNull();
    expect(w({ usdc: '4', native: null, error: 'offline' })).toBeNull();
    expect(w({ usdc: null, native: null, error: 'offline' }, { usdc: '3', native: '0' })).toBe(3);
  });
});
