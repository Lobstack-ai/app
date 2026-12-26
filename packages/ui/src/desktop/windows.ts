/**
 * The desktop's window manager: where every window is, which one is in front,
 * and which desktop it is on. Plain functions over plain data, so every rule
 * is tested without a screen (windows.test.ts). Desktop.tsx draws the result.
 *
 * Positions are kept in pixels of the work area: the screen under the top bar.
 */

export type AppId = 'lobstack' | 'agents' | 'files' | 'browser' | 'code' | 'store' | 'wallet' | 'work' | 'terminal' | 'settings';
export const APP_IDS: readonly AppId[] = ['lobstack', 'agents', 'files', 'browser', 'code', 'store', 'wallet', 'work', 'terminal', 'settings'];

export type Snap = 'max' | 'left' | 'right' | 'tl' | 'tr' | 'bl' | 'br';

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
  min: boolean;
  space: string;
  /** Higher is nearer. */
  z: number;
}

/**
 * One desktop, with its own windows. The design calls these workspaces, but in
 * the app a workspace is already a company's agents and data, and one word
 * can't mean both on the same screen. So people see "desktop".
 */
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

const FIRST_SIZE: Record<AppId, Area> = {
  lobstack: { w: 1120, h: 720 },
  agents: { w: 1080, h: 680 },
  files: { w: 1000, h: 640 },
  browser: { w: 1080, h: 720 },
  code: { w: 1120, h: 720 },
  store: { w: 1080, h: 700 },
  wallet: { w: 940, h: 660 },
  work: { w: 1000, h: 620 },
  terminal: { w: 860, h: 520 },
  settings: { w: 980, h: 700 },
};

export const emptyDesk = (): Desk => ({ spaces: [{ id: 's1', name: 'Everyday' }], active: 's1', wins: [] });

const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), Math.max(lo, hi));

/** A rect that fits: not wider than the screen, and with enough of its bar showing to drag. */
export function fitRect(r: Rect, area: Area): Rect {
  const w = clamp(r.w, Math.min(MIN_W, area.w), area.w);
  const h = clamp(r.h, Math.min(MIN_H, area.h), area.h);
  return { w, h, x: clamp(r.x, KEEP - w, area.w - KEEP), y: clamp(r.y, 0, area.h - DOCK_ROOM - 40) };
}

/** Where a window is drawn: its snapped place, or its own rect. */
export function frameOf(win: Pick<Win, 'rect' | 'snap'>, area: Area): Rect {
  if (!win.snap) return fitRect(win.rect, area);
  const h = area.h - DOCK_ROOM;
  const halfW = Math.round((area.w - GAP * 3) / 2);
  const halfH = Math.round((h - GAP * 2) / 2);
  const right = area.w - GAP - halfW;
  const low = GAP + halfH + GAP;
  switch (win.snap) {
    case 'max':
      return { x: 0, y: 0, w: area.w, h };
    case 'left':
      return { x: GAP, y: GAP, w: halfW, h: h - GAP };
    case 'right':
      return { x: right, y: GAP, w: halfW, h: h - GAP };
    case 'tl':
      return { x: GAP, y: GAP, w: halfW, h: halfH };
    case 'tr':
      return { x: right, y: GAP, w: halfW, h: halfH };
    case 'bl':
      return { x: GAP, y: low, w: halfW, h: halfH };
    default:
      return { x: right, y: low, w: halfW, h: halfH };
  }
}

export const winOf = (desk: Desk, app: AppId): Win | undefined => desk.wins.find((w) => w.app === app);

const topZ = (desk: Desk): number => desk.wins.reduce((z, w) => Math.max(z, w.z), 0);

/** The window in front on this desktop, if any is showing. */
export function frontOf(desk: Desk, space = desk.active): Win | undefined {
  return desk.wins
    .filter((w) => w.space === space && !w.min)
    .reduce<Win | undefined>((a, w) => (!a || w.z > a.z ? w : a), undefined);
}

const patch = (desk: Desk, app: AppId, change: Partial<Win>): Desk => ({
  ...desk,
  wins: desk.wins.map((w) => (w.app === app ? { ...w, ...change } : w)),
});

/**
 * Bring an app to the front, opening it if it is closed. An app has one
 * window, so if it is open on another desktop, that desktop comes up.
 */
export function openApp(desk: Desk, app: AppId, area: Area): Desk {
  const win = winOf(desk, app);
  if (win) {
    const front = frontOf(desk, win.space);
    if (win.space === desk.active && !win.min && front?.app === app) return desk;
    return { ...patch(desk, app, { min: false, z: topZ(desk) + 1 }), active: win.space };
  }
  const size = FIRST_SIZE[app];
  const w = Math.min(size.w, area.w - 64);
  const h = Math.min(size.h, area.h - DOCK_ROOM - 32);
  // Each new window steps down and right, so it never lands exactly on another.
  const step = desk.wins.filter((o) => o.space === desk.active).length * 32;
  // It never starts under the dock or off the side, either.
  const at = (room: number, size: number): number => clamp(Math.round((room - size) / 2) + step, GAP, room - size - GAP);
  const rect = fitRect({ w, h, x: at(area.w, w), y: at(area.h - DOCK_ROOM, h) }, area);
  return { ...desk, wins: [...desk.wins, { app, rect, snap: null, min: false, space: desk.active, z: topZ(desk) + 1 }] };
}

export const closeApp = (desk: Desk, app: AppId): Desk => ({ ...desk, wins: desk.wins.filter((w) => w.app !== app) });
export const minimizeApp = (desk: Desk, app: AppId): Desk => patch(desk, app, { min: true });

/** The dock's button: open it, bring it forward, or tuck it away if it is already in front. */
export function pressDock(desk: Desk, app: AppId, area: Area): Desk {
  const win = winOf(desk, app);
  if (win && !win.min && win.space === desk.active && frontOf(desk)?.app === app) return minimizeApp(desk, app);
  return openApp(desk, app, area);
}

/** Put a window at a new place. Moving a snapped window lets it go. */
export const placeApp = (desk: Desk, app: AppId, rect: Rect, area: Area): Desk =>
  patch(desk, app, { rect: fitRect(rect, area), snap: null });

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
/* Desktops                                                          */
/* ---------------------------------------------------------------- */

export const MAX_SPACES = 8;

export function addSpace(desk: Desk): Desk {
  if (desk.spaces.length >= MAX_SPACES) return desk;
  const n = 1 + desk.spaces.reduce((max, s) => Math.max(max, Number(s.id.slice(1)) || 0), 0);
  const names = new Set(desk.spaces.map((s) => s.name));
  let k = desk.spaces.length + 1;
  while (names.has(`Desktop ${k}`)) k += 1;
  const id = `s${n}`;
  return { ...desk, spaces: [...desk.spaces, { id, name: `Desktop ${k}` }], active: id };
}

export const goToSpace = (desk: Desk, id: string): Desk =>
  desk.active === id || !desk.spaces.some((s) => s.id === id) ? desk : { ...desk, active: id };

/** The desktop beside this one. Stops at the ends rather than going round. */
export function stepSpace(desk: Desk, by: 1 | -1): Desk {
  const to = desk.spaces[desk.spaces.findIndex((s) => s.id === desk.active) + by];
  return to ? goToSpace(desk, to.id) : desk;
}

export function renameSpace(desk: Desk, id: string, name: string): Desk {
  const clean = name.trim().slice(0, 40);
  return clean ? { ...desk, spaces: desk.spaces.map((s) => (s.id === id ? { ...s, name: clean } : s)) } : desk;
}

/** Closing a desktop never closes its windows: they move to the one beside it. The last one stays. */
export function closeSpace(desk: Desk, id: string): Desk {
  const at = desk.spaces.findIndex((s) => s.id === id);
  if (at < 0 || desk.spaces.length < 2) return desk;
  const to = (desk.spaces[at - 1] ?? desk.spaces[at + 1])!.id;
  return {
    spaces: desk.spaces.filter((s) => s.id !== id),
    active: desk.active === id ? to : desk.active,
    wins: desk.wins.map((w) => (w.space === id ? { ...w, space: to } : w)),
  };
}

export function sendToSpace(desk: Desk, app: AppId, space: string): Desk {
  return desk.spaces.some((s) => s.id === space) ? patch(desk, app, { space, min: false, z: topZ(desk) + 1 }) : desk;
}

/* ---------------------------------------------------------------- */
/* Remembering it                                                    */
/* ---------------------------------------------------------------- */

const SNAPS: readonly string[] = ['max', 'left', 'right', 'tl', 'tr', 'bl', 'br'];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** What was saved, or a fresh desktop when any of it can't be trusted. */
export function readDesk(raw: string | null): Desk {
  if (!raw) return emptyDesk();
  try {
    const d = JSON.parse(raw) as Partial<Desk>;
    const spaces = (Array.isArray(d.spaces) ? d.spaces : [])
      .filter((s): s is Space => typeof s?.id === 'string' && /^s\d+$/.test(s.id) && typeof s?.name === 'string')
      .slice(0, MAX_SPACES);
    if (!spaces.length) return emptyDesk();
    const ids = new Set(spaces.map((s) => s.id));
    const seen = new Set<string>();
    const wins = (Array.isArray(d.wins) ? d.wins : []).filter((w): w is Win => {
      const ok =
        APP_IDS.includes(w?.app) &&
        !seen.has(w.app) &&
        ids.has(w.space) &&
        num(w.z) &&
        num(w.rect?.x) &&
        num(w.rect?.y) &&
        num(w.rect?.w) &&
        num(w.rect?.h) &&
        (w.snap === null || SNAPS.includes(w.snap)) &&
        typeof w.min === 'boolean';
      if (ok) seen.add(w.app);
      return ok;
    });
    return { spaces, active: ids.has(d.active ?? '') ? d.active! : spaces[0]!.id, wins };
  } catch {
    return emptyDesk();
  }
}
