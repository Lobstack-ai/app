import { useSyncExternalStore } from 'react';

/** The wallpaper: Drift, in the design's four colors. Kept on this device. */
export const WALLS = [
  ['fold', 'Drift'],
  ['sea', 'Drift, Sea'],
  ['rose', 'Drift, Rose'],
  ['sand', 'Drift, Sand'],
] as const;
export type Wall = (typeof WALLS)[number][0];

const KEY = 'harness.wall';
const listeners = new Set<() => void>();
const read = (): Wall => {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return WALLS.find(([id]) => id === v)?.[0] ?? 'fold';
  } catch {
    return 'fold';
  }
};
let now = read();

export function setWall(wall: Wall): void {
  now = wall;
  try {
    globalThis.localStorage?.setItem(KEY, wall);
  } catch {
    // It lasts until the app closes, then.
  }
  for (const l of listeners) l();
}

export const useWall = (): Wall =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => now,
    () => 'fold' as const,
  );
