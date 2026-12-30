import { useEffect, useRef, useState } from 'react';

/**
 * A, B, C, D pick an answer on the open ask card (UX 9).
 *
 * Never while typing. The letters work only with focus on the page itself
 * (nothing focused) or on the ask card (one of its answers, tabbed to). The
 * composer is a text box like any other, empty or not: a message that starts
 * with "A" is a message, not a pick. Ctrl/Cmd/Alt combinations are never
 * ours. The card says "Press A, B or C" only while the keys work.
 *
 * One card answers at a time: the one that opened last (an agent's newest
 * question, or the intro's current step), which is the one in front of the
 * person. Cards register while open and leave when answered or unmounted.
 */

export const ASK_LETTERS = ['A', 'B', 'C', 'D'] as const;

export interface AskKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  /** A key held down: its repeats are not more answers. */
  repeat?: boolean;
  /** What has focus, as far as this rule cares: the page, an ask card, or anything else. */
  target: 'page' | 'card' | 'other';
}

/** The choice a key picks, or null when the key is not an answer here. */
export function askKeyChoice(e: AskKeyEvent, count: number): number | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.repeat) return null;
  if (e.target === 'other') return null;
  if (e.key.length !== 1) return null;
  const i = ASK_LETTERS.indexOf(e.key.toUpperCase() as (typeof ASK_LETTERS)[number]);
  return i >= 0 && i < count ? i : null;
}

/** Where a key landed, for `askKeyChoice`. */
export function keyTarget(el: Element | null): AskKeyEvent['target'] {
  if (!el || el === document.body || el === document.documentElement) return 'page';
  // The page itself, as Skip to content and F6 leave it (UX 22): still the page.
  if (el.id === 'content') return 'page';
  // Inside a card that is itself inside a dialog, the dialog's keys win.
  if (el.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return 'other';
  if (el.closest('.ask')) return 'card';
  return 'other';
}

/** Whether the letter keys work with focus where it is now. */
export function lettersWorkNow(): boolean {
  if (typeof document === 'undefined') return false;
  return keyTarget(document.activeElement) !== 'other';
}

/** Tracks `lettersWorkNow` as focus moves, for the card's hint. */
export function useLettersWork(active: boolean): boolean {
  const [works, setWorks] = useState(lettersWorkNow);
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    // focusout fires before the next element has focus; look once it has.
    let t: ReturnType<typeof setTimeout> | undefined;
    const check = (): void => {
      clearTimeout(t);
      t = setTimeout(() => setWorks(lettersWorkNow()), 0);
    };
    check();
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    return () => {
      clearTimeout(t);
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
    };
  }, [active]);
  return works;
}

interface Entry {
  id: number;
  count: number;
  pick: (i: number) => void;
}

const open: Entry[] = [];
let nextId = 1;
let listening = false;

function onKey(e: KeyboardEvent): void {
  const top = open.at(-1);
  if (!top || e.defaultPrevented) return;
  const i = askKeyChoice(
    {
      key: e.key,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
      isComposing: e.isComposing,
      repeat: e.repeat,
      target: keyTarget(document.activeElement),
    },
    top.count,
  );
  if (i === null) return;
  e.preventDefault();
  top.pick(i);
}

/** For tests: the card the keys go to, and pressing one. */
export function openAskCount(): number {
  return open.length;
}
export function pressAskKey(e: AskKeyEvent): boolean {
  const top = open.at(-1);
  if (!top) return false;
  const i = askKeyChoice(e, top.count);
  if (i === null) return false;
  top.pick(i);
  return true;
}

/** Register an open card's choices; the newest open card gets the letters. */
export function registerAsk(count: number, pick: (i: number) => void): () => void {
  const entry: Entry = { id: nextId++, count, pick };
  open.push(entry);
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener('keydown', onKey);
    listening = true;
  }
  return () => {
    const at = open.findIndex((x) => x.id === entry.id);
    if (at >= 0) open.splice(at, 1);
  };
}

/** The hook: while `active`, A-D pick from these choices. */
export function useAskKeys(active: boolean, count: number, pick: (i: number) => void): void {
  const latest = useRef(pick);
  latest.current = pick;
  useEffect(() => {
    if (!active || count < 1) return;
    return registerAsk(count, (i) => latest.current(i));
  }, [active, count]);
}

/**
 * One answer in flight per card. A second pick -- a key pressed twice before
 * the first send lands, or a click on top of a key -- is dropped until the
 * first has finished; a send that fails frees the card to be answered again.
 */
export function singleFlight(onBusy: (busy: boolean) => void = () => undefined): (send: () => Promise<unknown>) => boolean {
  let busy = false;
  return (send) => {
    if (busy) return false;
    busy = true;
    onBusy(true);
    let p: Promise<unknown>;
    try {
      p = Promise.resolve(send());
    } catch (err) {
      p = Promise.reject(err);
    }
    void p
      .catch(() => undefined)
      .finally(() => {
        busy = false;
        onBusy(false);
      });
    return true;
  };
}

/** The hook: `[busy, run]`, where `run(send)` sends unless one is already in flight. */
export function useSingleFlight(): [boolean, (send: () => Promise<unknown>) => boolean] {
  const [busy, setBusy] = useState(false);
  const run = useRef<((send: () => Promise<unknown>) => boolean) | null>(null);
  run.current ??= singleFlight(setBusy);
  return [busy, run.current];
}

/**
 * The card's hint: the keys only when they work, so it never promises a
 * letter that would type instead. Null when there is nothing to say.
 */
export function askHint(count: number, typeOwn: boolean, keysWork: boolean): string | null {
  if (keysWork) return `Press ${lettersHint(count)}${typeOwn ? ', or type your own answer' : ''}.`;
  return typeOwn ? 'Or type your own answer.' : null;
}

/** "A, B or C", for the card's hint. */
export function lettersHint(count: number): string {
  const ls = ASK_LETTERS.slice(0, Math.min(count, ASK_LETTERS.length));
  if (ls.length <= 1) return ls.join('');
  return `${ls.slice(0, -1).join(', ')} or ${ls.at(-1)}`;
}
