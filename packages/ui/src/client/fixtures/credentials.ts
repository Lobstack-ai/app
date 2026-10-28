/**
 * Fixture scenes for keys, cards and bank accounts (`?fixtures=1`):
 *
 *   Repo Watcher  "Check the Stripe payouts"   a key request waiting on the secure form
 *                 "List this week's payouts"   the key saved, and a command that uses it, asking
 *   Ledger        "Buy the conference pass"    a card saved from the form, and the checkout asking
 *
 * And Settings › Passwords & keys with keys, cards and a bank account saved.
 * Saving, editing, deleting and Reveal work against these in-memory lists.
 * Every value is a made-up stand-in: the standard 4242 test card, a test
 * routing number, `.example` sites.
 */
import {
  cardBrand,
  checkoutDetailText,
  digitsOnly,
  lastFour,
  normalizeSecretName,
  parseExpiry,
  type Approval,
  type Message,
  type Run,
  type SavedBankAccount,
  type SavedCard,
  type SavedSecret,
  type SecureRequest,
  type Step,
  type Thread,
  type ToolCall,
} from '@harness/core';
import type { CanvasFixtureContext } from './canvas.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (agoMs: number): string => new Date(Date.now() - agoMs).toISOString();

const REPO = 'bot_repo';
const LEDGER = 'bot_ledger';
export const MERCHANT = 'checkout.lumen-goods.example';

const thread = (id: string, channelId: string, botId: string, title: string, agoMs: number): Thread => ({
  id,
  channelId,
  title,
  runtimeSessionId: `sess_${id}`,
  botId,
  status: 'open',
  createdAt: at(agoMs),
  lastActiveAt: at(agoMs - MIN),
  skillHintDismissedAt: null,
});

export const CREDENTIAL_THREADS: Thread[] = [
  thread('th_cr_key', 'ch_dm_repo', REPO, 'Check the Stripe payouts', 4 * MIN),
  thread('th_cr_cmd', 'ch_dm_repo', REPO, 'List this week’s payouts', 50 * MIN),
  thread('th_cr_card', 'ch_dm_ledger', LEDGER, 'Buy the conference pass', 12 * MIN),
];

const msg = (id: string, threadId: string, botId: string, human: boolean, bodyMd: string, agoMs: number): Message => ({
  id,
  threadId,
  authorKind: human ? 'human' : 'bot',
  authorId: human ? 'user' : botId,
  bodyMd,
  handoffFromBotId: null,
  askedBotId: null,
  refusal: null,
  parentId: null,
  triggerDepth: 0,
  createdAt: at(agoMs),
});

export const CREDENTIAL_MESSAGES: Message[] = [
  msg('msg_cr_h1', 'th_cr_key', REPO, true, 'Check the Stripe payouts for this week and flag anything that failed.', 4 * MIN),
  msg('msg_cr_b1', 'th_cr_key', REPO, false, 'I need a read-only Stripe key to see payouts.', 3 * MIN),
  msg('msg_cr_h2', 'th_cr_cmd', REPO, true, 'List this week’s payouts.', 50 * MIN),
  msg('msg_cr_b2', 'th_cr_cmd', REPO, false, 'Got it, STRIPE_KEY is saved. Listing the payouts now.', 48 * MIN),
  msg('msg_cr_h3', 'th_cr_card', LEDGER, true, 'Buy one pass for the Lumen design day, the standard tier.', 12 * MIN),
  msg('msg_cr_b3', 'th_cr_card', LEDGER, false, 'Card saved. The checkout is ready; I am filling it now.', 9 * MIN),
];

const run = (id: string, messageId: string, threadId: string, botId: string, status: Run['status'], agoMs: number): Run => ({
  id,
  messageId,
  threadId,
  botId,
  status,
  prompt: '',
  error: null,
  tokensIn: 8_400,
  tokensOut: 310,
  tokensCached: 3_000,
  costUsd: 0.0104,
  startedAt: at(agoMs),
  endedAt: null,
  routineId: null,
  initiator: 'person',
});

export const CREDENTIAL_RUNS: Run[] = [
  run('run_cr_key', 'msg_cr_b1', 'th_cr_key', REPO, 'running', 3 * MIN),
  run('run_cr_cmd', 'msg_cr_b2', 'th_cr_cmd', REPO, 'awaiting_approval', 48 * MIN),
  run('run_cr_card', 'msg_cr_b3', 'th_cr_card', LEDGER, 'awaiting_approval', 10 * MIN),
];

export const CREDENTIAL_STEPS: Step[] = [];
export const CREDENTIAL_TOOL_CALLS: ToolCall[] = [];
function tool(runId: string, n: number, agoMs: number, name: string, args: unknown, result: unknown, readOnly = true): void {
  const stepId = `stp_cr_${runId}_${n}`;
  const server = name.startsWith('browser_') ? 'browser' : 'harness';
  CREDENTIAL_STEPS.push({
    id: stepId,
    runId,
    ordinal: n,
    kind: 'tool',
    summary: `${server}/${name}`,
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    costBasis: null,
    savingsUsd: null,
    baselineModel: null,
    baselineReason: null,
    baselineCostUsd: null,
    latencyMs: 380,
    createdAt: at(agoMs),
    reasoning: null,
  });
  CREDENTIAL_TOOL_CALLS.push({
    id: `tc_cr_${runId}_${n}`,
    stepId,
    runId,
    server,
    tool: name,
    argsJson: JSON.stringify(args),
    resultJson: result === null ? null : JSON.stringify(result),
    isReadOnly: readOnly,
    ok: true,
    injection: null,
    createdAt: at(agoMs),
  });
}

tool('run_cr_key', 1, 3 * MIN, 'list_secrets', {}, { ok: true, keys: [] });
tool('run_cr_key', 2, 3 * MIN - 4_000, 'request_secret', { name: 'STRIPE_RESTRICTED_KEY', reason: 'To read this week’s payouts and find any that failed.' }, null);

tool('run_cr_cmd', 1, 49 * MIN, 'request_secret', { name: 'STRIPE_KEY', reason: 'To list this week’s payouts.' }, { ok: true, outcome: 'saved', name: 'STRIPE_KEY', use: '$STRIPE_KEY' });

tool('run_cr_card', 1, 11 * MIN, 'request_payment_method', { kind: 'card', reason: 'To pay for the design day pass you asked for.' }, {
  ok: true,
  outcome: 'saved',
  kind: 'card',
  methodId: 'crd_fx_work',
  nickname: 'Work Visa',
  brand: 'Visa',
  last4: '4242',
});
tool('run_cr_card', 2, 10 * MIN, 'browser_navigate', { url: `https://${MERCHANT}/pay` }, { text: `Navigated to https://${MERCHANT}/pay` });
tool('run_cr_card', 3, 10 * MIN - 3_000, 'fill_payment', { methodId: 'crd_fx_work', amount: '$48.00', why: 'Pay for one standard pass' }, null, false);

const COMMAND = 'curl -s https://api.stripe.example/v1/payouts?limit=20 -u "$STRIPE_KEY:" | jq ".data[] | {amount, status, arrival_date}"';

export const CREDENTIAL_APPROVALS: Approval[] = [
  {
    id: 'apr_cr_cmd',
    runId: 'run_cr_cmd',
    threadId: 'th_cr_cmd',
    botId: REPO,
    requestId: 'rq_cr_cmd',
    kind: 'shell',
    intention: 'List this week’s Stripe payouts',
    target: COMMAND,
    detail: COMMAND,
    detailJson: JSON.stringify({ kind: 'shell', server: null, readOnly: false, canRememberForSession: false, secrets: [{ name: 'STRIPE_KEY', first: true }] }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: at(47 * MIN),
  },
  {
    id: 'apr_cr_card',
    runId: 'run_cr_card',
    threadId: 'th_cr_card',
    botId: LEDGER,
    requestId: 'rq_cr_card',
    kind: 'payment',
    intention: 'Pay for one standard pass — with Visa ending 4242',
    target: 'checkout:card:crd_fx_work',
    detail: checkoutDetailText({ merchant: MERCHANT, page: `https://${MERCHANT}/pay?pass=standard&qty=1`, platform: null, statedAmount: '$48.00', pageAmount: '$52.40', method: 'Visa ending 4242', needsCvc: true }),
    detailJson: JSON.stringify({ kind: 'payment', server: null, readOnly: false, canRememberForSession: false, movesMoney: true }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: at(10 * MIN),
  },
];

/* ------------------------------------------------------------------ */
/* The lists, in memory                                                */
/* ------------------------------------------------------------------ */

let secrets: SavedSecret[] = [
  { id: 'sec_fx_stripe', name: 'STRIPE_KEY', description: 'Stripe secret key, test mode', whereFrom: 'Stripe › Developers › API keys', agents: [REPO], usedBy: [], allCommands: false, connectors: [], createdAt: at(49 * MIN), updatedAt: at(49 * MIN), lastUsedAt: null },
  { id: 'sec_fx_openai', name: 'OPENAI_API_KEY', description: 'For the summariser script', whereFrom: null, agents: [REPO, LEDGER], usedBy: [REPO], allCommands: false, connectors: [], createdAt: at(9 * DAY), updatedAt: at(2 * DAY), lastUsedAt: at(5 * HOUR) },
  { id: 'sec_fx_sentry', name: 'SENTRY_AUTH_TOKEN', description: 'Release uploads', whereFrom: null, agents: [], usedBy: [], allCommands: false, connectors: [], createdAt: at(30 * DAY), updatedAt: at(30 * DAY), lastUsedAt: null },
];
const secretValues = new Map<string, string>(secrets.map((s) => [s.id, `fake-${s.name.toLowerCase()}-not-a-real-value`]));

let cards: SavedCard[] = [
  { id: 'crd_fx_work', nickname: 'Work Visa', brand: 'visa', last4: '4242', expMonth: 12, expYear: 2034, createdAt: at(11 * MIN), updatedAt: at(11 * MIN), lastUsedAt: null },
  { id: 'crd_fx_travel', nickname: 'Travel Mastercard', brand: 'mastercard', last4: '4444', expMonth: 8, expYear: 2031, createdAt: at(20 * DAY), updatedAt: at(20 * DAY), lastUsedAt: at(3 * DAY) },
];
const cardNumbers = new Map<string, string>([
  ['crd_fx_work', '4242424242424242'],
  ['crd_fx_travel', '5555555555554444'],
]);

let banks: SavedBankAccount[] = [
  { id: 'bnk_fx_payroll', nickname: 'Payroll account', last4: '6789', hasIban: false, createdAt: at(14 * DAY), updatedAt: at(14 * DAY), lastUsedAt: at(13 * DAY) },
];

let requests: SecureRequest[] = [
  {
    id: 'scq_fx_key',
    kind: 'secret',
    botId: REPO,
    runId: 'run_cr_key',
    threadId: 'th_cr_key',
    name: 'STRIPE_RESTRICTED_KEY',
    reason: 'To read this week’s payouts and find any that failed.',
    whereFrom: 'Stripe Dashboard › Developers › API keys › Create restricted key',
    at: at(3 * MIN),
    expiresAt: new Date(Date.now() + 7 * MIN).toISOString(),
  },
];

const now = (): string => new Date().toISOString();
const fail = (m: string): never => {
  throw new Error(m);
};

function saveSecret(p: Record<string, unknown>, grantTo?: string): SavedSecret {
  const named = normalizeSecretName(String(p['name'] ?? ''));
  if (!named.ok) fail(named.reason);
  const name = (named as { name: string }).name;
  const before = secrets.find((s) => s.id === p['id']) ?? secrets.find((s) => s.name === name);
  const value = typeof p['value'] === 'string' ? p['value'] : '';
  if (!before && !value) fail('Paste the value.');
  const id = before?.id ?? `sec_fx_${Math.random().toString(36).slice(2, 8)}`;
  if (value) secretValues.set(id, value);
  const agents = Array.isArray(p['agents']) ? (p['agents'] as string[]) : (before?.agents ?? []);
  const next: SavedSecret = {
    id,
    name,
    description: typeof p['description'] === 'string' ? p['description'] : (before?.description ?? ''),
    whereFrom: before?.whereFrom ?? null,
    agents: grantTo && !agents.includes(grantTo) ? [...agents, grantTo] : agents,
    usedBy: before?.usedBy ?? [],
    allCommands: typeof p['allCommands'] === 'boolean' ? p['allCommands'] : (before?.allCommands ?? false),
    connectors: Array.isArray(p['connectors']) ? (p['connectors'] as string[]) : (before?.connectors ?? []),
    createdAt: before?.createdAt ?? now(),
    updatedAt: now(),
    lastUsedAt: before?.lastUsedAt ?? null,
  };
  secrets = [...secrets.filter((s) => s.id !== id), next];
  return next;
}

function saveCard(p: Record<string, unknown>): SavedCard {
  const before = cards.find((c) => c.id === p['id']);
  const number = digitsOnly(String(p['number'] ?? ''));
  if (!before && !number) fail('Type the card number.');
  const exp = typeof p['expiry'] === 'string' && p['expiry'].trim() ? parseExpiry(p['expiry']) : null;
  if (exp && !exp.ok) fail(exp.reason);
  if (!before && !exp) fail('Type the expiry date as MM/YY.');
  const id = before?.id ?? `crd_fx_${Math.random().toString(36).slice(2, 8)}`;
  if (number) cardNumbers.set(id, number);
  const brand = number ? cardBrand(number) : before!.brand;
  const last4 = number ? lastFour(number) : before!.last4;
  const next: SavedCard = {
    id,
    nickname: String(p['nickname'] ?? '').trim() || before?.nickname || `Card ${last4}`,
    brand,
    last4,
    expMonth: exp && exp.ok ? exp.month : before!.expMonth,
    expYear: exp && exp.ok ? exp.year : before!.expYear,
    createdAt: before?.createdAt ?? now(),
    updatedAt: now(),
    lastUsedAt: before?.lastUsedAt ?? null,
  };
  cards = [...cards.filter((c) => c.id !== id), next];
  return next;
}

function saveBank(p: Record<string, unknown>): SavedBankAccount {
  const before = banks.find((b) => b.id === p['id']);
  const account = digitsOnly(String(p['account'] ?? ''));
  const iban = String(p['iban'] ?? '').replace(/\s+/g, '');
  if (!before && !account && !iban) fail('Type the routing number or sort code and the account number, or an IBAN.');
  const id = before?.id ?? `bnk_fx_${Math.random().toString(36).slice(2, 8)}`;
  const next: SavedBankAccount = {
    id,
    nickname: String(p['nickname'] ?? '').trim() || before?.nickname || 'Bank account',
    last4: account || iban ? lastFour(account || iban) : before!.last4,
    hasIban: iban ? true : (before?.hasIban ?? false),
    createdAt: before?.createdAt ?? now(),
    updatedAt: now(),
    lastUsedAt: before?.lastUsedAt ?? null,
  };
  banks = [...banks.filter((b) => b.id !== id), next];
  return next;
}

/** The waiting request_* call ends, as the daemon's would: its card now says Saved. */
function finishCall(ctx: CanvasFixtureContext, runId: string, tool: string, result: unknown): void {
  const call = CREDENTIAL_TOOL_CALLS.find((c) => c.runId === runId && c.tool === tool && c.resultJson === null);
  const step = call ? CREDENTIAL_STEPS.find((s) => s.id === call.stepId) : undefined;
  if (!call || !step) return;
  call.resultJson = JSON.stringify(result);
  ctx.later(10, () => ctx.emit('step.updated', { step, toolCall: call }));
}

export function credentialsFixture(method: string, p: Record<string, unknown>, ctx: CanvasFixtureContext): unknown {
  const changed = (): void => ctx.later(0, () => ctx.emit('credentials.changed', {}));
  switch (method) {
    case 'secret.list':
      return [...secrets].sort((a, b) => a.name.localeCompare(b.name));
    case 'secret.save': {
      const s = saveSecret(p);
      changed();
      return s;
    }
    case 'secret.remove':
      secrets = secrets.filter((s) => s.id !== p['id']);
      changed();
      return { ok: true };
    case 'secret.reveal':
      return { value: secretValues.get(String(p['id'])) ?? '' };
    case 'card.list':
      return [...cards].sort((a, b) => a.nickname.localeCompare(b.nickname));
    case 'card.save': {
      const c = saveCard(p);
      changed();
      return c;
    }
    case 'card.remove':
      cards = cards.filter((c) => c.id !== p['id']);
      changed();
      return { ok: true };
    case 'card.reveal':
      return { number: cardNumbers.get(String(p['id'])) ?? '', cardholder: 'Jane Example', postcode: '94107' };
    case 'bank.list':
      return [...banks];
    case 'bank.save': {
      const b = saveBank(p);
      changed();
      return b;
    }
    case 'bank.remove':
      banks = banks.filter((b) => b.id !== p['id']);
      changed();
      return { ok: true };
    case 'bank.reveal':
      return { holder: 'Jane Example', routing: '110000000', account: '000123456789', iban: '', swift: '' };
    case 'secure.requests':
      return requests;
    case 'secure.submit': {
      const req = requests.find((r) => r.id === p['requestId']);
      if (!req) fail('That request has ended: the agent stopped waiting for it.');
      const r = req!;
      if (r.kind === 'secret') {
        const s = p['secret'] as Record<string, unknown> | undefined;
        const saved = saveSecret({ name: s?.['name'] ?? r.name, value: s?.['value'], description: s?.['description'] ?? r.reason }, r.botId);
        finishCall(ctx, r.runId, 'request_secret', { ok: true, outcome: 'saved', name: saved.name, use: `$${saved.name}` });
      } else if (r.kind === 'card') {
        const c = saveCard((p['card'] ?? {}) as Record<string, unknown>);
        finishCall(ctx, r.runId, 'request_payment_method', { ok: true, outcome: 'saved', kind: 'card', methodId: c.id, nickname: c.nickname, brand: c.brand, last4: c.last4 });
      } else {
        const b = saveBank((p['bank'] ?? {}) as Record<string, unknown>);
        finishCall(ctx, r.runId, 'request_payment_method', { ok: true, outcome: 'saved', kind: 'bank', methodId: b.id, nickname: b.nickname, last4: b.last4 });
      }
      requests = requests.filter((x) => x.id !== r.id);
      ctx.later(0, () => ctx.emit('secure.requests', { requests }));
      changed();
      return { ok: true };
    }
    case 'secure.skip':
      requests = requests.filter((r) => r.id !== p['requestId']);
      ctx.later(0, () => ctx.emit('secure.requests', { requests }));
      return { ok: true };
    case 'secure.cvc':
      if (!/^\d{3,4}$/.test(String(p['cvc'] ?? ''))) fail('A security code has 3 or 4 digits.');
      return { ok: true };
    default:
      return undefined;
  }
}
