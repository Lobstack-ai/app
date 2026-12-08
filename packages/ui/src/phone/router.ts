/**
 * Where the phone is, in the address's hash: `#/home`, `#/thread/th_1`.
 *
 * The hash rather than the store's `view`, because the desktop's views are a
 * desktop's (a rail, a drawer, a canvas) and the phone's are a stack of
 * screens with tabs. The hash also makes every screen reachable by address,
 * which is how the screenshots are taken and how a notification will open
 * one later (N3).
 */
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'login' }
  | { name: 'home' }
  | { name: 'thread'; id: string }
  | { name: 'approvals' }
  | { name: 'approval'; id: string }
  | { name: 'lock' }
  | { name: 'agents' }
  | { name: 'library' }
  | { name: 'devices' };

/** The four screens with a tab. The rest are pushed on top of one. */
export const TABS = ['home', 'approvals', 'agents', 'library'] as const;
export type TabName = (typeof TABS)[number];

const SIMPLE = new Set<Route['name']>(['login', 'home', 'approvals', 'lock', 'agents', 'library', 'devices']);

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [name, id] = parts;
  if ((name === 'thread' || name === 'approval') && id) return { name, id };
  if (name && SIMPLE.has(name as Route['name'])) return { name } as Route;
  return { name: 'login' };
}

export function href(route: Route): string {
  return 'id' in route ? `#/${route.name}/${encodeURIComponent(route.id)}` : `#/${route.name}`;
}

export function go(route: Route): void {
  globalThis.location.hash = href(route);
}

/** Back: the browser's history when there is some, else the tab the screen sits on. */
export function back(fallback: Route): void {
  if (globalThis.history.length > 1) globalThis.history.back();
  else go(fallback);
}

/** The tab a screen belongs to, for the tab bar's highlight. Null hides the bar. */
export function tabOf(route: Route): TabName | null {
  switch (route.name) {
    case 'home':
      return 'home';
    case 'approvals':
      return 'approvals';
    case 'agents':
      return 'agents';
    case 'library':
      return 'library';
    default:
      return null;
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(globalThis.location?.hash ?? ''));
  useEffect(() => {
    const on = (): void => {
      setRoute(parseRoute(globalThis.location.hash));
      globalThis.scrollTo?.(0, 0);
    };
    globalThis.addEventListener('hashchange', on);
    return () => globalThis.removeEventListener('hashchange', on);
  }, []);
  return route;
}
