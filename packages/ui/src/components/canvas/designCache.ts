import { useSyncExternalStore } from 'react';
import type { DesignInfo } from '@harness/core';

/*
 * Designs already asked about this session, by artifact id: a tab coming back
 * to the front does not flash from page to design, and the tab strip can
 * give a design its artboard glyph once the file tab has learned it is one.
 */

export const designs = new Map<string, DesignInfo | null>();
const subs = new Set<() => void>();
let version = 0;

export function noteDesign(id: string, info: DesignInfo | null): void {
  designs.set(id, info);
  version += 1;
  for (const fn of subs) fn();
}

export function isDesign(id: string | undefined): boolean {
  return Boolean(id && designs.get(id));
}

/** Re-render when a design is learned. */
export function useDesignsVersion(): number {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => version,
    () => version,
  );
}
