import { useSyncExternalStore } from 'react';
import { cellAt, gridOf, type Cell } from '../deskGrid.js';
import { stage } from '../parts.js';
import { mayDock, type ItemKey } from '../placed.js';
import { deskPrefs } from '../prefs.js';

/** Dragging an app or an agent out of Start or the dock: to the desktop, into the dock, or to another place where it is. */
export type Where =
  | { on: 'dock'; at: number; beside: ItemKey | null; end: boolean }
  | { on: 'start'; at?: number; beside?: ItemKey }
  | { on: 'desk'; cell: Cell };
export interface Carry {
  key: ItemKey;
  from: 'dock' | 'start';
  /** On the stage. */
  x: number;
  y: number;
  to: Where;
}
let now: Carry | null = null;
let ended = 0;
const heard = new Set<() => void>();
const set = (c: Carry | null): void => {
  now = c;
  heard.forEach((h) => h());
};
export const useCarry = (): Carry | null =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => now,
    () => now,
  );
/** The press that ended a drag is not also a click. */
export const justCarried = (): boolean => Date.now() - ended < 60;

const inside = (el: Element, x: number, y: number): boolean => {
  const r = el.getBoundingClientRect();
  return x > r.left && x < r.right && y > r.top && y < r.bottom;
};
const keyOf = (el: Element | undefined): ItemKey | null => ((el as HTMLElement | undefined)?.dataset['item'] as ItemKey | undefined) ?? null;

function where(key: ItemKey, from: Carry['from'], x: number, y: number, mayOrder: boolean): Where {
  const dock = document.querySelector('.p-dock');
  const start = document.getElementById('start');
  if (dock && inside(dock, x, y) && mayDock(key)) {
    const kept = [...dock.querySelectorAll('[data-item][data-kept]')].filter((b) => keyOf(b) !== key);
    const i = kept.findIndex((b) => {
      const r = b.getBoundingClientRect();
      return x < r.left + r.width / 2;
    });
    return { on: 'dock', at: i < 0 ? kept.length : i, beside: keyOf(kept[i < 0 ? kept.length - 1 : i]), end: i < 0 };
  }
  if (start && !start.classList.contains('p-away') && inside(start, x, y)) {
    const pins = from === 'start' && mayOrder ? [...start.querySelectorAll('#start-pins [data-item]')] : [];
    const i = pins.findIndex((b) => inside(b, x, y));
    return i < 0 ? { on: 'start' } : { on: 'start', at: i, beside: keyOf(pins[i])! };
  }
  const s = stage().getBoundingClientRect();
  return { on: 'desk', cell: cellAt(gridOf(deskPrefs.get().size, { w: s.width, h: s.height }), x - s.left, y - s.top) };
}

export function carry(e: React.PointerEvent, key: ItemKey, from: Carry['from'], o: { mayOrder?: boolean; drop: (to: Where) => void }): void {
  if (e.button !== 0) return;
  const at = { x: e.clientX, y: e.clientY };
  const move = (ev: PointerEvent): void => {
    if (!now && Math.abs(ev.clientX - at.x) + Math.abs(ev.clientY - at.y) < 7) return;
    const s = stage().getBoundingClientRect();
    set({ key, from, x: ev.clientX - s.left, y: ev.clientY - s.top, to: where(key, from, ev.clientX, ev.clientY, o.mayOrder ?? false) });
  };
  const stop = (dropped: boolean): void => {
    globalThis.removeEventListener('pointermove', move);
    globalThis.removeEventListener('pointerup', up);
    globalThis.removeEventListener('pointercancel', lost);
    globalThis.removeEventListener('keydown', key_, true);
    const was = now;
    if (!was) return;
    ended = Date.now();
    set(null);
    if (dropped) o.drop(was.to);
  };
  const up = (): void => stop(true);
  const lost = (): void => stop(false);
  const key_ = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || !now) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    lost();
  };
  globalThis.addEventListener('pointermove', move);
  globalThis.addEventListener('pointerup', up);
  globalThis.addEventListener('pointercancel', lost);
  globalThis.addEventListener('keydown', key_, true);
}
