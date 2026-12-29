/**
 * The desktop's window manager: where every window is, which one is in front,
 * and which desktop it is on. Plain functions over plain data, so every rule
 * is tested without a screen (windows.test.ts). Desktop.tsx draws the result.
 *
 * Positions are kept in pixels of the work area: the screen under the top bar.
 */

import { MAIN_SPACE } from '@harness/core';

export const APP_IDS = ['lobstack', 'agents', 'files', 'browser', 'store', 'mail', 'calendar', 'wallet', 'terminal', 'settings', 'work', 'code', 'markets', 'review', 'ext', 'viewer', 'viewer2', 'viewer3', 'viewer4'] as const;
export type AppId = (typeof APP_IDS)[number];

/** Each place a window can snap to, as shares of the room between the bar and the dock: left, top, width, height. */
export const ZONES = {
  max: [0, 0, 1, 1],
  left: [0, 0, 1 / 2, 1],
  right: [1 / 2, 0, 1 / 2, 1],
  tl: [0, 0, 1 / 2, 1 / 2],
  tr: [1 / 2, 0, 1 / 2, 1 / 2],
  bl: [0, 1 / 2, 1 / 2, 1 / 2],
  br: [1 / 2, 1 / 2, 1 / 2, 1 / 2],
  first: [0, 0, 1 / 3, 1],
  middle: [1 / 3, 0, 1 / 3, 1],
  last: [2 / 3, 0, 1 / 3, 1],
  wide: [0, 0, 0.64, 1],
  slim: [0.64, 0, 0.36, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>;
export type Snap = keyof typeof ZONES;
/** The layouts the snap button offers, in the design's order. */
export const LAYOUTS: ReadonlyArray<readonly Snap[]> = [
  ['left', 'right'],
  ['first', 'middle', 'last'],
  ['wide', 'slim'],
  ['tl', 'bl', 'tr', 'br'],
];

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Area {
  w: number;
  h: number;
}

export interface Win {
  app: AppId;
  /** Where it goes back to when it is neither snapped nor filling the screen. */
  rect: Rect;
  snap: Snap | null;
  /** The screen it was put on, so a smaller one can still show all of it. */
  on?: Area;
  min: boolean;
  space: string;
  /** Higher is nearer. */
  z: number;
}

/** A workspace, as far as its windows go. The rest of it (its folder, its agents, its budget) is the service's: spaces.ts. */
export interface Space {
  id: string;
  name: string;
}

export interface Desk {
  spaces: Space[];
  active: string;
  wins: Win[];
}

export const MIN_W = 560;
export const MIN_H = 380;
/** Room the dock needs, so a filled window never hides under it. */
export const DOCK_ROOM = 84;
/** How much of a window's bar must stay on the screen, so it can be dragged back. */
const KEEP = 96;
const GAP = 8;

/** Where each window opens and how big, on the design's own 1440 by 900 screen. */
const FIRST: Record<AppId, Rect> = {
  lobstack: { x: 250, y: 74, w: 980, h: 700 },
  agents: { x: 208, y: 50, w: 1206, h: 752 },
  files: { x: 230, y: 62, w: 980, h: 600 },
  browser: { x: 210, y: 56, w: 1080, h: 730 },
  store: { x: 208, y: 50, w: 1206, h: 750 },
  mail: { x: 212, y: 60, w: 1196, h: 730 },
  calendar: { x: 212, y: 54, w: 1196, h: 744 },
  wallet: { x: 250, y: 72, w: 1000, h: 710 },
  terminal: { x: 300, y: 130, w: 900, h: 560 },
  settings: { x: 230, y: 60, w: 1080, h: 726 },
  work: { x: 230, y: 84, w: 1100, h: 670 },
  code: { x: 204, y: 44, w: 1222, h: 766 },
  markets: { x: 140, y: 60, w: 1160, h: 720 },
  review: { x: 330, y: 96, w: 580, h: 512 },
  viewer: { x: 240, y: 56, w: 1040, h: 734 },
  viewer2: { x: 276, y: 84, w: 1040, h: 734 },
  viewer3: { x: 312, y: 112, w: 1040, h: 734 },
  viewer4: { x: 348, y: 140, w: 1040, h: 734 },
  ext: { x: 340, y: 120, w: 760, h: 520 },
};
/** The bar above every window, and what the bar, the dock and their gaps take of the height. */
const TOP = 32;
const FRAME = 124;

/** The same places on any other screen, by the design's own rule: spread out on a bigger one, drawn in on a smaller one. */
export function firstPlace(app: AppId, area: Area): Rect {
  const { x, y, w, h } = FIRST[app];
  const W = area.w;
  const H = area.h + TOP;
  const fx = W / 1440;
  const fy = (H - FRAME) / (900 - FRAME);
  let at = { x, y, w, h };
  if (Math.abs(fx - 1) >= 0.04 || Math.abs(fy - 1) >= 0.04) {
    const nw = Math.round(w * (fx > 1 ? Math.min(fx, 1.2) : Math.max(fx, 0.84)));
    const nh = Math.round(h * (fy > 1 ? Math.min(fy, 1.15) : Math.max(fy, 0.8)));
    const cx = fx > 1 ? W / 2 + (x + w / 2 - 800) * fx + 80 : (x + w / 2) * fx;
    const cy = ((y + h / 2 - 40) / 776) * (H - FRAME) + 40;
    at = { x: Math.round(cx - nw / 2), y: Math.round(cy - nh / 2), w: nw, h: nh };
  }
  const ww = Math.min(at.w, W - 16);
  const hh = Math.min(at.h, H - FRAME);
  return { w: ww, h: hh, x: Math.min(Math.max(8, at.x), W - ww - 8), y: Math.max(40, Math.min(Math.max(40, at.y), H - hh - 84)) - TOP };
}

export const emptyDesk = (): Desk => ({ spaces: [{ id: MAIN_SPACE, name: 'Everyday' }], active: MAIN_SPACE, wins: [] });

const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), Math.max(lo, hi));

/** A rect that fits: not wider than the screen, and with enough of its bar showing to drag. */
export function fitRect(r: Rect, area: Area): Rect {
  const w = clamp(r.w, Math.min(MIN_W, area.w), area.w);
  const h = clamp(r.h, Math.min(MIN_H, area.h), area.h);
  return { w, h, x: clamp(r.x, KEEP - w, area.w - KEEP), y: clamp(r.y, 0, area.h - DOCK_ROOM - 40) };
}

/**
 * A window that was all on the screen stays all on it when the screen gets
 * smaller. Its own place is kept, so it goes back when the screen does. One
 * the person hung over an edge is left hanging.
 */
function drawnIn(r: Rect, on: Area, area: Area): Rect | null {
  const smaller = area.w < on.w || area.h < on.h;
  if (!smaller || r.x < 0 || r.y < 0 || r.x + r.w > on.w || r.y + r.h > on.h) return null;
  const w = Math.min(r.w, area.w - GAP * 2);
  const h = Math.min(r.h, area.h - DOCK_ROOM - GAP);
  return { w, h, x: clamp(r.x, GAP, area.w - w - GAP), y: clamp(r.y, GAP, area.h - DOCK_ROOM - h) };
}

/** Where a window is drawn: its snapped place, or its own rect. */
export function frameOf(win: Pick<Win, 'rect' | 'snap' | 'on'>, area: Area): Rect {
  if (!win.snap) return (win.on && drawnIn(win.rect, win.on, area)) ?? fitRect(win.rect, area);
  const [x, y, w, h] = ZONES[win.snap];
  const W = area.w - GAP * 2;
  const H = area.h - DOCK_ROOM - GAP;
  /* Two windows side by side share one gap, half each. */
  const half = GAP / 2;
  return {
    x: Math.round(GAP + W * x + (x ? half : 0)),
    y: Math.round(GAP + H * y + (y ? half : 0)),
    w: Math.round(W * w - (x ? half : 0) - (x + w < 0.999 ? half : 0)),
    h: Math.round(H * h - (y ? half : 0) - (y + h < 0.999 ? half : 0)),
  };
}

/** An app has one window in each workspace. This one's, unless another is named. */
export const winOf = (desk: Desk, app: AppId, space = desk.active): Win | undefined => desk.wins.find((w) => w.app === app && w.space === space);

const topZ = (desk: Desk): number => desk.wins.reduce((z, w) => Math.max(z, w.z), 0);

/** The window in front on this desktop, if any is showing. */
export function frontOf(desk: Desk, space = desk.active): Win | undefined {
  return desk.wins
    .filter((w) => w.space === space && !w.min)
    .reduce<Win | undefined>((a, w) => (!a || w.z > a.z ? w : a), undefined);
}

const patch = (desk: Desk, app: AppId, change: Partial<Win>): Desk => ({
  ...desk,
  wins: desk.wins.map((w) => (w.app === app && w.space === desk.active ? { ...w, ...change } : w)),
});

/** Bring an app to the front, opening it here if it is closed. Nothing moves the person to another workspace except the person. */
export function openApp(desk: Desk, app: AppId, area: Area): Desk {
  const win = winOf(desk, app);
  if (win) {
    if (!win.min && frontOf(desk)?.app === app) return desk;
    return patch(desk, app, { min: false, z: topZ(desk) + 1 });
  }
  const rect = fitRect(firstPlace(app, area), area);
  return { ...desk, wins: [...desk.wins, { app, rect, on: area, snap: null, min: false, space: desk.active, z: topZ(desk) + 1 }] };
}

export const closeApp = (desk: Desk, app: AppId): Desk => ({ ...desk, wins: desk.wins.filter((w) => w.app !== app || w.space !== desk.active) });
export const minimizeApp = (desk: Desk, app: AppId): Desk => patch(desk, app, { min: true });

/**
 * Show Desktop: every window here is tucked away, and pressing it again brings
 * back the ones it tucked. `tucked` is what it did last time.
 */
export function showDesktop(desk: Desk, tucked: readonly AppId[]): [desk: Desk, tucked: AppId[]] {
  const up = desk.wins.filter((w) => w.space === desk.active && !w.min).map((w) => w.app);
  const min = (apps: readonly AppId[], on: boolean): Desk => ({ ...desk, wins: desk.wins.map((w) => (w.space === desk.active && apps.includes(w.app) ? { ...w, min: on } : w)) });
  return up.length > 0 ? [min(up, true), up] : [min(tucked, false), []];
}

/** The dock's button: open it, bring it forward, or tuck it away if it is already in front. */
export function pressDock(desk: Desk, app: AppId, area: Area): Desk {
  const win = winOf(desk, app);
  if (win && !win.min && frontOf(desk)?.app === app) return minimizeApp(desk, app);
  return openApp(desk, app, area);
}

/** Put a window at a new place. Moving a snapped window lets it go. */
export const placeApp = (desk: Desk, app: AppId, rect: Rect, area: Area): Desk =>
  patch(desk, app, { rect: fitRect(rect, area), on: area, snap: null });

export const snapApp = (desk: Desk, app: AppId, snap: Snap | null): Desk => patch(desk, app, { snap, min: false });

export function toggleFill(desk: Desk, app: AppId): Desk {
  const win = winOf(desk, app);
  return win ? snapApp(desk, app, win.snap === 'max' ? null : 'max') : desk;
}

export type Side = 'left' | 'right' | 'up' | 'down';

/**
 * Ctrl+Alt+arrow, as on Windows: left and right take a half, up from a half
 * takes its top corner, down its bottom corner. Up otherwise fills the screen;
 * down lets go, then minimizes.
 */
export function nudgeApp(desk: Desk, app: AppId, side: Side): Desk {
  const win = winOf(desk, app);
  if (!win) return desk;
  const at = win.snap;
  if (side === 'left') return snapApp(desk, app, at === 'right' ? null : at === 'tr' ? 'tl' : at === 'br' ? 'bl' : 'left');
  if (side === 'right') return snapApp(desk, app, at === 'left' ? null : at === 'tl' ? 'tr' : at === 'bl' ? 'br' : 'right');
  if (side === 'up') {
    if (at === 'left') return snapApp(desk, app, 'tl');
    if (at === 'right') return snapApp(desk, app, 'tr');
    if (at === 'bl') return snapApp(desk, app, 'left');
    if (at === 'br') return snapApp(desk, app, 'right');
    return snapApp(desk, app, 'max');
  }
  if (at === 'left') return snapApp(desk, app, 'bl');
  if (at === 'right') return snapApp(desk, app, 'br');
  if (at === 'tl') return snapApp(desk, app, 'left');
  if (at === 'tr') return snapApp(desk, app, 'right');
  return at ? snapApp(desk, app, null) : minimizeApp(desk, app);
}

const EDGE = 10;
const CORNER = 96;

/** What letting go here would snap to, while a window is being dragged. */
export function snapAt(x: number, y: number, area: Area): Snap | null {
  const left = x <= EDGE;
  const right = x >= area.w - EDGE;
  if (left || right) {
    if (y <= CORNER) return left ? 'tl' : 'tr';
    if (y >= area.h - CORNER) return left ? 'bl' : 'br';
    return left ? 'left' : 'right';
  }
  return y <= EDGE ? 'max' : null;
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Dragging an edge or a corner. The opposite side stays where it is, even at the smallest size. */
export function resizeRect(from: Rect, edge: Edge, dx: number, dy: number, area: Area): Rect {
  let { x, y, w, h } = from;
  if (edge.includes('e')) w = clamp(from.w + dx, MIN_W, area.w - from.x);
  if (edge.includes('s')) h = clamp(from.h + dy, MIN_H, area.h - from.y);
  if (edge.includes('w')) {
    w = clamp(from.w - dx, MIN_W, from.x + from.w);
    x = from.x + from.w - w;
  }
  if (edge.includes('n')) {
    h = clamp(from.h - dy, MIN_H, from.y + from.h);
    y = from.y + from.h - h;
  }
  return { x, y, w, h };
}

/* ---------------------------------------------------------------- */
/* Workspaces                                                        */
/* ---------------------------------------------------------------- */

/**
 * The workspaces there are now. A closed one's windows are kept, so opening it
 * again finds them; the person is in the first one if theirs has gone.
 */
export function withSpaces(desk: Desk, spaces: readonly Space[]): Desk {
  const next = spaces.map(({ id, name }) => ({ id, name }));
  if (next.length === 0) return desk;
  const active = next.some((s) => s.id === desk.active) ? desk.active : next[0]!.id;
  const same = active === desk.active && next.length === desk.spaces.length && next.every((s, i) => s.id === desk.spaces[i]!.id && s.name === desk.spaces[i]!.name);
  return same ? desk : { ...desk, spaces: next, active };
}

export const goToSpace = (desk: Desk, id: string): Desk =>
  desk.active === id || !desk.spaces.some((s) => s.id === id) ? desk : { ...desk, active: id };

/** The workspace beside this one. Stops at the ends rather than going round. */
export function stepSpace(desk: Desk, by: 1 | -1): Desk {
  const to = desk.spaces[desk.spaces.findIndex((s) => s.id === desk.active) + by];
  return to ? goToSpace(desk, to.id) : desk;
}

/** Move this workspace's window to another. One already open there makes room for it. */
export function sendToSpace(desk: Desk, app: AppId, space: string): Desk {
  const win = winOf(desk, app);
  if (!win || space === desk.active || !desk.spaces.some((s) => s.id === space)) return desk;
  return { ...desk, wins: [...desk.wins.filter((w) => w.app !== app || (w.space !== desk.active && w.space !== space)), { ...win, space, min: false, z: topZ(desk) + 1 }] };
}

/** Undo of that: both workspaces' windows of this app as they were. */
export const putBack = (desk: Desk, app: AppId, was: Desk, spaces: readonly string[]): Desk => {
  const its = (w: Win): boolean => w.app === app && spaces.includes(w.space);
  return { ...desk, wins: [...desk.wins.filter((w) => !its(w)), ...was.wins.filter(its)] };
};

/* ---------------------------------------------------------------- */
/* Remembering it                                                    */
/* ---------------------------------------------------------------- */

const ID = /^(main|s\d+|spc_\w{1,60})$/;
const SNAPS: readonly string[] = Object.keys(ZONES);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** What was saved, or a fresh desktop when any of it can't be trusted. */
export function readDesk(raw: string | null): Desk {
  if (!raw) return emptyDesk();
  try {
    const d = JSON.parse(raw) as Partial<Desk>;
    /* Before workspaces were the service's, the first one was `s1`. */
    const moved = (id: unknown): unknown => (id === 's1' ? MAIN_SPACE : id);
    const spaces = (Array.isArray(d.spaces) ? d.spaces : [])
      .map((s) => ({ id: moved(s?.id), name: s?.name }))
      .filter((s): s is Space => ID.test(String(s.id)) && typeof s.name === 'string');
    if (!spaces.length) return emptyDesk();
    const ids = new Set(spaces.map((s) => s.id));
    const active = moved(d.active) as string;
    const seen = new Set<string>();
    const wins = (Array.isArray(d.wins) ? d.wins.map((w) => ({ ...w, space: moved(w?.space) as string })) : []).filter((w): w is Win => {
      const key = `${w.app} ${w.space}`;
      const ok =
        APP_IDS.includes(w.app) &&
        !seen.has(key) &&
        ID.test(w.space) &&
        num(w.z) &&
        num(w.rect?.x) &&
        num(w.rect?.y) &&
        num(w.rect?.w) &&
        num(w.rect?.h) &&
        (w.on === undefined || (num(w.on?.w) && num(w.on?.h))) &&
        (w.snap === null || SNAPS.includes(w.snap)) &&
        typeof w.min === 'boolean';
      if (ok) seen.add(key);
      return ok;
    });
    return { spaces, active: ids.has(active) ? active : spaces[0]!.id, wins };
  } catch {
    return emptyDesk();
  }
}
