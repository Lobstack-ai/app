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
export function rightMenu(at: { x: number; y: number }, rows: readonly MenuRow[]): void {
  const s = stage().getBoundingClientRect();
  if (rows.length > 0) put?.({ x: at.x - s.left, y: at.y - s.top, rows, seq: ++seq });
}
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
  return shown ? <Pop key={shown.seq} id="ctxmenu" at={shown} rows={shown.rows} onClose={() => setShown(null)} /> : null;
}
