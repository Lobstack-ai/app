import { describe, expect, it } from 'vitest';
import type { PlanProgress } from '@harness/core';
import { later } from './PlanSheet.js';

const at = (n: number, state: PlanProgress['state'], url: string | null = null, plan: PlanProgress['plan'] = 'openrouter'): PlanProgress => ({ plan, n, state, url, code: null, progress: null, message: null, account: null, planName: null });

describe('logging in to a plan', () => {
  it('keeps the page when the answer to Continue arrives after it (0.13.0 lost it, and waited for ever)', () => {
    const page = at(2, 'waiting', 'https://openrouter.ai/auth?x');
    expect(later(page, at(1, 'checking'))).toBe(page);
    expect(later(at(1, 'checking'), page)).toBe(page);
    expect(later(null, page)).toBe(page);
  });
  it('goes on to whatever is later', () => {
    expect(later(at(2, 'waiting', 'https://x.test'), at(3, 'checking')).state).toBe('checking');
    expect(later(at(9, 'error', null, 'claude'), at(1, 'checking')).plan).toBe('openrouter');
  });
});
