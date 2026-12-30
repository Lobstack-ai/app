import { describe, expect, it } from 'vitest';
import { BATCH_KEEPABLE, canUndo, confidenceWords, isStale } from './improvements.js';

const DAY = 86_400_000;

describe('improvements', () => {
  it('can be undone for seven days after it was kept, and only when something was applied', () => {
    const kept = { status: 'kept' as const, decidedAt: 0, appliedRef: 'mem_1' };
    expect(canUndo(kept, 7 * DAY)).toBe(true);
    expect(canUndo(kept, 7 * DAY + 1)).toBe(false);
    expect(canUndo({ ...kept, status: 'edited' }, DAY)).toBe(true);
    expect(canUndo({ ...kept, appliedRef: null }, DAY)).toBe(false);
    expect(canUndo({ ...kept, status: 'rejected' }, DAY)).toBe(false);
  });

  it('expires a proposal after fourteen days without a decision', () => {
    expect(isStale({ status: 'proposed', createdAt: 0 }, 14 * DAY)).toBe(false);
    expect(isStale({ status: 'proposed', createdAt: 0 }, 14 * DAY + 1)).toBe(true);
    expect(isStale({ status: 'kept', createdAt: 0 }, 30 * DAY)).toBe(false);
  });

  it('says confidence in words, from the evidence', () => {
    expect(confidenceWords({ evidence: [{ type: 'feedback', id: 'a' }] })).toBe('Seen once');
    expect(confidenceWords({ evidence: [{ type: 'feedback', id: 'a' }, { type: 'run', id: 'r' }, { type: 'message', id: 'm' }] })).toBe('Seen twice');
    expect(confidenceWords({ evidence: [1, 2, 3].map((n) => ({ type: 'feedback' as const, id: String(n) })) })).toBe('Seen 3 times');
  });

  it('never batch-keeps a skill edit', () => {
    expect(BATCH_KEEPABLE.has('skill_edit')).toBe(false);
    expect([...BATCH_KEEPABLE].sort()).toEqual(['lesson', 'memory_add']);
  });
});
