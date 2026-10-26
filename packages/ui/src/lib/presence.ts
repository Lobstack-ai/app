import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Exits, not just entrances.
 *
 * Every overlay in the app animated in and then vanished in a single frame on
 * the way out -- the drawer, the palette, a menu, a toast. An exit is half of
 * what makes a layer read as a layer: without one, closing looks like the
 * screen glitched rather than like something was put away.
 *
 * The contract is the same everywhere. While a thing is leaving it stays
 * mounted with `data-state="closed"`; its stylesheet runs an exit keyframe on
 * that attribute; `animationend` on the element itself unmounts it. A timeout
 * backs that up, because an animation that never runs (a display:none
 * ancestor, a stylesheet that forgot the rule) must not leave a ghost layer
 * sitting over the app. Under reduced motion there is no exit at all.
 */

export type PresenceState = 'open' | 'closed';

/** Longest any exit may take before the fallback unmounts it anyway. */
export const EXIT_FALLBACK_MS = 320;

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function prefersReducedMotion(): boolean {
  try {
    return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    return false;
  }
}

/**
 * How a scripted scroll should move: smoothly, unless the person asked for
 * less motion. `scroll-behavior` in CSS cannot reach a `scrollIntoView` that
 * names its own behaviour, so every such call asks this instead.
 */
export function scrollMotion(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

/** Is this `animationend` the element's own, rather than a child's bubbling up? */
function own(e: { target: EventTarget | null; currentTarget: EventTarget | null }): boolean {
  return e.target === e.currentTarget;
}

export interface Presence<T> {
  /** Render at all? True while open and while the exit runs. */
  mounted: boolean;
  /** Put this on the element as `data-state`. */
  state: PresenceState;
  /** The value to render: the live one while open, the last one while leaving. */
  value: T | null;
  /** Put this on the element whose keyframe is the exit. */
  onAnimationEnd: (e: React.AnimationEvent) => void;
}

/**
 * Keep something on screen for its exit.
 *
 * `value` is whatever says "this is open" -- a boolean, or the object being
 * shown (the drawer's target, say), in which case the last non-empty one is
 * handed back so the leaving layer still has something to draw.
 */
export function usePresence<T>(value: T | null | undefined | false): Presence<T> {
  const open = Boolean(value);
  const last = useRef<T | null>(open ? (value as T) : null);
  if (open) last.current = value as T;

  const [leaving, setLeaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  // Adjusting state from a change in props, in render: React re-renders before
  // committing, so there is no frame in which the layer is missing.
  if (open !== wasOpen) {
    setWasOpen(open);
    setLeaving(!open && !prefersReducedMotion());
  }

  useEffect(() => {
    if (!leaving) return undefined;
    const t = globalThis.setTimeout(() => setLeaving(false), EXIT_FALLBACK_MS);
    return () => globalThis.clearTimeout(t);
  }, [leaving]);

  const onAnimationEnd = useCallback(
    (e: React.AnimationEvent) => {
      if (!open && own(e)) setLeaving(false);
    },
    [open],
  );

  return {
    mounted: open || leaving,
    state: open ? 'open' : 'closed',
    value: open ? (value as T) : leaving ? last.current : null,
    onAnimationEnd,
  };
}

/**
 * The same exit for a layer that closes itself.
 *
 * The file viewer and the changes panel are mounted by whoever opened them and
 * unmounted by that parent's `onClose`. Rather than teach three parents about
 * presence, the layer defers its own `onClose` until its exit has played:
 * `close()` flips `state` to closed, and the parent hears about it after.
 */
export function useExitThen(onClose: () => void): {
  state: PresenceState;
  close: () => void;
  onAnimationEnd: (e: React.AnimationEvent) => void;
} {
  const [state, setState] = useState<PresenceState>('open');
  const done = useRef(false);
  const latest = useRef(onClose);
  latest.current = onClose;

  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    latest.current();
  }, []);

  const close = useCallback(() => {
    if (prefersReducedMotion()) finish();
    else setState('closed');
  }, [finish]);

  useEffect(() => {
    if (state !== 'closed') return undefined;
    const t = globalThis.setTimeout(finish, EXIT_FALLBACK_MS);
    return () => globalThis.clearTimeout(t);
  }, [state, finish]);

  const onAnimationEnd = useCallback(
    (e: React.AnimationEvent) => {
      if (state === 'closed' && own(e)) finish();
    },
    [state, finish],
  );

  return { state, close, onAnimationEnd };
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

export interface Presented<T> {
  item: T;
  state: PresenceState;
}

/**
 * The next rendered list, given what was rendered and what is live now.
 *
 * Live items keep their place and take their newest value; an item that is no
 * longer live stays where it was, marked closed, so its neighbours do not jump
 * before it has faded; new items go on the end. Pure, so it is tested alone.
 */
export function mergePresence<T>(
  rendered: ReadonlyArray<Presented<T>>,
  live: readonly T[],
  key: (item: T) => string,
): Presented<T>[] {
  const byKey = new Map(live.map((item) => [key(item), item]));
  const next: Presented<T>[] = rendered.map((r) => {
    const now = byKey.get(key(r.item));
    return now ? { item: now, state: 'open' } : { item: r.item, state: 'closed' };
  });
  const seen = new Set(rendered.map((r) => key(r.item)));
  for (const item of live) if (!seen.has(key(item))) next.push({ item, state: 'open' });
  return next;
}

/** `usePresence` for a list: each item that leaves plays its exit first. */
export function usePresenceList<T>(
  live: readonly T[],
  key: (item: T) => string,
): { items: Presented<T>[]; gone: (k: string) => void } {
  const [rendered, setRendered] = useState<Presented<T>[]>(() =>
    live.map((item) => ({ item, state: 'open' })),
  );
  const keyRef = useRef(key);
  keyRef.current = key;

  useIsoLayoutEffect(() => {
    const reduced = prefersReducedMotion();
    setRendered((prev) =>
      mergePresence(prev, live, keyRef.current).filter((p) => !(reduced && p.state === 'closed')),
    );
  }, [live]);

  const gone = useCallback((k: string) => {
    setRendered((prev) => prev.filter((p) => !(p.state === 'closed' && keyRef.current(p.item) === k)));
  }, []);

  const closing = rendered.filter((p) => p.state === 'closed').map((p) => keyRef.current(p.item));
  const closingKey = closing.join('\u0000');
  useEffect(() => {
    if (!closingKey) return undefined;
    const keys = closingKey.split('\u0000');
    const t = globalThis.setTimeout(() => keys.forEach(gone), EXIT_FALLBACK_MS);
    return () => globalThis.clearTimeout(t);
  }, [closingKey, gone]);

  return { items: rendered, gone };
}
