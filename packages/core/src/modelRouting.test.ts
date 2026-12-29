import { describe, expect, it } from 'vitest';
import type { ModelDescriptor } from './runtime.js';
import {
  allowsNothing,
  applyPreset,
  callRouteFor,
  cleanConstraints,
  cleanRouteInfo,
  companyOf,
  describeRoute,
  effectiveConstraints,
  isAllowed,
  isFallbackWorthy,
  nextFallback,
  planCall,
  prettyModelName,
  presetOf,
  presetSupport,
  receiptUrl,
  servedOutsideLimits,
  type CallRoute,
} from './modelRouting.js';

const m = (id: string, tier: ModelDescriptor['tier'], i: number, o: number, name = id): ModelDescriptor => ({
  id,
  name,
  tier,
  inputUsdPerMTok: i,
  outputUsdPerMTok: o,
  cachedInputUsdPerMTok: i / 10,
});

const NEX: ModelDescriptor = { ...m('auto', 'balanced', 0, 0, 'Astacor'), router: true };
const CAT: ModelDescriptor[] = [
  NEX,
  m('claude-opus-5-5', 'heavy', 4, 20, 'Claude Opus 5.5'),
  m('claude-sonnet-5', 'balanced', 2, 10, 'Claude Sonnet 5'),
  m('claude-haiku-4-5', 'light', 1, 5, 'Claude Haiku 4.5'),
  m('gpt-6-astra', 'heavy', 10, 50, 'GPT-6 Astra'),
  m('gpt-6-luna', 'light', 0.1, 0.5, 'GPT-6 Luna'),
  m('gemini-3.8-flash', 'balanced', 0.75, 3.75, 'Gemini 3.8 Flash'),
];
const POLICY = { primary: 'claude-sonnet-5', light: 'claude-haiku-4-5' };

describe('companies', () => {
  it('places the four US companies and nothing else', () => {
    expect(companyOf('claude-haiku-4-5')).toBe('anthropic');
    expect(companyOf('gpt-6-sol')).toBe('openai');
    expect(companyOf('o4-mini')).toBe('openai');
    expect(companyOf('gemini-3.1-pro')).toBe('google');
    expect(companyOf('grok-4.7')).toBe('xai');
    expect(companyOf('deepseek-v4')).toBeNull();
    expect(companyOf('qwen3-max')).toBeNull();
  });

  it('keeps the companies it knows, and any maker’s model the person listed', () => {
    const c = cleanConstraints({ companies: ['anthropic', 'deepseek', 'moonshot'], models: ['qwen3', 'gpt-6-sol'] });
    expect(c).toEqual({ companies: ['anthropic'], models: ['qwen3', 'gpt-6-sol'] });
    expect(cleanConstraints({ companies: ['deepseek'] })).toBeNull();
    expect(cleanConstraints({ maxCallUsd: -1, overLimit: 'explode' })).toBeNull();
    expect(cleanConstraints({ maxCallUsd: '0.05', overLimit: 'refuse' })).toEqual({ maxCallUsd: 0.05, overLimit: 'refuse' });
  });
});

describe('presets', () => {
  it('reads an agent with no preset as what its policy amounts to', () => {
    expect(presetOf({ primary: 'auto', light: 'auto' })).toBe('cheapest');
    expect(presetOf(POLICY)).toBe('specific');
    expect(presetOf(POLICY, { preset: 'best' })).toBe('best');
  });

  it('offers Cheapest only where there is a router, and says why elsewhere', () => {
    expect(presetSupport('lobstack', CAT).cheapest.ok).toBe(true);
    const byok = presetSupport('byok', CAT.slice(1));
    expect(byok.cheapest.ok).toBe(false);
    expect(byok.cheapest.why).toMatch(/one company directly/);
    expect(byok.best.ok).toBe(true);
    const copilot = presetSupport('copilot', CAT.slice(1));
    expect(copilot.cheapest.ok).toBe(false);
    expect(copilot.cheapest.why).toMatch(/Copilot/);
    expect(presetSupport('lobstack', CAT.slice(1)).cheapest.ok).toBe(false);
    expect(presetSupport('lobstack', []).specific.ok).toBe(false);
  });

  it('warns that Best on the Gateway is a ceiling, not a pin', () => {
    expect(presetSupport('lobstack', CAT).best.note).toMatch(/most it may use/);
    expect(presetSupport('byok', CAT).best.note).toBeUndefined();
  });

  it('maps Cheapest onto the router for Main and Fast', () => {
    expect(applyPreset('cheapest', POLICY, 'lobstack', CAT)).toEqual({ primary: 'auto', light: 'auto' });
  });

  it('leaves the policy alone where a preset cannot be honoured', () => {
    expect(applyPreset('cheapest', POLICY, 'byok', CAT)).toBe(POLICY);
    expect(applyPreset('cheapest', POLICY, 'copilot', CAT)).toBe(POLICY);
  });

  it('maps Best onto the top model, with a fast model from the same company', () => {
    expect(applyPreset('best', POLICY, 'lobstack', CAT)).toEqual({
      primary: 'gpt-6-astra',
      light: 'gpt-6-luna',
      heavy: 'gpt-6-astra',
    });
    // Inside the limits: Anthropic only.
    expect(applyPreset('best', POLICY, 'lobstack', CAT, { companies: ['anthropic'] })).toEqual({
      primary: 'claude-opus-5-5',
      light: 'claude-haiku-4-5',
      heavy: 'claude-opus-5-5',
    });
  });

  it('maps A specific model onto Main, keeping Fast and Thorough when still allowed', () => {
    expect(applyPreset('specific', { ...POLICY, heavy: 'gpt-6-astra' }, 'lobstack', CAT, null, 'claude-opus-5-5')).toEqual({
      primary: 'claude-opus-5-5',
      light: 'claude-haiku-4-5',
      heavy: 'gpt-6-astra',
    });
    // Coming from the router, Fast is not kept as the router, and Main is the best allowed model.
    expect(applyPreset('specific', { primary: 'auto', light: 'auto' }, 'lobstack', CAT, { companies: ['google'] })).toEqual({
      primary: 'gemini-3.8-flash',
      light: 'gemini-3.8-flash',
    });
    // Thorough from a company no longer allowed is dropped, not kept.
    expect(
      applyPreset('specific', { ...POLICY, heavy: 'gpt-6-astra' }, 'byok', CAT, { companies: ['anthropic'] }, 'claude-sonnet-5'),
    ).toEqual({ primary: 'claude-sonnet-5', light: 'claude-haiku-4-5' });
  });
});

describe('constraints: the workspace sets defaults, an agent can only tighten', () => {
  it('intersects lists, keeps the lower limit, and lets refuse win', () => {
    const c = effectiveConstraints(
      { companies: ['anthropic', 'openai'], maxCallUsd: 0.1, overLimit: 'downgrade', fallback: ['gpt-6-luna'] },
      { companies: ['anthropic', 'google'], maxCallUsd: 0.5, overLimit: 'refuse' },
    );
    expect(c).toEqual({ companies: ['anthropic'], maxCallUsd: 0.1, overLimit: 'refuse' });
  });

  it('cannot widen: an agent with no limits of its own keeps the workspace’s', () => {
    expect(effectiveConstraints({ models: ['claude-sonnet-5'] }, null)).toEqual({ models: ['claude-sonnet-5'] });
    expect(effectiveConstraints({ maxCallUsd: 0.05 }, { maxCallUsd: 5 })).toEqual({ maxCallUsd: 0.05 });
  });

  it('keeps an empty intersection as "nothing allowed", never as "no limit"', () => {
    const c = effectiveConstraints({ companies: ['openai'] }, { companies: ['anthropic'] });
    expect(c).toEqual({ companies: [] });
    expect(allowsNothing(c)).toBe(true);
    expect(isAllowed('gpt-6-sol', c)).toBe(true); // an empty list is checked by allowsNothing, before a run
  });

  it('takes the agent’s fallback order over the workspace’s, minus what the limits forbid', () => {
    expect(
      effectiveConstraints({ fallback: ['gpt-6-luna'] }, { companies: ['anthropic'], fallback: ['gpt-6-luna', 'claude-haiku-4-5'] }),
    ).toEqual({ companies: ['anthropic'], fallback: ['claude-haiku-4-5'] });
    expect(effectiveConstraints({ fallback: ['claude-haiku-4-5'] }, {})).toEqual({ fallback: ['claude-haiku-4-5'] });
  });

  it('lets the router through a company list but not a model list that leaves it out', () => {
    expect(isAllowed('auto', { companies: ['anthropic'] })).toBe(true);
    expect(isAllowed('auto', { models: ['claude-sonnet-5'] })).toBe(false);
    expect(isAllowed('auto', { models: ['auto'] })).toBe(true);
  });
});

describe('planCall: the price limit', () => {
  const route = (over: Partial<CallRoute> = {}): CallRoute => ({ ...callRouteFor({ maxCallUsd: 0.05 }, CAT, 'byok')!, ...over });

  it('does nothing without limits', () => {
    expect(planCall('gpt-6-astra', 100_000, 8192, null)).toEqual({ kind: 'go', model: 'gpt-6-astra', maxTokens: 8192, estimateUsd: null });
  });

  it('shortens the reply so the limit holds', () => {
    // Sonnet: 2,000 tokens in = $0.004; $0.046 of room at $10/M = 4,600 tokens.
    const p = planCall('claude-sonnet-5', 2_000, 8192, route());
    expect(p).toMatchObject({ kind: 'go', model: 'claude-sonnet-5', maxTokens: 4600 });
    if (p.kind === 'go') expect(p.estimateUsd).toBeCloseTo(0.05, 5);
  });

  it('keeps the full reply when it already fits', () => {
    expect(planCall('gpt-6-luna', 2_000, 8192, route())).toMatchObject({ kind: 'go', maxTokens: 8192 });
  });

  it('downgrades to the priciest cheaper model that fits', () => {
    // Astra: 2,000 in = $0.02, leaves 600 output tokens: under the shortest worthwhile reply.
    const p = planCall('gpt-6-astra', 2_000, 8192, route());
    expect(p).toMatchObject({ kind: 'go', model: 'claude-opus-5-5', downgradedFrom: 'gpt-6-astra' });
  });

  it('downgrades only inside the allowed list', () => {
    const p = planCall('gpt-6-astra', 2_000, 8192, route({ companies: ['openai'] }));
    expect(p).toMatchObject({ kind: 'go', model: 'gpt-6-luna', downgradedFrom: 'gpt-6-astra' });
  });

  it('refuses on "refuse", and says what it would have cost', () => {
    const p = planCall('gpt-6-astra', 2_000, 8192, route({ overLimit: 'refuse' }));
    expect(p.kind).toBe('refuse');
    if (p.kind === 'refuse') expect(p.reason).toMatch(/could cost about \$0\.07 on GPT-6 Astra, over this agent's \$0\.05 limit per call\. It was not sent\./);
  });

  it('refuses when nothing cheaper fits either', () => {
    const p = planCall('gpt-6-luna', 2_000_000, 8192, route());
    expect(p.kind).toBe('refuse');
    if (p.kind === 'refuse') expect(p.reason).toMatch(/No cheaper allowed model fits/);
  });

  it('prices the router at the most it could cost, and names a ceiling when that is over', () => {
    const r = { ...route(), exact: false };
    // At Astra's rate the router could cost too much; a named model caps the Gateway's tier.
    expect(planCall('auto', 2_000, 8192, r)).toMatchObject({ kind: 'go', model: 'claude-opus-5-5', downgradedFrom: 'auto' });
    expect(planCall('auto', 2_000, 8192, { ...r, companies: ['anthropic'] })).toMatchObject({ kind: 'go', model: 'auto', maxTokens: 2100 });
  });

  it('sends an unpriced model and lets the receipt say', () => {
    expect(planCall('claude-mystery', 2_000, 8192, route())).toMatchObject({ kind: 'go', model: 'claude-mystery', maxTokens: 8192 });
  });

  it('refuses a model off the allowed list where the engine serves exactly what it is asked', () => {
    const p = planCall('gpt-6-astra', 10, 8192, callRouteFor({ companies: ['anthropic'] }, CAT, 'copilot'));
    expect(p.kind).toBe('refuse');
    // On the Gateway it cannot be refused up front (a name is a ceiling); it is checked after.
    expect(planCall('gpt-6-astra', 10, 8192, callRouteFor({ companies: ['anthropic'] }, CAT, 'lobstack')).kind).toBe('go');
    expect(servedOutsideLimits(callRouteFor({ companies: ['anthropic'] }, CAT, 'lobstack'), 'gpt-6-luna')).toBe(true);
    expect(servedOutsideLimits(callRouteFor({ companies: ['anthropic'] }, CAT, 'lobstack'), 'claude-haiku-4-5')).toBe(false);
  });
});

describe('fallback order', () => {
  it('walks the order, skipping what was tried and what is not allowed', () => {
    const r = callRouteFor({ fallback: ['gpt-6-luna', 'claude-haiku-4-5', 'gemini-3.8-flash'], companies: ['anthropic', 'google'] }, CAT, 'byok');
    expect(nextFallback(r, ['claude-sonnet-5'])).toBe('claude-haiku-4-5');
    expect(nextFallback(r, ['claude-sonnet-5', 'claude-haiku-4-5'])).toBe('gemini-3.8-flash');
    expect(nextFallback(r, ['claude-sonnet-5', 'claude-haiku-4-5', 'gemini-3.8-flash'])).toBeUndefined();
    expect(nextFallback(null, [])).toBeUndefined();
  });

  it('falls back on outages and unknown models, never on account problems', () => {
    expect(isFallbackWorthy(503)).toBe(true);
    expect(isFallbackWorthy(429)).toBe(true);
    expect(isFallbackWorthy(404)).toBe(true);
    expect(isFallbackWorthy(400, 'Unknown model "x"')).toBe(true);
    expect(isFallbackWorthy(400, 'bad tool schema')).toBe(false);
    expect(isFallbackWorthy(401)).toBe(false);
    expect(isFallbackWorthy(402)).toBe(false);
    expect(isFallbackWorthy(403)).toBe(false);
  });
});

describe('why this model', () => {
  const nameOf = (id: string): string | undefined => CAT.find((x) => x.id === id)?.name;

  it('says the example from the brief', () => {
    const w = describeRoute({ engine: 'lobstack', model: 'claude-haiku-4-5', requested: 'auto', routed: true, tier: 'small', complexity: 30, tools: 0 }, nameOf);
    expect(`${w.headline} — ${w.reason}`).toBe('Routed to Claude Haiku 4.5 — simple request, cheapest model that fits');
  });

  it('names the tool floor when tools decided the tier', () => {
    const w = describeRoute({ engine: 'lobstack', model: 'claude-sonnet-5', requested: 'auto', routed: true, tier: 'standard', complexity: 8, tools: 12 }, nameOf);
    expect(w.reason).toBe('it has 12 tools to use, which needs a mid-size model');
  });

  it('names the ceiling when the score was above the tier it got', () => {
    const w = describeRoute({ engine: 'lobstack', model: 'claude-sonnet-5', requested: 'auto', routed: true, tier: 'standard', complexity: 95 }, nameOf);
    expect(w.reason).toBe('everyday request, the most your plan or this agent allows');
  });

  it('says a named model was a ceiling when a smaller one answered', () => {
    const w = describeRoute({ engine: 'lobstack', model: 'gpt-6-luna', requested: 'claude-opus-5-5', routed: true, tier: 'nano', complexity: 5 }, nameOf);
    expect(w.headline).toBe('Routed to GPT-6 Luna');
    expect(w.reason).toBe('very simple request, cheapest model that fits; Claude Opus 5.5 is the most this agent may use');
  });

  it('says when the model asked for is the one that answered', () => {
    const w = describeRoute({ engine: 'lobstack', model: 'claude-opus-5-5', requested: 'claude-opus-5-5', routed: false, tier: 'flagship', complexity: 99 }, nameOf);
    expect(w).toEqual({ headline: 'Answered by Claude Opus 5.5', reason: 'the model this agent is set to use', note: null });
  });

  it('explains the Gateway’s failover, the agent’s fallback and the price limit', () => {
    expect(describeRoute({ engine: 'lobstack', model: 'gpt-6-sol', requested: 'auto', routed: true, tier: 'premium', gatewayFallback: 'claude-sonnet-5: out of credit' }, nameOf).reason).toBe(
      'Claude Sonnet 5 was unavailable (out of credit), so the Gateway used another company’s model at the same tier',
    );
    expect(describeRoute({ engine: 'lobstack', model: 'claude-haiku-4-5', routed: true, fellBackFrom: 'gpt-6-astra' }, nameOf).reason).toBe(
      'GPT-6 Astra failed, so the next model in the fallback order answered',
    );
    expect(describeRoute({ engine: 'lobstack', model: 'claude-opus-5-5', routed: true, downgradedFrom: 'gpt-6-astra', limitUsd: 0.05 }, nameOf).reason).toBe(
      'GPT-6 Astra could have cost more than the $0.05 limit per call',
    );
  });

  it('says only the model on Copilot and your own key', () => {
    expect(describeRoute({ engine: 'copilot', model: 'claude-sonnet-4.5' })).toEqual({ headline: 'Answered by Claude Sonnet 4.5', reason: null, note: null });
    expect(describeRoute({ engine: 'byok', model: 'gpt-6-luna' }, nameOf).headline).toBe('Answered by GPT-6 Luna');
  });

  it('flags a model the Gateway served off the allowed list, without alarm', () => {
    const w = describeRoute({ engine: 'lobstack', model: 'gpt-6-luna', requested: 'auto', routed: true, tier: 'nano', outsideAllowed: true }, nameOf);
    expect(w.note).toMatch(/not on the agent’s allowed list/);
  });

  it('never calls the router a model', () => {
    expect(prettyModelName('auto')).toBe('Astacor');
    const w = describeRoute({ engine: 'lobstack', model: 'claude-haiku-4-5', requested: 'auto', routed: true, tier: 'small' }, nameOf);
    expect(`${w.headline} ${w.reason}`).not.toMatch(/Auto .*model|model Auto/i);
  });

  it('writes model ids the way people do', () => {
    expect(prettyModelName('claude-haiku-4-5')).toBe('Claude Haiku 4.5');
    expect(prettyModelName('gpt-6-sol')).toBe('GPT-6 Sol');
    expect(prettyModelName('glm-5.2')).toBe('GLM 5.2');
    expect(prettyModelName('gpt-6.1-sol')).toBe('GPT-6.1 Sol');
    expect(prettyModelName('gemini-3.1-pro')).toBe('Gemini 3.1 Pro');
    expect(prettyModelName('grok-4.7')).toBe('Grok 4.7');
  });

  it('reads a stored route defensively, and links its receipt', () => {
    expect(cleanRouteInfo({ engine: 'lobstack', model: 'x', complexity: 'high', routed: 'yes', requestId: 'req_1' })).toEqual({ engine: 'lobstack', model: 'x', requestId: 'req_1' });
    expect(cleanRouteInfo({ model: 'x' })).toBeNull();
    expect(receiptUrl('req 1')).toBe('https://www.lobstack.ai/dashboard/logs?request=req%201');
  });
});

describe('outside agents in the catalogue', () => {
  const CLAUDE_CODE: ModelDescriptor = { ...m('acp:claude-code', 'heavy', 0, 0, 'Claude Code (your login)'), outsideAgent: true };
  const LIGHT_AGENT: ModelDescriptor = { ...m('acp:fast-agent', 'light', 0, 0, 'Fast agent'), outsideAgent: true };
  const WITH = [CLAUDE_CODE, LIGHT_AGENT, ...CAT];

  it('are never picked for anybody: "best" and "fast" skip them although they cost Lobstack nothing', () => {
    expect(applyPreset('best', POLICY, 'lobstack', WITH)).toEqual(applyPreset('best', POLICY, 'lobstack', CAT));
    // ...and a router agent moved onto "a specific model" gets a real model, not an outside agent.
    expect(applyPreset('specific', { primary: 'auto', light: 'auto' }, 'lobstack', WITH).primary).toBe('gpt-6-astra');
  });

  it('can still be picked by a person, as Main, and stay there', () => {
    const p = applyPreset('specific', POLICY, 'lobstack', WITH, null, 'acp:claude-code');
    expect(p.primary).toBe('acp:claude-code');
  });

  it('are kept out of the price table, so a price limit never reads them as free', () => {
    const route = callRouteFor({ maxCallUsd: 0.5 }, WITH, 'lobstack')!;
    expect(route.prices['acp:claude-code']).toBeUndefined();
  });
});

