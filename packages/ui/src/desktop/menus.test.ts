import { describe, expect, it } from 'vitest';
import design from './__fixtures__/design-menus.json';
import { barMenus, deskMenu, dockMenu, iconMenu, itemMenu, startMenu, windowMenu, type BarNow, type ItemNow, type Row } from './menus.js';
import type { AppId } from './windows.js';

/* The design's own menus, read off the running prototype, against ours: every item, in order, its key, and what is off. */

const said = (rows: readonly Row[]): string[] => rows.map((r) => (r === null ? '---' : `${r.label}${r.on ? ' | ✓' : r.note ? ` | ${r.note}` : ''}${r.off ? ' (off)' : ''}`));
const others = [{ id: 's2', name: 'Acme Pilot' }, { id: 's3', name: 'Month End' }];
/** Windows that had something to print when the design's menus were read. */
const HAS_PAGES = new Set<AppId>(['mail', 'calendar', 'browser']);
const now = (front: AppId | null, over: Partial<BarNow> = {}): BarNow => ({
  front, dark: false, bigText: false, full: false, magnified: false, pending: 7, paused: false, picked: false, prints: front !== null && HAS_PAGES.has(front), changed: false, loggedIn: true, canLock: true, canQuit: false,
  others, windows: front ? [{ app: front, front: true }] : [], ...over,
});
/** The prototype leaves a line at the end when no window is open; there is nothing under it to part. */
const tidy = (rows: string[]): string[] => (rows.at(-1) === '---' ? rows.slice(0, -1) : rows);

describe('the menus in the top bar', () => {
  for (const [window, menus] of Object.entries(design.bar)) {
    it(`are the design's with ${window === 'none' ? 'no window' : window} in front`, () => {
      const ours = Object.fromEntries(barMenus(now(window === 'none' ? null : (window as AppId))).map(([name, rows]) => [name, said(rows)]));
      expect(ours).toEqual(Object.fromEntries(Object.entries(menus).map(([name, rows]) => [name, tidy(rows)])));
    });
  }

  it('turn on and change their words with what is so', () => {
    const of = (over: Partial<BarNow>, name: string, front: AppId | null = 'files'): string[] => said(barMenus(now(front, over)).find(([n]) => n === name)![1]);
    expect(of({ paused: true }, 'Agents')).toContain('Resume All Agents');
    expect(of({ dark: true, bigText: true, full: true, magnified: true }, 'View')).toEqual(expect.arrayContaining(['Dark | ✓', 'Larger Text | ✓', 'Leave Full Screen | F11', 'Stop Magnifying | Ctrl Alt +']));
    expect(of({ picked: true, prints: true }, 'File')).toContain('Print… | Ctrl P');
    expect(of({ picked: true }, 'Window')).toContain('New Window | Ctrl Shift N');
    expect(of({ others: [] }, 'Window')).toContain('Next Workspace | Ctrl Alt → (off)');
    expect(of({ loggedIn: false, canLock: false, canQuit: true }, 'File').slice(-2)).toEqual(['Log In', 'Quit LobstackOS']);
  });
});

describe('right-click', () => {
  const item = (key: ItemNow['key'], over: Partial<ItemNow> = {}): string[] => said(itemMenu({ key, name: 'Pipeline', onDesk: false, inDock: true, pinned: true, ...over }));
  const right = design.right as Record<string, string[]>;

  it.each(['lobstack', 'agents', 'files', 'browser', 'mail', 'calendar', 'wallet', 'terminal', 'settings'] as const)('on %s in the dock or Start', (id) => expect(item(id)).toEqual(right[id]));
  it('on an app that is on the desktop, and on ones that are open', () => {
    expect(item('store', { onDesk: true })).toEqual(right['store']);
    expect(item('files', { up: true })).toEqual(right['files open']);
    expect(item('code', { up: true, onDesk: true, inDock: false, projects: ['Northwind Agents', 'Leeds Depot Site', 'Stamp', 'Another'].map((name) => ({ id: name, name })) })).toEqual(right['code open']);
  });
  it('on a window that is only there while something is open in it', () => expect(item('ext', { up: true })).toEqual(['Show | Enter', 'Close']));
  it('on an agent', () => {
    expect(item('ag:1')).toEqual(right['agent']);
    expect(said(itemMenu({ key: 'ag:2', name: 'Codex', onDesk: false, inDock: false, pinned: false, outside: true }))).toEqual(right['outside']);
    expect(item('ag:1', { paused: true })).toContain('Resume');
  });
  it('on the wallpaper, the dock, Start and a window', () => {
    expect(said(deskMenu(false))).toEqual(right['desktop']);
    expect(said(dockMenu({ hides: false, agents: true }))).toEqual(right['dock']);
    expect(said(startMenu(false))).toEqual(right['start']);
    expect(said(windowMenu({ selected: false, filled: false, others }))).toEqual(right['window']);
  });
  it('on what is picked on the desktop', () => {
    const none = { files: 0, folders: 0, apps: 0, fixed: 0 };
    expect(said(iconMenu({ ...none, fixed: 1 }))).toEqual(right['fixed']);
    expect(said(iconMenu({ ...none, apps: 1 }))).toEqual(right['app']);
    expect(said(iconMenu({ ...none, files: 1 }))).toEqual(right['file']);
    expect(said(iconMenu({ ...none, files: 2 }))).toEqual(right['two']);
  });
});
