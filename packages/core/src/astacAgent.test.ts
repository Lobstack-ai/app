import { describe, expect, it } from 'vitest';
import { astacProgram, astacRuntime, cameFromLine } from './astacAgent.js';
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

describe('the line that says where a request came from', () => {
  const mail = 'an email from ana@oak.example';
  it('names what decides something, once for each source', () => {
    expect(
      cameFromLine([
        { what: 'Who gets it', words: mail, decides: true },
        { what: 'How much', words: mail, decides: true },
        { what: 'The note', words: 'the file note.txt', decides: false },
      ]),
    ).toBe(`Taken from ${mail}: who gets it, how much`);
    expect(
      cameFromLine([
        { what: 'Who gets it', words: mail, decides: true },
        { what: 'How much', words: 'the file rates.csv', decides: true },
      ]),
    ).toBe(`Taken from ${mail}: who gets it. Taken from the file rates.csv: how much`);
  });
  it('says what is only said when nothing else was taken, and nothing when nothing was', () => {
    expect(cameFromLine([{ what: 'What it says', words: 'a model', decides: false }])).toBe('Taken from a model: what it says');
    expect(cameFromLine([])).toBeNull();
  });
});
