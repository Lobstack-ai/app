import { describe, expect, it } from 'vitest';
import { astacCardText, astacProgram, astacRuntime, cameFromLine, readAstacCard, sameOrTighter } from './astacAgent.js';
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

describe('an install card, read back', () => {
  const card = (more: string, program = 'agent A { }'): string => astacCardText([`Change A from version 2? Coach wrote it.${more}`, 'It can: send money.'], null, program);
  it('takes out what it checks less, and leaves every other line', () => {
    const c = readAstacCard(card('\nIt checks less than before:\n- The amount was under $500\n- It knew them\nCoach says why: "- not one"'));
    expect(c.less).toEqual(['The amount was under $500', 'It knew them']);
    expect(c.about).toEqual(['Change A from version 2? Coach wrote it.', 'Coach says why: "- not one"', 'It can: send money.']);
    expect(readAstacCard(card('')).less).toEqual([]);
  });
  it('is the same card with one more rule of the person’s over it, and not with one fewer or anything else', () => {
    const rules = (...n: string[]): string => astacCardText(['Change A?', ...(n.length ? [`Your rules over what it does: ${n.map((x) => `“${x}”`).join(', ')}.`] : []), 'More.'], null, 'agent A { }');
    expect(sameOrTighter(rules(), rules('B'))).toBe(true);
    expect(sameOrTighter(rules().replace('\n\nMore.', ''), rules('B').replace('\n\nMore.', ''))).toBe(true);
    expect(sameOrTighter(rules('A'), rules('A', 'B'))).toBe(true);
    expect(sameOrTighter(rules('A'), rules())).toBe(false);
    expect(sameOrTighter(rules('A'), rules('B'))).toBe(false);
    expect(sameOrTighter(rules(), rules('B').replace('More', 'Less'))).toBe(false);
    expect(sameOrTighter(rules(), `${rules()}\nYour rules over what it does: “B”.`)).toBe(false);
  });
});
