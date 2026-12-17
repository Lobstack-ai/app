import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { checkoutDetailText, checkoutTarget, type Approval, type Bot, type StandingGrant } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { BootFailure, BOOT_FAILURE_COPY } from './BootFailure.js';
import { SpendLimit } from './SpendLimit.js';
import { bootDetails } from '../lib/bootDetails.js';
import { alwaysAsksLine } from '../lib/approvalLines.js';
import { ApprovalCard } from './ApprovalCard.js';
import { WithoutAskingList, askAgainToast, standingSub, standingWhat } from '../views/Permissions.js';

/*
 * The four approved trust screens (2026-12-15): Permissions › Without
 * asking, a card's spend limit, the first run (Welcome.test.tsx and
 * ChatIntro.test.tsx), and a start that failed.
 */

function runtime(): { store: Store; actions: Actions; transport: FixtureTransport } {
  const store = new Store();
  const transport = new FixtureTransport();
  return { store, actions: new Actions(store, transport), transport };
}

const bot = (over: Partial<Bot>): Bot => ({ id: 'bot_ledger', name: 'Ledger', budgetUsd: 0, archived: false, ...over }) as Bot;

describe('Permissions › Without asking', () => {
  const grants: StandingGrant[] = [
    { id: 'folder:fgr_1', kind: 'folder', botId: 'bot_ledger', subject: '/Users/ana/Desktop/Q3', since: '2026-12-09T10:00:00.000Z', uses: 6 },
    { id: 'earned:grt_1', kind: 'earned', botId: 'bot_repo', subject: 'Run `pnpm test`', since: '2026-12-11T10:00:00.000Z', uses: 14 },
    { id: 'login:lgn_1:bot_scout', kind: 'login', botId: 'bot_scout', subject: 'mail.example.com · ana', since: null, uses: null },
  ];
  const bots = [bot({}), bot({ id: 'bot_repo', name: 'Builder' }), bot({ id: 'bot_scout', name: 'Scout' })];

  it('says each one in words, with who, since when and how often', () => {
    expect(standingWhat(grants[0]!)).toBe('Read files in Desktop/Q3');
    expect(standingWhat(grants[2]!)).toBe('Sign in to mail.example.com as ana');
    expect(standingSub('Ledger', grants[0]!)).toBe('Ledger · Since Dec 9 · used 6 times');
    expect(standingSub('Scout', grants[2]!)).toBe('Scout');
    expect(standingSub('A', { since: null, uses: 1 })).toBe('A · used 1 time');
    // Kept from before 2026-12-15, for a send: it stays and says it still asks.
    expect(standingSub('Scout', { since: null, uses: 3, stillAsks: 'send' })).toBe('Scout · used 3 times · still asks before deleting or sending');
    expect(askAgainToast('Ledger', grants[0]!)).toBe('Ledger asks again before it reads files in Desktop/Q3.');
  });

  it('lists every one with Ask again, then the box of what always asks', () => {
    const { store, actions, transport } = runtime();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <WithoutAskingList grants={grants} bots={bots} onAskAgain={() => undefined} />
      </RuntimeProvider>,
    );
    expect(html).toContain('Without asking · 3');
    expect((html.match(/>Ask again</g) ?? []).length).toBe(3);
    expect(html).toContain('Always asks, whatever you allow');
    expect(html).toContain('Paying with a saved card or bank account');
    // What the gate holds to (core standing.test.ts), the three hard asks among it.
    expect(html).toContain('deleting anything · sending email or messages as you · anything that can’t be undone');
    transport.close();
  });

  it('says so when there is nothing yet', () => {
    const { store, actions, transport } = runtime();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <WithoutAskingList grants={[]} bots={bots} onAskAgain={() => undefined} />
      </RuntimeProvider>,
    );
    expect(html).toContain('Without asking · 0');
    expect(html).toContain('Approve and remember');
    transport.close();
  });
});

describe('a card that spends', () => {
  const card = (amount: string): Approval =>
    ({
      id: 'apr_1',
      botId: 'bot_ledger',
      kind: 'payment',
      target: checkoutTarget('card', 'crd_1'),
      detail: checkoutDetailText({ merchant: 'aws.amazon.com', page: 'https://aws.amazon.com/pay', platform: null, statedAmount: amount, pageAmount: amount, method: 'Visa ending 4242', needsCvc: false }),
      state: 'pending',
    }) as Approval;

  function render(budgetUsd: number, amount: string, spendMtdUsd = 0): string {
    const { store, actions, transport } = runtime();
    store.set({ bots: [bot({ budgetUsd })], presence: { bot_ledger: { botId: 'bot_ledger', state: 'idle', pendingApprovals: 1, activeRuns: 0, spendMtdUsd, budgetPaused: false } } } as never);
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <SpendLimit approval={card(amount)} />
      </RuntimeProvider>,
    );
    transport.close();
    return html;
  }

  it('shows the limit after this, in neutral', () => {
    const html = render(500, '$412.00');
    expect(html).toContain('Ledger’s limit this month');
    expect(html).toContain('$412 of $500 after this');
    expect(html).not.toContain('is-near');
  });

  it('turns amber over 90% and offers to change the limit', () => {
    const html = render(500, '$412.00', 66);
    expect(html).toContain('spend-limit is-near');
    expect(html).toContain('$478 of $500 after this');
    expect(html).toMatch(/Approving leaves \$22 for the rest of \w+\./);
    expect(html).toContain('Change the limit');
  });

  it('shows nothing with no limit set', () => {
    expect(render(0, '$412.00')).toBe('');
  });
});

describe('a start that failed', () => {
  it('says what happened, that nothing is lost, and the way out', () => {
    const { store, actions, transport } = runtime();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <BootFailure kind="unreachable" url="ws://127.0.0.1:8787" onRetry={() => undefined} onReport={() => undefined} />
      </RuntimeProvider>,
    );
    expect(html).toContain('Lobstack couldn’t start');
    expect(html).toContain('Your agents and conversations are safe. Restarting usually fixes this.');
    expect(html).toContain('Copy details');
    expect(html).toContain('Still stuck? Send a report');
    // No jargon on the screen.
    expect(html).not.toMatch(/daemon|ws:\/\/|DIDN/i);
    transport.close();
  });

  it('a workspace that would not open says what the service said', () => {
    const { store, actions, transport } = runtime();
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <BootFailure kind="workspace" message="It is in use by another copy of Lobstack." url="ws://127.0.0.1:8787" onRetry={() => undefined} onReport={() => undefined} />
      </RuntimeProvider>,
    );
    expect(html).toContain(BOOT_FAILURE_COPY.workspace.title);
    expect(html).toContain('It is in use by another copy of Lobstack.');
    transport.close();
  });

  it('Copy details is cleaned like a report: no key, address or home folder', () => {
    const text = bootDetails({
      title: 'Lobstack couldn’t start',
      what: 'The window could not reach the background service.',
      url: 'ws://127.0.0.1:8787?token=abc',
      output: 'Error: EADDRINUSE\nat /Users/ana/Library/Lobstack/daemon.js\nOPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz0123456789\nmail ana@example.com',
      logDir: '/Users/ana/Library/Logs/Lobstack',
      version: '0.11.33',
    });
    expect(text).toContain('Lobstack couldn’t start');
    expect(text).toContain('Address: ws://127.0.0.1:8787');
    expect(text).not.toContain('token=');
    expect(text).not.toContain('/Users/ana');
    expect(text).not.toContain('sk-abcdefghijklmnop');
    expect(text).not.toContain('ana@example.com');
    expect(text).toContain('EADDRINUSE');
  });
});

describe('a card the always-ask rule raised', () => {
  it('reads the reason from the row, and says nothing on any other card', () => {
    expect(alwaysAsksLine(JSON.stringify({ kind: 'mcp', hard: 'send' }))).toBe('Always asks: sending email or messages as you');
    expect(alwaysAsksLine(JSON.stringify({ kind: 'mcp', hard: 'delete' }))).toBe('Always asks: deleting anything');
    expect(alwaysAsksLine(JSON.stringify({ kind: 'mcp' }))).toBeNull();
    expect(alwaysAsksLine(JSON.stringify({ hard: 'anything' }))).toBeNull();
    expect(alwaysAsksLine('not json')).toBeNull();
    expect(alwaysAsksLine(null)).toBeNull();
  });

  it('the card shows it as one muted line, not gold or red, and not as a detail row', () => {
    const { store, actions, transport } = runtime();
    store.set({ bots: [bot({})] } as never);
    const approval = {
      id: 'apr_s',
      runId: 'run_s',
      threadId: 'th_s',
      botId: 'bot_ledger',
      requestId: 'rq_s',
      kind: 'mcp',
      intention: 'Send the follow-up to Dana',
      target: 'gmail/send_email',
      detail: '{"to":"dana@example.com"}',
      detailJson: JSON.stringify({ kind: 'mcp', server: 'gmail', target: 'gmail/send_email', readOnly: false, canRememberForSession: false, hard: 'send' }),
      state: 'pending',
      initiator: 'person',
      decidedBy: null,
      rememberRule: null,
      decidedAt: null,
      createdAt: new Date().toISOString(),
    } as Approval;
    const html = renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        <ApprovalCard approval={approval} />
      </RuntimeProvider>,
    );
    expect(html).toContain('<p class="apr__why apr__always">Always asks: sending email or messages as you</p>');
    expect(html).not.toMatch(/<th[^>]*>hard</);
    transport.close();
  });
});
