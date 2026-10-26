import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { LOGINS_PROMISE, type Approval, type ToolCall } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { loginRequests, finishedLoginRequest } from '../lib/loginRequests.js';
import { ApprovalCard } from './ApprovalCard.js';
import { SecureFormCards } from './SecureForm.js';
import { LOGINS_COPY } from '../views/Logins.js';

/*
 * The secure form's card in a conversation, and the sign-in approval.
 */

function wrap(node: JSX.Element): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [] });
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

const call = (over: Partial<ToolCall>): ToolCall => ({
  id: 'tc_1',
  stepId: 'stp_1',
  runId: 'run_1',
  server: 'harness',
  tool: 'request_login',
  argsJson: JSON.stringify({ site: 'trader.tradovate.com', reason: 'x' }),
  resultJson: null,
  isReadOnly: true,
  ok: true,
  injection: null,
  createdAt: new Date().toISOString(),
  ...over,
});

afterEach(() => loginRequests.set([]));

describe('the secure form card', () => {
  it('while the agent waits: "Sign in to <site>", "Opens a secure form", and Open', () => {
    loginRequests.set([
      { id: 'lgq_1', botId: 'b', runId: 'run_1', threadId: 't', site: 'trader.tradovate.com', reason: 'To read your positions.', at: '', expiresAt: '' },
    ]);
    const html = wrap(<SecureFormCards runId="run_1" toolCalls={[call({})]} />);
    expect(html).toContain('Sign in to trader.tradovate.com');
    expect(html).toContain('Opens a secure form');
    expect(html).toContain('>Open<');
    expect(html).toContain('To read your positions.');
    // A call still waiting is not also drawn as finished.
    expect(html.match(/>Sign in to trader/g)).toHaveLength(1);
    // Another run's request is not this run's card.
    expect(wrap(<SecureFormCards runId="run_2" toolCalls={[]} />)).toBe('');
  });

  it('once saved: "Saved", the user name, and nothing that is not in the result', () => {
    const saved = call({ resultJson: JSON.stringify({ ok: true, outcome: 'saved', loginId: 'lgn_1', site: 'trader.tradovate.com', username: 'TDFYU4410' }) });
    const html = wrap(<SecureFormCards runId="run_1" toolCalls={[saved]} />);
    expect(html).toContain('Saved · TDFYU4410');
    expect(html).not.toContain('>Open<');
    expect(finishedLoginRequest(saved.argsJson, JSON.stringify({ ok: false, outcome: 'skipped' }))).toEqual({ state: 'skipped', site: 'trader.tradovate.com' });
  });

  it('no red, and no gold: the card is neutral (gold is for approvals)', () => {
    const css = readFileSync(new URL('./logins.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/--yes|--danger/);
  });

  it('Settings says the promise in plain words', () => {
    expect(LOGINS_COPY).toBe(LOGINS_PROMISE);
    expect(LOGINS_PROMISE).toMatch(/never see a saved password/);
    expect(LOGINS_PROMISE).toMatch(/on that site only, and ask you first/);
  });
});

describe('the sign-in approval', () => {
  const approval: Approval = {
    id: 'apr_l',
    runId: 'run_1',
    threadId: 'th_1',
    botId: 'bot_1',
    requestId: 'rq_1',
    kind: 'login',
    intention: 'Sign in to trader.tradovate.com as TDFYU4410',
    target: 'login:lgn_1',
    detail: 'Site: trader.tradovate.com\nUser name: TDFYU4410\nThe app types the password. The agent never sees it.',
    // An engine that offers no "for this session" (Copilot): Always is still there.
    detailJson: JSON.stringify({ kind: 'login', canRememberForSession: false }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: new Date().toISOString(),
  };

  it('says what it is, offers Log In and Always for this agent, and hides the id', () => {
    const html = wrap(<ApprovalCard approval={approval} />);
    expect(html).toContain('Sign in to trader.tradovate.com as TDFYU4410');
    expect(html).toContain('Wants to sign in with a saved login');
    expect(html).toContain('Log In');
    expect(html).toContain('Always for this agent');
    expect(html).toContain('The agent never sees it.');
    expect(html).not.toContain('login:lgn_1');
  });
});
