import { describe, expect, it } from 'vitest';
import { applyApprovalPolicy, ruleFor } from './prompt.js';
import { checkoutPolicy, checkoutTarget } from './credentials.js';
import type { ApprovalRule } from './approvalRules.js';
import type { PermissionAsk } from './runtime.js';
import { ALWAYS_ASKS, ALWAYS_ASKS_LINE, parseStandingId, standingId } from './standing.js';

const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
  requestId: 'r1',
  kind: 'mcp',
  intention: 'Do it',
  target: 'remote.do_it',
  detail: '',
  readOnly: false,
  canRememberForSession: true,
  server: 'remote',
  args: null,
  fingerprint: 'fp1',
  ...over,
});

/** Everything a person can allow at once: "Never ask", an Allow-everything rule, the remembered yes and an earned permission. */
const allowAll: ApprovalRule = { id: 'all', kind: null, server: null, tool: null, decision: 'allow' };
function mostPermissive(a: PermissionAsk, extra: { movesMoney?: boolean; publishes?: boolean } = {}, unattended = false) {
  return applyApprovalPolicy('auto', a, new Set([ruleFor(a)]), {
    unattended,
    rules: [allowAll],
    earned: { id: 'g1', attendedOnly: false },
    computerGrant: false,
    ...extra,
  });
}

/*
 * One call per line of the box, in the box's order. A line added to
 * ALWAYS_ASKS without a probe here fails the length check, so the box can
 * only say what the gate is shown to do.
 */
const PROBES: ReadonlyArray<{ line: string; decide: (unattended: boolean) => ReturnType<typeof applyApprovalPolicy> }> = [
  {
    line: 'Paying with a saved card or bank account',
    // The gate never hands a checkout fill to the policy: checkoutPolicy is all it reads, and no rule can approve one.
    decide: (unattended) => checkoutPolicy({ unattended, strict: null }),
  },
  {
    line: 'changes in apps that move money, like Stripe or your bank',
    decide: (u) => mostPermissive(ask({ server: 'stripe', target: 'stripe.create_refund' }), { movesMoney: true }, u),
  },
  {
    line: 'posting in public',
    decide: (u) => mostPermissive(ask({ server: 'typefully', target: 'typefully.publish' }), { publishes: true }, u),
  },
  {
    line: 'setting up or changing automations',
    decide: (u) => mostPermissive(ask({ kind: 'trigger', server: 'builtin', target: 'create_trigger' }), {}, u),
  },
  {
    line: 'changing how tables, routines or skills are set up',
    decide: (u) => mostPermissive(ask({ kind: 'setup', server: 'builtin', target: 'table_create' }), {}, u),
  },
  {
    line: 'writing to your own memory',
    decide: (u) => mostPermissive(ask({ kind: 'memory', server: 'builtin', target: 'remember' }), {}, u),
  },
];

describe('Always asks, whatever you allow', () => {
  it('has a probe for every line, in order', () => {
    expect(PROBES.map((p) => p.line)).toEqual([...ALWAYS_ASKS]);
  });

  for (const probe of PROBES) {
    it(`asks for "${probe.line}" with everything allowed, and refuses it with nobody watching`, () => {
      expect(probe.decide(false).action).toBe('ask');
      expect(probe.decide(true).action).toBe('auto_deny');
    });
  }

  it('reads as one line, the way the design shows it', () => {
    expect(ALWAYS_ASKS_LINE).toBe(ALWAYS_ASKS.join(' · '));
    expect(ALWAYS_ASKS_LINE.startsWith('Paying with a saved card')).toBe(true);
  });

  /*
   * The design's first draft also listed deleting, sending as you and
   * "can't be undone". The gate lets an Allow rule or "Never ask" through on
   * those, so the box must not say them. If that ever changes, this fails and
   * the box can say more.
   */
  it('leaves out what an Allow rule or "Never ask" can still let through', () => {
    const del = mostPermissive(ask({ server: 'gmail', target: 'gmail.delete_message' }));
    expect(del.action).toBe('auto_approve');
    const send = mostPermissive(ask({ server: 'gmail', target: 'gmail.send_email' }));
    expect(send.action).toBe('auto_approve');
    expect(ALWAYS_ASKS_LINE).not.toMatch(/delet|send|undone/i);
  });

  it('a checkout target is what the payment gate reads', () => {
    expect(checkoutTarget('card', 'c1').startsWith('checkout:')).toBe(true);
  });
});

describe('standing grant ids', () => {
  it('round-trips each kind', () => {
    expect(parseStandingId(standingId.folder('fgr_1'))).toEqual({ kind: 'folder', grantId: 'fgr_1' });
    expect(parseStandingId(standingId.earned('agr_2'))).toEqual({ kind: 'earned', grantId: 'agr_2' });
    expect(parseStandingId(standingId.login('lgn_3', 'bot_4'))).toEqual({ kind: 'login', loginId: 'lgn_3', botId: 'bot_4' });
  });

  it('refuses anything else', () => {
    expect(parseStandingId('folder:')).toBeNull();
    expect(parseStandingId('login:a')).toBeNull();
    expect(parseStandingId('earned:a/b')).toBeNull();
    expect(parseStandingId('session:x')).toBeNull();
  });
});
