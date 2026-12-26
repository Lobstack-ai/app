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

export const DESK_APPS: readonly DeskApp[] = [
  { id: 'lobstack', name: 'Lobstack', note: 'Talk to agents and approve', icon: '/desktop/lobstack.webp' },
  { id: 'agents', name: 'Agents', note: 'Agents, teams and automations', icon: '/desktop/agents.webp' },
  { id: 'library', name: 'Library', note: 'Everything agents have made', icon: '/desktop/library.webp' },
  { id: 'work', name: 'Work', note: 'What agents did and what it cost', icon: '/desktop/work.webp' },
  { id: 'store', name: 'Store', note: 'Add apps and skills', icon: '/desktop/store.webp' },
  { id: 'settings', name: 'Settings', note: 'This computer, permissions and memory', icon: '/desktop/settings.webp' },
];

export const deskApp = (id: AppId): DeskApp => DESK_APPS.find((a) => a.id === id)!;

/** Which window a place belongs to. Going there opens that window. */
export function ownerOf(view: View): AppId {
  switch (view.kind) {
    case 'agents':
    case 'teams':
    case 'routines':
    case 'triggers':
      return 'agents';
    case 'library':
    case 'tables':
      return 'library';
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
export const FIRST_PLACES: Places = {
  lobstack: { view: { kind: 'home' } },
  agents: { view: { kind: 'agents' } },
  library: { view: { kind: 'library' } },
  work: { view: { kind: 'spend' } },
  store: { view: { kind: 'apps' }, apps: { filter: 'all' } },
  settings: { view: { kind: 'home' }, settings: { section: 'general' } },
};

/** The store's one place, filed under the window that owns it. The same object when nothing moved. */
export function movePlace(places: Places, state: Pick<AppState, 'view' | 'apps'>): Places {
  const app = ownerOf(state.view);
  const now = places[app];
  const next: Place = app === 'store' ? { view: state.view, apps: state.apps ?? { filter: 'all' } } : { view: state.view };
  return now.view === next.view && now.apps === next.apps ? places : { ...places, [app]: next };
}
