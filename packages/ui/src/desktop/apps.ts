import type { AppState, View } from '../state/store.js';
import type { Place } from '../state/app.js';
import type { AppId } from './windows.js';

/** Every window in LobstackOS, and the one job each owns (the wireframe map, 2026-12-24: one home for each job). */
export interface DeskApp {
  id: AppId;
  name: string;
  /** What it is for, in Start. */
  note: string;
  icon: string;
  /** Opened by what it shows, never by name: it isn't in Start or search. */
  quiet?: boolean;
}

const icon = (name: string): string => `/desktop/${name}.webp`;
/** In the dock's order. The last two open from Start, the desktop or another window, as in the design. */
export const DESK_APPS: readonly DeskApp[] = [
  { id: 'lobstack', name: 'Lobstack', note: 'Talk to agents, approve, receipts', icon: icon('lobstack') },
  { id: 'agents', name: 'Agents', note: 'Agents, teams and automations', icon: icon('agents') },
  { id: 'files', name: 'Files', note: 'This computer, and what agents made', icon: icon('files') },
  { id: 'browser', name: 'Browser', note: 'Watch agents on the web, and take over', icon: icon('browser') },
  { id: 'store', name: 'Store', note: 'Get apps and skills', icon: icon('store') },
  { id: 'mail', name: 'Mail', note: 'Your email, with agents beside it', icon: icon('mail') },
  { id: 'calendar', name: 'Calendar', note: 'Your week, and what agents propose', icon: icon('calendar') },
  { id: 'wallet', name: 'Wallet', note: 'Money agents can use', icon: icon('wallet') },
  { id: 'terminal', name: 'Terminal', note: 'Your shells, and what agents run', icon: icon('terminal') },
  { id: 'settings', name: 'Settings', note: 'Account, permissions, memory, devices', icon: icon('settings') },
  { id: 'work', name: 'Work', note: 'What is running, and what it costs', icon: icon('work') },
  { id: 'code', name: 'Lobstack Code', note: 'Projects, branches and changes', icon: icon('lobstack-code') },
  { id: 'markets', name: 'Markets', note: 'Agents that trade at accounts you connect', icon: icon('markets') },
  { id: 'review', name: 'Review', note: 'What an agent changed', icon: icon('lobstack-code'), quiet: true },
];
/** Windows a file opens in. Not in Start, as in the design: a file opens them. Minimized, one waits in the dock. */
const VIEWER_APPS: readonly DeskApp[] = (['viewer', 'viewer2', 'viewer3', 'viewer4'] as const).map((id) => ({ id, name: 'Viewer', note: 'Shows a file', icon: icon('files') }));
export const DOCK_APPS: readonly AppId[] = ['lobstack', 'agents', 'files', 'browser', 'store', 'mail', 'calendar', 'wallet', 'terminal', 'settings'];
/** Start's pinned apps, six to a row. */
export const PINNED: readonly AppId[] = ['lobstack', 'files', 'browser', 'mail', 'calendar', 'store', 'wallet', 'work', 'agents', 'code', 'terminal', 'settings'];
/** The design's own name for each window, which its styles go by. */
export const WIN_ID: Record<AppId, string> = {
  lobstack: 'win-lob',
  agents: 'win-agents',
  files: 'win-files',
  browser: 'win-browser',
  store: 'win-store',
  mail: 'win-mail',
  calendar: 'win-cal',
  wallet: 'win-wallet',
  terminal: 'win-term',
  settings: 'win-settings',
  work: 'win-work',
  code: 'win-lobapp',
  review: 'win-review',
  markets: 'win-ext',
  ext: 'win-web',
  viewer: 'win-viewer',
  viewer2: 'win-viewer-2',
  viewer3: 'win-viewer-3',
  viewer4: 'win-viewer-4',
};

/** A window called by what is in it: a Viewer has its file's name. */
const called: Partial<Record<AppId, string>> = {};
export const nameWindow = (id: AppId, name: string): void => void (called[id] = name);
/** The window for apps from the web goes by the name of the one in it. It is not in Start: its apps are. */
let ext: DeskApp = { id: 'ext', name: 'App', note: 'A site in a window of its own', icon: icon('browser') };
export const setExtApp = (app: { name: string; icon: string | null }): void => void (ext = { ...ext, name: app.name, icon: app.icon ?? icon('browser') });
export const deskApp = (id: AppId): DeskApp => {
  const app = id === 'ext' ? ext : [...DESK_APPS, ...VIEWER_APPS].find((a) => a.id === id)!;
  return called[id] ? { ...app, name: called[id] } : app;
};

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
  mail: home,
  calendar: home,
  code: home,
  review: home,
  markets: home,
  viewer: home,
  viewer2: home,
  viewer3: home,
  viewer4: home,
  ext: home,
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
