import { describe, expect, it } from 'vitest';
import type { AstacStep } from '@harness/core';
import { begin, framesAt, walk } from './trace.js';

/* main: 11, a loop on 13 that calls double (4, 5) twice from 14, then 16. */
const step = (line: number, ...stack: string[]): AstacStep => ({ line, stack, vars: [], out: 0, receipts: 0 });
const steps = [step(11, 'A.main'), step(13, 'A.main'), step(14, 'A.main'), step(4, 'A.main', 'double'), step(5, 'A.main', 'double'), step(14, 'A.main'), step(4, 'A.main', 'double'), step(5, 'A.main', 'double'), step(16, 'A.main')];
const none = new Set<number>();
const lines = (how: Parameters<typeof walk>[2], from: number, stops = none): Array<number | null> => {
  const out: Array<number | null> = [];
  for (let at: number | null = from; at !== null && out.length < 20; ) {
    at = walk(steps, at, how, stops);
    out.push(at === null ? null : steps[at]!.line);
  }
  return out;
};

describe('walking a try-out', () => {
  it('begins at its first line, or the first one asked for', () => {
    expect(begin(steps, none)).toBe(0);
    expect(begin(steps, new Set([5]))).toBe(4);
    expect(begin(steps, new Set([99]))).toBeNull();
    expect(begin([], none)).toBeNull();
  });
  it('goes over, into and out of functions, and back', () => {
    expect(lines('over', 0)).toEqual([13, 14, 14, 16, null]);
    expect(lines('into', 0)).toEqual([13, 14, 4, 5, 14, 4, 5, 16, null]);
    expect(lines('out', 3)).toEqual([14, null]);
    expect(walk(steps, 5, 'back', none)).toBe(4);
    expect(walk(steps, 0, 'back', none)).toBe(0);
  });
  it('stops at a line asked for, whatever the step', () => {
    expect(lines('go', 0, new Set([5]))).toEqual([5, 5, null]);
    expect(lines('over', 1, new Set([5]))[1]).toBe(5);
  });
  it('knows where each function was called from', () => {
    expect(framesAt(steps, 7, 'a.astc')).toEqual([
      { id: '7', name: 'double', path: 'a.astc', line: 5 },
      { id: '5', name: 'A.main', path: 'a.astc', line: 14 },
    ]);
  });
});
