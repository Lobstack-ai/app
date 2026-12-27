import { useEffect, useRef, useSyncExternalStore } from 'react';
import { homeSpaceOf, MAIN_SPACE, type Id, type MethodParams, type SpacesState, type SpaceView } from '@harness/core';
import type { Transport } from '../client/transport.js';
import { setWall, WALLS, type Wall } from './wallpaper.js';

/**
 * The desktop's workspaces, one copy for everything that draws them. What a
 * workspace holds agents to is the service's (core space.ts); which one the
 * person is in is this window's.
 */
const MAIN: SpaceView = { id: MAIN_SPACE, name: 'Everyday', wall: 'fold', folder: null, botIds: null, budgetUsd: 0, keep: false, hush: 'all', closedAt: null, createdAt: '', spentUsd: 0 };
const KEY = 'harness.spaces';
let state: SpacesState = kept() ?? { spaces: [MAIN], closed: [], threads: {} };
let at: Id = MAIN_SPACE;
let loaded = false;
const heard = new Set<() => void>();
const say = (): void => heard.forEach((h) => h());
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};

/** What they were last time, so the desktop is right before the service answers. */
function kept(): SpacesState | null {
  try {
    const got = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as SpacesState | null;
    return got?.spaces?.[0]?.id === MAIN_SPACE ? { spaces: got.spaces, closed: got.closed ?? [], threads: got.threads ?? {} } : null;
  } catch {
    return null;
  }
}
export function putSpaces({ spaces, closed, threads }: SpacesState): void {
  state = { spaces, closed, threads };
  loaded = true;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
  } catch {
    /* Asked for again next time. */
  }
  say();
}

export const spacesNow = (): SpacesState => state;
export const useSpaces = (): SpacesState => useSyncExternalStore(hear, spacesNow, spacesNow);
/** Whether the service has said what there is, not only this window's memory of it. */
export const spacesLoaded = (): boolean => loaded;

const find = (id: Id): SpaceView | undefined => state.spaces.find((s) => s.id === id) ?? state.closed.find((s) => s.id === id);
/** The workspace the person is in. */
export const here = (): SpaceView => state.spaces.find((s) => s.id === at) ?? state.spaces[0] ?? MAIN;
export const useHere = (): SpaceView => useSyncExternalStore(hear, here, here);
export function goHere(id: Id): void {
  if (at === id) return;
  at = id;
  say();
}

export const isMain = (s: { id: Id }): boolean => s.id === MAIN_SPACE;
export const worksHere = (s: SpaceView, botId: Id): boolean => !s.botIds || s.botIds.includes(botId);
/** Where a conversation started now belongs. Nothing said: the service puts it with the agent's own. */
export function startedIn(botId: Id): { spaceId?: Id } {
  const s = here();
  return !isMain(s) && worksHere(s, botId) ? { spaceId: s.id } : {};
}
/** The workspace a conversation is in, open or closed. */
export const spaceOf = (threadId: Id | null | undefined, botId?: Id): SpaceView =>
  (threadId && state.threads[threadId] && find(state.threads[threadId]!)) || (threadId ? null : botId ? find(homeSpaceOf(botId, state.spaces)) : null) || state.spaces[0] || MAIN;

/** Whether an agent's question may open in the top bar here. It is in Approvals either way. */
export function mayInterrupt(botId: Id, money: boolean): boolean {
  const s = here();
  return s.hush === 'all' || (s.hush === 'here' && worksHere(s, botId)) || (s.hush === 'money' && money);
}

export const dollars = (n: number, cents = 2): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents })}`;
/** The wallpaper fewest workspaces have. */
export function quietWall(spaces: readonly SpaceView[]): Wall {
  const uses = (w: string): number => spaces.filter((s) => s.wall === w).length;
  return [...WALLS].sort(([a], [b]) => uses(a) - uses(b))[0]![0];
}

/* ---------------- the service ---------------- */

export async function loadSpaces(transport: Transport): Promise<void> {
  try {
    putSpaces(await transport.request('space.list', {}));
  } catch {
    /* An older service has none: the first one is enough. */
  }
}
/** Change one, or make one. Says what is wrong by throwing. */
export async function saveSpace(transport: Transport, change: MethodParams['space.save']): Promise<Id> {
  const { id, ...now } = await transport.request('space.save', change);
  putSpaces(now);
  return id;
}
/** Paint this workspace's wallpaper. */
export const paintHere = (): void => setWall(here().wall as Wall);

/**
 * Where a window is, kept apart in each workspace: the window is one, and each
 * workspace finds it where it left it. `put` gets what this one had, if any.
 */
export function usePerSpace<T>(now: T, put: (was: T | undefined, space: SpaceView) => void): void {
  const s = useHere();
  const kept = useRef(new Map<Id, T>());
  const last = useRef({ id: s.id, now });
  const how = useRef(put);
  how.current = put;
  useEffect(() => {
    if (last.current.id === s.id) return;
    kept.current.set(last.current.id, last.current.now);
    last.current.id = s.id;
    how.current(kept.current.get(s.id), here());
  }, [s.id]);
  useEffect(() => {
    if (last.current.id === s.id) last.current.now = now;
  });
}
