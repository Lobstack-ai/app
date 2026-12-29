import type { AstacStep, CodeFrame, CodeStepKind } from '@harness/core';

/**
 * Stepping through an Astac try-out. The language works a try-out out whole
 * and hands back every line it ran, so the debugger walks a record: it can go
 * back as easily as on, and nothing it passes happens twice.
 */

export type Walk = Exclude<CodeStepKind, 'pause'> | 'back';

/** Where a step leads, or null when it runs past the last line. */
export function walk(steps: readonly AstacStep[], at: number, how: Walk, stops: ReadonlySet<number>): number | null {
  if (how === 'back') return Math.max(0, at - 1);
  const deep = steps[at]?.stack.length ?? 0;
  for (let i = at + 1; i < steps.length; i += 1) {
    const s = steps[i]!;
    if (stops.has(s.line)) return i;
    if (how === 'into' || (how === 'over' && s.stack.length <= deep) || (how === 'out' && s.stack.length < deep)) return i;
  }
  return null;
}

/** Where it stops first: the first line asked for, or its first line when none was. Null: it never came to one. */
export function begin(steps: readonly AstacStep[], stops: ReadonlySet<number>): number | null {
  if (!steps.length) return null;
  if (!stops.size) return 0;
  const i = steps.findIndex((s) => stops.has(s.line));
  return i < 0 ? null : i;
}

/** The step each function on the stack is at, the innermost first: where it called the next one from. */
export function stackAt(steps: readonly AstacStep[], at: number): number[] {
  const out = [at];
  let need = (steps[at]?.stack.length ?? 1) - 1;
  for (let i = at - 1; i >= 0 && need > 0; i -= 1) {
    if (steps[i]!.stack.length !== need) continue;
    out.push(i);
    need -= 1;
  }
  return out;
}

export const framesAt = (steps: readonly AstacStep[], at: number, path: string): CodeFrame[] => stackAt(steps, at).map((i) => ({ id: String(i), name: steps[i]!.stack.at(-1) ?? 'main', path, line: steps[i]!.line }));
