import { describe, expect, it } from 'vitest';
import type { ApprovalRule } from '@harness/core';
import { toolCounts, toolSetting, withToolSetting } from './toolSettings.js';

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
