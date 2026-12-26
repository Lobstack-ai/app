import { useSyncExternalStore } from 'react';

/** First setup, asked for again in Settings. Nothing that was set up goes. */
let on = false;
const heard = new Set<() => void>();
export function setupAgain(to: boolean): void {
  on = to;
  heard.forEach((h) => h());
}
export const useSetupAgain = (): boolean =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => on,
    () => false,
  );
