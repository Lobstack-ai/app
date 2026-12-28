import type { Bot, FileDrive, FileEntry, FilePlace } from '@harness/core';
import type { Glyph } from '../../glyphs.js';
import { inside, nameOf } from './look.js';
import { PLACE_ICON } from './Pick.js';

/**
 * Where the Files window can be. A folder of this computer is its own path;
 * the rest have a name of their own, `@` first, which no path starts with.
 */
export type Place = string;
export const TOP: Place = '@top';
export const RECENTS: Place = '@recents';
export const SEEN: Place = '@seen';
export const MADE: Place = '@made';
export const AGENTS: Place = '@agents';
export const APPS: Place = '@apps';
export const TRASH: Place = '@trash';
export const agentPlace = (id: string): Place => `@agent:${id}`;
export const agentAt = (p: Place): string | null => (p.startsWith('@agent:') ? p.slice(7) : null);
export const isPath = (p: Place): boolean => !p.startsWith('@');

export interface World {
  /** This computer's own name. */
  name: string;
  places: readonly FilePlace[];
  drives: readonly FileDrive[];
  free: number | null;
  bots: readonly Bot[];
}
export const pathOf = (w: World, id: FilePlace['id']): string | null => w.places.find((x) => x.id === id)?.path ?? null;
export const homeOf = (w: World): string | null => pathOf(w, 'home');
export const driveOf = (w: World, path: string): FileDrive | null => w.drives.find((d) => inside(path, d.path)) ?? null;

/** What a place is called. */
export function labelOf(w: World, p: Place): string {
  const bot = agentAt(p);
  if (bot) return w.bots.find((b) => b.id === bot)?.name ?? 'An agent';
  if (!isPath(p)) return { [TOP]: w.name, [RECENTS]: 'Recents', [SEEN]: 'Agents Can See', [MADE]: 'Made by Agents', [AGENTS]: 'Agents', [APPS]: 'Apps', [TRASH]: 'Trash' }[p] ?? '';
  const known = w.places.find((x) => x.path === p);
  if (known) return known.id === 'computer' ? 'System' : known.name;
  return w.drives.find((d) => d.path === p)?.name ?? nameOf(p);
}
/** The place's own drawing, or null for a plain folder. */
export function iconOf(w: World, p: Place): Glyph | null {
  if (!isPath(p)) return ({ [TOP]: 'desk', [AGENTS]: 'folder', [APPS]: 'apps', [TRASH]: 'trash' } as Record<string, Glyph>)[p] ?? null;
  const known = w.places.find((x) => x.path === p);
  if (known) return known.id === 'computer' ? 'lock' : PLACE_ICON[known.id];
  return w.drives.some((d) => d.path === p) ? 'usb' : null;
}

/** The steps to a place, from the top of the computer. */
export function chainOf(w: World, p: Place): Place[] {
  if (p === TOP) return [TOP];
  if (agentAt(p)) return [TOP, AGENTS, p];
  if (!isPath(p)) return [TOP, p];
  const starts = [homeOf(w), pathOf(w, 'shared'), ...w.drives.map((d) => d.path), pathOf(w, 'computer')].filter((x): x is string => x !== null && inside(p, x));
  const from = starts[0] ?? p;
  const out = [p];
  for (let at = p; at !== from && at.length > from.length; ) {
    const cut = Math.max(at.lastIndexOf('/'), at.lastIndexOf('\\'));
    let up = at.slice(0, cut);
    if (up.length < from.length) up = from;
    if (!up || up === at) break;
    out.unshift(up);
    at = up;
  }
  return [TOP, ...out];
}
export const upFrom = (w: World, p: Place): Place | null => {
  if ([RECENTS, SEEN, MADE].includes(p)) return null;
  const c = chainOf(w, p);
  return c.length > 1 ? c.at(-2)! : null;
};

/** What a place says about itself, under the tools. */
export function noteOf(w: World, p: Place, locked: boolean): { i: Glyph; text: string; info?: boolean } | null {
  if (p === TOP) return { i: 'lock', text: 'The top of this computer' };
  if (p === AGENTS) return { i: 'lock', text: 'One folder per agent. Each agent can always use its own' };
  if (p === APPS) return { i: 'lock', text: 'Installed apps and agents. Only the Store changes these' };
  if (locked && isPath(p)) return { i: 'lock', text: 'The computer itself. Nobody can change it here, not even agents' };
  const shared = pathOf(w, 'shared');
  if (p === shared) return { i: 'users', text: 'Everyone who uses this computer', info: true };
  return null;
}

const CORE = ['home', 'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos', 'shared', 'computer'];
/** LobstackOS uses this folder, so it stays where it is, with its name. */
export const stays = (w: World, path: string): boolean => w.places.some((x) => x.path === path && CORE.includes(x.id)) || w.drives.some((d) => d.path === path);

/** Home's own folders in the design's order, then the rest by name. */
export function inTree(w: World, folders: readonly FileEntry[]): FileEntry[] {
  const order = w.places.map((x) => x.path);
  const rank = (e: FileEntry): number => {
    const i = order.indexOf(e.path);
    return i < 0 ? order.length : i;
  };
  return [...folders].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}
