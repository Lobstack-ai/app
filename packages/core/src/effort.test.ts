import { describe, expect, it } from 'vitest';
import { anthropicSupportsThinking, effortCostHint, modelForEffort } from './effort.js';
import type { ModelDescriptor } from './runtime.js';

const policy = { primary: 'mid', light: 'cheap', heavy: 'big' };
const model = (id: string, input: number, output: number): ModelDescriptor => ({
  id, name: id, tier: 'balanced', inputUsdPerMTok: input, outputUsdPerMTok: output, cachedInputUsdPerMTok: input / 10,
});
const catalogue = [model('cheap', 0.5, 1.5), model('mid', 3, 15), model('big', 15, 75)];

describe('the thinking dial', () => {
  it('picks the light, primary or heavy model, and falls back to the primary', () => {
    expect(modelForEffort(policy, 'quick')).toBe('cheap');
    expect(modelForEffort(policy, 'deliberate')).toBe('mid');
    expect(modelForEffort(policy, 'deep')).toBe('big');
    expect(modelForEffort({ primary: 'mid', light: '' }, 'deep')).toBe('mid');
    expect(modelForEffort({ primary: 'mid', light: '  ' }, 'quick')).toBe('mid');
  });

  it('knows which Anthropic models take extended thinking', () => {
    for (const ok of ['claude-3-7-sonnet-20250219', 'claude-sonnet-4-5', 'claude-opus-4-1', 'claude-sonnet-5', 'claude-haiku-4-5']) {
      expect(anthropicSupportsThinking(ok), ok).toBe(true);
    }
    for (const no of ['claude-3-5-sonnet-20241022', 'claude-3-haiku-20240307', 'claude-3-opus-20240229', 'gpt-5.4']) {
      expect(anthropicSupportsThinking(no), no).toBe(false);
    }
  });

  it('says what a setting costs against Deliberate, from the catalogue’s prices', () => {
    expect(effortCostHint(policy, 'deep', catalogue)).toBe('Deep costs about 5× Deliberate.');
    expect(effortCostHint(policy, 'quick', catalogue)).toBe('Quick costs about a fifth or less than Deliberate.');
    expect(effortCostHint(policy, 'deliberate', catalogue)).toBeNull();
    expect(effortCostHint({ primary: 'mid', light: 'mid' }, 'deep', catalogue)).toMatch(/same model/);
    expect(effortCostHint({ primary: 'unknown', light: 'cheap' }, 'quick', catalogue)).toBeNull();
  });
});
