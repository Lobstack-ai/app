import { describe, expect, it } from 'vitest';
import { mergePresence, type Presented } from './presence.js';

type T = { id: string; v?: number };
const key = (t: T): string => t.id;
const open = (id: string, v?: number): Presented<T> => ({ item: { id, ...(v ? { v } : {}) }, state: 'open' });

describe('mergePresence', () => {
  it('keeps a removed item in its place, marked closed, so its neighbours do not jump', () => {
    const next = mergePresence([open('a'), open('b'), open('c')], [{ id: 'a' }, { id: 'c' }], key);
    expect(next.map((p) => [p.item.id, p.state])).toEqual([
      ['a', 'open'],
      ['b', 'closed'],
      ['c', 'open'],
    ]);
  });

  it('appends new items and takes the newest value of live ones', () => {
    const next = mergePresence([open('a', 1)], [{ id: 'a', v: 2 }, { id: 'b' }], key);
    expect(next).toEqual([
      { item: { id: 'a', v: 2 }, state: 'open' },
      { item: { id: 'b' }, state: 'open' },
    ]);
  });

  it('reopens an item that comes back while it is leaving', () => {
    const leaving: Presented<T>[] = [{ item: { id: 'a' }, state: 'closed' }];
    expect(mergePresence(leaving, [{ id: 'a' }], key)[0]?.state).toBe('open');
  });
});
