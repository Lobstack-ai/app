import { useSyncExternalStore } from 'react';

/**
 * What the Library page is showing: a collection and, optionally, one agent's
 * files. Outside the page so the side panel's Library list can set it
 * (docs/design/dual-side-nav.md) and the page can light the same choice.
 */
export type LibraryKind = 'documents' | 'apps' | 'files' | 'all';

export const LIBRARY_KINDS: ReadonlyArray<[LibraryKind, string]> = [
  ['documents', 'Documents'],
  ['apps', 'Apps'],
  ['files', 'Other files'],
  ['all', 'Everything'],
];

export interface LibraryFilter {
  kind: LibraryKind;
  /** '' for every agent. */
  botId: string;
}

let snap: LibraryFilter = { kind: 'documents', botId: '' };
const subs = new Set<() => void>();

export const libraryFilter = {
  get: (): LibraryFilter => snap,
  set(patch: Partial<LibraryFilter>): void {
    const next = { ...snap, ...patch };
    if (next.kind === snap.kind && next.botId === snap.botId) return;
    snap = next;
    for (const fn of subs) fn();
  },
  subscribe(fn: () => void): () => void {
    subs.add(fn);
    return () => subs.delete(fn);
  },
  reset(): void {
    snap = { kind: 'documents', botId: '' };
  },
};

export function useLibraryFilter(): LibraryFilter {
  return useSyncExternalStore(libraryFilter.subscribe, libraryFilter.get, libraryFilter.get);
}
