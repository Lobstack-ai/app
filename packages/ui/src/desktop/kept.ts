import { useSyncExternalStore } from 'react';

/** A few choices about this screen, kept in this window's own storage. Works without storage too, until it closes. */
export interface Kept<T extends object> {
  get: () => T;
  set: (change: Partial<T>) => void;
  use: () => T;
  reset: () => void;
}
export function kept<T extends object>(key: string, first: T): Kept<T> {
  const heard = new Set<() => void>();
  let now = first;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    const got = raw ? (JSON.parse(raw) as Partial<T>) : {};
    /* Only what is still a choice, and still the same kind of thing. */
    const same = Object.entries(got).filter(([k, v]) => k in first && typeof v === typeof first[k as keyof T] && Array.isArray(v) === Array.isArray(first[k as keyof T]));
    now = { ...first, ...Object.fromEntries(same) };
  } catch {
    /* What was kept can't be read: start again. */
  }
  const put = (next: T): void => {
    now = next;
    try {
      globalThis.localStorage?.setItem(key, JSON.stringify(next));
    } catch {
      /* kept until the window closes */
    }
    heard.forEach((h) => h());
  };
  const hear = (h: () => void): (() => void) => {
    heard.add(h);
    return () => heard.delete(h);
  };
  return { get: () => now, set: (change) => put({ ...now, ...change }), use: () => useSyncExternalStore(hear, () => now, () => first), reset: () => put(first) };
}
