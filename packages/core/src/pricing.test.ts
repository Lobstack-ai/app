/**
 * The rules about money, pinned.
 *
 * Three of them, and each one is here because getting it wrong is not a display
 * bug but a false statement about a charge:
 *
 *   1. an unknown model has no price, not a price of zero;
 *   2. a null price is never rendered as a currency figure;
 *   3. a saving measured against a model nobody asked for is not "saved".
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  DELEGATED_MODEL,
  MODEL_CATALOG,
  describeSaving,
  estimateCostUsd,
  formatUsd,
  registerModels,
  resetModelRegistry,
  resolveModel,
  routeModel,
  UNPRICED_LABEL,
  type RouterPolicy,
} from './pricing.js';

afterEach(() => {
  resetModelRegistry();
});

describe('estimateCostUsd', () => {
  it('prices a model it knows', () => {
    // claude-sonnet-5: $2/Mtok in, $10/Mtok out, $0.20/Mtok cached.
    expect(estimateCostUsd('claude-sonnet-5', 1_000_000, 100_000, 1_000_000)).toBeCloseTo(3.2, 5);
  });

  it('returns null for a model it does not know, not zero', () => {
    // The old behaviour was `return 0`, which is indistinguishable from free and
    // was applied to every model outside the six in the shipped catalogue.
    expect(estimateCostUsd('grok-9-turbo', 500_000, 50_000)).toBeNull();
  });

  it('can be taught what an engine actually serves', () => {
    registerModels([
      {
        id: 'grok-9-turbo',
        name: 'Grok 9 Turbo',
        tier: 'balanced',
        inputUsdPerMTok: 3,
        outputUsdPerMTok: 15,
        cachedInputUsdPerMTok: 0.3,
      },
    ]);
    expect(estimateCostUsd('grok-9-turbo', 1_000_000, 0)).toBeCloseTo(3, 5);
  });

  it('will not register a model at zero, which would look like free', () => {
    registerModels([
      {
        id: 'llama-4-scout-local',
        name: 'Scout',
        tier: 'light',
        inputUsdPerMTok: 0,
        outputUsdPerMTok: 0,
        cachedInputUsdPerMTok: 0,
      },
    ]);
    expect(estimateCostUsd('llama-4-scout-local', 1_000_000, 1_000_000)).toBeNull();
  });

  it('keeps the shipped rate for a model an engine disagrees about', () => {
    registerModels([
      {
        id: 'claude-sonnet-5',
        name: 'Claude Sonnet 5',
        tier: 'balanced',
        // A hundredfold out -- far likelier a unit mix-up than news.
        inputUsdPerMTok: 200,
        outputUsdPerMTok: 1000,
        cachedInputUsdPerMTok: 20,
      },
    ]);
    expect(estimateCostUsd('claude-sonnet-5', 1_000_000, 0)).toBeCloseTo(2, 5);
  });
});

describe('formatUsd', () => {
  it('never prints a currency figure for a null', () => {
    expect(formatUsd(null)).toBe(UNPRICED_LABEL);
    expect(formatUsd(undefined)).toBe(UNPRICED_LABEL);
    expect(formatUsd(Number.NaN)).toBe(UNPRICED_LABEL);
    expect(formatUsd(null)).not.toBe('$0.00');
  });

  it('still prints a real zero as zero', () => {
    // Zero is a fact when it is a fact. The null is the one that had to change.
    expect(formatUsd(0)).toBe('$0.00');
  });

  it('scales precision to the size of the number', () => {
    expect(formatUsd(0.0011)).toBe('$0.0011');
    expect(formatUsd(0.42)).toBe('$0.420');
    expect(formatUsd(19.2312)).toBe('$19.23');
  });
});

describe('describeSaving', () => {
  it('calls a like-for-like difference a saving', () => {
    expect(
      describeSaving({ savingsUsd: 0.0044, baselineReason: 'named', baselineModel: 'claude-opus-5' }),
    ).toEqual({ label: 'saved', usd: 0.0044, note: null });
  });

  it('refuses to call a plan-ceiling comparison a saving', () => {
    const d = describeSaving({
      savingsUsd: 0.0044,
      baselineReason: 'plan_ceiling',
      baselineModel: 'claude-fable-5-1',
    });
    expect(d?.label).toBe('vs ceiling');
    // The comparison has to be nameable, or the figure has no provenance.
    expect(d?.note).toContain('claude-fable-5-1');
    expect(d?.note).toContain('nobody asked');
  });

  it('treats a missing reason as unnamed rather than assuming the flattering one', () => {
    expect(describeSaving({ savingsUsd: 1 })?.label).toBe('vs ceiling');
  });

  it('describes nothing when there is nothing to describe', () => {
    expect(describeSaving({ savingsUsd: 0, baselineReason: 'named' })).toBeNull();
    expect(describeSaving({ savingsUsd: null })).toBeNull();
    expect(describeSaving({})).toBeNull();
  });
});

describe('resolveModel', () => {
  const policy: RouterPolicy = { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna', heavy: 'gpt-5.5' };

  it('uses the local router when the engine cannot route', () => {
    for (const intent of ['triage', 'summarize', 'work', 'plan'] as const) {
      expect(resolveModel(intent, policy, { engineRoutes: false })).toBe(routeModel(intent, policy));
    }
    // And the local router is finally consulted at all: a triage turn no longer
    // silently gets the primary model.
    expect(resolveModel('triage', policy, { engineRoutes: false })).toBe('gpt-5.6-luna');
  });

  it('delegates the real work to an engine that routes', () => {
    expect(resolveModel('work', policy, { engineRoutes: true })).toBe(DELEGATED_MODEL);
  });

  it('still names the cheap end, because a named request earns a real baseline', () => {
    expect(resolveModel('triage', policy, { engineRoutes: true })).toBe('gpt-5.6-luna');
    expect(resolveModel('summarize', policy, { engineRoutes: true })).toBe('gpt-5.6-luna');
  });

  it('lets an explicit heavy choice outrank the router on a planning turn', () => {
    expect(resolveModel('plan', policy, { engineRoutes: true })).toBe('gpt-5.5');
    expect(
      resolveModel('plan', { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' }, { engineRoutes: true }),
    ).toBe(DELEGATED_MODEL);
  });
});

describe('the shipped catalogue', () => {
  it('prices every model it lists, or it would be registering a zero', () => {
    for (const m of MODEL_CATALOG) {
      expect(estimateCostUsd(m.id, 1_000_000, 1_000_000)).toBeGreaterThan(0);
    }
  });
});
