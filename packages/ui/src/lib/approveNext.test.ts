import { describe, expect, it } from 'vitest';
import type { Approval } from '@harness/core';
import { approveNextCandidate, approveNextHint, stillWaiting } from './approveNext.js';

const approval = (id: string, createdAt: string, patch: Partial<Approval> = {}): Approval =>
  ({
    id,
    botId: 'bot_ledger',
    threadId: 'th_1',
    kind: 'mcp',
    intention: `Request ${id}`,
    target: 'github.rerun_workflow',
    detail: '',
    state: 'pending',
    createdAt,
    ...patch,
  }) as Approval;

describe('Approve next (UX 23)', () => {
  it('is the newest request, as on the Approvals page', () => {
    const pendingApprovals = [approval('old', '2026-11-01T10:00:00Z'), approval('new', '2026-11-02T10:00:00Z')];
    expect(approveNextCandidate({ pendingApprovals, access: null })?.id).toBe('new');
  });

  it('passes over what a yes from here cannot settle: an app an agent asked for, another person’s run', () => {
    const setup = approval('setup', '2026-11-03T10:00:00Z', { kind: 'setup' as Approval['kind'], target: 'request_connector:connect:slack' });
    const theirs = approval('theirs', '2026-11-02T10:00:00Z', { startedBy: 'Sam' });
    const mine = approval('mine', '2026-11-01T10:00:00Z', { startedBy: 'Brandon' });
    const access = { shared: true, you: { name: 'Brandon', role: 'member' } } as never;
    const next = approveNextCandidate({ pendingApprovals: [setup, theirs, mine], access });
    expect(next?.id).toBe('mine');
  });

  it('is nothing when nothing is waiting', () => {
    expect(approveNextCandidate({ pendingApprovals: [], access: null })).toBeNull();
  });

  it('runs only on the request it named: gone means nothing is approved', () => {
    const a = approval('a', '2026-11-01T10:00:00Z');
    expect(stillWaiting({ pendingApprovals: [a] }, 'a')?.id).toBe('a');
    expect(stillWaiting({ pendingApprovals: [approval('b', '2026-11-01T11:00:00Z')] }, 'a')).toBeNull();
    expect(stillWaiting({ pendingApprovals: [{ ...a, state: 'granted' } as Approval] }, 'a')).toBeNull();
  });

  it('says who asks, how many more, and when it can’t be undone', () => {
    expect(approveNextHint(approval('a', 'x'), 'Ledger', 1)).toBe('Ledger asks');
    expect(approveNextHint(approval('a', 'x'), 'Ledger', 4)).toBe('Ledger asks · 3 more waiting');
    expect(approveNextHint(approval('a', 'x', { kind: 'payment' }), 'Ledger', 1)).toBe('Ledger asks · This can’t be undone.');
  });
});
