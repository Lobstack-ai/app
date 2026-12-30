import { describe, expect, it } from 'vitest';
import { MAX_WORKFLOW_STEPS } from './canvas.js';
import {
  cleanCatchUp,
  cleanSteps,
  EARLIER_OUTPUT_CHARS,
  firstLineOf,
  isWorkflow,
  stepPrompt,
  WorkflowStepError,
} from './workflows.js';

/*
 * The rules a workflow's steps are held to, however they arrive (the editor,
 * a bot, a job's plan), and what a step's bot is told.
 */

const bots = new Set(['bot_a', 'bot_b']);
const opts = { botUsable: (id: string) => bots.has(id), newId: (() => { let n = 0; return () => `st_new${(n += 1)}`; })() };

const step = (extra: Record<string, unknown> = {}) => ({ instructionMd: 'Collect the new issues.', ...extra });

describe('cleanSteps', () => {
  it('keeps the ids it is given, gives a step without one a new one, and fills in the rest', () => {
    const out = cleanSteps([step({ id: 'st_keep', title: '  Collect  \n issues ' }), step({ instructionMd: '  Write the digest.\nThen stop.  ' })], opts)!;
    expect(out.map((s) => s.id)).toEqual(['st_keep', 'st_new1']);
    expect(out[0]).toEqual({
      id: 'st_keep',
      title: 'Collect issues',
      instructionMd: 'Collect the new issues.',
      botId: null,
      toolAllowlist: null,
      approval: null,
      onlyIf: null,
      forEach: null,
    });
    // A step with no title takes its instruction's first line.
    expect(out[1]!.title).toBe('Write the digest.');
    expect(out[1]!.instructionMd).toBe('Write the digest.\nThen stop.');
  });

  it('reads null, undefined and [] as no steps: a one-step routine', () => {
    expect(cleanSteps(null, opts)).toBeNull();
    expect(cleanSteps(undefined, opts)).toBeNull();
    expect(cleanSteps([], opts)).toBeNull();
    expect(isWorkflow({ steps: null })).toBe(false);
    expect(isWorkflow({ steps: [] })).toBe(false);
    expect(isWorkflow({})).toBe(false);
  });

  it('refuses, in words, what cannot be run', () => {
    const refuse = (raw: unknown) => () => cleanSteps(raw, opts);
    expect(refuse('a step')).toThrow(/must be a list/);
    expect(refuse([step({ id: 'x' }), step({ id: 'x' })])).toThrow(/share the id "x"/);
    expect(refuse([step({ id: 'has space' })])).toThrow(/id that cannot be used/);
    expect(refuse([step({ instructionMd: '   ' })])).toThrow(/Step 1 needs an instruction/);
    expect(refuse([step(), step({ botId: 'bot_gone' })])).toThrow(/Step 2 names an agent that does not exist/);
    expect(refuse([step({ approval: 'never' })])).toThrow(/not an approval setting/);
    expect(refuse([step({ toolAllowlist: 'github/list_issues' })])).toThrow(/tools must be a list/);
    expect(refuse([step({ toolAllowlist: ['list_issues'] })])).toThrow(/"list_issues" is not a tool name/);
    expect(refuse([step({ onlyIf: 'x'.repeat(501) })])).toThrow(/"only if" is too long/);
    expect(refuse([step({ forEach: 7 })])).toThrow(/"for each" must be a sentence/);
    expect(refuse([step({ instructionMd: 'x'.repeat(8_001) })])).toThrow(/too long/);
    expect(refuse(Array.from({ length: MAX_WORKFLOW_STEPS + 1 }, () => step()))).toThrow(new RegExp(`at most ${MAX_WORKFLOW_STEPS} steps`));
    expect(refuse([7])).toThrow(WorkflowStepError);
  });

  it('keeps a step’s own bot, tools, approval and conditions; an emptied tool list means none', () => {
    const [s] = cleanSteps(
      [step({ botId: 'bot_b', toolAllowlist: [' github/list_issues ', 'github/list_issues', 'harness/post_file'], approval: 'ask_always', onlyIf: ' there are  new issues ', forEach: 'each new issue' })],
      opts,
    )!;
    expect(s).toMatchObject({
      botId: 'bot_b',
      toolAllowlist: ['github/list_issues', 'harness/post_file'],
      approval: 'ask_always',
      onlyIf: 'there are new issues',
      forEach: 'each new issue',
    });
    expect(cleanSteps([step({ toolAllowlist: [], onlyIf: '  ' })], opts)![0]).toMatchObject({ toolAllowlist: null, onlyIf: null });
  });

  it('caps the title rather than refusing it', () => {
    expect(cleanSteps([step({ title: 'T'.repeat(300) })], opts)![0]!.title).toHaveLength(120);
  });
});

describe('cleanCatchUp', () => {
  it('takes the four choices and refuses anything else', () => {
    for (const p of ['ask', 'once', 'all', 'skip'] as const) expect(cleanCatchUp(p)).toBe(p);
    expect(() => cleanCatchUp('sometimes')).toThrow(/ask, once, all or skip/);
  });
});

describe('stepPrompt', () => {
  const base = { workflowName: 'Issue digest', total: 3, step: { title: 'Summarise', instructionMd: 'Summarise them.', onlyIf: null, forEach: null } };

  it('names the workflow and the step, then gives the instruction', () => {
    const p = stepPrompt({ ...base, index: 1, earlier: [] });
    expect(p.split('\n')[0]).toBe('Workflow "Issue digest", step 2 of 3: Summarise');
    expect(p).toContain('Summarise them.');
    expect(p).not.toContain('What the steps before');
  });

  it('carries what the earlier steps produced, each trimmed', () => {
    const p = stepPrompt({
      ...base,
      index: 2,
      earlier: [
        { title: 'Collect', status: 'done', output: 'A'.repeat(EARLIER_OUTPUT_CHARS * 3) },
        { title: 'Check', status: 'skipped', output: 'No new issues today.' },
      ],
    });
    expect(p).toContain('1. Collect');
    expect(p).toContain('… [cut]');
    expect(p).toContain('2. Check\n(skipped: No new issues today.)');
  });

  it('keeps the newest whole when the total runs out, and says what it left out', () => {
    const earlier = Array.from({ length: 6 }, (_, i) => ({ title: `S${i + 1}`, status: 'done' as const, output: String(i + 1).repeat(EARLIER_OUTPUT_CHARS) }));
    const p = stepPrompt({ ...base, total: 7, index: 6, earlier });
    expect(p).toContain('6'.repeat(EARLIER_OUTPUT_CHARS));
    expect(p).toContain('1. S1: (left out for length)');
    expect(p).not.toContain('1'.repeat(EARLIER_OUTPUT_CHARS));
  });

  it('says how to honour "only if" and "for each"', () => {
    const p = stepPrompt({ ...base, index: 0, earlier: [], step: { ...base.step, onlyIf: 'there are new issues', forEach: 'each new issue' } });
    expect(p).toContain('Only if: there are new issues');
    expect(p).toContain('call skip_step');
    expect(p).toContain('For each: each new issue');
    expect(p).toContain('names each item');
  });

  /*
   * The frame must not say any word the mock engine acts on (runtime/src/mock.ts),
   * or every step in every test would do something its instruction did not ask
   * for -- and a real model reading "write" or "send" in the frame is nudged the
   * same way. These are the mock's own patterns.
   */
  it('says none of the words the mock engine acts on, in any of its parts', () => {
    const p = stepPrompt({
      ...base,
      index: 2,
      step: { title: 'T', instructionMd: 'I', onlyIf: 'C', forEach: 'E' },
      earlier: [{ title: 'A', status: 'done', output: 'x' }, { title: 'B', status: 'skipped', output: '' }],
    }).toLowerCase();
    for (const re of [/\b(fail|error)\b/, /\bwrite\b/, /\bdelete\b/, /\brefund\b/, /\bsend\b/, /\bapprove\b/, /\bsearch\b/, /\blist\b/, /\bread\b/, /use:/]) {
      expect(p, String(re)).not.toMatch(re);
    }
  });
});

describe('firstLineOf', () => {
  it('is the first line with words, without markdown marks, capped', () => {
    expect(firstLineOf('\n\n## **Done.** Three issues\nmore')).toBe('Done. Three issues');
    expect(firstLineOf(null)).toBe('');
    expect(firstLineOf('x'.repeat(300), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});
