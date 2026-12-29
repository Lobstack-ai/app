import { useSyncExternalStore } from 'react';

/** The wallpapers in the box, by set, and the person's own picture. Which one is kept on this device. */
export type WallSet = 'Drift' | 'Live' | 'Code' | 'Galactic' | '3D' | 'Anime' | 'Manga' | 'Pixel' | 'Robotics' | 'Nature';
export type LiveId = 'live-rain' | 'live-stars' | 'live-currents' | 'live-tide';
export interface WallInfo {
  id: string;
  name: string;
  set: WallSet;
  line: string;
  /** What is written on it is light, or dark, whatever the theme. Unset: it has a light and a dark of its own. */
  ink?: 'light' | 'dark';
}
const drift = (id: string, name: string, line = 'Silk ribbons, in light and dark'): WallInfo => ({ id, name, set: 'Drift', line });
const art = (id: string, name: string, set: WallSet, line: string, ink: 'light' | 'dark' = 'light'): WallInfo => ({ id, name, set, line, ink });
export const GALLERY: readonly WallInfo[] = [
  drift('fold', 'Drift'),
  drift('sea', 'Drift, Sea'),
  drift('rose', 'Drift, Rose'),
  drift('sand', 'Drift, Sand'),
  drift('silver', 'Drift, Silver'),
  drift('dusk', 'Dusk', 'Evening over the hills'),
  drift('graphite', 'Graphite', 'Plain and quiet'),
  art('live-rain', 'Digital Rain', 'Live', 'Falling code, drawn as you watch'),
  art('live-stars', 'Slow Stars', 'Live', 'Drifting through open space'),
  art('live-currents', 'Currents', 'Live', 'Moves in your accent color'),
  art('live-tide', 'Tide', 'Live', 'Lines that rise and fall in your accent color'),
  art('glass-code', 'Glass Code', 'Code', 'Sheets of glass with code etched in them'),
  art('green-rain', 'Green Rain', 'Code', 'Digital rain in a dark hall'),
  art('copper-city', 'Copper City', 'Code', 'A circuit board, seen as a city at night'),
  art('rain-city', 'Rain City', 'Code', 'Cold rain made of light'),
  art('ringed-world', 'Ringed World', 'Galactic', 'A quiet planet and its rings'),
  art('nebula', 'Nebula', 'Galactic', 'Dust and new stars'),
  art('event-horizon', 'Event Horizon', 'Galactic', 'Light bending round the dark'),
  art('first-orbit', 'First Orbit', 'Galactic', 'Dawn, from above it'),
  art('clay-forms', 'Clay Forms', '3D', 'Soft shapes in morning light', 'dark'),
  art('glass-ribbon', 'Glass Ribbon', '3D', 'One long ribbon of glass', 'dark'),
  art('chrome-tide', 'Chrome Tide', '3D', 'A sea of liquid metal'),
  art('tiny-town', 'Tiny Town', '3D', 'A small street, floating'),
  art('after-rain', 'After the Rain', 'Anime', 'A railway crossing at dusk'),
  art('sea-train', 'Sea Train', 'Anime', 'A train across shallow water', 'dark'),
  art('falling-star', 'Falling Star', 'Anime', 'A rooftop on a clear night'),
  art('sky-harbor', 'Sky Harbor', 'Anime', 'Ships among the clouds'),
  art('ink-storm', 'Ink Storm', 'Manga', 'A great wave in black ink', 'dark'),
  art('giant-at-rest', 'Giant at Rest', 'Manga', 'An old machine, asleep in the grass', 'dark'),
  art('rainy-alley', 'Rainy Alley', 'Manga', 'Lanterns and wet stone, in ink'),
  art('pixel-harbor', 'Pixel Harbor', 'Pixel', 'A harbor town, one square at a time'),
  art('steady-hand', 'Steady Hand', 'Robotics', 'A robot arm, holding a glass sphere'),
  art('low-cloud', 'Low Cloud', 'Nature', 'Ridges in the mist'),
  art('deep-water', 'Deep Water', 'Nature', 'Light, from far below'),
  art('paper-hills', 'Paper Hills', 'Nature', 'Hills cut from paper'),
];
export const WALL_SETS: readonly WallSet[] = [...new Set(GALLERY.map((w) => w.set))];
/** The first few, for a short row of them. */
export const WALLS: ReadonlyArray<readonly [Wall, string]> = GALLERY.filter((w) => w.set === 'Drift').map((w) => [w.id, w.name] as const);
export type Wall = string;
const BY_ID = new Map(GALLERY.map((w) => [w.id, w]));
export const wallInfo = (id: string): WallInfo | undefined => BY_ID.get(id);
export const isLive = (id: string): id is LiveId => id.startsWith('live-');
/** A picture that came with LobstackOS, whole or small. Null: it is drawn, or has a light and a dark of its own. */
export const wallFile = (id: string, small = false): string | null => (BY_ID.get(id)?.ink && !isLive(id) ? `/walls/${id}${small ? '-s' : ''}.webp` : null);

const KEY = 'harness.wall';
const OWN = 'harness.wall.own';
const listeners = new Set<() => void>();
const read = (): Wall => {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    if (v === 'own') return globalThis.localStorage?.getItem(OWN) ? 'own' : 'fold';
    return v && BY_ID.has(v) ? v : 'fold';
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
