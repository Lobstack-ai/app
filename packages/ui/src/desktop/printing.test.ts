import { describe, expect, it } from 'vitest';
import { sheetsFor } from '@harness/core';
import { videoKind } from './recording.js';
import { htmlOf, lay, relays, toPrint } from './printing.js';

const page = { w: 612, h: 792 };
const LETTER = [612, 792] as const;

describe('pages on paper', () => {
  it('fills one side with one page, and keeps its shape on another paper', () => {
    expect(lay([page], [0], 1, LETTER, false)).toEqual([{ w: 612, h: 792, cells: [{ page: 0, x: 0, y: 0, w: 612, h: 792 }] }]);
    const [a4] = lay([page], [0], 1, [595, 842], false);
    expect(a4!.cells[0]!.w / a4!.cells[0]!.h).toBeCloseTo(612 / 792);
    expect(a4!.cells[0]!.y).toBeGreaterThan(0);
  });
  it('puts two upright pages side by side on a wide sheet, and four in two rows', () => {
    const two = lay([page, page, page], [0, 1, 2], 2, LETTER, false);
    expect(two).toHaveLength(2);
    expect([two[0]!.w, two[0]!.h]).toEqual([792, 612]);
    expect(two[0]!.cells[1]!.x).toBeGreaterThan(two[0]!.cells[0]!.x + two[0]!.cells[0]!.w);
    const [four] = lay([page, page, page, page], [0, 1, 2, 3], 4, LETTER, false);
    expect(four!.cells[2]!.y).toBeGreaterThan(four!.cells[0]!.y + four!.cells[0]!.h);
    for (const c of four!.cells) expect(c.x + c.w).toBeLessThanOrEqual(four!.w);
    expect(sheetsFor(3, 2, 1, true)).toBe(1);
  });
  it('prints only the pages picked', () => expect(lay([page, page, page], [2], 1, LETTER, false)[0]!.cells[0]!.page).toBe(2));
});

it('knows what it can lay out again the other way', () => {
  expect(relays({ name: 'x', body: '' })).toBe(true);
  expect(relays({ path: '/a/b.docx', name: 'b.docx' })).toBe(true);
  expect(relays({ path: '/a/b.pdf', name: 'b.pdf' })).toBe(false);
  expect(toPrint({ name: 'x', pages: ['a', 'b'] })).toEqual({ name: 'x', body: '<section>a</section><section>b</section>' });
  expect(htmlOf('<b>', 'x', true)).toContain('<title>&lt;b&gt;</title>');
});
it('records in what this window can write, or not at all', () => {
  expect(videoKind((t) => t.startsWith('video/mp4'))).toEqual(['video/mp4', 'mp4']);
  expect(videoKind(() => false)).toBeNull();
});
