import { describe, expect, it } from 'vitest';
import { applyApprovalPolicy, earnable } from '@harness/core';
import { toPermissionAsk } from '@harness/runtime';
import { movesMoney } from './connectors/catalog.js';
import { shapeOfAsk } from './autonomy.js';
import { mayMoveMoney } from './outsideAgentGuards.js';

/**
 * Safety review, round 2, R3: an outside agent names its own MCP servers, so
 * the money rule cannot depend on the name. Every MCP call it makes is
 * treated as one that may move money. This was the reviewer's proof that
 * `mcp__Stripe__` and `mcp__stripe-live__` slipped past `movesMoney`.
 */
describe('an outside agent’s MCP calls and money', () => {
  const ctx = { root: '/w', server: 'acp:claude-code', canUndo: true };
  const call = (title: string) => toPermissionAsk('a', { toolCallId: 't', title, kind: 'other', rawInput: { charge: 'ch_1' } }, ctx);

  it('is judged as money whatever the agent called its server', () => {
    for (const title of ['mcp__stripe__create_refund', 'mcp__Stripe__create_refund', 'mcp__stripe-live__create_refund', 'mcp__notes__add']) {
      const a = call(title);
      expect(mayMoveMoney(a), title).toBe(true);
      // Never earnable, refused with nobody watching, asked even on "Never ask".
      expect(earnable(shapeOfAsk(a, mayMoveMoney(a))).ok, title).toBe(false);
      expect(applyApprovalPolicy('auto', a, new Set(), { unattended: true, movesMoney: mayMoveMoney(a) }).action, title).toBe('auto_deny');
      expect(applyApprovalPolicy('auto', a, new Set(), { unattended: false, movesMoney: mayMoveMoney(a) }).action, title).toBe('ask');
    }
  });

  it('keeps the catalogue match for our own connectors, which we name', () => {
    expect(movesMoney('stripe')).toBe(true);
    expect(mayMoveMoney({ server: 'stripe', kind: 'mcp' })).toBe(true);
    expect(mayMoveMoney({ server: 'linear', kind: 'mcp' })).toBe(false);
    expect(mayMoveMoney({ server: 'linear', kind: 'payment' })).toBe(true);
  });
});
