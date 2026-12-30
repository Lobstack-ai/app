/**
 * Fixture scene for saved logins (`?fixtures=1`): Ledger needs to sign in to
 * a trading account.
 *
 *   "Check my open positions"   a request waiting on the secure form
 *   "Sign in to the broker"      the form saved, and the first sign-in asking
 *   "Statements from the broker" a sign-in refused on a page that was not the site
 *
 * And Settings › Logins, with three saved. Saving, editing, deleting and
 * Reveal all work against this in-memory list. The "password" here is a
 * stand-in nobody would use.
 */
import type { Approval, LoginRequest, Message, Run, SavedLogin, Step, Thread, ToolCall } from '@harness/core';
import type { CanvasFixtureContext } from './canvas.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (agoMs: number): string => new Date(Date.now() - agoMs).toISOString();

const BOT = 'bot_ledger';
const CHANNEL = 'ch_dm_ledger';

export const LOGIN_THREADS: Thread[] = [
  { id: 'th_lg_wait', channelId: CHANNEL, title: 'Check my open positions', runtimeSessionId: 'sess_lg1', botId: BOT, status: 'open', createdAt: at(3 * MIN), lastActiveAt: at(1 * MIN), skillHintDismissedAt: null },
  { id: 'th_lg_ask', channelId: CHANNEL, title: 'Sign in to the broker', runtimeSessionId: 'sess_lg2', botId: BOT, status: 'open', createdAt: at(30 * MIN), lastActiveAt: at(25 * MIN), skillHintDismissedAt: null },
  { id: 'th_lg_refused', channelId: CHANNEL, title: 'Statements from the broker', runtimeSessionId: 'sess_lg3', botId: BOT, status: 'open', createdAt: at(2 * HOUR), lastActiveAt: at(2 * HOUR), skillHintDismissedAt: null },
];

const msg = (id: string, threadId: string, human: boolean, bodyMd: string, agoMs: number): Message => ({
  id,
  threadId,
  authorKind: human ? 'human' : 'bot',
  authorId: human ? 'user' : BOT,
  bodyMd,
  handoffFromBotId: null,
  askedBotId: null,
  refusal: null,
  parentId: null,
  triggerDepth: 0,
  createdAt: at(agoMs),
});

export const LOGIN_MESSAGES: Message[] = [
  msg('msg_lg_h1', 'th_lg_wait', true, 'Check my open positions and tell me the total margin in use.', 3 * MIN),
  msg('msg_lg_b1', 'th_lg_wait', false, 'The broker wants me to sign in first, so I have asked you for a login.', 2 * MIN),
  msg('msg_lg_h2', 'th_lg_ask', true, 'Sign in to my trading account.', 30 * MIN),
  msg('msg_lg_b2', 'th_lg_ask', false, 'Got your login saved to 🔒 trader.example.com. I’m signing in…', 28 * MIN),
  msg('msg_lg_h3', 'th_lg_refused', true, 'Download last month’s statement from the broker.', 2 * HOUR),
  msg(
    'msg_lg_b3',
    'th_lg_refused',
    false,
    'I did not sign in. The page I was sent to is on **example-login.help**, not trader.example.com, so the app would not type your login there. ' +
      'If you meant to use a different address, open it yourself and tell me; otherwise I will start again from trader.example.com.',
    2 * HOUR - MIN,
  ),
];

const run = (id: string, messageId: string, threadId: string, status: Run['status'], agoMs: number, ended: boolean): Run => ({
  id,
  messageId,
  threadId,
  botId: BOT,
  status,
  prompt: '',
  error: null,
  tokensIn: 9_200,
  tokensOut: 340,
  tokensCached: 4_000,
  costUsd: 0.0121,
  startedAt: at(agoMs),
  endedAt: ended ? at(agoMs - 40_000) : null,
  routineId: null,
  initiator: 'person',
});

export const LOGIN_RUNS: Run[] = [
  run('run_lg_wait', 'msg_lg_b1', 'th_lg_wait', 'running', 2 * MIN, false),
  run('run_lg_saved', 'msg_lg_b2', 'th_lg_ask', 'awaiting_approval', 28 * MIN, false),
  run('run_lg_refused', 'msg_lg_b3', 'th_lg_refused', 'done', 2 * HOUR, true),
];

export const LOGIN_STEPS: Step[] = [];
export const LOGIN_TOOL_CALLS: ToolCall[] = [];
function tool(runId: string, n: number, agoMs: number, name: string, args: unknown, result: unknown, ok: boolean, summary: string): void {
  const stepId = `stp_lg_${runId}_${n}`;
  LOGIN_STEPS.push({
    id: stepId,
    runId,
    ordinal: n,
    kind: 'tool',
    summary,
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
    latencyMs: 420,
    createdAt: at(agoMs),
    reasoning: null,
  });
  LOGIN_TOOL_CALLS.push({
    id: `tc_lg_${runId}_${n}`,
    stepId,
    runId,
    server: name.startsWith('browser_') ? 'browser' : 'harness',
    tool: name,
    argsJson: JSON.stringify(args),
    resultJson: result === null ? null : JSON.stringify(result),
    isReadOnly: name !== 'fill_login',
    ok,
    injection: null,
    createdAt: at(agoMs),
  });
}

tool('run_lg_wait', 1, 2 * MIN, 'browser_navigate', { url: 'https://trader.example.com' }, { text: 'Navigated to https://trader.example.com/welcome' }, true, 'browser/browser_navigate');
tool('run_lg_wait', 2, 2 * MIN - 5_000, 'list_logins', { site: 'trader.example.com' }, { ok: true, logins: [] }, true, 'harness/list_logins');
tool('run_lg_wait', 3, 2 * MIN - 8_000, 'request_login', { site: 'trader.example.com', reason: 'To read your open positions and margin.' }, null, true, 'harness/request_login');

tool('run_lg_saved', 1, 28 * MIN, 'request_login', { site: 'trader.example.com', reason: 'To sign in to your trading account.' }, {
  ok: true,
  outcome: 'saved',
  loginId: 'lgn_fx_trader',
  site: 'trader.example.com',
  username: 'acme-ops',
}, true, 'harness/request_login');
tool('run_lg_saved', 2, 27 * MIN, 'browser_navigate', { url: 'https://trader.example.com' }, { text: 'Navigated to https://trader.example.com/welcome' }, true, 'browser/browser_navigate');
tool('run_lg_saved', 3, 27 * MIN - 2_000, 'fill_login', { loginId: 'lgn_fx_trader' }, null, true, 'harness/fill_login');

tool('run_lg_refused', 1, 2 * HOUR, 'browser_navigate', { url: 'https://example-login.help/statements' }, { text: 'Navigated to https://example-login.help/statements' }, true, 'browser/browser_navigate');
tool('run_lg_refused', 2, 2 * HOUR - 10_000, 'fill_login', { loginId: 'lgn_fx_trader' }, {
  ok: false,
  error:
    'Refused: this page is on example-login.help. The login is saved for trader.example.com, and a saved login is only ever typed into its own site. ' +
    "Open trader.example.com's sign-in page, then call fill_login again.",
}, false, 'harness/fill_login');

export const LOGIN_APPROVALS: Approval[] = [
  {
    id: 'apr_lg_first',
    runId: 'run_lg_saved',
    threadId: 'th_lg_ask',
    botId: BOT,
    requestId: 'rq_lg_first',
    kind: 'login',
    intention: 'Log in to trader.example.com as acme-ops',
    target: 'login:lgn_fx_trader',
    detail: 'Site: trader.example.com\nUser name: acme-ops\nThe app types the password. The agent never sees it.',
    detailJson: JSON.stringify({ kind: 'login', server: null, reason: '', readOnly: false, canRememberForSession: true }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: at(27 * MIN),
  },
];

/* ------------------------------------------------------------------ */
/* The vault, in memory                                                */
/* ------------------------------------------------------------------ */

let logins: SavedLogin[] = [
  {
    id: 'lgn_fx_trader',
    site: 'trader.example.com',
    includeSubdomains: false,
    username: 'acme-ops',
    allowUnattended: false,
    agents: [],
    createdAt: at(28 * MIN),
    updatedAt: at(28 * MIN),
    lastUsedAt: null,
  },
  {
    id: 'lgn_fx_stripe',
    site: 'dashboard.stripe.com',
    includeSubdomains: false,
    username: 'finance@northwind.com',
    allowUnattended: true,
    agents: ['bot_ledger'],
    createdAt: at(12 * DAY),
    updatedAt: at(3 * DAY),
    lastUsedAt: at(6 * HOUR),
  },
  {
    id: 'lgn_fx_router',
    site: 'http://192.168.1.1',
    includeSubdomains: false,
    username: 'admin',
    allowUnattended: false,
    agents: [],
    createdAt: at(40 * DAY),
    updatedAt: at(40 * DAY),
    lastUsedAt: null,
  },
];
/** The rest of the sample list, as the design has it. */
logins.push(
  ...(
    [
      ['oakline', 'portal.oaklinefencing.example', 'dana@northwind.example', 1],
      ['github', 'github.com', 'dana-northwind', 0.1],
      ['fly', 'fly.io', 'billing@northwind.example', 6],
      ['figma', 'figma.com', 'dana@northwind.example', 17],
      ['notion', 'notion.so', 'dana@northwind.example', 26],
    ] as const
  ).map(([k, site, username, used]): SavedLogin => ({ id: `lgn_fx_${k}`, site, includeSubdomains: false, username, allowUnattended: false, agents: [], createdAt: at(60 * DAY), updatedAt: at(60 * DAY), lastUsedAt: at(used * DAY) })),
);
const secrets = new Map<string, string>(logins.map((l) => [l.id, 'not-a-real-password']));
const checked = { weak: ['lgn_fx_fly'], reused: ['lgn_fx_fly', 'lgn_fx_figma'] };
let deleted: Array<SavedLogin & { deletedAt: string }> = [];
export const savedLogins = (): readonly SavedLogin[] => logins;

let requests: LoginRequest[] = [
  {
    id: 'lgq_fx_wait',
    botId: BOT,
    runId: 'run_lg_wait',
    threadId: 'th_lg_wait',
    site: 'trader.example.com',
    reason: 'To read your open positions and margin.',
    at: at(2 * MIN),
    expiresAt: new Date(Date.now() + 8 * MIN).toISOString(),
  },
];

const siteOf = (raw: string): string => raw.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/.*$/, '');

function save(p: Record<string, unknown>): SavedLogin {
  const id = typeof p['id'] === 'string' ? p['id'] : `lgn_fx_${Math.random().toString(36).slice(2, 8)}`;
  const before = logins.find((l) => l.id === id);
  const site = siteOf(String(p['site'] ?? ''));
  if (!site) throw new Error('Say which site this login is for.');
  if (/^http:\/\//.test(site) && !/\d+\.\d+\.\d+\.\d+|localhost/.test(site)) throw new Error(`${site} would be sent without encryption.`);
  const username = String(p['username'] ?? '').trim();
  if (!username) throw new Error('Type the user name or email you sign in with.');
  const password = typeof p['password'] === 'string' ? p['password'] : '';
  if (!before && !password) throw new Error('Type the password.');
  if (password) {
    secrets.set(id, password);
    if (before) for (const k of ['weak', 'reused'] as const) checked[k] = checked[k].filter((x) => x !== id);
    if (checked.reused.length === 1) checked.reused = [];
  }
  const now = new Date().toISOString();
  const next: SavedLogin = {
    id,
    site,
    username,
    includeSubdomains: p['includeSubdomains'] === true,
    allowUnattended: p['allowUnattended'] === true,
    ...((p['never'] ?? before?.never) ? { never: true } : {}),
    agents: Array.isArray(p['agents']) ? (before?.agents ?? []).filter((a) => (p['agents'] as string[]).includes(a)) : (before?.agents ?? []),
    createdAt: before?.createdAt ?? now,
    updatedAt: now,
    lastUsedAt: before?.lastUsedAt ?? null,
  };
  logins = [...logins.filter((l) => l.id !== id), next];
  return next;
}

/** "Always for this agent" on a sign-in card, as the daemon keeps it (logins.ts `allowAgent`). */
export function allowLoginAgent(id: string, botId: string): void {
  logins = logins.map((l) => (l.id === id && !l.agents.includes(botId) ? { ...l, agents: [...l.agents, botId] } : l));
}

export function loginsFixture(method: string, p: Record<string, unknown>, ctx: CanvasFixtureContext): unknown {
  switch (method) {
    case 'login.list':
      return [...logins].sort((a, b) => a.site.localeCompare(b.site));
    case 'login.save': {
      const saved = save(p);
      ctx.later(0, () => ctx.emit('logins.changed', {}));
      return saved;
    }
    case 'login.check':
      return { weak: checked.weak.filter((x) => logins.some((l) => l.id === x)), reused: checked.reused.filter((x) => logins.some((l) => l.id === x)) };
    case 'login.deleted':
      return deleted;
    case 'login.restore': {
      const back = deleted.find((l) => l.id === p['id']);
      deleted = deleted.filter((l) => l !== back);
      if (back) logins = [...logins, back];
      ctx.later(0, () => ctx.emit('logins.changed', {}));
      return back;
    }
    case 'login.remove':
      if (p['keep']) deleted = [...logins.filter((l) => l.id === p['id']).map((l) => ({ ...l, deletedAt: new Date().toISOString() })), ...deleted];
      logins = logins.filter((l) => l.id !== p['id']);
      if (!p['keep']) secrets.delete(String(p['id']));
      ctx.later(0, () => ctx.emit('logins.changed', {}));
      return { ok: true };
    case 'login.reveal':
      return { password: secrets.get(String(p['id'])) ?? '' };
    case 'login.requests':
      return requests;
    case 'login.submit': {
      const login = save({ site: p['site'], username: p['username'], password: p['password'], includeSubdomains: p['includeSubdomains'], allowUnattended: p['allowUnattended'] });
      const asked = requests.find((r) => r.id === p['requestId']);
      requests = requests.filter((r) => r.id !== p['requestId']);
      ctx.later(0, () => ctx.emit('login.requests', { requests }));
      /* The waiting call ends, as the daemon's would: the run's step now says Saved. */
      const call = LOGIN_TOOL_CALLS.find((c) => c.runId === asked?.runId && c.tool === 'request_login' && c.resultJson === null);
      const step = call ? LOGIN_STEPS.find((s) => s.id === call.stepId) : undefined;
      if (call && step) {
        call.resultJson = JSON.stringify({ ok: true, outcome: 'saved', loginId: login.id, site: login.site, username: login.username });
        ctx.later(10, () => ctx.emit('step.updated', { step, toolCall: call }));
      }
      return { login };
    }
    case 'login.skip':
      requests = requests.filter((r) => r.id !== p['requestId']);
      ctx.later(0, () => ctx.emit('login.requests', { requests }));
      return { ok: true };
    default:
      return undefined;
  }
}
