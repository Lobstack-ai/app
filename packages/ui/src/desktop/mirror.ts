import { useEffect } from 'react';
import type { ScreensState } from '@harness/core';
import type { Actions } from '../state/app.js';
import { kept } from './kept.js';

/** While both screens show the same, someone may be watching: agents' questions stay off them and wait in Approvals. */
export const mirrorPrefs = kept('harness.mirror', { hide: true });
let same = false;
export const sawScreens = (s: ScreensState): void => void (same = s.mode === 'same' && s.screens.length > 1);
export const beingWatched = (): boolean => same && mirrorPrefs.get().hide;
/** Looked at when LobstackOS opens, and each time a screen comes or goes: that changes the size of ours, or its window. */
export function useMirror(actions: Actions): void {
  useEffect(() => {
    let last = 0;
    const look = (): void => {
      if (Date.now() - last < 30_000) return;
      last = Date.now();
      void actions.transport.request('machine.screens', {}).then(sawScreens, () => undefined);
    };
    look();
    globalThis.addEventListener('resize', look);
    return () => globalThis.removeEventListener('resize', look);
  }, [actions]);
}
