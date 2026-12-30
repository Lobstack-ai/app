import type { Size } from './prefs.js';

/** Where icons go on the desktop: a grid from the top left, one icon to a place. */
export type Cell = readonly [col: number, row: number];
const SIZES: Record<Size, readonly [number, number]> = { s: [76, 84], m: [92, 100], l: [112, 124] };
export const LEFT = 12;
export const TOP = 40;

export interface Grid {
  w: number;
  h: number;
  cols: number;
  rows: number;
}
export function gridOf(size: Size, screen: { w: number; h: number }): Grid {
  const [w, h] = SIZES[size];
  return { w, h, cols: Math.max(1, Math.floor((screen.w - LEFT * 2) / w)), rows: Math.max(1, Math.floor((screen.h - TOP - 100) / h)) };
}
export const spotOf = (g: Grid, c: Cell): { left: number; top: number } => ({ left: LEFT + c[0] * g.w, top: TOP + c[1] * g.h });
export const cellAt = (g: Grid, x: number, y: number): Cell => [clamp(Math.floor((x - LEFT) / g.w), g.cols), clamp(Math.floor((y - TOP) / g.h), g.rows)];
const clamp = (n: number, most: number): number => Math.max(0, Math.min(most - 1, n));

/** Each icon keeps the place it was given. The rest take the first free one, down each column. */
export function placesFor(ids: readonly string[], cells: Readonly<Record<string, Cell>>, rows: number, cols = Infinity): Cell[] {
  const taken = new Set<string>();
  const mine = ids.map((id) => {
    const c = cells[id];
    if (!c || c[1] >= rows || c[0] >= cols || taken.has(String(c))) return null;
    taken.add(String(c));
    return c;
  });
  let next = 0;
  return mine.map((c) => {
    if (c) return c;
    for (;;) {
      const free: Cell = [Math.floor(next / rows), next % rows];
      next += 1;
      if (!taken.has(String(free))) return free;
    }
  });
}

/** The free place nearest to one that is taken. */
export function nearestFree(g: Grid, want: Cell, taken: ReadonlySet<string>): Cell | null {
  for (let d = 0; d < Math.max(g.rows, g.cols); d += 1)
    for (let dc = -d; dc <= d; dc += 1)
      for (let dr = -d; dr <= d; dr += 1) {
        if (Math.max(Math.abs(dc), Math.abs(dr)) !== d) continue;
        const c: Cell = [want[0] + dc, want[1] + dr];
        if (c[0] >= 0 && c[1] >= 0 && c[0] < g.cols && c[1] < g.rows && !taken.has(String(c))) return c;
      }
  return null;
}

/** Everything picked moves by the same step; what would land on an icon that stays takes the nearest free place. */
export function moveIcons(g: Grid, now: Readonly<Record<string, Cell>>, moving: ReadonlySet<string>, step: Cell): Record<string, Cell> {
  const out: Record<string, Cell> = { ...now };
  const taken = new Set(Object.entries(now).filter(([k]) => !moving.has(k)).map(([, c]) => String(c)));
  for (const k of [...moving].filter((x) => now[x]).sort((a, b) => now[a]![0] - now[b]![0] || now[a]![1] - now[b]![1])) {
    const want: Cell = [clamp(now[k]![0] + step[0], g.cols), clamp(now[k]![1] + step[1], g.rows)];
    const to = taken.has(String(want)) ? nearestFree(g, want, taken) : want;
    if (!to) continue;
    out[k] = to;
    taken.add(String(to));
  }
  return out;
}
