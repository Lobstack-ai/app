import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { qrEncode, qrPath } from './qr.js';

/*
 * The two pinned grids below were decoded with OpenCV's QR reader before being
 * pinned (2026-09-30): "hi" (version 1) and a pairing link of the real length
 * (version 10, which has alignment patterns in the middle). A change to the
 * encoder that changes a grid has to be scanned again, not just re-pinned.
 */
const PAIRING = `https://www.lobstack.ai/approve/pair#p=pr_AbCdEfGhIjKlMnOp&s=${'A'.repeat(42)}E&k=B${'x'.repeat(86)}`;

function digest(modules: boolean[][]): string {
  return createHash('sha256').update(modules.map((r) => r.map((m) => (m ? '1' : '0')).join('')).join('\n')).digest('hex');
}

describe('qrEncode', () => {
  it('matches grids a real decoder read', () => {
    expect(digest(qrEncode('hi').modules)).toBe('81240590f3a630b03aa70a8aaf521ec30c4911af3307da27eeb2126afcb5b39a');
    const pairing = qrEncode(PAIRING);
    expect(pairing.version).toBe(10);
    expect(digest(pairing.modules)).toBe('93a470b7cbb207d45740d74bfd6367f05d3093979bf92225dce00b259d23b040');
  });

  it('picks the smallest version that fits, and says so when nothing does', () => {
    expect(qrEncode('hi').version).toBe(1);
    expect(qrEncode('x'.repeat(14)).version).toBe(1);
    expect(qrEncode('x'.repeat(15)).version).toBe(2);
    expect(() => qrEncode('x'.repeat(3000))).toThrow(/Too long/);
  });

  it('draws the three finder patterns and the dark module', () => {
    const { modules, size, version } = qrEncode(PAIRING);
    expect(size).toBe(version * 4 + 17);
    const finder = (x0: number, y0: number) =>
      [0, 1, 2, 3, 4, 5, 6].every((i) => modules[y0]![x0 + i] && modules[y0 + 6]![x0 + i] && modules[y0 + i]![x0] && modules[y0 + i]![x0 + 6]);
    expect(finder(0, 0) && finder(size - 7, 0) && finder(0, size - 7)).toBe(true);
    expect(modules[size - 8]![8]).toBe(true);
  });

  it('is a path of unit squares inside the quiet zone', () => {
    const code = qrEncode('hi');
    const path = qrPath(code);
    const dark = code.modules.flat().filter(Boolean).length;
    expect(path.match(/M/g)?.length).toBe(dark);
    expect(path.startsWith('M4 4h1v1h-1z')).toBe(true);
  });
});
