import { useSyncExternalStore } from 'react';
import { isDesktopShell, windowAction, windowIsFullScreen } from '../lib/platform.js';

/**
 * LobstackOS over the whole screen.
 *
 * The app opens that way and remembers when F11 left it (chrome.rs). In a
 * browser the page may only do it on a press, so there it waits for one.
 *
 * Everything here works without the desktop: the setup, the lock screen, and
 * the screens that say the app could not start need a way out just as much.
 */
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
  }, () => full, () => false);

const read = async (): Promise<void> => {
  if (!isDesktopShell()) return now(document.fullscreenElement !== null);
  const is = await windowIsFullScreen();
  if (is !== null) now(is);
};

export async function toggleFullScreen(): Promise<void> {
  if (!isDesktopShell()) {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen?.().catch(() => undefined);
    return;
  }
  await windowAction('toggle_fullscreen');
  await read();
}

/** Once, before anything is drawn (main.tsx): F11 anywhere, and keep up with the system changing it. */
export function watchFullScreen(): void {
  globalThis.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'F11' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void toggleFullScreen();
    },
    true,
  );
  document.addEventListener('fullscreenchange', () => void read());
  globalThis.addEventListener('resize', () => void read());
  void read();
}
