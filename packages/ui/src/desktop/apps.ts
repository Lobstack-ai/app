import type { AppState, View } from '../state/store.js';
import type { Place } from '../state/app.js';
import type { AppId } from './windows.js';

/**
 * The windows LobstackOS has today, and the one job each owns (the wireframe
 * map, 2026-12-24: one home for each job). A window is only listed once it is
 * real: Files, Mail and the Browser join as they are built.
 */
export interface DeskApp {
  id: AppId;
  name: string;
  /** What it is for, in Start. */
  note: string;
  icon: string;
}

const icon = (name: string): string => `/desktop/${name}.webp`;
export const DESK_APPS: readonly DeskApp[] = [
  { id: 'lobstack', name: 'Lobstack', note: 'Talk to agents, approve, receipts', icon: icon('lobstack') },
  { id: 'agents', name: 'Agents', note: 'Agents, teams and automations', icon: icon('agents') },
  { id: 'files', name: 'Files', note: 'This computer, and what agents made', icon: icon('files') },
  { id: 'browser', name: 'Browser', note: 'Watch agents on the web, and take over', icon: icon('browser') },
  { id: 'code', name: 'Lobstack Code', note: 'Projects, branches and changes', icon: icon('lobstack-code') },
  { id: 'store', name: 'Store', note: 'Add apps and skills', icon: icon('store') },
  { id: 'wallet', name: 'Wallet', note: 'Money agents can use', icon: icon('wallet') },
  { id: 'work', name: 'Work', note: 'What is running, and what it costs', icon: icon('work') },
  { id: 'terminal', name: 'Terminal', note: 'Your shells, and what agents run', icon: icon('terminal') },
  { id: 'settings', name: 'Settings', note: 'Account, permissions, memory, devices', icon: icon('settings') },
];

export const deskApp = (id: AppId): DeskApp => DESK_APPS.find((a) => a.id === id)!;

/** Which window a place belongs to. Going there opens that window. */
export function ownerOf(view: View): AppId {
  switch (view.kind) {
    case 'agents':
    case 'agent':
    case 'teams':
    case 'routines':
    case 'triggers':
      return 'agents';
    case 'library':
    case 'tables':
      return 'files';
    case 'work':
    case 'spend':
    case 'performance':
    case 'jobs':
    case 'runs':
      return 'work';
    case 'apps':
    case 'connectors':
    case 'skills':
      return 'store';
    case 'settings':
      return 'settings';
    default:
      return 'lobstack';
  }
}

export type Places = Record<AppId, Place>;

/** Where each window opens the first time. */
const home: Place = { view: { kind: 'home' } };
export const FIRST_PLACES: Places = {
  lobstack: home,
  agents: { view: { kind: 'agents' } },
  files: { view: { kind: 'library' } },
  work: { view: { kind: 'work' } },
  store: { view: { kind: 'apps' }, apps: { filter: 'all' } },
  // These keep where they are themselves: nothing in the store is about them.
  browser: home,
  code: home,
  wallet: home,
  terminal: home,
  settings: { ...home, settings: null },
};

/** The windows whose place is the store's `view`. */
export const PLACED: ReadonlySet<AppId> = new Set<AppId>(['lobstack', 'agents', 'files', 'work', 'store']);

/** The store's one place, filed under the window that owns it. The same object when nothing moved. */
export function movePlace(places: Places, state: Pick<AppState, 'view' | 'apps'>): Places {
  const app = ownerOf(state.view);
  const now = places[app];
  const next: Place = app === 'store' ? { view: state.view, apps: state.apps ?? { filter: 'all' } } : { view: state.view };
  return now.view === next.view && now.apps === next.apps ? places : { ...places, [app]: next };
}
