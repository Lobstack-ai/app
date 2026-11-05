import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_COUNTS, readHomeCounts, writeHomeCounts } from './homeLayout.js';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const g = globalThis as { localStorage?: Storage };

beforeEach(() => {
  g.localStorage = memoryStorage();
});

afterEach(() => {
  delete g.localStorage;
});

describe('Home layout memory (UX 1)', () => {
  it('starts from the defaults', () => {
    expect(readHomeCounts('ws_a')).toEqual(DEFAULT_COUNTS);
    expect(readHomeCounts(null)).toEqual(DEFAULT_COUNTS);
  });

  it('remembers the last counts per workspace', () => {
    writeHomeCounts('ws_a', { needs: 7, working: 2, recent: 4, docs: 5 });
    expect(readHomeCounts('ws_a')).toEqual({ needs: 7, working: 2, recent: 4, docs: 5 });
    expect(readHomeCounts('ws_b')).toEqual(DEFAULT_COUNTS);
  });

  it('never draws more grey than fits a screen', () => {
    writeHomeCounts('ws_a', { needs: 40, working: 25, recent: 30, docs: 99 });
    const c = readHomeCounts('ws_a');
    expect(c.needs).toBeLessThanOrEqual(8);
    expect(c.working).toBeLessThanOrEqual(6);
    expect(c.docs).toBeLessThanOrEqual(6);
  });

  it('survives junk and blocked storage', () => {
    g.localStorage!.setItem('lob.home.layout.ws_a', '{nope');
    expect(readHomeCounts('ws_a')).toEqual(DEFAULT_COUNTS);
    g.localStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    expect(readHomeCounts('ws_a')).toEqual(DEFAULT_COUNTS);
    expect(() => writeHomeCounts('ws_a', DEFAULT_COUNTS)).not.toThrow();
  });
});
