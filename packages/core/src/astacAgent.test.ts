import { describe, expect, it } from 'vitest';
import { astacProgram, astacRuntime } from './astacAgent.js';
import { botRuntime, cleanRuntime, engineModel, legacyModelPolicy, normalizeBotRuntime } from './agentRuntime.js';
import { DEFAULT_MODEL_POLICY } from './pricing.js';

describe('an agent’s runtime can be its Astac program', () => {
  it('reads a program’s name and nothing that only looks like one', () => {
    expect(astacProgram(astacRuntime('MonthEnd'))).toBe('MonthEnd');
    for (const v of ['astac:', 'astac:../x', 'astac:month', 'astac:A/B', 'acp:claude', null, undefined]) expect(cleanRuntime(v) === v && v !== 'acp:claude' && v != null, String(v)).toBe(false);
  });

  it('routes to it, and survives the old spelling the sync wire uses', () => {
    const bot = { runtime: 'astac:MonthEnd', modelPolicy: { ...DEFAULT_MODEL_POLICY } };
    expect(engineModel(bot)).toBe('astac:MonthEnd');
    const back = normalizeBotRuntime({ runtime: null, modelPolicy: legacyModelPolicy(bot) });
    expect(botRuntime(back)).toBe('astac:MonthEnd');
    expect(back.modelPolicy.primary).toBe(DEFAULT_MODEL_POLICY.primary);
  });
});
