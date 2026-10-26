import { describe, expect, it } from 'vitest';
import { applyApprovalPolicy, ruleFor } from './prompt.js';
import { allowLimit, type ApprovalRule } from './approvalRules.js';
import type { PermissionAsk } from './runtime.js';

/*
 * Signing in with a saved login: the gate (security rule 6).
 *
 *   - The first sign-in by each agent asks, on every policy, "Never ask" too.
 *   - "Always for this agent" is the only standing yes; session rules, an
 *     Allow rule and an earned permission are never read.
 *   - Nobody watching: only a login marked "Allow in scheduled runs".
 *   - An approval rule may make it ask or refuse it.
 */

const ask: PermissionAsk = {
  requestId: 'rq_1',
  kind: 'login',
  intention: 'Sign in to trader.tradovate.com as TDFYU4410',
  target: 'login:lgn_1',
  detail: 'Site: trader.tradovate.com',
  readOnly: false,
  canRememberForSession: true,
  server: null,
  args: { loginId: 'lgn_1' },
};

const rule = (decision: ApprovalRule['decision']): ApprovalRule => ({ id: `r_${decision}`, decision, kind: 'login', server: null, tool: null, when: null } as unknown as ApprovalRule);
const fresh = { always: false, allowUnattended: false };

describe('the sign-in gate', () => {
  it('asks the first time, on every policy, "Never ask" included', () => {
    for (const policy of ['auto', 'ask_on_write', 'ask_always'] as const) {
      expect(applyApprovalPolicy(policy, ask, new Set(), { unattended: false, login: fresh }).action, policy).toBe('ask');
    }
  });

  it('"Always for this agent" lets it through with a person watching', () => {
    expect(applyApprovalPolicy('ask_always', ask, new Set(), { unattended: false, login: { always: true, allowUnattended: false } })).toMatchObject({
      action: 'auto_approve',
    });
  });

  it('a session rule, an Allow rule and an earned permission are not a yes', () => {
    const remembered = new Set([ruleFor(ask)]);
    expect(applyApprovalPolicy('ask_on_write', ask, remembered, { unattended: false, login: fresh }).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', ask, new Set(), { unattended: false, login: fresh, rules: [rule('allow')] }).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', ask, new Set(), { unattended: false, login: fresh, earned: { id: 'g1', attendedOnly: false } }).action).toBe('ask');
    expect(allowLimit({ decision: 'allow', kind: 'login', server: null })).toMatch(/always asks first/);
  });

  it('a rule may make it ask, or refuse it, even when always allowed', () => {
    const always = { always: true, allowUnattended: true };
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: false, login: always, rules: [rule('deny')] }).action).toBe('auto_deny');
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: false, login: always, rules: [rule('ask')] }).action).toBe('ask');
    // With nobody watching, "ask" is a refusal.
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true, login: always, rules: [rule('ask')] }).action).toBe('auto_deny');
  });

  it('with nobody watching (a routine, a trigger, a webhook), only a login marked "Allow in scheduled runs"', () => {
    const denied = applyApprovalPolicy('auto', ask, new Set(), { unattended: true, login: { always: true, allowUnattended: false } });
    expect(denied.action).toBe('auto_deny');
    expect(denied.action === 'auto_deny' ? denied.reason : '').toMatch(/Allow in scheduled runs/);
    expect(applyApprovalPolicy('ask_always', ask, new Set(), { unattended: true, login: { always: false, allowUnattended: true } }).action).toBe('auto_approve');
  });

  it('a login this run cannot use (another person\'s, or gone) is refused without asking', () => {
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: false, login: null }).action).toBe('auto_deny');
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: false }).action).toBe('auto_deny');
  });
});
