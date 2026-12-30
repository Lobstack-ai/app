import { useSyncExternalStore } from 'react';

/** Where the Files window was asked to go: a folder from the desktop, what agents made, or the Trash. */
type Ask = { path: string | null; /** One thing in it, picked. */ pick?: string; made: boolean; trash: boolean; seq: number };
let ask: Ask = { path: null, made: false, trash: false, seq: 0 };
const subs = new Set<() => void>();
const set = (next: Omit<Ask, 'seq'>): void => {
  ask = { ...next, seq: ask.seq + 1 };
  subs.forEach((f) => f());
};
export const filesAt = {
  folder: (path: string): void => set({ path, made: false, trash: false }),
  /** One file, picked in the folder it is in. */
  show: (path: string): void => {
    const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    const up = path.slice(0, cut);
    set({ path: /^[A-Za-z]:$/.test(up) ? `${up}\\` : up || '/', pick: path, made: false, trash: false });
  },
  made: (): void => set({ path: null, made: true, trash: false }),
  trash: (): void => set({ path: null, made: false, trash: true }),
};
/** Something on disk was made, renamed or moved here: whoever shows a folder reads it again. */
let changes = 0;
const watchers = new Set<() => void>();
export const filesChanged = (): void => {
  changes += 1;
  watchers.forEach((f) => f());
};
export function useFilesChanged(): number {
  return useSyncExternalStore(
    (f) => {
      watchers.add(f);
      return () => watchers.delete(f);
    },
    () => changes,
    () => changes,
  );
}

export function useFilesAt(): Ask {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => ask,
    () => ask,
  );
}
