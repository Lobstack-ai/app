import { useSyncExternalStore } from 'react';
import type { AppId } from './windows.js';

/** Open one of the desktop's windows from something that isn't on the desktop itself. */
let ask: { app: AppId | null; seq: number } = { app: null, seq: 0 };
const heard = new Set<() => void>();
export const askApp = (app: AppId): void => {
  ask = { app, seq: ask.seq + 1 };
  heard.forEach((h) => h());
};
export const useAskedApp = (): typeof ask =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => ask,
    () => ask,
  );
