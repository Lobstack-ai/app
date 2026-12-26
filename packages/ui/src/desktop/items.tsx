import { createContext, useContext } from 'react';
import { astacProgram, botRuntime, outsideAgentId } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { BotSigil } from '../components/Sigil.js';
import { DESK_APPS, deskApp } from './apps.js';
import { AppTile } from './AppTile.js';
import { gridOf, nearestFree, type Cell } from './deskGrid.js';
import { AppIcon } from './p.js';
import { mayDock, placed, setIn, usePlaced, type ItemKey, type Placed, type Shelf } from './placed.js';
import { deskCells, deskPrefs } from './prefs.js';
import { command } from './shell/command.js';
import type { AppId, Desk } from './windows.js';

/** One thing that can be kept in the dock, in Start or on the desktop: an app, an app from the Store, or an agent. */
export interface Item {
  key: ItemKey;
  name: string;
  kind: 'app' | 'store' | 'agent';
  /** `radius` only where the design rounds an app more than a quarter. */
  icon: (size: number, radius?: number) => JSX.Element;
  open: () => void;
}
export const agentKey = (id: string): ItemKey => `ag:${id}`;
export const idOf = (key: ItemKey): string => key.slice(3);

/** The windows there are, for whoever needs to say "Open" or "Show". */
export const DeskScope = createContext<Desk | null>(null);

export function useItems(): { item: (key: ItemKey) => Item | null; all: Item[] } {
  const state = useAppState();
  const actions = useActions();
  const item = (key: ItemKey): Item | null => {
    if (key.startsWith('ag:')) {
      const bot = state.bots.find((b) => b.id === idOf(key) && !b.archived);
      if (!bot) return null;
      return {
        key,
        name: bot.name,
        kind: 'agent',
        icon: (size) => <BotSigil id={bot.id} name={bot.name} size={size} />,
        open: () => {
          command('open:lobstack');
          void actions.openBot(bot.id);
        },
      };
    }
    if (key.startsWith('st:')) {
      const c = state.connectors.find((x) => x.id === idOf(key));
      if (!c) return null;
      const name = state.catalog.find((e) => e.kind === c.kind)?.label ?? c.label.split(' — ')[0]!;
      return { key, name, kind: 'store', icon: (size) => <AppTile kind={c.kind} size={size} />, open: () => actions.store.openApps({ filter: 'all', page: { kind: 'app', connectorId: c.id } }) };
    }
    const app = deskApp(key as AppId);
    return app ? { key, name: app.name, kind: 'app', icon: (size, radius) => <AppIcon src={app.icon} size={size} {...(radius ? { radius } : {})} />, open: () => command(`open:${app.id}`) } : null;
  };
  const keys: ItemKey[] = [...DESK_APPS.filter((a) => !a.quiet).map((a) => a.id), ...state.connectors.map((c): ItemKey => `st:${c.id}`)];
  return { item, all: keys.map(item).filter((x): x is Item => x !== null).sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Put it there, take it away, or move it; each says so and can be undone. */
export interface Placing {
  now: Placed;
  has: (shelf: Shelf, key: ItemKey) => boolean;
  put: (shelf: Shelf, key: ItemKey, on: boolean, at?: number) => void;
  onDesk: (key: ItemKey, cell?: Cell) => void;
}
export function usePlacing(): Placing {
  const state = useAppState();
  const actions = useActions();
  const company = state.activeWorkspaceId ?? '';
  const now = usePlaced(company);
  const { item } = useItems();
  const has = (shelf: Shelf, key: ItemKey): boolean => now[shelf].includes(key);
  const say = (words: string, undo: () => void): void => actions.store.toast('info', words, { label: 'Undo', run: undo });
  const put: Placing['put'] = (shelf, key, on, at) => {
    if (shelf === 'dock' && on && !mayDock(key)) return;
    const was = placed.get(company)[shelf];
    placed.set(company, { [shelf]: setIn(was, key, on, at) });
    if (was.includes(key) === on) return;
    const name = item(key)?.name ?? 'It';
    const words = {
      dock: on ? `${name} stays in the dock` : `${name} is out of the dock`,
      pins: on ? `${name} is pinned to Start` : `${name} is off your pins. It’s still in All Apps`,
      desk: on ? `${name} is on the desktop` : `${name} is off the desktop. It’s still installed`,
    }[shelf];
    say(key.startsWith('ag:') && shelf === 'desk' && !on ? `${name} is off the desktop. It’s still in Agents` : words, () => placed.set(company, { [shelf]: was }));
  };
  const onDesk: Placing['onDesk'] = (key, cell) => {
    const there = placed.get(company).desk.includes(key);
    deskPrefs.set({ icons: true, ...(cell ? { inOrder: false } : {}) });
    if (cell) {
      const { cells } = deskCells.get();
      const id = iconId(key);
      const taken = new Set(Object.entries(cells).filter(([k]) => k !== id).map(([, c]) => String(c)));
      const g = gridOf(deskPrefs.get().size, { w: innerWidth, h: innerHeight });
      const to = taken.has(String(cell)) ? nearestFree(g, cell, taken) : cell;
      if (to) deskCells.set({ cells: { ...cells, [id]: to } });
    }
    if (!there) put('desk', key, true);
    else if (!cell) actions.store.toast('info', `${item(key)?.name ?? 'It'} is already on the desktop`);
  };
  return { now, has, put, onDesk };
}
export const iconId = (key: ItemKey): string => `app:${key}`;

/** A coding program of its own, like Claude Code or Codex: its code is in Lobstack Code, not on a sheet. */
export const isOutside = (bot: Parameters<typeof botRuntime>[0]): boolean => {
  const runtime = botRuntime(bot);
  return outsideAgentId(runtime) !== null || astacProgram(runtime) !== null;
};
export const useDeskNow = (): Desk | null => useContext(DeskScope);
