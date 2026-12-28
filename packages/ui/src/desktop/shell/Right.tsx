import { useEffect, useState } from 'react';
import { Pop, stage, type MenuRow } from '../parts.js';

/** The one right-click menu, wherever on the desktop it was asked for. */
interface Shown {
  x: number;
  y: number;
  rows: readonly MenuRow[];
  seq: number;
}
let put: ((s: Shown | null) => void) | null = null;
let seq = 0;
let back: HTMLElement | null = null;
export function rightMenu(at: { x: number; y: number }, rows: readonly MenuRow[]): void {
  const s = stage().getBoundingClientRect();
  if (!document.getElementById('ctxmenu')) back = document.activeElement as HTMLElement | null;
  if (rows.length > 0) put?.({ x: at.x - s.left, y: at.y - s.top, rows, seq: ++seq });
}
/** A menu asked for in the dock opens above it. */
export const aboveDock = (at: { x: number; y: number }, rows: number): { x: number; y: number } => ({ x: at.x, y: at.y - 34 * rows });
/** Where a right-click was; from the keyboard's menu key, just inside the thing it is on. */
export function whereAsked(e: React.MouseEvent | MouseEvent): { x: number; y: number } {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const r = (e.target as Element).getBoundingClientRect();
  return { x: r.left + 20, y: r.top + 20 };
}

export function RightMenu(): JSX.Element | null {
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    put = setShown;
    return () => {
      put = null;
    };
  }, []);
  /* The keyboard goes back to where it was when the menu goes away. */
  useEffect(() => {
    if (!shown) return undefined;
    return () => {
      const lost = document.activeElement === document.body || document.activeElement === null;
      if (lost) back?.focus?.({ preventScroll: true });
    };
  }, [shown]);
  return shown ? <Pop key={shown.seq} id="ctxmenu" at={shown} rows={shown.rows} onClose={() => setShown(null)} /> : null;
}
