import { useSyncExternalStore } from 'react';

/** Windows need room for more than one of them. Under this the app is one page with a menu, as it is on a phone. */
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
