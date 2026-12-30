import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard } from './ApprovalCard.js';

/** UX 20: a remembered yes says what it kept, with Undo; one that ran out of time says Expired. */

async function boot(): Promise<{ store: Store; actions: Actions; transport: FixtureTransport }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, actions, transport };
}

function draw(rt: { store: Store; actions: Actions; transport: FixtureTransport }, approval: Approval): string {
  return renderToStaticMarkup(
    <RuntimeProvider runtime={rt}>
      <ApprovalCard approval={approval} />
    </RuntimeProvider>,
  );
}

const pendingById = (store: Store, id: string) => store.getSnapshot().pendingApprovals.find((a) => a.id === id)!;

describe('the saved rule on the card (UX 20)', () => {
  it('a folder: what was saved, Undo, and where Settings keeps it', async () => {
    const rt = await boot();
    const card = pendingById(rt.store, 'apr_lf_plan');
    const html = draw(rt, { ...card, state: 'granted', rememberRule: 'folder', decidedAt: new Date().toISOString() });
    expect(html).toContain('Saved: Ledger can read Desktop for you');
    expect(html).toContain('>Undo<');
    expect(html).toContain('>Permissions<');
  });

  it('a yes for this conversation says so, with nothing to undo', async () => {
    const rt = await boot();
    const card = pendingById(rt.store, 'apr_shell');
    const html = draw(rt, { ...card, state: 'granted', rememberRule: 'pnpm for this session' });
    expect(html).toContain('Saved for this conversation');
    expect(html).not.toContain('>Undo<');
  });

  it('a card that ran out of time says Expired', async () => {
    const rt = await boot();
    const card = pendingById(rt.store, 'apr_shell');
    expect(draw(rt, { ...card, state: 'expired', decidedAt: new Date().toISOString() })).toMatch(/apr--expired[\s\S]*Expired/);
  });
});

describe('Undo takes the grant back, as Settings does (UX 20)', () => {
  it('the folder leaves Settings › Permissions', async () => {
    const rt = await boot();
    const before = (await rt.transport.request('folders.list', {})).length;
    await rt.actions.decide('apr_lf_plan', 'approve_for_session');
    const granted = rt.store.getSnapshot().recentDecisions.find((a) => a.id === 'apr_lf_plan')!;
    expect((await rt.transport.request('folders.list', {})).length).toBe(before + 1);
    expect(await rt.actions.undoRemembered(granted)).toBe(true);
    const after = await rt.transport.request('folders.list', {});
    expect(after.length).toBe(before);
    expect(after.some((g) => g.botId === granted.botId && g.path === '/Users/sam/Desktop')).toBe(false);
  });

  it('the agent comes off the login, as the Vault takes it off', async () => {
    const rt = await boot();
    await rt.actions.decide('apr_lg_first', 'approve_for_session');
    const granted = rt.store.getSnapshot().recentDecisions.find((a) => a.id === 'apr_lg_first')!;
    const agentsOf = async () => (await rt.transport.request('login.list', {})).find((l) => l.id === 'lgn_fx_trader')!.agents;
    expect(await agentsOf()).toContain(granted.botId);
    expect(await rt.actions.undoRemembered(granted)).toBe(true);
    expect(await agentsOf()).not.toContain(granted.botId);
  });
});
