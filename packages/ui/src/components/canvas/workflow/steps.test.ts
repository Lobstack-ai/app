import { describe, expect, it } from 'vitest';
import { MAX_WORKFLOW_STEPS, type WorkflowStep } from '@harness/core';
import {
  blankStep,
  canAdd,
  dropIndex,
  duplicateStep,
  insertStep,
  moveBy,
  moveStep,
  newStepId,
  removeStep,
  restoreStep,
  splitIntoSteps,
  stepProblems,
} from './steps.js';

const s = (id: string, over: Partial<WorkflowStep> = {}): WorkflowStep => ({ ...blankStep(id), instructionMd: `do ${id}`, ...over });
const ids = (steps: WorkflowStep[]): string[] => steps.map((x) => x.id);

describe('step ids', () => {
  it('are short, prefixed and unique', () => {
    const made = new Set(Array.from({ length: 200 }, () => newStepId()));
    expect(made.size).toBe(200);
    for (const id of made) expect(id).toMatch(/^stp_[0-9a-z]{10}$/);
  });

  it('survive every move, so a run’s state and a resume point stay attached', () => {
    const steps = [s('a'), s('b'), s('c')];
    const moved = moveStep(duplicateStep(steps, 'b', 'b2'), 0, 3);
    expect(ids(moved)).toEqual(['b', 'b2', 'c', 'a']);
  });
});

describe('reordering', () => {
  const steps = [s('a'), s('b'), s('c'), s('d')];

  it('moves a step to its new place and leaves the rest in order', () => {
    expect(ids(moveStep(steps, 0, 2))).toEqual(['b', 'c', 'a', 'd']);
    expect(ids(moveStep(steps, 3, 1))).toEqual(['a', 'd', 'b', 'c']);
    expect(ids(moveStep(steps, 1, 1))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('clamps a move past either end and ignores a step that is not there', () => {
    expect(ids(moveStep(steps, 1, 99))).toEqual(['a', 'c', 'd', 'b']);
    expect(ids(moveStep(steps, 2, -5))).toEqual(['c', 'a', 'b', 'd']);
    expect(ids(moveStep(steps, 9, 0))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('Move up and Move down are one place, and stop at the ends', () => {
    expect(ids(moveBy(steps, 'c', -1))).toEqual(['a', 'c', 'b', 'd']);
    expect(ids(moveBy(steps, 'c', 1))).toEqual(['a', 'b', 'd', 'c']);
    expect(ids(moveBy(steps, 'a', -1))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(moveBy(steps, 'd', 1))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never mutates the list it was given', () => {
    const before = ids(steps);
    moveStep(steps, 0, 3);
    moveBy(steps, 'b', 1);
    expect(ids(steps)).toEqual(before);
  });

  it('a dragged card lands where its middle has passed the others’ middles', () => {
    // Three other cards whose middles are at 100, 300 and 500.
    expect(dropIndex(40, [100, 300, 500])).toBe(0);
    expect(dropIndex(101, [100, 300, 500])).toBe(1);
    expect(dropIndex(299, [100, 300, 500])).toBe(1);
    expect(dropIndex(900, [100, 300, 500])).toBe(3);
    expect(dropIndex(5, [])).toBe(0);
  });
});

describe('adding, duplicating and removing', () => {
  it('adds between two steps, or at the end', () => {
    const steps = [s('a'), s('b')];
    expect(ids(insertStep(steps, 1, s('x')))).toEqual(['a', 'x', 'b']);
    expect(ids(insertStep(steps, 2, s('x')))).toEqual(['a', 'b', 'x']);
    expect(ids(insertStep(steps, 99, s('x')))).toEqual(['a', 'b', 'x']);
  });

  it('a duplicate goes straight after its original, with its own id and a copy of its tools', () => {
    const src = s('a', { title: 'Draft', toolAllowlist: ['gmail/create_draft'], approval: 'ask_always', forEach: 'each row' });
    const out = duplicateStep([src, s('b')], 'a', 'a2');
    expect(ids(out)).toEqual(['a', 'a2', 'b']);
    expect(out[1]).toMatchObject({ title: 'Draft (copy)', approval: 'ask_always', forEach: 'each row', instructionMd: 'do a' });
    expect(out[1]!.toolAllowlist).toEqual(['gmail/create_draft']);
    expect(out[1]!.toolAllowlist).not.toBe(src.toolAllowlist);
    // An untitled step stays untitled: "Step 2 (copy)" would be wrong the moment it moved.
    expect(duplicateStep([s('a')], 'a', 'a2')[1]!.title).toBe('');
  });

  it('a removed step can be put back exactly where it was', () => {
    const steps = [s('a'), s('b'), s('c')];
    const { steps: left, removed } = removeStep(steps, 'b');
    expect(ids(left)).toEqual(['a', 'c']);
    expect(removed).toEqual({ step: steps[1], index: 1 });
    expect(restoreStep(left, removed!)).toEqual(steps);
    // Undo twice is still one step.
    expect(ids(restoreStep(steps, removed!))).toEqual(['a', 'b', 'c']);
    expect(removeStep(steps, 'zz').removed).toBeNull();
  });

  it(`stops at ${MAX_WORKFLOW_STEPS} steps, whichever way a step would be added`, () => {
    const full = Array.from({ length: MAX_WORKFLOW_STEPS }, (_, i) => s(`s${i}`));
    expect(canAdd(full)).toBe(false);
    expect(canAdd(full.slice(1))).toBe(true);
    expect(insertStep(full, 3, s('x'))).toHaveLength(MAX_WORKFLOW_STEPS);
    expect(duplicateStep(full, 's0', 'x')).toHaveLength(MAX_WORKFLOW_STEPS);
    const { steps: one, removed } = removeStep(full, 's4');
    expect(restoreStep(insertStep(one, 0, s('y')), removed!)).toHaveLength(MAX_WORKFLOW_STEPS);
  });
});

describe('a one-step routine split into steps', () => {
  it('keeps its instruction as step one and opens an empty step two', () => {
    const out = splitIntoSteps('Read the inbox and file bugs.', ['one', 'two']);
    expect(out).toEqual([
      { id: 'one', title: '', instructionMd: 'Read the inbox and file bugs.', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
      { id: 'two', title: '', instructionMd: '', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
    ]);
  });
});

describe('validation', () => {
  it('a step needs an instruction; nothing else is required', () => {
    expect(stepProblems([s('a'), s('b', { instructionMd: '   ' }), s('c', { title: '' })])).toEqual({ b: 'Say what this step does.' });
    expect(stepProblems([s('a')])).toEqual({});
  });
});
