import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { astacCardText, type Approval } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalInbox } from '../views/ApprovalInbox.js';
import { ApprovalCard as DeskCard, AskCards } from '../desktop/lob/Approval.js';
import { ApproveSheet, AskCard } from '../mobile/Approve.js';
import { MobileProvider, type Nav } from '../mobile/nav.js';
import { needsFullCard } from './ApprovalCard.js';

const ABOUT = 'Install a new agent, Chaser, built by Ops?\nIt can: read mail; send mail.\nIt asks you first, every time, to: send mail.';
const PAST = 'Tried on its last 6 runs: 4 would go the same way, 2 would go better.\nOps never saw the newest 2: 1 better, 0 worse, 1 the same, 0 different, 0 can’t be told.\nRun 2 back, better:\n- Wouldn’t ask';
const ask = (a: Approval, past: string | null, about = ABOUT): Approval => ({ ...a, id: 'apr_astac', kind: 'setup', intention: 'Change Chaser', target: 'install_astac_program:Chaser', detail: astacCardText([about], past, 'agent Chaser { }'), detailJson: null });

async function shown(past: string | null, about = ABOUT): Promise<{ inbox: string; desk: string; phone: string; chat: string; approval: Approval }> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const approval = ask(store.getSnapshot().pendingApprovals[0]!, past, about);
  store.set({ view: { kind: 'approvals' }, pendingApprovals: [approval] });
  const draw = (el: JSX.Element): string => renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
  const none = (): void => undefined;
  const nav: Nav = { at: { name: 'today' }, over: null, from: { name: 'agents' }, go: none, open: none, close: none, back: none, talk: async () => undefined };
  const onPhone = (el: JSX.Element): string => draw(<MobileProvider nav={nav} extras={{ phone: true }}>{el}</MobileProvider>);
  return { inbox: draw(<ApprovalInbox />), desk: draw(<DeskCard approval={approval} />), phone: onPhone(<ApproveSheet approvalId={approval.id} />), chat: onPhone(<AskCard approval={approval} />), approval };
}

describe('a request to install an Astac agent', () => {
  it('says what it can do wherever it can be approved, never its name alone', async () => {
    const { inbox, desk, phone, approval } = await shown(null);
    // Home offers a yes only on cards that don't need all of theirs (desktop/os/HomePage.tsx).
    expect(needsFullCard(approval)).toBe(true);
    for (const html of [inbox, desk, phone]) {
      expect(html).toContain('It can: read mail; send mail.');
      expect(html).toContain('It asks you first, every time');
      expect(html).toContain('The Program');
      expect(html).not.toContain('install_astac_program');
      expect(html).not.toContain('On past runs');
    }
  });

  it('opens the whole of it from a conversation on the phone, and takes no yes there', async () => {
    const { chat, phone } = await shown(null);
    expect(chat).toContain('See All of It');
    expect(chat).not.toMatch(/>Approve</);
    expect(phone).toMatch(/>Approve</);
  });

  it('shows how it would have done, the runs its author never saw, and a way to what would change', async () => {
    const { inbox, desk, phone } = await shown(PAST);
    for (const html of [inbox, desk, phone]) {
      expect(html).toContain('4 would go the same way, 2 would go better');
      expect(html).toContain('Ops never saw the newest 2');
      expect(html).toContain('See What Would Change');
    }
  });

  it('shows every member of a team and what was learned, on every screen', async () => {
    const about = 'Install Desk, a team of 2, built by Smith?\nIt can: read email.\nWhat each one can do alone:\n- Desk: hand work to Reader. Asks first: send email.\n- Reader: read files.\nIt asks you first, every time, to: send email. It has 1 test, and it passes. It tries the whole team together: "counts".\nSmith says why: "You keep the logs"\nBefore writing this, Smith read 6 requests you said no to.';
    const { inbox, desk, phone } = await shown(null, about);
    for (const html of [inbox, desk, phone]) {
      expect(html).toContain('Desk, who you talk to');
      expect(html).toMatch(/hand work to reader/i);
      expect(html).toMatch(/read files/i);
      expect(html).toContain('1 test, and it passes');
      expect(html).toContain('You keep the logs');
      expect(html).toContain('from 6 requests');
    }
    expect(desk).toContain('wants to install a team');
    expect(desk).toContain('>Install<');
  });

  it('says what an update checks less, on every screen', async () => {
    const { inbox, desk, phone } = await shown(null, 'Change Chaser from version 2? Coach wrote it, and 6 lines are different.\nIt checks less than before:\n- It could only send money under $500. That check is gone\nNothing it couldn’t do before.');
    for (const html of [inbox, desk, phone]) {
      expect(html).toContain('It Checks Less Than Before');
      expect(html).toContain('That check is gone');
    }
    expect(desk).toContain('Change Chaser from version 2?');
    expect(desk).toContain('wants to change an agent');
  });

  it('says on every screen where a version is easier to fool', async () => {
    const { inbox, desk, phone } = await shown(null, "Change Chaser from version 2? Coach wrote it, and 6 lines are different.\nIt's easier to fool than version 2. Astac tried 22 changes to what it reads, and only this version did this:\n- If the same thing came twice, it would ask you to pay Ana");
    for (const html of [inbox, desk, phone]) {
      expect(html).toContain('Easier to Fool Than Before');
      expect(html).toContain('If the same thing came twice, it would ask you to pay Ana');
      expect(html).toContain('Astac tried 22 made-up changes');
    }
  });
});

describe('several a program asks about at once', () => {
  it('is one card with all of them on the computer, and one sheet on the phone; nobody new is chosen', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    const base = store.getSnapshot().pendingApprovals[0]!;
    const list = [['Fly.io', '$40.00'], ['Ben Oak', '$900.00']].map(([who, usd], i) => ({ ...base, id: `l${i}`, kind: 'payment', target: `pay_${i}`, detail: '', detailJson: JSON.stringify({ program: { does: `Pay ${who} ${usd}`, says: 'Pay it?', act: { do: 'pay.send', args: [who, usd, 'x'] }, list: { id: 'a', at: i + 1, of: 2 }, ...(i ? { firstTime: true } : {}) } }) }) as Approval);
    store.set({ pendingApprovals: list });
    const draw = (el: JSX.Element): string => renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
    const none = (): void => undefined;
    const nav: Nav = { at: { name: 'today' }, over: null, from: { name: 'agents' }, go: none, open: none, close: none, back: none, talk: async () => undefined };
    const desk = draw(<AskCards list={[...list].reverse()} />);
    const phone = draw(<MobileProvider nav={nav} extras={{ phone: false }}><ApproveSheet approvalId="l1" /></MobileProvider>);
    for (const html of [desk, phone]) {
      expect(html).toContain('Pay 2 people, $940.00 in all');
      expect(html).toContain('Pay 1, $40.00');
      expect(html).toContain('None of Them');
      expect(html.match(/type="checkbox"/g)).toHaveLength(2);
      expect(html.match(/checked=""/g)).toHaveLength(1);
      expect(html.indexOf('Fly.io')).toBeLessThan(html.indexOf('Ben Oak'));
      expect(html).toContain('You haven’t paid them before');
    }
  });
});
