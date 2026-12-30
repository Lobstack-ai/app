import { describe, expect, it } from 'vitest';
import type { ApprovalRule } from '@harness/core';
import { askFirstOnServer, toolCounts, toolSetting, withToolSetting } from './toolSettings.js';

const person: ApprovalRule = { id: 'p', kind: 'write', server: null, tool: null, decision: 'deny', when: { path: { prefix: 'reports', outside: true } } };

describe('a connector tool’s switch', () => {
  it('Allow and Ask are rules, first in the list; Off is the tools-off list, not a rule', () => {
    const allowed = withToolSetting({ approvalRules: [person], toolsOff: [] }, 'slack', 'post_message', 'allow');
    expect(allowed.approvalRules[0]).toMatchObject({ kind: 'mcp', server: 'slack', tool: 'post_message', decision: 'allow', source: 'tools' });
    expect(allowed.approvalRules[1]).toBe(person);
    expect(toolSetting(allowed, 'slack', 'post_message')).toBe('allow');

    const off = withToolSetting(allowed, 'slack', 'post_message', 'off');
    expect(off.approvalRules).toEqual([person]);
    expect(off.toolsOff).toEqual(['slack/post_message']);
    expect(toolSetting(off, 'slack', 'post_message')).toBe('off');

    const cleared = withToolSetting(off, 'slack', 'post_message', null);
    expect(cleared).toEqual({ approvalRules: [person], toolsOff: [] });
    expect(toolSetting(cleared, 'slack', 'post_message')).toBeNull();
  });

  it('changing Allow to Ask keeps the rule where the person put it', () => {
    const start = { approvalRules: [person, { id: 't', kind: 'mcp' as const, server: 'slack', tool: 'post_message', decision: 'allow' as const }], toolsOff: [] };
    const next = withToolSetting(start, 'slack', 'post_message', 'ask');
    expect(next.approvalRules.map((r) => r.decision)).toEqual(['deny', 'ask']);
  });

  it('reads a rule the person wrote for exactly this tool, and ignores ones with a condition', () => {
    const withChannel: ApprovalRule = { id: 'c', kind: 'mcp', server: 'slack', tool: 'post_message', when: { channel: 'ops' }, decision: 'allow' };
    expect(toolSetting({ approvalRules: [withChannel] }, 'slack', 'post_message')).toBeNull();
    // Setting the switch leaves that conditional rule alone.
    expect(withToolSetting({ approvalRules: [withChannel] }, 'slack', 'post_message', 'ask').approvalRules).toHaveLength(2);
  });

  it('counts what is switched each way', () => {
    let p = withToolSetting({}, 'stripe', 'create_refund', 'ask');
    p = withToolSetting(p, 'stripe', 'create_payment_link', 'off');
    expect(toolCounts(p, 'stripe', ['list_customers', 'create_refund', 'create_payment_link'])).toEqual({ allow: 0, ask: 1, off: 1 });
  });

  it('an older daemon’s agent, with neither list, reads as nothing set', () => {
    expect(toolSetting({}, 'slack', 'post_message')).toBeNull();
  });
});

describe('a switch never overrules a stricter rule the person wrote', () => {
  const deny: ApprovalRule = {
    id: 'r_general',
    kind: 'mcp',
    server: 'slack',
    tool: 'post_message',
    when: { channel: 'general' },
    decision: 'deny',
  };

  it('puts a new Allow below a Don\'t allow for the same tool in one channel', () => {
    const out = withToolSetting({ approvalRules: [deny], toolsOff: [] }, 'slack', 'post_message', 'allow');
    expect(out.approvalRules.map((r) => r.id)).toEqual(['r_general', 'tool_slack_post_message']);
  });

  it('and below an Ask on the whole server or a matching pattern', () => {
    const server: ApprovalRule = { id: 'r_slack', kind: null, server: 'slack', tool: null, decision: 'ask' };
    const glob: ApprovalRule = { id: 'r_post', kind: 'mcp', server: 'slack', tool: 'post_*', decision: 'ask' };
    const other: ApprovalRule = { id: 'r_gmail', kind: 'mcp', server: 'gmail', tool: null, decision: 'deny' };
    const out = withToolSetting({ approvalRules: [server, glob, other], toolsOff: [] }, 'slack', 'post_message', 'allow');
    expect(out.approvalRules.map((r) => r.id)).toEqual(['r_slack', 'r_post', 'tool_slack_post_message', 'r_gmail']);
  });

  it('still goes first when nothing stricter could match', () => {
    const other: ApprovalRule = { id: 'r_gmail', kind: 'mcp', server: 'gmail', tool: null, decision: 'deny' };
    const out = withToolSetting({ approvalRules: [other], toolsOff: [] }, 'slack', 'post_message', 'allow');
    expect(out.approvalRules[0]!.id).toBe('tool_slack_post_message');
  });

  it('an Ask goes below a Don\'t allow, but not below another Ask', () => {
    const ask: ApprovalRule = { id: 'r_ask', kind: 'mcp', server: 'slack', tool: null, decision: 'ask' };
    const out = withToolSetting({ approvalRules: [ask, deny], toolsOff: [] }, 'slack', 'post_message', 'ask');
    expect(out.approvalRules.map((r) => r.id)).toEqual(['r_ask', 'r_general', 'tool_slack_post_message']);
  });
});

describe('askFirstOnServer: the bulk "Ask first for all" (2026-12-08)', () => {
  const sw = (tool: string, decision: 'allow' | 'ask') => ({ id: `tool_hf_${tool}`, kind: 'mcp' as const, server: 'hf', tool, decision, source: 'tools' as const });

  it('replaces every unconditional allow and ask on the app with one ask rule', () => {
    const bot = { approvalRules: [sw('get_a', 'allow'), sw('gen_b', 'allow'), sw('del_c', 'ask'), { id: 'x', kind: 'mcp' as const, server: 'slack', tool: null, decision: 'allow' as const }], toolsOff: ['hf/zap'] };
    const out = askFirstOnServer(bot, 'hf')!;
    expect(out.replaced).toBe(3);
    expect(out.approvalRules.map((r) => [r.server, r.tool, r.decision])).toEqual([
      ['hf', null, 'ask'],
      ['slack', null, 'allow'],
    ]);
  });

  it('never turns a refusal into a question: Don’t allow and conditional rules stay, above it', () => {
    const deny = { id: 'd', kind: 'mcp' as const, server: 'hf', tool: 'delete_*', decision: 'deny' as const };
    const cond = { id: 'c', kind: 'mcp' as const, server: 'hf', tool: 'post', when: { channel: 'general' }, decision: 'allow' as const };
    const out = askFirstOnServer({ approvalRules: [sw('get_a', 'allow'), deny, cond] }, 'hf')!;
    expect(out.approvalRules.map((r) => r.id)).toEqual(['d', 'server_hf_ask', 'c']);
  });

  it('is nothing to do once the app already asks for everything', () => {
    const once = askFirstOnServer({ approvalRules: [sw('get_a', 'allow')] }, 'hf')!;
    expect(askFirstOnServer({ approvalRules: once.approvalRules }, 'hf')).toBeNull();
  });
});
