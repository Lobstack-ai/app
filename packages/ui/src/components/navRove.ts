import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { roveIndex } from '../lib/keyboardNav.js';

/** A row's place in a column's one Tab stop (UX 22): its key, and whether it is the stop. */
export interface Rove {
  'data-rove': string;
  tabIndex: 0 | -1;
}

/**
 * One Tab stop per column of the side navigation (UX 22).
 *
 * Tab enters the column once and the arrow keys move in it. The stop is the
 * row you last had focus on, else the row for where you are, else the first.
 * The rail's rows are known up front; the panel's depend on what it shows
 * (and on lists that arrive later), so after each render the column is
 * checked and exactly one row is left as the stop -- the preferred one if it
 * is there, else the first.
 */
export function useRoving<T extends HTMLElement>(activeKey: string | null): {
  ref: React.RefObject<T>;
  rove: (key: string) => Rove;
  onFocus: (e: React.FocusEvent) => void;
  /** Arrow keys inside the column. True when the key was taken. */
  move: (e: React.KeyboardEvent) => boolean;
} {
  const ref = useRef<T>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const preferred = focusKey ?? activeKey;

  // Somewhere new from outside the column (a key, a link): the stop follows you there.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) setFocusKey(null);
  }, [activeKey]);

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const rows = [...box.querySelectorAll<HTMLElement>('[data-rove]')];
    if (rows.length === 0) return;
    const stop = rows.find((r) => r.dataset.rove === preferred) ?? rows.find((r) => r.dataset.rove === activeKey) ?? rows[0]!;
    for (const r of rows) r.tabIndex = r === stop ? 0 : -1;
  });

  return {
    ref,
    rove: (key) => ({ 'data-rove': key, tabIndex: key === preferred ? 0 : -1 }),
    onFocus: (e) => {
      const key = (e.target as HTMLElement).dataset?.rove;
      if (key) setFocusKey(key);
    },
    move: (e) => {
      const target = e.target as HTMLElement;
      if (!target.dataset?.rove || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
      const rows = [...(ref.current?.querySelectorAll<HTMLElement>('[data-rove]') ?? [])].filter(
        (el) => el.getClientRects().length > 0,
      );
      const next = roveIndex(e.key, rows.indexOf(target), rows.length);
      if (next === null) return false;
      e.preventDefault();
      // Not on to the Approvals page's own arrow keys, which listen on the window.
      e.stopPropagation();
      rows[next]?.focus();
      return true;
    },
  };
}

/** The panel's stop, or its first row: where → from the rail lands. */
export function focusPanel(): boolean {
  const panel = document.querySelector<HTMLElement>('.navpanel');
  const row = panel?.querySelector<HTMLElement>('[data-rove][tabindex="0"]') ?? panel?.querySelector<HTMLElement>('[data-rove]');
  if (!row) return false;
  row.focus();
  return true;
}

/** The rail's stop: where ← from the panel lands. */
export function focusRail(): boolean {
  const row = document.querySelector<HTMLElement>('nav.rail [data-rove][tabindex="0"]');
  if (!row) return false;
  row.focus();
  return true;
}
