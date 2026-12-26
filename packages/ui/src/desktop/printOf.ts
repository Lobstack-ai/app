import { useEffect, useRef } from 'react';
import type { AppId } from './windows.js';

/**
 * What a window would print. Print (`openTool('print', { app })`) asks here;
 * the window says its name and its pages as plain HTML, already safe to show.
 */
export type Printable = { name: string; pages: string[] } | /** A page in Browser, printed by the browser itself. */ { name: string; tab: string };
const windows = new Map<AppId, () => Printable | null>();
export const printOf = (app: AppId): Printable | null => windows.get(app)?.() ?? null;
export function usePrints(app: AppId, say: () => Printable | null): void {
  const now = useRef(say);
  now.current = say;
  useEffect(() => {
    const mine = (): Printable | null => now.current();
    windows.set(app, mine);
    return () => {
      if (windows.get(app) === mine) windows.delete(app);
    };
  }, [app]);
}
export const safe = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
