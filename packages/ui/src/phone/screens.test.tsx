import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { PhoneFixtureTransport, FIXTURE_PHONE_ID } from './runtime.js';
import { Screen, TabBar } from './PhoneApp.js';
import { HomeView } from './screens/Home.js';
import { ConversationView, runLine } from './screens/Conversation.js';
import { ReceiptView, saidOnPhone } from './screens/Receipt.js';
import { WhoSheet } from './screens/WhoSheet.js';
import { LockView } from './screens/LockScreen.js';
import { LibraryView, matchesFilter } from './screens/Library.js';
import { DevicesView } from './screens/Devices.js';
import { decideFromPhone } from './Decide.js';

/*
 * The phone screens, each rendered from the fixtures through the same
 * Store and Actions the desktop uses. Screens that read on arrival (Home,
 * Library, Devices, the lock screen) are rendered from their view half with
 * the data the request returns, since a static render runs no effects.
 */

async function boot(): Promise<{ store: Store; actions: Actions; transport: PhoneFixtureTransport; wrap: (n: ReactNode) => string }> {
  const store = new Store();
  const transport = new PhoneFixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  // createRuntime wires the transport's status into the store; this helper builds the pieces by hand.
  store.setStatus(transport.status());
  const wrap = (node: ReactNode): string =>
    renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
  return { store, actions, transport, wrap };
}

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** Every element carrying the gold class, with its text. */
function goldButtons(html: string): string[] {
  return [...html.matchAll(/<button[^>]*class="[^"]*btn--yes[^"]*"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]!).trim());
}

describe('Log In', () => {
  it('says Log In as the app does, offers Sign in with Apple, and shows the Lobstack mark', async () => {
    const { wrap } = await boot();
    const html = wrap(<Screen route={{ name: 'login' }} />);
    expect(text(html)).toContain('Log In');
    expect(text(html)).toContain('Continue with Apple');
    expect(text(html)).toContain('Create an account');
    expect(text(html)).not.toMatch(/Sign In\b|Sign in\b/);
    expect(html).toMatch(/<svg|lmark/);
    expect(html).not.toContain('/avatars/');
    expect(text(html)).toContain('agents');
  });
});

describe('Home', () => {
  it('puts Needs you before Working now, with the desktop’s numbers', async () => {
    const { wrap, transport, store } = await boot();
    const data = await transport.request('home.overview', {});
    const devices = await transport.request('devices.list', {});
    const html = text(wrap(<HomeView data={data} devices={devices} cantWork={0} />));
    const waiting = store.getSnapshot().pendingApprovals.length;
    expect(html.indexOf('Needs you')).toBeLessThan(html.indexOf('Working now'));
    expect(html).toContain(`${waiting} waiting on you`);
    expect(html).toContain('$1.84 spent today');
    expect(html).toContain('Synced · Mac online');
    expect(html).toContain(`See all ${waiting} waiting`);
  });

  it('leads with the payment, says it always asks, and paints no gold', async () => {
    const { wrap, transport } = await boot();
    const data = await transport.request('home.overview', {});
    const html = wrap(<HomeView data={data} devices={null} cantWork={0} />);
    expect(text(html)).toMatch(/Ledger wants to pay \$48\.00/);
    expect(text(html)).toContain('Money always asks · the page shows $52.40');
    expect(html).toContain('ph-warn-line');
    expect(goldButtons(html)).toEqual([]);
  });

  it('says the computer is offline when no computer is up', async () => {
    const { wrap, transport } = await boot();
    const data = await transport.request('home.overview', {});
    const html = text(wrap(<HomeView data={data} devices={{ status: 'ready', devices: [] }} cantWork={0} />));
    expect(html).toContain('Synced · computer offline');
  });
});

describe('Agent conversation', () => {
  it('reads like Claude: your bubble, the reply in prose under its name, the folded steps, the file, the question and the receipt', async () => {
    const { wrap, actions } = await boot();
    await actions.openThread('th_budget_asking');
    const html = wrap(<ConversationView threadId="th_budget_asking" />);
    const t = text(html);
    // Your words in a bubble; the reply under the agent's Lob and name.
    expect(html).toMatch(/class="ph-msg ph-msg--me">Make me a simple monthly budget/);
    expect(html).toMatch(/class="ph-reply__name">Ledger</);
    // What it did, folded into one line in a person's words (lib/stepsFold.ts).
    expect(t).toContain('Made a spreadsheet and checked it · 3 steps');
    expect(html).toContain('aria-expanded="false"');
    expect(t).toContain('Here’s a budget you can fill in.');
    expect(t).toContain('Monthly budget');
    // The request as a question, one true line more, Approve in gold and Not now.
    expect(t).toContain('Post “Monthly budget” to the Finance team?');
    expect(t).toContain('Everyone on the team will see it.');
    expect(goldButtons(html)).toEqual(['Approve']);
    expect(t).toContain('Not now');
    expect(t).not.toContain('Deny');
    // The receipt line opens the receipt.
    expect(t).toMatch(/Receipt · 3 steps · 1 approval · /);
    expect(html).toContain('href="#/receipt/run_budget_asking"');
    // The composer: Attach, who does the work (opening its sheet), the microphone and Send.
    expect(html).toContain('placeholder="Reply to Ledger…"');
    expect(html).toContain('aria-label="Attach"');
    expect(html).toMatch(/href="#\/thread\/th_budget_asking\/who"[^>]*aria-label="Who does the work: /);
    expect(html).toContain('aria-label="Hold to speak"');
    expect(html).toContain('aria-label="Send"');
    expect(t).toContain('every job leaves a receipt');
  });

  it('keeps a change behind Details, with Approve and Not now', async () => {
    const { wrap, actions } = await boot();
    await actions.openThread('th_fastify');
    const html = wrap(<ConversationView threadId="th_fastify" />);
    const t = text(html);
    expect(t).toContain('Repo Watcher');
    expect(t).toContain('Every call site, before and after');
    expect(t).toContain('Details');
    expect(html).not.toContain('is-add');
    expect(goldButtons(html)).toEqual(['Approve']);
    expect(t).toContain('Not now');
  });

  it('opens Who does the work as a sheet, with every runtime the menu offers and the current one ticked', async () => {
    const { wrap, store } = await boot();
    const ledger = store.getSnapshot().bots.find((b) => b.id === 'bot_ledger')!;
    const html = wrap(<WhoSheet bot={ledger} onClose={() => undefined} />);
    const t = text(html);
    expect(t).toContain('Who does the work');
    expect(t).toContain('Every one asks before changing anything and leaves a receipt.');
    for (const name of ['Claude', 'Codex', 'Copilot', 'Hermes']) expect(t).toContain(name);
    expect(t).toContain('Runs on your Claude plan');
    expect(html.match(/aria-checked="true"/g)?.length).toBe(1);
    expect(goldButtons(html)).toEqual([]);
  });

  it('says a failed run in red words, and the rest quietly', () => {
    expect(runLine({ status: 'failed', costUsd: 0.2 }, 3)).toEqual({ text: 'Failed', tone: 'error' });
    expect(runLine({ status: 'running', costUsd: 0 }, null)).toEqual({ text: 'Working…', tone: 'quiet' });
    expect(runLine({ status: 'done', costUsd: 0.06 }, 4).text).toBe('Done · 4 steps · $0.06');
  });
});

describe('Approvals', () => {
  it('lists what is waiting, payments first, and what was decided today', async () => {
    const { wrap, store } = await boot();
    const html = text(wrap(<Screen route={{ name: 'approvals' }} />));
    const waiting = store.getSnapshot().pendingApprovals.length;
    expect(html).toContain(`Waiting · ${waiting}`);
    expect(html.indexOf('Pay $48.00 to checkout.lumen-goods.example')).toBeLessThan(html.indexOf('Re-run Tuesday'));
    expect(html).toContain('Receipts · today');
    expect(html).not.toContain('Decided today');
    expect(html).toContain('Cut a branch for the dependency bump');
    expect(html).toContain('Approved');
    // Each agent says what it runs on.
    expect(html).toMatch(/Ledger · on [A-Z][\w ]+ · money/);
  });

  it('wears the mark of what each agent runs on, and a receipt row opens its receipt', async () => {
    const { wrap } = await boot();
    const html = wrap(<Screen route={{ name: 'approvals' }} />);
    expect(html).toContain('agent-on__badge');
    expect(html).toMatch(/href="#\/receipt\/[^"]+"/);
  });
});

describe('Approval', () => {
  it('leads a payment with its amount, its facts, the agent’s limit and Approve with Face ID', async () => {
    const { wrap } = await boot();
    const html = wrap(<Screen route={{ name: 'approval', id: 'apr_cr_card' }} />);
    const t = text(html);
    expect(t).toMatch(/1 of \d+ waiting/);
    expect(t).toContain('$48.00');
    expect(t).toContain('checkout.lumen-goods.example');
    expect(t).toContain('Visa ending 4242');
    expect(t).toContain('The page shows $52.40, not $48.00.');
    expect(goldButtons(html)).toEqual(['Approve with Face ID']);
    expect(html).toContain('ph-callout--warn');
    // The spend-limit row (components/SpendLimit.tsx), without the desktop's drawer link.
    expect(t).toContain('Ledger’s limit this month');
    expect(html).toContain('role="meter"');
    expect(t).not.toContain('Change the limit');
    expect(t).toMatch(/wants to pay \$48\.00 · on [A-Z]/);
    expect(t).toContain('Not now');
    expect(t).toContain('Ask Ledger');
    expect(t).not.toContain('Deny');
  });

  it('shows a change as its lines, with a plain Approve', async () => {
    const { wrap } = await boot();
    const html = wrap(<Screen route={{ name: 'approval', id: 'apr_write' }} />);
    expect(text(html)).not.toContain('Face ID');
    expect(goldButtons(html)).toEqual(['Approve']);
    expect(html).toContain('ph-code');
  });

  it('says so when the card is no longer waiting', async () => {
    const { wrap } = await boot();
    expect(text(wrap(<Screen route={{ name: 'approval', id: 'apr_branch' }} />))).toContain('This was answered already.');
  });
});

describe('Lock-screen notification', () => {
  it('says who wants to pay how much, keeps the details off, and offers Review and Not now, never Approve', async () => {
    const { wrap, store, transport } = await boot();
    const payment = store.getSnapshot().pendingApprovals.find((a) => a.id === 'apr_cr_card')!;
    const data = await transport.request('home.overview', {});
    const html = wrap(<LockView approval={payment} recent={data.recent} now={new Date('2026-12-02T10:12:00')} />);
    const t = text(html);
    expect(t).toContain('Ledger wants to pay $48.00');
    expect(t).toContain('Details stay off the lock screen.');
    expect(t).not.toContain('Visa');
    expect(t).not.toContain('lumen-goods');
    expect(t).toContain('Review');
    expect(t).toContain('Not now');
    expect(t).not.toContain('Deny');
    expect(goldButtons(html)).toEqual([]);
    expect(t).toMatch(/finished “/);
  });
});

describe('Agents', () => {
  it('shows every agent’s own picture with what it is doing', async () => {
    const { wrap } = await boot();
    const html = wrap(<Screen route={{ name: 'agents' }} />);
    const t = text(html);
    expect(t).toContain('Repo Watcher');
    expect(t).toContain('Needs you');
    expect(t).toContain('Idle');
    expect(html).toContain('sigil__disc');
  });

  it('lists an agent on an outside runtime under Outside agents, with that company’s mark', async () => {
    const { wrap, actions } = await boot();
    await actions.updateBot('bot_ledger', { runtime: 'acp:claude-code' });
    const html = wrap(<Screen route={{ name: 'agents' }} />);
    expect(text(html)).toContain('Outside agents · on your own plans');
    const outside = html.slice(html.indexOf('Outside agents'));
    expect(outside).toContain('Ledger');
    expect(outside).toContain('rt-mark--brand');
  });
});

describe('Receipt', () => {
  it('says what the agent did, what it ran on, what it changed and who said yes', async () => {
    const { wrap, transport } = await boot();
    const t = await transport.request('run.timeline', { runId: 'run_receipt_budget' });
    const d = await transport.request('run.get', { runId: 'run_receipt_budget' });
    const html = wrap(<ReceiptView t={t!} detail={d} />);
    const words = text(html);
    expect(words).toContain('Receipt');
    expect(words).toContain('Monthly budget');
    expect(words).toContain('What Ledger did, what it changed, and who said yes.');
    for (const k of ['Agent', 'Ran on', 'Changed', 'Cost', 'Time']) expect(words).toContain(k);
    expect(words).toContain('14 seconds');
    expect(words).toMatch(/Approved by you · /);
    expect(html).toContain('ph-receipt__said is-yes');
    expect(goldButtons(html)).toEqual([]);
  });

  it('says this phone when this phone answered', () => {
    const at = '2026-12-02T14:41:00Z';
    const a = { state: 'granted', decidedBy: 'person', decidedByName: null, decidedVia: 'phone', decidedAt: at } as unknown as Parameters<typeof saidOnPhone>[0];
    expect(saidOnPhone(a).text).toMatch(/^Approved on this phone · /);
    expect(saidOnPhone({ ...a, state: 'denied' }).text).toMatch(/^Turned down on this phone · /);
    expect(saidOnPhone({ ...a, decidedVia: null }).text).toMatch(/^Approved by you/);
  });
});

describe('Library', () => {
  it('lists what the agents made and filters by kind', async () => {
    const { wrap, transport } = await boot();
    const entries = await transport.request('artifact.list', { kind: 'all' });
    const all = text(wrap(<LibraryView entries={entries} query="" onQuery={() => undefined} />));
    expect(all).toContain('Fastify 5 upgrade: risk brief');
    expect(all).toContain('Q3 review deck');
    const decks = text(wrap(<LibraryView entries={entries} query="" onQuery={() => undefined} initialFilter="decks" />));
    expect(decks).toContain('Q3 review deck');
    expect(decks).not.toContain('Fastify 5 upgrade: risk brief');
    expect(entries.filter((e) => matchesFilter(e, 'sheets')).length).toBeGreaterThan(0);
  });
});

describe('Settings · Devices', () => {
  it('lists the account’s devices with this phone as the current one, and Add a computer', async () => {
    const { wrap, transport } = await boot();
    const devices = await transport.request('devices.list', {});
    expect(devices.devices.find((d) => d.current)?.id).toBe(FIXTURE_PHONE_ID);
    const t = text(wrap(<DevicesView devices={devices} />));
    expect(t).toContain('Dan’s MacBook Pro');
    expect(t).toContain('Online · runs your agents');
    expect(t).toContain('This phone · approves with Face ID');
    expect(t).toContain('Last seen 4 days ago');
    expect(t).toContain('Where agents run');
    expect(t).toContain('Add a computer');
  });
});

describe('the tab bar', () => {
  it('has four tabs, marks the current one and counts what is waiting in ink', async () => {
    const { wrap, store } = await boot();
    const html = wrap(<TabBar current="approvals" />);
    const n = store.getSnapshot().pendingApprovals.length;
    expect(html.match(/class="ph-tab"/g)?.length).toBe(4);
    expect(html).toContain(`aria-label="Approvals, ${n} waiting"`);
    expect(html).toMatch(/aria-current="page"[^>]*aria-label="Approvals/);
    expect(goldButtons(html)).toEqual([]);
  });
});

describe('Approve and Not now', () => {
  it('go through the existing decide action, and the fixture hears them', async () => {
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
