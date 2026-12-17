import { describe, expect, it } from 'vitest';
import { canonicalModelId, estimateCostUsd, findModel } from './pricing.js';

describe('pricing a model call', () => {
  it('prices the spellings vendors and resellers echo back as the same model', () => {
    for (const id of [
      'claude-sonnet-5',
      'claude-sonnet-5-20260514',
      'claude-sonnet-5@20260514',
      'claude-sonnet-5-latest',
      'anthropic/claude-sonnet-5',
      'Claude-Sonnet-5',
      'gpt-5.4-2026-03-01',
    ]) {
      expect(findModel(id), id).toBeDefined();
    }
    expect(canonicalModelId('openrouter/anthropic/claude-sonnet-5-20260514')).toBe('claude-sonnet-5');
    expect(findModel('claude-opus-7-unreleased')).toBeUndefined();
  });

  it('charges cache writes above input, and the hour-long cache above that', () => {
    // Sonnet 5: $2 input, so $2.50 a five-minute write and $4 an hour-long one.
    expect(estimateCostUsd('claude-sonnet-5', 0, 0, 0, 1_000_000)).toBeCloseTo(2.5, 6);
    expect(estimateCostUsd('claude-sonnet-5', 0, 0, 0, 1_000_000, 1_000_000)).toBeCloseTo(4, 6);
    expect(estimateCostUsd('claude-sonnet-5', 0, 0, 0, 2_000_000, 500_000)).toBeCloseTo(1.5 * 2.5 + 0.5 * 4, 6);
  });

  it("prices one reported month the way the vendor's dashboard counts it", () => {
    // The tokens a provider dashboard showed for a month the app had put at
    // $0.17: 92.7k input, 665.9k cache read, 430.6k cache write, 4.3k output.
    // At Anthropic's list rates (five-minute writes) that is $1.44: the gap to
    // $0.17 was the cache writes and the uncounted requests, and the rest of
    // the gap to the provider's $2.88 is the reseller's own rates.
    const usd = estimateCostUsd('claude-sonnet-5', 92_700, 4_300, 665_900, 430_600);
    expect(usd).toBeCloseTo(0.1854 + 0.043 + 0.13318 + 1.0765, 4);
  });
});

describe('canonicalModelId stays linear (CodeQL: polynomial regex)', () => {
  it('cuts at the first @, and 50,000 of them take no time', () => {
    expect(canonicalModelId('claude-sonnet-5@20260101')).toBe('claude-sonnet-5');
    const t = performance.now();
    expect(canonicalModelId('@'.repeat(50_000))).toBe('');
    expect(canonicalModelId(`model${'@'.repeat(50_000)}x`)).toBe('model');
    expect(performance.now() - t).toBeLessThan(50);
  });
});
