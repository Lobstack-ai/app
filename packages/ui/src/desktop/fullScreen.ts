import { useEffect, useSyncExternalStore } from 'react';
import { isDesktopShell, windowAction, windowIsFullScreen } from '../lib/platform.js';

/**
 * LobstackOS over the whole screen.
 *
 * In the app it opens that way, as the design does, and remembers when it was
 * left that way with F11. In a browser the page may only do it on a press, so
 * there it waits for one.
 */
const KEY = 'harness.window';
let full = false;
const heard = new Set<() => void>();
const now = (to: boolean): void => {
  if (to === full) return;
  full = to;
  heard.forEach((h) => h());
};

export const useFullScreen = (): boolean =>
  useSyncExternalStore((h) => {
    heard.add(h);
    return () => heard.delete(h);
  }, () => full);

const wantsWindow = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(KEY) === 'yes';
  } catch {
    return false;
  }
};

export async function toggleFullScreen(): Promise<void> {
  if (!isDesktopShell()) {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen?.().catch(() => undefined);
    return;
  }
  await windowAction('toggle_fullscreen');
  const to = await windowIsFullScreen();
  if (to === null) return;
  now(to);
  try {
    globalThis.localStorage?.setItem(KEY, to ? 'no' : 'yes');
  } catch {
    // It opens over the whole screen next time.
  }
}

/** Once, by the desktop: open over the whole screen, and keep up with the system changing it. */
export function useOpensFull(): void {
  useEffect(() => {
    if (!isDesktopShell()) {
      const read = (): void => now(document.fullscreenElement !== null);
      document.addEventListener('fullscreenchange', read);
      return () => document.removeEventListener('fullscreenchange', read);
    }
    let live = true;
    const read = async (): Promise<void> => {
      const is = await windowIsFullScreen();
      if (live && is !== null) now(is);
    };
    void (async () => {
      const is = await windowIsFullScreen();
      if (is === false && !wantsWindow()) await windowAction('toggle_fullscreen');
      await read();
    })();
    const resized = (): void => void read();
    globalThis.addEventListener('resize', resized);
    return () => {
      live = false;
      globalThis.removeEventListener('resize', resized);
    };
  }, []);
}
