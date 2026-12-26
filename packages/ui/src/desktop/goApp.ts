import { useSyncExternalStore } from 'react';
import type { AppId } from './windows.js';

/** Brings a window forward from anywhere. For the windows that aren't a place in the store. */
let ask: { app: AppId | null; seq: number } = { app: null, seq: 0 };
const heard = new Set<() => void>();
export function goApp(app: AppId): void {
  ask = { app, seq: ask.seq + 1 };
  heard.forEach((h) => h());
}
export const useGoApp = (): typeof ask =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => ask,
  );
