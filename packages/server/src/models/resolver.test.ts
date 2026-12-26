import { describe, expect, it } from 'vitest';
import type { PlanId } from '@harness/core';
import { nothingRuns, programFirst, waysFor, type PaySnapshot, type PlanState } from './resolver.js';

const NOW = 1_000_000;
const plan = (over: Partial<PlanState> = {}): PlanState => ({ program: null, key: null, restUntil: 0, keyRestUntil: 0, offers: null, keyOffers: null, open: false, ...over });
const none = { on: false, restUntil: 0, offers: null };
const snap = (over: Partial<PaySnapshot> = {}): PaySnapshot => ({
  now: NOW,
  order: ['plans', 'credits', 'local', 'gateway'],
  hereOnly: false,
  plans: {},
  copilot: none,
  credits: none,
  gateway: none,
  local: [],
  defaults: { anthropic: 'claude-sonnet-5-6', openai: 'gpt-6.2-sol' },
  labels: { plan: (p: PlanId) => `plan ${p}`, key: (p: PlanId) => `key ${p}` },
  ...over,
});
const claude = plan({ program: 'acp:claude-code', offers: ['claude-opus-5-5'], open: true });
const everything = snap({
  plans: { claude: { ...claude, key: 'anthropic', keyOffers: ['claude-opus-5-6'] } },
  copilot: { on: true, restUntil: 0, offers: ['claude-opus-5.6', 'gpt-6.2-sol'] },
  credits: { on: true, restUntil: 0, offers: ['anthropic/claude-opus-5.6'] },
  gateway: { on: true, restUntil: 0, offers: ['claude-opus-5-6', 'auto'] },
  local: [{ name: 'Nemotron', engine: 'local' }],
});
const go = (stored: string, s: PaySnapshot) => waysFor(stored, s).map((w) => w.engineModel);
const OPUS = 'pick:anthropic/claude-opus-5-6';

describe('which way a run goes', () => {
  it('the maker’s own plan, then Copilot, then a saved key; then the person’s order', () => {
    expect(go(OPUS, everything)).toEqual(['acp:claude-code', 'via:copilot:claude-opus-5.6', 'via:anthropic:claude-opus-5-6', 'via:openrouter:anthropic/claude-opus-5.6', 'via:local:Nemotron', 'via:gateway:claude-opus-5-6']);
    expect(go(OPUS, { ...everything, order: ['gateway', 'local', 'plans', 'credits'] }).slice(0, 3)).toEqual(['via:gateway:claude-opus-5-6', 'via:local:Nemotron', 'acp:claude-code']);
    expect(waysFor(OPUS, everything)[0]).toMatchObject({ agentModel: 'claude-opus-5-6', paid: { way: 'plans', plan: 'claude', label: 'plan claude' } });
    expect(waysFor(OPUS, everything)[2]!.paid.way).toBe('key');
  });

  it('a plan that has run out is skipped until its time, and only then', () => {
    const out = { ...everything, plans: { claude: { ...everything.plans.claude!, restUntil: NOW + 1 } } };
    expect(go(OPUS, out)[0]).toBe('via:copilot:claude-opus-5.6');
    /* Its key beside it is another bill, and still good. */
    expect(go(OPUS, out)).toContain('via:anthropic:claude-opus-5-6');
    expect(go(OPUS, { ...out, now: NOW + 1 })[0]).toBe('acp:claude-code');
  });

  it('with no plan for it, the exact model somewhere else comes before a different one on this computer', () => {
    const s = snap({ gateway: { on: true, restUntil: 0, offers: ['claude-opus-5-6'] }, local: [{ name: 'Nemotron', engine: 'local' }] });
    expect(go(OPUS, s)).toEqual(['via:gateway:claude-opus-5-6', 'via:local:Nemotron']);
  });

  it('a pick on this computer never leaves it', () => {
    expect(go('local:Nemotron', { ...everything, local: [] })).toEqual([]);
    expect(go('local:Gone', everything)).toEqual(['via:local:Nemotron']);
    expect(nothingRuns('Nemotron', { ...everything, local: [] }, 'local:Nemotron')).toContain('isn’t running on this computer');
  });

  it('“only on this computer” holds on every route', () => {
    for (const stored of [OPUS, 'auto', 'or:anthropic/claude-opus-5.6', 'claude-sonnet-5', 'pick:openai/gpt-6.2-sol']) {
      expect(go(stored, { ...everything, hereOnly: true })).toEqual(['via:local:Nemotron']);
      expect(go(stored, { ...everything, hereOnly: true, local: [] })).toEqual([]);
    }
  });

  it('OpenRouter’s models use credits first, and carry on elsewhere without them', () => {
    expect(go('or:anthropic/claude-opus-5.6', everything)[0]).toBe('via:openrouter:anthropic/claude-opus-5.6');
    expect(go('or:anthropic/claude-opus-5.6', { ...everything, credits: none })[0]).toBe('acp:claude-code');
    expect(go('or:qwen/qwen4-max', { ...everything, credits: none })).toEqual(['via:local:Nemotron']);
  });

  it('auto takes the first plan there is, by the program’s own choice, and the Gateway’s router last', () => {
    const w = waysFor('auto', everything);
    expect(w[0]).toMatchObject({ engineModel: 'acp:claude-code', agentModel: null });
    expect(w.at(-1)!.engineModel).toBe('via:gateway:auto');
  });

  it('a program that lists its models is not asked for one it doesn’t have', () => {
    const codex = snap({ plans: { openai: plan({ program: 'acp:codex', offers: ['gpt-6.2-sol'] }) } });
    expect(go('pick:openai/gpt-6.2-sol', codex)).toEqual(['acp:codex']);
    expect(go('pick:openai/gpt-6.3-astra', codex)).toEqual([]);
    expect(go('pick:openai/gpt-6.3-astra', { ...codex, plans: { openai: plan({ program: 'acp:codex' }) } })).toEqual(['acp:codex']);
  });

  it('an older id is the same pick; one of no known maker is left to the engine', () => {
    expect(go('claude-opus-5-6', everything)).toEqual(go(OPUS, everything));
    expect(go('my-finetune', everything)).toEqual([]);
  });

  it('a program picked on the agent’s own page goes first', () => {
    const s = { ...everything, order: ['gateway', 'plans', 'local', 'credits'] as PaySnapshot['order'] };
    expect(programFirst('acp:claude-code', waysFor(OPUS, s))[0]!.engineModel).toBe('acp:claude-code');
  });
});
