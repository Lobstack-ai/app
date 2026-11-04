import { useEffect, useRef } from 'react';

/**
 * A, B, C, D pick an answer on the open ask card (UX 9).
 *
 * Only while nothing is being typed: the key is the composer's while it holds
 * text, any other field's always, and Ctrl/Cmd/Alt combinations are never
 * ours. With the composer empty, or focus on the page itself, the letter is
 * the answer -- the card says so ("or press A, B or C").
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
  /** What has focus, as far as this rule cares. */
  target: 'composer-empty' | 'composer-typed' | 'field' | 'page';
}

/** The choice a key picks, or null when the key is not an answer here. */
export function askKeyChoice(e: AskKeyEvent, count: number): number | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  if (e.target === 'composer-typed' || e.target === 'field') return null;
  if (e.key.length !== 1) return null;
  const i = ASK_LETTERS.indexOf(e.key.toUpperCase() as (typeof ASK_LETTERS)[number]);
  return i >= 0 && i < count ? i : null;
}

/** Where a key landed, for `askKeyChoice`. */
export function keyTarget(el: Element | null): AskKeyEvent['target'] {
  if (!el || el === document.body || el === document.documentElement) return 'page';
  if (el instanceof HTMLTextAreaElement && el.classList.contains('composer__input')) {
    return el.value.trim() ? 'composer-typed' : 'composer-empty';
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return 'field';
  if (el instanceof HTMLElement && el.isContentEditable) return 'field';
  // A dialog or menu has keys of its own.
  if (el.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return 'field';
  return 'page';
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
    { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, isComposing: e.isComposing, target: keyTarget(document.activeElement) },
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

/** "Or press A, B or C", for the card's hint. */
export function lettersHint(count: number): string {
  const ls = ASK_LETTERS.slice(0, Math.min(count, ASK_LETTERS.length));
  if (ls.length <= 1) return ls.join('');
  return `${ls.slice(0, -1).join(', ')} or ${ls.at(-1)}`;
}
