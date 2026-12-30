import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FixtureTransport } from '../client/fixtures.js';
import { AutonomyView } from './Autonomy.js';
import { ApprovalCard } from './ApprovalCard.js';
import type { Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';

describe('"Does without asking" in a bot\'s Learning section', () => {
  it('lists live permissions with uses, the trial and the attended-only tag, and History with reasons; no red', async () => {
    const list = await new FixtureTransport().request('autonomy.list', { botId: 'bot_repo' });
    const html = renderToStaticMarkup(<AutonomyView list={list} who="Repo Watcher" />);
    expect(html).toContain('Does without asking');
    expect(html).toContain('Run <code>pnpm test --filter core</code>');
    expect(html).toContain('used 14 times');
    expect(html).toContain('only while you’re here');
    expect(html).toContain('trial, ends');
    expect(html).toContain('Revoke');
    expect(html).toContain('because you corrected it');
    expect(html).not.toMatch(/danger/);
  });

  it('says what will happen when there is nothing yet', () => {
    const html = renderToStaticMarkup(<AutonomyView list={{ live: [], history: [] }} who="Ops" />);
    expect(html).toContain('it offers to stop asking. You decide.');
  });

  it('Revoke confirms in plain words', async () => {
    const list = await new FixtureTransport().request('autonomy.list', { botId: 'bot_repo' });
    const html = renderToStaticMarkup(<AutonomyView list={list} who="Repo Watcher" confirming="grt_fx_tests" />);
    expect(html).toContain('Repo Watcher will ask again before it does this.');
    expect(html).not.toMatch(/btn--danger/);
  });

  it('the approval card says how many more yeses until the offer, and an earned yes says so', () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    store.set({ ready: true, status: 'open', bots: [] });
    const approval: Approval = {
      id: 'apr_x', runId: 'run_1', threadId: 'th_1', botId: 'bot_1', requestId: 'rq', kind: 'shell', intention: 'Run the core tests',
      target: 'pnpm test --filter core', detail: 'pnpm test --filter core',
      detailJson: JSON.stringify({ kind: 'shell', server: null, readOnly: false, canRememberForSession: true, towardAskingLess: { have: 8, need: 10 } }),
      state: 'pending', initiator: 'person', decidedBy: null, rememberRule: null, decidedAt: null, createdAt: new Date().toISOString(),
    };
    const draw = (a: Approval) =>
      renderToStaticMarkup(
        <RuntimeProvider runtime={{ store, actions, transport }}>
          <ApprovalCard approval={a} />
        </RuntimeProvider>,
      );
    expect(draw(approval)).toContain('2 more yeses and it offers to stop asking');
    const earned = draw({ ...approval, state: 'granted', decidedBy: 'policy', decidedByName: 'grant:grt_1', decidedAt: new Date().toISOString() });
    expect(earned).toContain('Approved by an earned permission');
  });
});
