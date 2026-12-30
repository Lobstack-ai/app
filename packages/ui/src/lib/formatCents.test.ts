import { describe, expect, it } from 'vitest';
import { formatCents, modelName } from './format.js';

describe('money as a person reads it (UX sweep A-40; receipts, 2026-12-15)', () => {
  it('reads like a bill: dollars and cents, with thousands', () => {
    expect(formatCents(19.234)).toBe('$19.23');
    expect(formatCents(1234.5)).toBe('$1,234.50');
    expect(formatCents(0)).toBe('$0.00');
  });

  it('never rounds a real cost down to "$0.00", which would read as free', () => {
    expect(formatCents(0.004)).toBe('under $0.01');
    expect(formatCents(0.0001)).toBe('under $0.01');
    expect(formatCents(0.006)).toBe('$0.01');
    expect(formatCents(0.021)).toBe('$0.02');
  });

  it('says it does not know rather than inventing zero', () => {
    expect(formatCents(null)).toBe('—');
    expect(formatCents(undefined)).toBe('—');
  });
});

describe('a model by name', () => {
  const models = [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }];
  it('uses the display name the account knows', () => {
    expect(modelName(models, 'claude-sonnet-4-5')).toBe('Claude Sonnet 4.5');
  });
  it('falls back to the id for a model it does not', () => {
    expect(modelName(models, 'gpt-x')).toBe('gpt-x');
  });
});
