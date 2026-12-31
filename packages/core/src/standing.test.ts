import { describe, expect, it } from 'vitest';
import { applyApprovalPolicy, ruleFor } from './prompt.js';
import { checkoutPolicy, checkoutTarget } from './credentials.js';
import type { ApprovalRule } from './approvalRules.js';
import type { PermissionAsk } from './runtime.js';
import { ALWAYS_ASKS, ALWAYS_ASKS_LINE, parseStandingId, standingId } from './standing.js';
import { asHardAsk, hardAskLine } from './hardAsks.js';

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
    line: 'deleting anything',
    decide: (u) => mostPermissive(ask({ server: 'gmail', target: 'gmail.delete_message' }), {}, u),
  },
  {
    line: 'sending email or messages as you',
    decide: (u) => mostPermissive(ask({ server: 'gmail', target: 'gmail.send_message' }), {}, u),
  },
  {
    line: 'giving other people access',
    decide: (u) => mostPermissive(ask({ server: 'google-drive', target: 'google-drive.share_file' }), {}, u),
  },
  {
    line: 'anything that can’t be undone',
    decide: (u) => mostPermissive(ask({ server: 'github', target: 'github.update_ref', irreversible: true }), {}, u),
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
    it(`asks for "${probe.line}" with everything allowed, and never says yes with nobody watching`, () => {
      expect(probe.decide(false).action).toBe('ask');
      // Refused, or held in Approvals for a person (hardAsks.ts): never a yes.
      expect(probe.decide(true).action).not.toBe('auto_approve');
    });
  }

  it('the four hard asks are held for a person with nobody watching, not let through', () => {
    for (const p of PROBES.slice(2, 6)) expect(p.decide(true).action, p.line).toBe('ask');
  });

  it('a shell rm and an outside agent’s file delete ask too', () => {
    expect(mostPermissive(ask({ kind: 'shell', server: null, target: 'rm -rf build' })).action).toBe('ask');
    expect(mostPermissive(ask({ kind: 'shell', server: null, target: 'del /q build' })).action).toBe('ask');
    expect(mostPermissive(ask({ kind: 'write', server: 'acp:claude-code', target: 'notes.md', args: { delete: true } })).action).toBe('ask');
    // An ordinary command and an edit are still allowed when the person allowed them.
    expect(mostPermissive(ask({ kind: 'shell', server: null, target: 'pnpm test' })).action).toBe('auto_approve');
    expect(mostPermissive(ask({ kind: 'write', server: 'acp:claude-code', target: 'notes.md', args: null })).action).toBe('auto_approve');
  });

  it('posting into the person’s own Lobstack conversation is not a send as them', () => {
    expect(mostPermissive(ask({ kind: 'custom_tool', server: 'harness', target: 'post_to_channel', irreversible: false })).action).toBe('auto_approve');
  });

  it('reads as one line, the way the design shows it', () => {
    expect(ALWAYS_ASKS_LINE).toBe(ALWAYS_ASKS.join(' · '));
    expect(ALWAYS_ASKS_LINE.startsWith('Paying with a saved card')).toBe(true);
    expect(ALWAYS_ASKS_LINE).toContain('deleting anything · sending email or messages as you · giving other people access · anything that can’t be undone');
  });

  it('a checkout target is what the payment gate reads', () => {
    expect(checkoutTarget('card', 'c1').startsWith('checkout:')).toBe(true);
  });
});

describe('the line on a card the always-ask rule raised', () => {
  it('names which of the four, in plain words', () => {
    expect(hardAskLine('send')).toBe('Always asks: sending email or messages as you');
    expect(hardAskLine('share')).toBe('Always asks: giving other people access');
    expect(asHardAsk('share')).toBe('share');
    expect(hardAskLine('delete')).toBe('Always asks: deleting anything');
    expect(hardAskLine('irreversible')).toBe('Always asks: anything that can’t be undone');
    expect(asHardAsk('send')).toBe('send');
    expect(asHardAsk('payment')).toBeNull();
    expect(asHardAsk(undefined)).toBeNull();
  });
  it('the policy hands the reason on with the ask', () => {
    expect(mostPermissive(ask({ server: 'gmail', target: 'gmail.send_message' }))).toEqual({ action: 'ask', hard: 'send' });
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
