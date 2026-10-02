import { MAX_WORKFLOW_STEPS, type WorkflowStep } from '@harness/core';

/*
 * The workflow editor's model (W2), as plain functions over the step list.
 *
 * Every edit returns a new array and never mutates, so the draft is a value
 * the Save button can diff against the routine (patch.ts) and an undo can
 * put back exactly. Step ids are made once and kept through every move,
 * duplicate and edit: a workflow run's state and a resume point are keyed by
 * them (canvas.ts), so an id that changed on reorder would orphan history.
 */

/** A short id, unique within a workflow. `crypto.randomUUID` where there is one. */
export function newStepId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  const raw = uuid ? uuid.replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `stp_${raw.slice(0, 10)}`;
}

export function blankStep(id: string = newStepId()): WorkflowStep {
  return { id, title: '', instructionMd: '', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null };
}

export function canAdd(steps: readonly WorkflowStep[]): boolean {
  return steps.length < MAX_WORKFLOW_STEPS;
}

/** A step put in at `at` (0 is first). At the cap, nothing changes. */
export function insertStep(steps: readonly WorkflowStep[], at: number, step: WorkflowStep = blankStep()): WorkflowStep[] {
  if (!canAdd(steps)) return [...steps];
  const i = Math.max(0, Math.min(steps.length, at));
  return [...steps.slice(0, i), step, ...steps.slice(i)];
}

export interface Removed {
  step: WorkflowStep;
  index: number;
}

export function removeStep(steps: readonly WorkflowStep[], id: string): { steps: WorkflowStep[]; removed: Removed | null } {
  const index = steps.findIndex((s) => s.id === id);
  if (index < 0) return { steps: [...steps], removed: null };
  return { steps: steps.filter((s) => s.id !== id), removed: { step: steps[index]!, index } };
}

/** Undo for a removal: the step goes back where it was, if there is still room. */
export function restoreStep(steps: readonly WorkflowStep[], removed: Removed): WorkflowStep[] {
  if (steps.some((s) => s.id === removed.step.id)) return [...steps];
  return insertStep(steps, removed.index, removed.step);
}

/** A copy straight after the original, with its own id. */
export function duplicateStep(steps: readonly WorkflowStep[], id: string, copyId: string = newStepId()): WorkflowStep[] {
  const index = steps.findIndex((s) => s.id === id);
  if (index < 0 || !canAdd(steps)) return [...steps];
  const src = steps[index]!;
  const copy: WorkflowStep = {
    ...src,
    id: copyId,
    title: src.title.trim() ? `${src.title.trim()} (copy)` : '',
    toolAllowlist: src.toolAllowlist ? [...src.toolAllowlist] : null,
  };
  return insertStep(steps, index + 1, copy);
}

/** Move the step at `from` so it ends up at `to`. Out-of-range is clamped. */
export function moveStep(steps: readonly WorkflowStep[], from: number, to: number): WorkflowStep[] {
  if (from < 0 || from >= steps.length) return [...steps];
  const dest = Math.max(0, Math.min(steps.length - 1, to));
  if (dest === from) return [...steps];
  const out = [...steps];
  const [moving] = out.splice(from, 1);
  out.splice(dest, 0, moving!);
  return out;
}

/** Move Up (-1) and Move Down (+1), for the keyboard. */
export function moveBy(steps: readonly WorkflowStep[], id: string, delta: -1 | 1): WorkflowStep[] {
  const from = steps.findIndex((s) => s.id === id);
  return from < 0 ? [...steps] : moveStep(steps, from, from + delta);
}

/**
 * "Split Into Steps": a one-step routine becomes a workflow whose first step
 * is the instruction it already had, and an empty second step ready to type
 * into -- splitting into one step would change nothing the person can see.
 */
export function splitIntoSteps(instructionMd: string, ids: [string, string] = [newStepId(), newStepId()]): WorkflowStep[] {
  return [{ ...blankStep(ids[0]), instructionMd }, blankStep(ids[1])];
}

/** What is wrong with each step, by id. Empty when it can be saved. */
export function stepProblems(steps: readonly WorkflowStep[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of steps) {
    if (!s.instructionMd.trim()) out[s.id] = 'Say what this step does.';
  }
  return out;
}

/**
 * Where a dragged card lands: the index whose card's middle the pointer has
 * passed. `mids` are the vertical middles of the OTHER cards, in order, so
 * the answer is the dragged card's new index in the list without it.
 */
export function dropIndex(pointerY: number, mids: readonly number[]): number {
  let i = 0;
  while (i < mids.length && pointerY > mids[i]!) i += 1;
  return i;
}
