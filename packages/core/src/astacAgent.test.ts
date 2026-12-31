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
  it('takes out what came of trying to fool it, in each of its ways, and leaves every other line', () => {
    const of = (more: string) => {
      const c = readAstacCard(card(`\nIt has 2 tests.\n${more}\nIts tests rely on parts that changed too: x.`));
      expect(c.about).toEqual(['Change A from version 2? Coach wrote it.', 'It has 2 tests.', 'Its tests rely on parts that changed too: x.', 'It can: send money.']);
      return c.fooled;
    };
    const slow = 'It takes so long to run that not everything could be tried';
    expect(of(`It's easier to fool than version 2. Astac tried 22 changes to what it reads, and only this version did this:\n- If the same thing came twice, it would ask you to pay ana@oak.example $40.00\n- And 3 more\n${slow}.`)).toEqual({
      worse: true,
      lines: ['If the same thing came twice, it would ask you to pay ana@oak.example $40.00', 'And 3 more'],
      notes: ['Astac tried 22 made-up changes to what it reads. Version 2 did none of this', slow],
    });
    expect(of('Astac tried to fool it 22 times, and got no further than with version 2.')).toEqual({ worse: false, lines: ['22 made-up changes got no further than with version 2'], notes: [] });
    expect(of("Astac tried to fool it 22 times and it never broke off.\nSomebody you don't know could get it to ask you to: send money, send email.")).toEqual({
      worse: false,
      lines: ['Somebody you don’t know could get it to ask you to send money or send email'],
      notes: ['Astac tried 22 made-up changes to what it reads'],
    });
    expect(of('Astac tried to fool it 1 time and it never broke off.')).toEqual({ worse: false, lines: ['1 made-up change never made it break off'], notes: [] });
    expect(of('Astac tried to fool it 9 times, and found this:\n- If one of the things it reads was empty, it would stop there and leave the rest undone: No')?.lines).toHaveLength(1);
    expect(of(`Astac couldn't try to fool it. ${slow}.`)).toEqual({ worse: false, lines: [slow], notes: [] });
    expect(readAstacCard(card('')).fooled).toBeNull();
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
