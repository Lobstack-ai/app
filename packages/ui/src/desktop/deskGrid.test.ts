import { describe, expect, it } from 'vitest';
import { cellAt, gridOf, moveIcons, nearestFree, placesFor } from './deskGrid.js';

const g = gridOf('m', { w: 1440, h: 900 });

describe('icons on the desktop', () => {
  it('fills down each column, around what has its own place', () => {
    expect(g).toMatchObject({ rows: 7, cols: 15 });
    expect(placesFor(['a', 'b', 'c'], { b: [0, 0] }, 2)).toEqual([[0, 1], [0, 0], [1, 0]]);
    // Two that want one place: the second goes to the first free one. So does one off the end of a smaller screen.
    expect(placesFor(['a', 'b', 'c'], { a: [1, 1], b: [1, 1], c: [0, 9] }, 7)).toEqual([[1, 1], [0, 0], [0, 1]]);
  });
  it('moves several together and never puts two in one place', () => {
    const now = { a: [0, 0], b: [0, 1], c: [1, 0] } as const;
    const to = moveIcons(g, now, new Set(['a', 'b']), [1, 0]);
    expect(to['b']).toEqual([1, 1]);
    expect(new Set(Object.values(to).map(String)).size).toBe(3);
    expect(to['c']).toEqual([1, 0]);
  });
  it('stays on the screen', () => {
    expect(moveIcons(g, { a: [0, 0] }, new Set(['a']), [-5, 99])['a']).toEqual([0, 6]);
    expect(cellAt(g, -50, 5000)).toEqual([0, 6]);
    expect(nearestFree({ ...g, cols: 1, rows: 1 }, [0, 0], new Set(['0,0']))).toBeNull();
  });
});
