import { useSyncExternalStore } from 'react';

/** The wallpaper: Drift in the design's colors, two more, or the person's own picture. Kept on this device. */
export const WALLS = [
  ['fold', 'Drift'],
  ['sea', 'Drift, Sea'],
  ['rose', 'Drift, Rose'],
  ['sand', 'Drift, Sand'],
  ['silver', 'Drift, Silver'],
  ['dusk', 'Dusk'],
  ['graphite', 'Graphite'],
] as const;
export type Wall = (typeof WALLS)[number][0] | 'own';

const KEY = 'harness.wall';
const OWN = 'harness.wall.own';
const listeners = new Set<() => void>();
const read = (): Wall => {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    if (v === 'own') return globalThis.localStorage?.getItem(OWN) ? 'own' : 'fold';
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

let picture: string | null = ((): string | null => {
  try {
    return globalThis.localStorage?.getItem(OWN) ?? null;
  } catch {
    return null;
  }
})();
/** The person's own picture, as a data address. */
export const useOwnWall = (): string | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => picture,
    () => null,
  );

/** Make a picture the wallpaper. It is made no bigger than a screen, and never leaves this computer. */
export async function ownWall(file: File): Promise<void> {
  picture = await smaller(file, 2560);
  try {
    globalThis.localStorage?.setItem(OWN, picture);
  } catch {
    // Too big to keep: it lasts until the app closes.
  }
  setWall('own');
}

/** A picture, no wider or taller than `most`. Throws for a file that isn't one. */
export async function smaller(file: File, most: number): Promise<string> {
  const from = await createImageBitmap(file);
  const k = Math.min(1, most / Math.max(from.width, from.height));
  const to = document.createElement('canvas');
  to.width = Math.round(from.width * k);
  to.height = Math.round(from.height * k);
  to.getContext('2d')!.drawImage(from, 0, 0, to.width, to.height);
  from.close();
  return to.toDataURL('image/jpeg', 0.86);
}
