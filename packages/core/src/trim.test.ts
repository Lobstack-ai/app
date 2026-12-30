import { describe, expect, it } from 'vitest';
import { trimEdges, trimTrailing } from './trim.js';

describe('linear trimming (CodeQL: polynomial regex)', () => {
  it('trims the end, or both ends, and nothing else', () => {
    expect(trimTrailing('https://x.com///', '/')).toBe('https://x.com');
    expect(trimTrailing('a/b', '/')).toBe('a/b');
    expect(trimTrailing('///', '/')).toBe('');
    expect(trimEdges('--a-b--', '-')).toBe('a-b');
    expect(trimEdges('----', '-')).toBe('');
  });

  it('takes no time on 50,000 of the character, wherever they are', () => {
    const t = performance.now();
    expect(trimTrailing(`${'/'.repeat(50_000)}x`, '/')).toBe(`${'/'.repeat(50_000)}x`);
    expect(trimTrailing('/'.repeat(50_000), '/')).toBe('');
    expect(trimEdges(`${'-'.repeat(50_000)}x${'-'.repeat(50_000)}`, '-')).toBe('x');
    expect(performance.now() - t).toBeLessThan(50);
  });
});
