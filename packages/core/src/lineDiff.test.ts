import { describe, expect, it } from 'vitest';
import { diffLines, splitLines, unifiedDiff } from './lineDiff.js';

/**
 * The diff a person reads before a file changes.
 *
 * Two properties matter and they are different: the edit script must turn the
 * old text into the new one EXACTLY (otherwise the card shows something other
 * than what is written), and it should be minimal (otherwise a one-line change
 * reads as a rewrite). The first is checked on every random case; the second
 * against a plain LCS table, which is slow and obviously right.
 */

function applyOps(ops: ReturnType<typeof diffLines>): { a: string[]; b: string[] } {
  return {
    a: ops.filter((o) => o.op !== '+').map((o) => o.line),
    b: ops.filter((o) => o.op !== '-').map((o) => o.line),
  };
}

/** Length of the longest common subsequence, by the textbook table. */
function lcs(a: string[], b: string[]): number {
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      t[i]![j] = a[i - 1] === b[j - 1] ? t[i - 1]![j - 1]! + 1 : Math.max(t[i - 1]![j]!, t[i]![j - 1]!);
    }
  }
  return t[a.length]![b.length]!;
}

/** A tiny seeded generator, so a failure names the case that produced it. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('splitLines', () => {
  it('keeps each terminator, and a last line without one', () => {
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a')).toEqual(['a']);
    expect(splitLines('a\n')).toEqual(['a\n']);
    expect(splitLines('a\nb')).toEqual(['a\n', 'b']);
    expect(splitLines('\n\n')).toEqual(['\n', '\n']);
  });
});

describe('diffLines', () => {
  it('reproduces both sides exactly and is minimal, on 400 random cases', () => {
    const alphabet = ['a\n', 'b\n', 'c\n', 'd\n', 'e'];
    for (let seed = 1; seed <= 400; seed += 1) {
      const r = rng(seed);
      const pick = (n: number) => Array.from({ length: n }, () => alphabet[Math.floor(r() * alphabet.length)]!);
      const a = pick(Math.floor(r() * 14));
      const b = pick(Math.floor(r() * 14));
      const ops = diffLines(a, b);
      expect(applyOps(ops), `seed ${seed}`).toEqual({ a, b });
      const kept = ops.filter((o) => o.op === ' ').length;
      expect(kept, `seed ${seed} is not minimal`).toBe(lcs(a, b));
    }
  });

  it('falls back to one replacement for a middle too large to search, and is still exact', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}\n`);
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}\n`);
    const ops = diffLines(['same\n', ...a, 'end\n'], ['same\n', ...b, 'end\n']);
    expect(applyOps(ops)).toEqual({ a: ['same\n', ...a, 'end\n'], b: ['same\n', ...b, 'end\n'] });
    expect(ops[0]).toEqual({ op: ' ', line: 'same\n' });
    expect(ops[ops.length - 1]).toEqual({ op: ' ', line: 'end\n' });
  });
});

describe('unifiedDiff', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1}\n`).join('');

  it('is empty when nothing changed', () => {
    expect(unifiedDiff({ path: 'x.txt', before: ten, after: ten })).toBe('');
  });

  it('writes one hunk with three lines of context, as git does', () => {
    const after = ten.replace('line 5\n', 'line five\n');
    expect(unifiedDiff({ path: 'src/x.txt', before: ten, after })).toBe(
      [
        '--- a/src/x.txt',
        '+++ b/src/x.txt',
        '@@ -2,7 +2,7 @@',
        ' line 2',
        ' line 3',
        ' line 4',
        '-line 5',
        '+line five',
        ' line 6',
        ' line 7',
        ' line 8',
        '',
      ].join('\n'),
    );
  });

  it('joins changes whose context touches, and splits ones that do not', () => {
    const near = ten.replace('line 2\n', 'two\n').replace('line 8\n', 'eight\n');
    expect(unifiedDiff({ path: 'x', before: ten, after: near }).match(/^@@/gm)).toHaveLength(1);

    const long = Array.from({ length: 30 }, (_, i) => `l${i}\n`).join('');
    const far = long.replace('l2\n', 'two\n').replace('l25\n', 'twenty-five\n');
    expect(unifiedDiff({ path: 'x', before: long, after: far }).match(/^@@/gm)).toHaveLength(2);
  });

  it('shows a new file as all additions from /dev/null', () => {
    expect(unifiedDiff({ path: 'docs/a.md', before: null, after: '# A\n\nHi\n' })).toBe(
      ['--- /dev/null', '+++ b/docs/a.md', '@@ -0,0 +1,3 @@', '+# A', '+', '+Hi', ''].join('\n'),
    );
  });

  it('marks a last line with no newline the way git does', () => {
    const out = unifiedDiff({ path: 'x', before: 'a\nb', after: 'a\nb\n' });
    expect(out).toBe(
      ['--- a/x', '+++ b/x', '@@ -1,2 +1,2 @@', ' a', '-b', '\\ No newline at end of file', '+b', ''].join('\n'),
    );
  });

  it('numbers an insertion at the very top correctly', () => {
    const out = unifiedDiff({ path: 'x', before: ten, after: `zero\n${ten}` });
    expect(out.split('\n')[2]).toBe('@@ -1,3 +1,4 @@');
  });
});
