import { useSyncExternalStore } from 'react';

/** An automation's steps and what it did, or one run of its steps, over the desktop. */
export type RecipeOf = { kind: 'routine' | 'trigger' | 'run'; id: string };
let now: RecipeOf | null = null;
const subs = new Set<() => void>();
const set = (next: RecipeOf | null): void => {
  now = next;
  subs.forEach((f) => f());
};
export const recipe = { open: (r: RecipeOf): void => set(r), close: (): void => set(null) };
export const useRecipe = (): RecipeOf | null =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => now,
    () => now,
  );
