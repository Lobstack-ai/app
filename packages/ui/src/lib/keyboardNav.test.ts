import { describe, expect, it } from 'vitest';
import { navKeyOf, navSheet, nextNeedingAgent, nextRegion, regionKeysBlocked, roveIndex, rovingStop, stepAgent, type NavKeyEvent } from './keyboardNav.js';
import { askKeyChoice } from './askKeys.js';
import { matchShortcut } from './shortcuts.js';

const key = (k: string, mods: Partial<NavKeyEvent> = {}): NavKeyEvent => ({
  key: k,
  altKey: false,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  target: null,
  ...mods,
});
const field = (tagName: string) => ({ tagName, closest: () => null }) as unknown as EventTarget;
const inside = (role: string) =>
  ({ tagName: 'BUTTON', closest: (sel: string) => (sel.includes(role) ? {} : null) }) as unknown as EventTarget;
const button = { tagName: 'BUTTON', closest: () => null } as unknown as EventTarget;

describe('fast keyboard: which key is which (UX 22)', () => {
  it('Alt+↑ and Alt+↓ step through the agents; Alt+Shift+↓ goes to the next one that needs you', () => {
    expect(navKeyOf(key('ArrowDown', { altKey: true, target: button }))).toBe('nextAgent');
    expect(navKeyOf(key('ArrowUp', { altKey: true, target: button }))).toBe('prevAgent');
    expect(navKeyOf(key('ArrowDown', { altKey: true, shiftKey: true, target: button }))).toBe('nextNeedsYou');
    expect(navKeyOf(key('ArrowUp', { altKey: true, shiftKey: true }))).toBeNull();
  });

  it('F6 and Shift+F6 go round the areas, from a text box too: F6 types nothing', () => {
    expect(navKeyOf(key('F6'))).toBe('nextRegion');
    expect(navKeyOf(key('F6', { shiftKey: true }))).toBe('prevRegion');
    expect(navKeyOf(key('F6', { target: field('TEXTAREA') }))).toBe('nextRegion');
  });

  it('leaves Alt+arrows to a text box: Option+↑/↓ move the caret by paragraph on a Mac, and select with Shift', () => {
    for (const tag of ['TEXTAREA', 'INPUT', 'SELECT']) {
      expect(navKeyOf(key('ArrowDown', { altKey: true, target: field(tag) }))).toBeNull();
      expect(navKeyOf(key('ArrowUp', { altKey: true, target: field(tag) }))).toBeNull();
      expect(navKeyOf(key('ArrowDown', { altKey: true, shiftKey: true, target: field(tag) }))).toBeNull();
    }
    const editable = { tagName: 'DIV', isContentEditable: true, closest: () => null } as unknown as EventTarget;
    expect(navKeyOf(key('ArrowDown', { altKey: true, target: editable }))).toBeNull();
  });

  it('leaves Alt+arrows to a list, a menu or a dialog, where Alt+↓ opens or moves', () => {
    for (const role of ['listbox', 'menu', 'combobox', 'dialog']) {
      expect(navKeyOf(key('ArrowDown', { altKey: true, target: inside(role) }))).toBeNull();
    }
  });

  it('is Option alone on a Mac: never with Command or Control, never mid-composition', () => {
    expect(navKeyOf(key('ArrowDown', { altKey: true, metaKey: true, target: button }))).toBeNull();
    expect(navKeyOf(key('ArrowDown', { altKey: true, ctrlKey: true, target: button }))).toBeNull();
    expect(navKeyOf(key('F6', { metaKey: true }))).toBeNull();
    expect(navKeyOf(key('ArrowDown', { altKey: true, isComposing: true, target: button }))).toBeNull();
    // A bare arrow is the sidebar's or a list's own, not ours.
    expect(navKeyOf(key('ArrowDown', { target: button }))).toBeNull();
  });

  it('clashes with nothing already taken: the ask-card letters and the shortcut table ignore all of them', () => {
    for (const e of [key('ArrowDown', { altKey: true }), key('ArrowUp', { altKey: true }), key('F6')]) {
      expect(askKeyChoice({ ...e, target: 'page' }, 4)).toBeNull();
      expect(matchShortcut(e, true)).toBeNull();
      expect(matchShortcut(e, false)).toBeNull();
    }
  });
});

describe('the agent above, below, and the next that needs you', () => {
  const ids = ['repo', 'inbox', 'ledger', 'hailey'];
  it('steps one at a time and stops at the ends', () => {
    expect(stepAgent(ids, 'inbox', 1)).toBe('ledger');
    expect(stepAgent(ids, 'inbox', -1)).toBe('repo');
    expect(stepAgent(ids, 'hailey', 1)).toBeNull();
    expect(stepAgent(ids, 'repo', -1)).toBeNull();
  });
  it('from Home or a team, ↓ starts at the top and ↑ at the bottom', () => {
    expect(stepAgent(ids, null, 1)).toBe('repo');
    expect(stepAgent(ids, null, -1)).toBe('hailey');
    expect(stepAgent([], null, 1)).toBeNull();
  });
  it('the next one waiting, round from the top, the one you are on last', () => {
    const waiting = (n: Record<string, number>) => (id: string) => n[id] ?? 0;
    expect(nextNeedingAgent(ids, 'inbox', waiting({ repo: 3, hailey: 1 }))).toBe('hailey');
    expect(nextNeedingAgent(ids, 'hailey', waiting({ repo: 3, hailey: 1 }))).toBe('repo');
    expect(nextNeedingAgent(ids, 'repo', waiting({ repo: 3 }))).toBe('repo');
    expect(nextNeedingAgent(ids, null, waiting({ ledger: 2 }))).toBe('ledger');
    expect(nextNeedingAgent(ids, 'repo', waiting({}))).toBeNull();
  });
});

describe('the sidebar as one Tab stop', () => {
  it('arrows move one row, Home and End jump, and the ends hold', () => {
    expect(roveIndex('ArrowDown', 2, 5)).toBe(3);
    expect(roveIndex('ArrowUp', 2, 5)).toBe(1);
    expect(roveIndex('ArrowDown', 4, 5)).toBe(4);
    expect(roveIndex('ArrowUp', 0, 5)).toBe(0);
    expect(roveIndex('Home', 3, 5)).toBe(0);
    expect(roveIndex('End', 1, 5)).toBe(4);
    expect(roveIndex('Tab', 1, 5)).toBeNull();
    expect(roveIndex('ArrowDown', 0, 0)).toBeNull();
  });
  it('the stop is the row last focused, else where you are, else the first', () => {
    const keys = ['home', 'approvals', 'bot:a', 'bot:b'];
    expect(rovingStop(keys, 'bot:a', 'home')).toBe('bot:a');
    expect(rovingStop(keys, 'bot:gone', 'bot:b')).toBe('bot:b');
    expect(rovingStop(keys, null, null)).toBe('home');
    expect(rovingStop([], null, null)).toBeNull();
  });
});

describe('F6 round the areas', () => {
  const all = new Set(['rail', 'main', 'composer'] as const);
  it('sidebar, page, message box, and round again; Shift+F6 backwards', () => {
    expect(nextRegion(null, all, 1)).toBe('rail');
    expect(nextRegion('rail', all, 1)).toBe('main');
    expect(nextRegion('main', all, 1)).toBe('composer');
    expect(nextRegion('composer', all, 1)).toBe('rail');
    expect(nextRegion('rail', all, -1)).toBe('composer');
    expect(nextRegion(null, all, -1)).toBe('composer');
  });
  it('skips the message box on a page that has none', () => {
    const two = new Set(['rail', 'main'] as const);
    expect(nextRegion('main', two, 1)).toBe('rail');
    expect(nextRegion('rail', two, -1)).toBe('main');
  });
});

describe('on the shortcuts sheet', () => {
  it('in a Mac’s own symbols, Option as ⌥', () => {
    const rows = navSheet(true).map((r) => r.keys);
    expect(rows).toEqual(['F6', '⇧F6', '↑ ↓', '⌥↑', '⌥↓', '⌥⇧↓']);
  });
  it('spelled out elsewhere', () => {
    const rows = navSheet(false).map((r) => r.keys);
    expect(rows).toContain('Alt+↓');
    expect(rows).toContain('Alt+Shift+↓');
    expect(rows).toContain('Shift+F6');
  });
});

describe('F6 under a modal (UX 22 review)', () => {
  const none = { palette: false, settings: false, appsOver: false, shortcutsSheet: false };
  const doc = (match: boolean) => ({ querySelector: () => (match ? ({} as Element) : null) }) as Pick<Document, 'querySelector'>;

  it('does nothing while Settings, the palette, the shortcuts sheet or the Apps window is open', () => {
    for (const k of Object.keys(none) as (keyof typeof none)[]) {
      expect(regionKeysBlocked({ ...none, [k]: true }, doc(false))).toBe(true);
    }
  });

  it('does nothing while any dialog marked modal is in the page', () => {
    expect(regionKeysBlocked(none, doc(true))).toBe(true);
  });

  it('works as before with nothing over the page', () => {
    expect(regionKeysBlocked(none, doc(false))).toBe(false);
    expect(regionKeysBlocked(none, undefined)).toBe(false);
  });
});
