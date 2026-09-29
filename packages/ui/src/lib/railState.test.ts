import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RailState, bandFor, readRailCollapsed, writeRailCollapsed } from './railState.js';

/** The test runner has no DOM, so no localStorage: a Map stands in for it. */
function fakeStorage(): Storage {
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
let saved: Storage | undefined;

beforeEach(() => {
  saved = g.localStorage;
  g.localStorage = fakeStorage();
});
afterEach(() => {
  g.localStorage = saved;
});

describe('the rail’s width bands', () => {
  it('splits at 760 and 1100', () => {
    expect(bandFor(390)).toBe('phone');
    expect(bandFor(760)).toBe('phone');
    expect(bandFor(761)).toBe('mid');
    expect(bandFor(1000)).toBe('mid');
    expect(bandFor(1100)).toBe('mid');
    expect(bandFor(1101)).toBe('wide');
    expect(bandFor(1440)).toBe('wide');
  });

  it('starts collapsed between 761 and 1100, expanded above, and never collapses on a phone', () => {
    expect(new RailState(1000).getSnapshot()).toEqual({ band: 'mid', collapsed: true });
    expect(new RailState(1280).getSnapshot()).toEqual({ band: 'wide', collapsed: false });
    expect(new RailState(700).getSnapshot()).toEqual({ band: 'phone', collapsed: false });
  });
});

describe('collapse, remembered per device', () => {
  it('persists a toggle and restores it on the next launch', () => {
    const first = new RailState(1280);
    first.toggle();
    expect(first.getSnapshot().collapsed).toBe(true);
    // A new window on the same device.
    expect(new RailState(1280).getSnapshot().collapsed).toBe(true);
    new RailState(1280).toggle();
    expect(new RailState(1280).getSnapshot().collapsed).toBe(false);
  });

  /*
   * Expanding at a middle width is remembered for the middle width -- and only
   * there. It does not follow you to a wide window, and a choice made wide
   * does not undo the middle band's collapsed default.
   */
  it('keeps an explicit expand at a middle width, separately from the wide choice', () => {
    const mid = new RailState(1000);
    mid.toggle();
    expect(mid.getSnapshot()).toEqual({ band: 'mid', collapsed: false });
    expect(new RailState(1000).getSnapshot().collapsed).toBe(false);
    expect(new RailState(1280).getSnapshot().collapsed).toBe(false);

    writeRailCollapsed('wide', true);
    expect(readRailCollapsed('wide')).toBe(true);
    expect(readRailCollapsed('mid')).toBe(false);
  });

  it('applies the new band’s choice when the window crosses a boundary', () => {
    const rail = new RailState(1280);
    expect(rail.getSnapshot().collapsed).toBe(false);
    rail.resize(1000);
    expect(rail.getSnapshot()).toEqual({ band: 'mid', collapsed: true });
    rail.resize(700);
    expect(rail.getSnapshot()).toEqual({ band: 'phone', collapsed: false });
    rail.resize(1400);
    expect(rail.getSnapshot()).toEqual({ band: 'wide', collapsed: false });
  });

  it('does nothing on a phone, where the rail is a slide-over', () => {
    const rail = new RailState(390);
    rail.toggle();
    expect(rail.getSnapshot().collapsed).toBe(false);
    expect(g.localStorage!.length).toBe(0);
  });

  it('survives storage that throws, as a private window’s does', () => {
    g.localStorage = {
      ...fakeStorage(),
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const rail = new RailState(1000);
    expect(rail.getSnapshot().collapsed).toBe(true);
    expect(() => rail.toggle()).not.toThrow();
    expect(rail.getSnapshot().collapsed).toBe(false);
  });

  it('ignores a stored value it does not recognise', () => {
    g.localStorage!.setItem('harness.rail', 'not json');
    expect(readRailCollapsed('mid')).toBe(true);
    expect(readRailCollapsed('wide')).toBe(false);
  });
});
