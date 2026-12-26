import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LedgerRun, RunTimeline } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { LockView } from '../phone/LockScreen.js';
import { FIXTURE_PHONE_ID, PhoneFixtureTransport } from '../phone/runtime.js';
import { AgentPage, Agents } from './Agents.js';
import { ApproveSheet, decideFromPhone } from './Approve.js';
import { ChatView } from './Chat.js';
import { ComputersView } from './Computers.js';
import { computersOf, onlineLine, saidOf } from './data.js';
import { FirstRun, PhoneLogIn } from './FirstRun.js';
import { Tabs } from './Mobile.js';
import { atOf, overOf } from './Narrow.js';
import { MobileProvider, type At, type Extras, type Nav } from './nav.js';
import { draftFor, nameFor, NewAgent } from './NewAgent.js';
import { matches, ReceiptView, saidOnPhone } from './Receipts.js';
import { Store as StoreScreen } from './Store.js';
import { TodayView } from './Today.js';
import { speakable } from './Voice.js';
import { WalletView } from './Wallet.js';

/*
 * The phone's screens, each drawn from the sample account through the same
 * Store and Actions the computer uses. Screens that read on arrival are drawn
 * from the half that takes what was read, since a static render runs no
 * effects.
 */

async function boot(): Promise<{ store: Store; actions: Actions; transport: PhoneFixtureTransport; wrap: (n: ReactNode, o?: { at?: At; extras?: Extras }) => string }> {
  const store = new Store();
  const transport = new PhoneFixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  // createRuntime wires the transport's status into the store; this helper builds the pieces by hand.
  store.setStatus(transport.status());
  const none = (): void => undefined;
  const wrap = (node: ReactNode, { at = { name: 'today' }, extras = { phone: true } }: { at?: At; extras?: Extras } = {}): string => {
    const nav: Nav = { at, over: null, from: { name: 'agents' }, go: none, open: none, close: none, back: none, talk: async () => undefined };
    return renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <MobileProvider nav={nav} extras={extras}>
          {node}
        </MobileProvider>
      </RuntimeProvider>,
    );
  };
  return { store, actions, transport, wrap };
}

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** Every gold button, by its words. */
const gold = (html: string): string[] => [...html.matchAll(/<button[^>]*class="[^"]*m-gold[^"]*"[^>]*>([\s\S]*?)<\/button>/g)].map((x) => text(x[1]!).trim());

describe('Log In on the phone', () => {
  it('says Log In as the app does, and never Sign In', async () => {
    const { wrap } = await boot();
    const hello = text(wrap(<PhoneLogIn onIn={() => undefined} />));
    expect(hello).toContain('Your computers do the work.');
    expect(hello).toContain('I Already Have an Account');
    const log = text(wrap(<PhoneLogIn onIn={() => undefined} start="new" />)) + text(wrap(<PhoneLogIn onIn={() => undefined} start="have" />));
    expect(log).toContain('Log In');
    expect(log).toContain('Continue with Apple');
    expect(log).toContain('Create an Account');
    expect(log + hello).not.toMatch(/Sign In\b|Sign in\b/);
  });
});

describe('Today', () => {
  it('puts every approval first, payments at the top, then what is going on and what got done', async () => {
    const { wrap, transport, store } = await boot();
    const data = await transport.request('home.overview', {});
    const devices = await transport.request('devices.list', {});
    const html = wrap(<TodayView data={data} devices={devices} />);
    const t = text(html);
    const waiting = store.getSnapshot().pendingApprovals.length;
    expect(html.match(/m-card m-wait/g)?.length).toBe(waiting);
    expect(t).toMatch(/1 of 2 computers online/);
    expect(t.indexOf('$48.00')).toBeLessThan(t.indexOf('Re-run Tuesday'));
    expect(t).toContain('The page shows $52.40');
    expect(t.indexOf('Approvals')).toBeLessThan(t.indexOf('Jobs'));
    expect(t.indexOf('Jobs')).toBeLessThan(t.indexOf('Since You Last Looked'));
    expect(t).toContain('Your Computers');
  });

  it('paints no gold: a card opens the request, it never answers it', async () => {
    const { wrap, transport } = await boot();
    expect(gold(wrap(<TodayView data={await transport.request('home.overview', {})} devices={null} />))).toEqual([]);
  });

  it('says so when nothing needs you, and shows no money that is not there', async () => {
    const { wrap, store } = await boot();
    store.set({ pendingApprovals: [] });
    const t = text(wrap(<TodayView data={null} devices={null} />));
    expect(t).toContain('Nothing needs you');
    expect(t).not.toContain('Wallet');
    expect(t).not.toContain('Trading');
  });

  it('counts the computers it knows, and never makes one up', () => {
    expect(onlineLine(computersOf(null, true), true)).toBe('Your computer is online');
    expect(onlineLine(computersOf(null, true), false)).toBe('Not connected');
    expect(computersOf(null, false).here).toBe('This computer');
  });
});

describe('An approval', () => {
  it('leads a payment with its amount, says the page disagrees, and approves with Face ID on the phone', async () => {
    const { wrap } = await boot();
    const html = wrap(<ApproveSheet approvalId="apr_cr_card" />);
    const t = text(html);
    expect(t).toContain('$48.00');
    expect(t).toContain('checkout.lumen-goods.example');
    expect(t).toContain('Visa ending 4242');
    expect(t).toContain('The page shows $52.40, not $48.00');
    expect(t).toContain('Security code');
    expect(t).toContain('Can’t be undone');
    expect(gold(html)).toEqual(['Approve']);
    expect(html).toContain('aria-label="Approve with Face ID"');
    expect(t).toContain('Decline');
    expect(t).not.toContain('Deny');
  });

  it('claims no Face ID in a window on a computer', async () => {
    const { wrap } = await boot();
    expect(wrap(<ApproveSheet approvalId="apr_cr_card" />, { extras: { phone: false } })).not.toContain('Face ID');
  });

  it('shows a change as its lines, with a plain Approve', async () => {
    const { wrap } = await boot();
    const html = wrap(<ApproveSheet approvalId="apr_write" />);
    expect(html).toContain('is-add');
    expect(html).not.toContain('Face ID');
    expect(gold(html)).toEqual(['Approve']);
  });

  it('never shows an id in place of words', async () => {
    const { wrap, store } = await boot();
    for (const a of store.getSnapshot().pendingApprovals) expect(text(wrap(<ApproveSheet approvalId={a.id} />)), a.id).not.toMatch(/login:|checkout:|trigger:new|file:\//);
  });

  it('says so when it was answered already', async () => {
    const { wrap } = await boot();
    const html = wrap(<ApproveSheet approvalId="apr_branch" />);
    expect(text(html)).toContain('This was answered already.');
    expect(gold(html)).toEqual([]);
  });
});

describe('A conversation', () => {
  it('draws your words, what the agent did, its answer, its file and its question', async () => {
    const { wrap, actions } = await boot();
    await actions.openThread('th_budget_asking');
    const html = wrap(<ChatView threadId="th_budget_asking" />, { at: { name: 'chat', id: 'th_budget_asking' } });
    const t = text(html);
    expect(html).toMatch(/class="m-m m-me mob-me"[^>]*>Make me a simple monthly budget/);
    expect(t).toContain('Waiting for you');
    expect(t).toContain('Here’s a budget you can fill in.');
    expect(t).toContain('Monthly budget');
    expect(t).toContain('Post “Monthly budget” to the Finance team?');
    expect(t).toContain('Everyone on the team will see it');
    expect(gold(html)).toEqual(['Approve']);
    expect(t).toContain('Receipt');
    expect(html).toContain('placeholder="Message Ledger"');
    for (const label of ['Attach a file', 'Talk to Ledger', 'Send', 'Details', 'Back']) expect(html).toContain(`aria-label="${label}"`);
  });
});

describe('Agents', () => {
  it('lists everyone with what each is doing, outside agents by their own mark', async () => {
    const { wrap, actions } = await boot();
    await actions.updateBot('bot_ledger', { runtime: 'acp:claude-code' });
    const html = wrap(<Agents />);
    const t = text(html);
    expect(t).toContain('Repo Watcher');
    expect(t).toContain('Needs your approval · 5 things');
    expect(t).toContain('Ready');
    expect(html).toContain('sigil--brand');
    expect(html).not.toContain('/avatars/');
    expect(t).toContain('New Agent');
  });

  it('gives each a page: message it, what waits, its money, apps, model and automations', async () => {
    const { wrap } = await boot();
    const t = text(wrap(<AgentPage botId="bot_ledger" />));
    for (const words of ['Message', 'Waiting for You', 'Money', 'Apps', 'On Its Computer', 'How It Runs', 'Automations']) expect(t).toContain(words);
    expect(t).toContain('has no wallet');
  });

  it('makes one from your own words, named after the job it is most like', async () => {
    const { wrap } = await boot();
    expect(text(wrap(<NewAgent />))).toContain('Say what it should do, like you’d tell a person');
    expect(nameFor('zzz qqq', [])).toBe('Helper');
    expect(nameFor('zzz qqq', ['Helper'])).toBe('Helper 2');
    const d = draftFor('  Chase late invoices  ', 'Chaser');
    expect(d).toMatchObject({ name: 'Chaser', role: 'Chase late invoices', approvalPolicy: 'ask_on_write' });
    expect(d.systemPrompt).toContain('Chase late invoices');
  });
});

describe('Receipts', () => {
  const run = { runId: 'r', botId: 'b', botName: 'Ledger', threadTitle: 'Pay the AWS invoice', prompt: '' } as unknown as LedgerRun;
  const record = (approvals: unknown[]): RunTimeline => ({ approvals }) as unknown as RunTimeline;

  it('says who said yes from the job’s own record', () => {
    expect(saidOf(undefined)).toBeNull();
    expect(saidOf(record([]))).toBe('alone');
    expect(saidOf(record([{ decidedBy: 'person', state: 'granted' }]))).toBe('yes');
    expect(saidOf(record([{ decidedBy: 'person', state: 'denied' }]))).toBe('no');
    expect(saidOf(record([{ decidedBy: 'policy', state: 'denied' }]))).toBe('blocked');
  });

  it('finds them by words and by kind', () => {
    const paid = record([{ kind: 'payment', decidedBy: 'person', state: 'granted', intention: 'Pay AWS', detail: '' }]);
    expect(matches(run, paid, 'Money', '')).toBe(true);
    expect(matches(run, record([]), 'Money', '')).toBe(false);
    expect(matches(run, paid, 'All', 'aws')).toBe(true);
    expect(matches(run, paid, 'All', 'figma')).toBe(false);
    expect(matches(run, paid, 'Blocked', '')).toBe(false);
  });

  it('opens one with who said yes, the model, what changed, the cost and the time', async () => {
    const { wrap, transport } = await boot();
    const t = await transport.request('run.timeline', { runId: 'run_receipt_budget' });
    const d = await transport.request('run.get', { runId: 'run_receipt_budget' });
    const html = wrap(<ReceiptView t={t!} detail={d} />, { at: { name: 'receipts' } });
    const words = text(html);
    expect(words).toContain('Monthly budget');
    for (const k of ['Who said yes', 'Model', 'Changed', 'Cost', 'Time', 'What Happened']) expect(words).toContain(k);
    expect(words).toContain('14 seconds');
    expect(words).toContain('You approved');
    expect(gold(html)).toEqual([]);
  });

  it('says this phone when this phone answered', () => {
    const a = { state: 'granted', decidedBy: 'person', decidedByName: null, decidedVia: 'phone', decidedAt: '2026-12-02T14:41:00Z' } as unknown as Parameters<typeof saidOnPhone>[0];
    expect(saidOnPhone(a).text).toMatch(/^Approved on this phone · /);
    expect(saidOnPhone({ ...a, state: 'denied' }).text).toMatch(/^Declined on this phone · /);
    expect(saidOnPhone({ ...a, decidedVia: null }).text).toMatch(/^Approved by you/);
  });
});

describe('Computers, Store and Wallet', () => {
  it('lists the account’s computers and who is on the one that answers', async () => {
    const { wrap, transport } = await boot();
    const devices = await transport.request('devices.list', {});
    expect(devices.devices.find((d) => d.current)?.id).toBe(FIXTURE_PHONE_ID);
    const t = text(wrap(<ComputersView devices={devices} />));
    expect(t).toContain('Dan’s MacBook Pro');
    expect(t).toMatch(/Online · \d+ agents/);
    expect(t).toContain('Last seen 4 days ago');
    expect(t).toContain('Add a computer');
    // Nothing the app can't read is drawn: the design's memory and storage bars wait until it can.
    expect(t).not.toMatch(/Memory|Storage|Try a Problem/);
    expect(t).not.toContain('Settings');
  });

  it('has a Store of agents, apps and skills', async () => {
    const { wrap } = await boot();
    const t = text(wrap(<StoreScreen />));
    for (const words of ['For You', 'Agents', 'Apps', 'Skills', 'Ledger', 'Get']) expect(t).toContain(words);
  });

  it('says there is no wallet rather than a made-up balance', async () => {
    const { wrap } = await boot();
    const t = text(wrap(<WalletView wallets={[]} />));
    expect(t).toContain('No agent has a wallet yet');
    expect(t).not.toContain('$');
  });
});

describe('The lock screen', () => {
  it('says who wants to pay how much, keeps the details off, and never offers a yes', async () => {
    const { wrap, store, transport } = await boot();
    const payment = store.getSnapshot().pendingApprovals.find((a) => a.id === 'apr_cr_card')!;
    const data = await transport.request('home.overview', {});
    const html = wrap(<LockView approval={payment} recent={data.recent} now={new Date('2026-12-02T10:12:00')} />);
    const t = text(html);
    expect(t).toContain('Ledger wants to pay $48.00');
    expect(t).toContain('Details stay off the lock screen.');
    expect(t).not.toMatch(/Visa|lumen-goods/);
    expect(t).toContain('Review');
    expect(t).toContain('Decline');
    expect(t).not.toContain('Approve');
    expect(gold(html)).toEqual([]);
    expect(t).toMatch(/finished “/);
  });
});

describe('The tab bar', () => {
  it('has four tabs, marks the current one and counts what waits', async () => {
    const { wrap, store } = await boot();
    const html = wrap(<Tabs current="today" />);
    const n = store.getSnapshot().pendingApprovals.length;
    expect(html.match(/<button/g)?.length).toBe(4);
    expect(html).toContain(`aria-label="Today, ${n} waiting"`);
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="Today/);
    expect(gold(html)).toEqual([]);
  });
});

describe('A window too narrow for windows', () => {
  it('shows the phone’s screen for each of the store’s views, so every link still lands', () => {
    expect(atOf({ kind: 'home' })).toEqual({ name: 'today' });
    expect(atOf({ kind: 'approvals' })).toEqual({ name: 'today' });
    expect(atOf({ kind: 'thread', threadId: 't' })).toEqual({ name: 'chat', id: 't' });
    expect(atOf({ kind: 'agent', botId: 'b' })).toEqual({ name: 'agent', id: 'b' });
    expect(atOf({ kind: 'apps' })).toEqual({ name: 'store' });
    expect(atOf({ kind: 'library' })).toEqual({ name: 'older' });
    expect(overOf({ kind: 'run', runId: 'r' })).toEqual({ name: 'receipt', id: 'r' });
    expect(overOf({ kind: 'approvals', focus: 'a' })).toEqual({ name: 'approval', id: 'a' });
    expect(overOf({ kind: 'first_bot' })).toEqual({ name: 'new' });
    expect(overOf({ kind: 'home' })).toBeNull();
  });

  it('starts a new workspace with hello and one choice, which can be put off', () => {
    const none = (): void => undefined;
    const props = { onDone: none, onStartJob: async () => ({ ok: true as const }), onTeams: none, onLostError: none };
    expect(text(renderToStaticMarkup(<FirstRun {...props} />))).toContain('Get Started');
    const t = text(renderToStaticMarkup(<FirstRun {...props} start="agent" />));
    for (const words of ['Pick Your First Agent', 'Keep my books', 'Set Up a Whole Team', 'Not Now']) expect(t).toContain(words);
  });
});

describe('Voice', () => {
  it('reads an answer the way a person would, without its marks', () => {
    expect(speakable('## Done\n\n- **Paid** [Figma](https://figma.com) `now`\n\n```js\nx()\n```')).toBe('Done Paid Figma now');
  });
});

/* Last: the sample account remembers what it was told. */
describe('Approve and Decline', () => {
  it('answers through the same action as the computer', async () => {
    const { actions, store } = await boot();
    const before = store.getSnapshot().pendingApprovals.length;
    expect(await decideFromPhone(actions, 'apr_cr_card', 'approve_once')).toBe(true);
    expect(await decideFromPhone(actions, 'apr_write', 'deny')).toBe(true);
    const s = store.getSnapshot();
    expect(s.pendingApprovals.length).toBe(before - 2);
    expect(s.recentDecisions.find((a) => a.id === 'apr_cr_card')?.state).toBe('granted');
    expect(s.recentDecisions.find((a) => a.id === 'apr_write')?.state).toBe('denied');
  });
});
