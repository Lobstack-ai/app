import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RailState,
  bandFor,
  clampWidth,
  destForView,
  navBandFor,
  nextDest,
  panelShows,
  readPrefs,
  PANEL_DEFAULT,
} from './railState.js';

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

describe('the side navigation’s width bands (docs/design/dual-side-nav.md)', () => {
  it('splits at 760 and 1000', () => {
    expect(navBandFor(390)).toBe('phone');
    expect(navBandFor(760)).toBe('phone');
    expect(navBandFor(761)).toBe('narrow');
    expect(navBandFor(980)).toBe('narrow');
    expect(navBandFor(999)).toBe('narrow');
    expect(navBandFor(1000)).toBe('wide');
    expect(navBandFor(1440)).toBe('wide');
  });

  it('leaves the canvas’s own bands where they were', () => {
    expect(bandFor(760)).toBe('phone');
    expect(bandFor(1100)).toBe('mid');
    expect(bandFor(1101)).toBe('wide');
  });

  it('opens with the panel on a wide window, hidden on a narrow one, and never hidden on a phone', () => {
    expect(new RailState(1280).getSnapshot()).toMatchObject({ band: 'wide', collapsed: false, width: PANEL_DEFAULT, labels: true });
    expect(new RailState(980).getSnapshot()).toMatchObject({ band: 'narrow', collapsed: true });
    expect(new RailState(700).getSnapshot()).toMatchObject({ band: 'phone', collapsed: false });
  });
});

describe('collapse, width and labels, remembered', () => {
  it('persists a toggle on a wide window and restores it on the next launch', () => {
    const first = new RailState(1280);
    first.toggle();
    expect(first.getSnapshot().collapsed).toBe(true);
    expect(new RailState(1280).getSnapshot().collapsed).toBe(true);
    new RailState(1280).toggle();
    expect(new RailState(1280).getSnapshot().collapsed).toBe(false);
  });

  it('shows the panel on a narrow window for this session only', () => {
    const narrow = new RailState(980);
    narrow.toggle();
    expect(narrow.getSnapshot().collapsed).toBe(false);
    // Not remembered: the next narrow window starts hidden again, and the wide choice is untouched.
    expect(new RailState(980).getSnapshot().collapsed).toBe(true);
    expect(new RailState(1280).getSnapshot().collapsed).toBe(false);
  });

  it('brings each band’s own state when the window crosses a boundary', () => {
    const rail = new RailState(1280);
    rail.resize(980);
    expect(rail.getSnapshot()).toMatchObject({ band: 'narrow', collapsed: true });
    rail.resize(700);
    expect(rail.getSnapshot()).toMatchObject({ band: 'phone', collapsed: false });
    rail.resize(1400);
    expect(rail.getSnapshot()).toMatchObject({ band: 'wide', collapsed: false });
  });

  it('does nothing on a phone, where rail and panel are one slide-over', () => {
    const rail = new RailState(390);
    rail.toggle();
    expect(rail.getSnapshot().collapsed).toBe(false);
    expect(g.localStorage!.length).toBe(0);
  });

  it('keeps the panel between 200 and 360px, and remembers it when let go', () => {
    expect(clampWidth(100)).toBe(200);
    expect(clampWidth(500)).toBe(360);
    expect(clampWidth(Number.NaN)).toBe(PANEL_DEFAULT);
    const rail = new RailState(1280);
    rail.setWidth(300);
    expect(rail.getSnapshot().width).toBe(300);
    expect(new RailState(1280).getSnapshot().width).toBe(PANEL_DEFAULT);
    rail.setWidth(312, true);
    expect(new RailState(1280).getSnapshot().width).toBe(312);
  });

  it('remembers the rail’s labels off', () => {
    new RailState(1280).setLabels(false);
    expect(new RailState(1280).getSnapshot().labels).toBe(false);
  });

  it('keeps one layout per person once the account is known', () => {
    const rail = new RailState(1280);
    rail.setUser('u_ann');
    rail.toggle();
    expect(rail.getSnapshot().collapsed).toBe(true);
    // Somebody else on this computer starts from the device's choice, not Ann's.
    rail.setUser('u_bo');
    expect(rail.getSnapshot().collapsed).toBe(false);
    rail.setUser('u_ann');
    expect(rail.getSnapshot().collapsed).toBe(true);
    expect(readPrefs(null).collapsed).toBe(false);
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
    const rail = new RailState(1280);
    expect(rail.getSnapshot().collapsed).toBe(false);
    expect(() => rail.toggle()).not.toThrow();
    expect(rail.getSnapshot().collapsed).toBe(true);
  });

  it('ignores a stored value it does not recognise', () => {
    g.localStorage!.setItem('harness.nav', 'not json');
    expect(readPrefs()).toEqual({ collapsed: false, width: PANEL_DEFAULT, labels: true });
  });
});

describe('moving from the old sidebar setting', () => {
  it('turns the old icon rail into the rail alone, once', () => {
    g.localStorage!.setItem('harness.rail', JSON.stringify({ mid: 'expanded', wide: 'collapsed' }));
    expect(new RailState(1280).getSnapshot().collapsed).toBe(true);
    expect(g.localStorage!.getItem('harness.rail')).toBeNull();
    expect(JSON.parse(g.localStorage!.getItem('harness.nav')!)).toMatchObject({ collapsed: true });
  });

  it('turns the old full sidebar into rail and panel', () => {
    g.localStorage!.setItem('harness.rail', JSON.stringify({ wide: 'expanded' }));
    expect(new RailState(1280).getSnapshot().collapsed).toBe(false);
  });

  it('drops the old middle-width choice: narrow windows open with the panel hidden', () => {
    g.localStorage!.setItem('harness.rail', JSON.stringify({ mid: 'expanded' }));
    expect(new RailState(980).getSnapshot().collapsed).toBe(true);
    expect(new RailState(1280).getSnapshot().collapsed).toBe(false);
  });
});

describe('which panel shows', () => {
  it('maps every page to its rail place', () => {
    expect(destForView('home', false)).toBe('home');
    expect(destForView('approvals', false)).toBe('approvals');
    expect(destForView('library', false)).toBe('library');
    // Tables is a collection in Library now.
    expect(destForView('tables', false)).toBe('library');
    expect(destForView('routines', false)).toBe('automations');
    expect(destForView('triggers', false)).toBe('automations');
    for (const k of ['runs', 'run', 'jobs', 'spend', 'performance']) expect(destForView(k, false)).toBe('spend');
    expect(destForView('agents', false)).toBe('agents');
    expect(destForView('teams', false)).toBe('teams');
    expect(destForView('apps', false)).toBe('apps');
    expect(destForView('channel', false)).toBe('teams');
    expect(destForView('thread', true)).toBe('teams');
    expect(destForView('thread', false)).toBe('agents');
    expect(destForView('first_bot', false)).toBe('agents');
    expect(destForView('settings', false)).toBeNull();
  });

  it('follows the page, but keeps Home’s recent list when a conversation is opened from it', () => {
    expect(nextDest('agents', 'library', false)).toBe('library');
    expect(nextDest('home', 'thread', false)).toBe('home');
    // Approvals has no panel now: a conversation opened from it shows its team or the agents.
    expect(nextDest('approvals', 'thread', true)).toBe('teams');
    expect(nextDest('library', 'thread', false)).toBe('agents');
    expect(nextDest('teams', 'settings', false)).toBe('teams');
  });

  it('peeks only while collapsed, and a pick moves the panel', () => {
    const rail = new RailState(1280);
    rail.peekAt('agents');
    expect(rail.getSnapshot().peek).toBeNull();
    rail.choose('teams');
    expect(panelShows(rail.getSnapshot(), 'teams')).toBe(true);
    rail.toggle();
    expect(panelShows(rail.getSnapshot(), 'teams')).toBe(false);
    rail.peekAt('agents');
    expect(rail.getSnapshot()).toMatchObject({ peek: 'agents', dest: 'agents' });
    expect(panelShows(rail.getSnapshot(), 'agents')).toBe(true);
    rail.peekAt(null);
    // A place with no panel has nothing to peek, and never shows one.
    rail.peekAt('spend');
    expect(rail.getSnapshot().peek).toBeNull();
    rail.choose('library');
    expect(panelShows(rail.getSnapshot(), 'library')).toBe(false);
    expect(rail.getSnapshot().peek).toBeNull();
    // Showing the panel again ends any peek.
    rail.peekAt('home');
    rail.toggle();
    expect(rail.getSnapshot()).toMatchObject({ collapsed: false, peek: null });
  });
});
