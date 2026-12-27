import { describe, expect, it } from 'vitest';
import { InTurn } from './inTurn.js';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('InTurn', () => {
  it('keeps the order when the wait is longer than the limit for one', async () => {
    const line = new InTurn(80);
    const did: string[] = [];
    // Five of 40 ms each: the last waits 160 ms, twice the limit, and still comes last.
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((x) => line.add(async () => (await wait(40), did.push(x)))));
    expect(did.join('')).toBe('abcde');
  });

  it('goes on when the one at the front is let go of', async () => {
    const line = new InTurn(60_000);
    void line.add(() => new Promise(() => undefined));
    const next = line.add(async () => 'next');
    await wait(5);
    line.letGo();
    expect(await next).toBe('next');
  });

  it('goes on by itself after the limit, and after one that failed', async () => {
    const line = new InTurn(20);
    void line.add(() => new Promise(() => undefined));
    await expect(line.add(async () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(await line.add(async () => 'after')).toBe('after');
    await line.idle();
  });
});
