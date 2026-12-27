import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { astacCardText, type Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalInbox } from '../views/ApprovalInbox.js';
import { ApprovalBody } from '../phone/screens/Approval.js';
import { needsFullCard } from './ApprovalCard.js';

const ABOUT = 'Install a new agent, Chaser, built by Ops?\nIt can: read mail; send mail.\nIt asks you first, every time, to: send mail.';
const PAST = 'Tried on its last 6 runs: 4 would go the same way, 2 would go better.\nOps never saw the newest 2: 1 better, 0 worse, 1 the same, 0 different, 0 can’t be told.\nRun 2 back, better:\n- Wouldn’t ask';
const ask = (a: Approval, past: string | null): Approval => ({ ...a, id: 'apr_astac', kind: 'setup', intention: 'Change Chaser', target: 'install_astac_program:Chaser', detail: astacCardText([ABOUT], past, 'agent Chaser { }'), detailJson: null });

async function shown(past: string | null): Promise<{ inbox: string; phone: string; approval: Approval }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const approval = ask(store.getSnapshot().pendingApprovals[0]!, past);
  store.set({ view: { kind: 'approvals' }, pendingApprovals: [approval] });
  const draw = (el: JSX.Element): string => renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
  return { inbox: draw(<ApprovalInbox />), phone: draw(<ApprovalBody approval={approval} />), approval };
}

describe('a request to install an Astac agent', () => {
  it('says what it can do wherever it can be approved, never its name alone', async () => {
    const { inbox, phone, approval } = await shown(null);
    // Home offers a yes only on cards that don't need all of theirs (desktop/os/HomePage.tsx).
    expect(needsFullCard(approval)).toBe(true);
    for (const html of [inbox, phone]) {
      expect(html).toContain('It can: read mail; send mail.');
      expect(html).toContain('It asks you first, every time');
      expect(html).toContain('The Program');
      expect(html).not.toContain('install_astac_program');
      expect(html).not.toContain('On past runs');
    }
  });

  it('shows how it would have done, the runs its author never saw, and a way to what would change', async () => {
    const { inbox, phone } = await shown(PAST);
    for (const html of [inbox, phone]) {
      expect(html).toContain('4 would go the same way, 2 would go better');
      expect(html).toContain('Ops never saw the newest 2');
      expect(html).toContain('See What Would Change');
    }
  });
});
