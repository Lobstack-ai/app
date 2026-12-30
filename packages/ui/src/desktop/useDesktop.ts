import { useSyncExternalStore } from 'react';

/** Windows need room for more than one of them. Under this the app is the phone's own screens (mobile/). */
export const DESKTOP_MIN_WIDTH = 900;

/** `?layout=page` keeps the single page at any width: the scripts that take pictures of one page at a time. */
export function wantsDesktop(width: number, search: string): boolean {
  return width >= DESKTOP_MIN_WIDTH && new URLSearchParams(search).get('layout') !== 'page';
}

const subscribe = (changed: () => void): (() => void) => {
  globalThis.addEventListener?.('resize', changed);
  return () => globalThis.removeEventListener?.('resize', changed);
};

export function useDesktop(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => wantsDesktop(globalThis.innerWidth, globalThis.location.search),
    () => false,
  );
}

/** Windows; the phone's screens; or, only when the address asks for it, the single page the picture scripts use. */
export type Layout = 'windows' | 'phone' | 'page';

export function layoutFor(width: number, search: string): Layout {
  if (new URLSearchParams(search).get('layout') === 'page') return 'page';
  return wantsDesktop(width, search) ? 'windows' : 'phone';
}

export function useLayout(): Layout {
  return useSyncExternalStore(
    subscribe,
    () => layoutFor(globalThis.innerWidth, globalThis.location.search),
    () => 'page',
  );
}
