import { describe, expect, it } from 'vitest';
import {
  globMatches,
  isToolOff,
  matchApprovalRule,
  relativePath,
  ruleMatches,
  ruleSentence,
  sanitizeApprovalRules,
  sanitizeToolsOff,
  toolOfAsk,
  type ApprovalRule,
} from './approvalRules.js';
import { applyApprovalPolicy, ruleFor, strictRuleOutcome } from './prompt.js';
import type { ApprovalPolicy } from './domain.js';
import type { PermissionAsk } from './runtime.js';

const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
  requestId: 'r1',
  kind: 'mcp',
  intention: 'Post a message',
  target: 'post_message',
  detail: '',
  readOnly: false,
  canRememberForSession: true,
  server: 'slack',
  args: { channel_id: 'C0OPS', text: 'hi' },
  ...over,
});

const rule = (over: Partial<ApprovalRule>): ApprovalRule => ({
  id: 'r',
  kind: null,
  server: null,
  tool: null,
  decision: 'allow',
  ...over,
});

const POLICIES: ApprovalPolicy[] = ['ask_always', 'ask_on_write', 'auto'];
const ALLOW_ALL = rule({ id: 'all', decision: 'allow' });

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

describe('matching a rule to a call', () => {
  it('reads the tool name without the server an engine put in front', () => {
    expect(toolOfAsk({ server: 'slack', target: 'slack.post_message' })).toBe('post_message');
    expect(toolOfAsk({ server: 'slack', target: 'slack/post_message' })).toBe('post_message');
    expect(toolOfAsk({ server: 'slack', target: 'post_message' })).toBe('post_message');
  });

  it('globs tool names, ignoring case, with everything else literal', () => {
    expect(globMatches('post_*', 'post_message')).toBe(true);
    expect(globMatches('POST_*', 'post_message')).toBe(true);
    expect(globMatches('refund?', 'refunds')).toBe(true);
    expect(globMatches('a.b', 'axb')).toBe(false);
    expect(globMatches('list_*', 'post_message')).toBe(false);
  });

  it('matches on kind, server and tool together', () => {
    const r = rule({ server: 'slack', tool: 'post_message' });
    expect(ruleMatches(r, ask())).toBe(true);
    expect(ruleMatches(r, ask({ server: 'gmail' }))).toBe(false);
    expect(ruleMatches(r, ask({ target: 'list_channels' }))).toBe(false);
    expect(ruleMatches(rule({ kind: 'shell' }), ask())).toBe(false);
  });

  it('never reads a tool name off a built-in call (its target is a path or a command)', () => {
    expect(ruleMatches(rule({ tool: '*' }), ask({ kind: 'shell', server: null, target: 'ls' }))).toBe(false);
    expect(ruleMatches(rule({ tool: '*' }), ask({ kind: 'write', server: 'builtin', target: 'a.md' }))).toBe(false);
  });

  it('first match wins, in the person’s order', () => {
    const rules = [rule({ id: 'a', server: 'slack', decision: 'deny' }), rule({ id: 'b', server: 'slack', decision: 'allow' })];
    expect(matchApprovalRule(rules, ask())?.id).toBe('a');
    expect(matchApprovalRule([...rules].reverse(), ask())?.id).toBe('b');
    expect(matchApprovalRule([], ask())).toBeNull();
    expect(matchApprovalRule(undefined, ask())).toBeNull();
  });

  describe('a path condition', () => {
    const inReports = rule({ kind: 'write', when: { path: { prefix: '/reports/' } } });
    const outReports = (decision: ApprovalRule['decision']): ApprovalRule =>
      rule({ kind: 'write', when: { path: { prefix: 'reports', outside: true } }, decision });
    const write = (target: string): PermissionAsk => ask({ kind: 'write', server: null, target, args: null });

    it('reads paths repo-relative, by whole folders', () => {
      expect(relativePath('./reports//q3.md')).toBe('reports/q3.md');
      expect(relativePath('/etc/passwd')).toBeNull();
      expect(relativePath('C:/x')).toBeNull();
      expect(relativePath('reports/../secrets')).toBeNull();
      expect(ruleMatches(inReports, write('reports/q3.md'))).toBe(true);
      expect(ruleMatches(inReports, write('reports'))).toBe(true);
      expect(ruleMatches(inReports, write('reports-old/q3.md'))).toBe(false);
      expect(ruleMatches(inReports, write('src/a.ts'))).toBe(false);
    });

    it('"outside" is the other side', () => {
      expect(ruleMatches(outReports('deny'), write('src/a.ts'))).toBe(true);
      expect(ruleMatches(outReports('deny'), write('reports/a.md'))).toBe(false);
    });

    it('a path it cannot read matches a stricter rule and never an allow', () => {
      for (const target of ['/abs/reports/a.md', 'reports/../../etc/passwd', '']) {
        expect(ruleMatches(outReports('deny'), write(target))).toBe(true);
        expect(ruleMatches(outReports('ask'), write(target))).toBe(true);
        expect(ruleMatches({ ...inReports, decision: 'deny' }, write(target))).toBe(true);
        expect(ruleMatches(inReports, write(target))).toBe(false);
      }
    });

    it('is only about file changes', () => {
      expect(ruleMatches({ ...inReports, kind: null }, ask({ kind: 'shell', server: null, target: 'reports/x' }))).toBe(false);
    });
  });

  describe('a channel condition', () => {
    const toOps = (decision: ApprovalRule['decision']): ApprovalRule =>
      rule({ server: 'slack', tool: 'post_message', when: { channel: '#c0ops' }, decision });

    it('reads a top-level channel argument, without # and ignoring case', () => {
      expect(ruleMatches(toOps('allow'), ask())).toBe(true);
      expect(ruleMatches(toOps('allow'), ask({ args: { channel: '#C0OPS' } }))).toBe(true);
      expect(ruleMatches(toOps('allow'), ask({ args: { channel_id: 'C0GENERAL' } }))).toBe(false);
    });

    it('never digs a channel out of text or a nested object', () => {
      expect(ruleMatches(toOps('allow'), ask({ args: { text: 'post to #c0ops', meta: { channel: 'c0ops' } } }))).toBe(false);
    });

    it('arguments the engine does not report: stricter rules match, allow does not', () => {
      expect(ruleMatches(toOps('allow'), ask({ args: null }))).toBe(false);
      expect(ruleMatches(toOps('deny'), ask({ args: null }))).toBe(true);
      expect(ruleMatches(toOps('ask'), ask({ args: null }))).toBe(true);
    });
  });
});

/* ------------------------------------------------------------------ */
/* The policy, with rules                                              */
/* ------------------------------------------------------------------ */

describe('applyApprovalPolicy with rules', () => {
  it('no rules: exactly what it decided before, for every policy and run', () => {
    const asks = [
      ask(),
      ask({ readOnly: true }),
      ask({ kind: 'shell', server: null, target: 'ls' }),
      ask({ kind: 'write', server: null, target: 'a.md' }),
      ask({ kind: 'artifact', server: 'harness', target: 'report.pdf' }),
      ask({ kind: 'trigger', server: 'harness' }),
    ];
    for (const p of POLICIES) {
      for (const a of asks) {
        for (const unattended of [false, true]) {
          const before = applyApprovalPolicy(p, a, new Set(), { unattended });
          expect(applyApprovalPolicy(p, a, new Set(), { unattended, rules: [] })).toEqual(before);
          expect(applyApprovalPolicy(p, a, new Set(), { unattended, rules: null, toolsOff: [] })).toEqual(before);
        }
      }
    }
  });

  /* Not a send: sending as the person always asks, whatever a rule says (hardAsks.ts). */
  const pin = ask({ target: 'pin_item', intention: 'Pin an item' });

  it('allow lets a call through that the preset would have asked about', () => {
    const out = applyApprovalPolicy('ask_on_write', pin, new Set(), { unattended: false, rules: [rule({ server: 'slack', tool: 'pin_item' })] });
    expect(out).toMatchObject({ action: 'auto_approve', ruleId: 'r' });
  });

  it('allow holds with nobody watching, like Never ask does', () => {
    const out = applyApprovalPolicy('ask_on_write', pin, new Set(), { unattended: true, rules: [rule({ server: 'slack' })] });
    expect(out.action).toBe('auto_approve');
  });

  /* Brandon, 2026-12-15: deleting, sending as you and anything that can't be undone always ask. */
  it.each([
    ['a send', ask(), 'send'],
    ['a delete', ask({ target: 'delete_message' }), 'delete'],
    ['an irreversible call', ask({ target: 'pin_item', irreversible: true }), 'irreversible'],
    ['a shell rm', ask({ kind: 'shell', server: null, target: 'rm -rf build' }), 'delete'],
    ['an outside agent’s file delete', ask({ kind: 'write', server: 'acp:codex', target: 'notes.md', args: { delete: true } }), 'delete'],
  ] as const)('an Allow rule cannot let %s through', (_l, a, hard) => {
    expect(applyApprovalPolicy('ask_on_write', a, new Set(), { unattended: false, rules: [ALLOW_ALL] })).toEqual({ action: 'ask', hard });
    // Nor "Never ask", "Approve and remember" or an earned permission.
    expect(applyApprovalPolicy('auto', a, new Set([ruleFor(a)]), { unattended: false, earned: { id: 'g', attendedOnly: false } })).toEqual({ action: 'ask', hard });
    // With nobody watching: held for a person, or refused where it always was (a command). Never a yes.
    expect(applyApprovalPolicy('auto', a, new Set(), { unattended: true, rules: [ALLOW_ALL] }).action).not.toBe('auto_approve');
  });

  it('a rule that does not match leaves the preset to decide', () => {
    const out = applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false, rules: [rule({ server: 'gmail' })] });
    expect(out).toEqual({ action: 'ask' });
  });

  describe('Don’t allow and Ask are stricter, and win everywhere', () => {
    const deny = [rule({ id: 'd', server: 'slack', decision: 'deny' })];
    const askRule = [rule({ id: 'a', server: 'slack', decision: 'ask' })];

    it('deny refuses on Never ask, with a sentence the agent can act on', () => {
      const out = applyApprovalPolicy('auto', ask(), new Set(), { unattended: false, rules: deny, serverLabel: () => 'Slack' });
      expect(out.action).toBe('auto_deny');
      if (out.action !== 'auto_deny') return;
      expect(out.ruleId).toBe('d');
      expect(out.reason).toContain('Anything on Slack');
      expect(out.reason).toMatch(/do not allow/i);
    });

    it('deny refuses a read, a remembered rule and an earned permission', () => {
      const a = ask({ readOnly: true });
      expect(applyApprovalPolicy('ask_on_write', a, new Set(), { unattended: false, rules: deny }).action).toBe('auto_deny');
      expect(applyApprovalPolicy('ask_on_write', ask(), new Set([ruleFor(ask())]), { unattended: false, rules: deny }).action).toBe('auto_deny');
      expect(
        applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false, rules: deny, earned: { id: 'g', attendedOnly: false } }).action,
      ).toBe('auto_deny');
    });

    it('ask asks on Never ask, on a read, past a remembered rule and an earned permission', () => {
      expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: false, rules: askRule })).toEqual({ action: 'ask', ruleId: 'a' });
      expect(applyApprovalPolicy('ask_on_write', ask({ readOnly: true }), new Set(), { unattended: false, rules: askRule }).action).toBe('ask');
      expect(applyApprovalPolicy('ask_on_write', ask(), new Set([ruleFor(ask())]), { unattended: false, rules: askRule }).action).toBe('ask');
      expect(
        applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false, rules: askRule, earned: { id: 'g', attendedOnly: false } }).action,
      ).toBe('ask');
    });

    it('ask with nobody watching is a refusal, even on Never ask', () => {
      const out = applyApprovalPolicy('auto', ask(), new Set(), { unattended: true, rules: askRule });
      expect(out.action).toBe('auto_deny');
    });

    it('ask outranks the ten-minute computer grant', () => {
      const c = ask({ kind: 'computer', server: 'harness', target: 'computer Notes' });
      expect(applyApprovalPolicy('ask_on_write', c, new Set(), { unattended: false, computerGrant: true }).action).toBe('auto_approve');
      expect(
        applyApprovalPolicy('ask_on_write', c, new Set(), { unattended: false, computerGrant: true, rules: [rule({ kind: 'computer', decision: 'ask' })] }).action,
      ).toBe('ask');
    });

    it('a deny earlier in the list beats an allow later; an allow earlier beats a later deny', () => {
      const out1 = applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false, rules: [...deny, ALLOW_ALL] });
      expect(out1.action).toBe('auto_deny');
      const out2 = applyApprovalPolicy('ask_on_write', ask({ target: 'pin_item' }), new Set(), { unattended: false, rules: [ALLOW_ALL, ...deny] });
      expect(out2.action).toBe('auto_approve');
    });
  });

  /*
   * THE SAFETY INVARIANTS. An allow rule -- even one that matches everything --
   * can never pass a hard stop. The strongest way to say it: an "allow
   * everything" rule decides exactly what Never ask decides, on every hard
   * stop, attended or not, whatever the preset underneath.
   */
  describe('Allow can never pass a hard stop', () => {
    const hardStops: Array<{ name: string; a: PermissionAsk; opts?: { movesMoney?: boolean; publishes?: boolean } }> = [
      { name: 'a trigger', a: ask({ kind: 'trigger', server: 'harness', target: 'create_trigger' }) },
      { name: 'the computer', a: ask({ kind: 'computer', server: 'harness', target: 'computer Notes' }) },
      { name: 'setup', a: ask({ kind: 'setup', server: 'harness', target: 'delete_table' }) },
      { name: 'the person’s memory', a: ask({ kind: 'memory', server: 'harness', target: 'remember_about_you' }) },
      { name: 'money', a: ask({ server: 'stripe', target: 'create_refund' }), opts: { movesMoney: true } },
      { name: 'publishing', a: ask({ server: 'typefully', target: 'publish_draft' }), opts: { publishes: true } },
    ];
    const narrow = (a: PermissionAsk): ApprovalRule => rule({ id: 'n', kind: a.kind, server: a.server, tool: toolOfAsk(a) });

    for (const { name, a, opts } of hardStops) {
      it(`${name}: still asks with a person there, and is refused with nobody watching`, () => {
        for (const p of POLICIES) {
          for (const rules of [[ALLOW_ALL], [narrow(a)]]) {
            const attended = applyApprovalPolicy(p, a, new Set(), { unattended: false, rules, ...opts });
            expect(attended, `${p} attended`).toEqual({ action: 'ask' });
            const unattended = applyApprovalPolicy(p, a, new Set(), { unattended: true, rules, ...opts });
            expect(unattended.action, `${p} unattended`).toBe('auto_deny');
          }
        }
      });
    }

    it('a command with nobody watching is refused, allow or not', () => {
      const a = ask({ kind: 'shell', server: null, target: 'rm -rf build' });
      for (const p of POLICIES) {
        expect(applyApprovalPolicy(p, a, new Set(), { unattended: true, rules: [ALLOW_ALL, rule({ kind: 'shell' })] }).action).toBe('auto_deny');
      }
    });

    it('a click or a typed word on a website with nobody watching is refused, allow or not', () => {
      const a = ask({ server: 'browser', target: 'browser_click', args: null });
      for (const p of POLICIES) {
        expect(
          applyApprovalPolicy(p, a, new Set(), { unattended: true, rules: [ALLOW_ALL, rule({ server: 'browser', tool: 'browser_*' })] }).action,
        ).toBe('auto_deny');
      }
    });

    it('an allow-everything rule decides exactly what Never ask decides on every hard stop', () => {
      const all = [
        ...hardStops,
        { name: 'shell', a: ask({ kind: 'shell', server: null, target: 'ls' }) },
        { name: 'click', a: ask({ server: 'browser', target: 'browser_click' }) },
      ];
      for (const { a, opts } of all) {
        for (const unattended of [false, true]) {
          const never = applyApprovalPolicy('auto', a, new Set(), { unattended, ...opts });
          for (const p of POLICIES) {
            const ruled = applyApprovalPolicy(p, a, new Set(), { unattended, rules: [ALLOW_ALL], ...opts });
            expect(ruled.action).toBe(never.action);
          }
        }
      }
    });

    it('a payment: a rule can make it ask or refuse it, never let it through', () => {
      expect(strictRuleOutcome(rule({ kind: 'payment', decision: 'allow' }), false)).toBeNull();
      expect(strictRuleOutcome(rule({ kind: 'payment', decision: 'ask' }), false)).toMatchObject({ action: 'ask' });
      expect(strictRuleOutcome(rule({ kind: 'payment', decision: 'ask' }), true)).toMatchObject({ action: 'auto_deny' });
      expect(strictRuleOutcome(rule({ kind: 'payment', decision: 'deny' }), false)).toMatchObject({ action: 'auto_deny' });
    });
  });

  describe('a tool turned off', () => {
    it('is refused on every policy, even with an allow rule', () => {
      for (const p of POLICIES) {
        const out = applyApprovalPolicy(p, ask({ target: 'slack.post_message' }), new Set(), {
          unattended: false,
          rules: [ALLOW_ALL],
          toolsOff: ['slack/post_message'],
        });
        expect(out.action).toBe('auto_deny');
      }
    });

    it('matches only that server’s tool', () => {
      expect(isToolOff(['slack/post_message'], { server: 'slack', target: 'post_message' })).toBe(true);
      expect(isToolOff(['slack/post_message'], { server: 'gmail', target: 'post_message' })).toBe(false);
      expect(isToolOff(['slack/post_message'], { server: 'slack', target: 'list_channels' })).toBe(false);
      expect(isToolOff(['builtin/ls'], { server: 'builtin', target: 'ls' })).toBe(false);
    });
  });
});

/* ------------------------------------------------------------------ */
/* Words and the wire                                                  */
/* ------------------------------------------------------------------ */

describe('rules read like sentences', () => {
  const label = (s: string): string => ({ slack: 'Slack', stripe: 'Stripe' })[s] ?? s;
  it('says what it covers and what happens', () => {
    expect(ruleSentence(rule({ server: 'slack', tool: 'post_message' }), label)).toBe('Post message on Slack — Allow');
    expect(ruleSentence(rule({ server: 'slack', tool: 'post_message', when: { channel: 'ops' } }), label)).toBe(
      'Post message on Slack to #ops — Allow',
    );
    expect(ruleSentence(rule({ server: 'stripe', tool: 'create_refund', decision: 'ask' }), label)).toBe('Create refund on Stripe — Ask');
    expect(ruleSentence(rule({ kind: 'write', when: { path: { prefix: '/reports/', outside: true } }, decision: 'deny' }))).toBe(
      'Change files outside reports/ — Don’t allow',
    );
    expect(ruleSentence(rule({ server: 'stripe', decision: 'ask' }), label)).toBe('Anything on Stripe — Ask');
    expect(ruleSentence(rule({ kind: 'shell', decision: 'ask' }))).toBe('Run commands — Ask');
    expect(ruleSentence(rule({ server: 'slack', tool: 'list_*' }), label)).toBe('Tools matching “list_*” on Slack — Allow');
  });
});

describe('sanitizing what arrives', () => {
  it('keeps rules, drops anything that is not one, and never guesses', () => {
    const out = sanitizeApprovalRules([
      { id: 'a', kind: 'mcp', server: 'slack', tool: 'post_message', decision: 'allow' },
      { id: 'b', decision: 'maybe' },
      'nonsense',
      null,
      { kind: 'not-a-kind', decision: 'deny' },
      { id: 'a', when: { path: { prefix: 'reports', outside: true } }, decision: 'deny' },
    ]);
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ id: 'a', kind: 'mcp', server: 'slack', tool: 'post_message', decision: 'allow' });
    expect(out[1]).toMatchObject({ kind: null, decision: 'deny' });
    // A path condition makes it a write rule, and a repeated id is made unique.
    expect(out[2]).toMatchObject({ id: 'a_', kind: 'write', when: { path: { prefix: 'reports', outside: true } } });
  });

  it('absent is no rules; a non-list or a very long list is refused', () => {
    expect(sanitizeApprovalRules(undefined)).toEqual([]);
    expect(() => sanitizeApprovalRules('x')).toThrow();
    expect(() => sanitizeApprovalRules(Array.from({ length: 101 }, () => ({ decision: 'ask' })))).toThrow();
  });

  it('tools turned off are server/tool names, de-duplicated', () => {
    expect(sanitizeToolsOff(['slack/post_message', 'slack/post_message', 'nope', '', 3])).toEqual(['slack/post_message']);
    expect(sanitizeToolsOff(undefined)).toEqual([]);
  });
});
