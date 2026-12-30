import { useSyncExternalStore } from 'react';

/**
 * The side navigation's state: a slim rail of destinations and, beside it, a
 * panel showing what is in the one picked (docs/design/dual-side-nav.md).
 *
 * THREE WIDTHS.
 *
 *  - Phone (760px and under): the rail and panel are today's slide-over,
 *    together. Nothing is stored for it and ⌘B does nothing there.
 *  - Narrow (761-999px): the panel always starts hidden -- a 240px panel in a
 *    900px window leaves a thread about 600px. ⌘B shows it for this session
 *    only; entering the band again hides it again.
 *  - Wide (1000px and over): the remembered choice, expanded by default.
 *
 * Remembered per person where the app knows who that is (the Lobstack account
 * signed in on this computer), else per device, in localStorage with a
 * try/catch on both sides like every other preference here: a private window
 * throws.
 *
 * The canvas still docks by the old three bands (`bandFor`, below), which are
 * about the canvas's room, not the sidebar's; they are kept as they were.
 */

/* ---------- the canvas's bands (unchanged) ---------- */

export type RailBand = 'phone' | 'mid' | 'wide';

export const PHONE_MAX = 760;
export const MID_MAX = 1100;

export function bandFor(width: number): RailBand {
  if (width <= PHONE_MAX) return 'phone';
  if (width <= MID_MAX) return 'mid';
  return 'wide';
}

/* ---------- the side navigation ---------- */

export type NavBand = 'phone' | 'narrow' | 'wide';

/** Below this the panel starts hidden. */
export const NARROW_BELOW = 1000;

export function navBandFor(width: number): NavBand {
  if (width <= PHONE_MAX) return 'phone';
  if (width < NARROW_BELOW) return 'narrow';
  return 'wide';
}

/** A place in the rail. */
export type NavDest = 'home' | 'approvals' | 'agents' | 'teams' | 'library' | 'automations' | 'spend' | 'apps';

export const NAV_DESTS: readonly NavDest[] = ['home', 'approvals', 'agents', 'teams', 'library', 'automations', 'spend', 'apps'];

/**
 * The places with a panel beside the rail. Only where it adds something the
 * page does not already show: the agents, the teams, and Home's recent
 * conversations. Everywhere else the panel repeated the page -- the Library's
 * collections were its tabs, Apps' categories its chips, Automations' schedules
 * its own list, Approvals' agents the same nine as Home's -- so those rooms are
 * the rail and the page alone (2026-12 sweep, P0-1).
 */
export const PANEL_DESTS: readonly NavDest[] = ['home', 'agents', 'teams'];

export function hasPanel(dest: NavDest): boolean {
  return PANEL_DESTS.includes(dest);
}

export const PANEL_MIN = 200;
export const PANEL_MAX = 360;
export const PANEL_DEFAULT = 240;

export function clampWidth(w: number): number {
  if (!Number.isFinite(w)) return PANEL_DEFAULT;
  return Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, w)));
}

const KEY = 'harness.nav';
/** The old sidebar's setting: `{ mid?, wide?: 'collapsed' | 'expanded' }`. */
const OLD_KEY = 'harness.rail';

export interface NavPrefs {
  /** The panel is hidden: the rail alone. */
  collapsed: boolean;
  width: number;
  /** The small word under each rail icon. */
  labels: boolean;
}

export const DEFAULT_PREFS: NavPrefs = { collapsed: false, width: PANEL_DEFAULT, labels: true };

function keyFor(userId: string | null): string {
  return userId ? `${KEY}.${userId}` : KEY;
}

function parse(raw: string | null | undefined): Partial<NavPrefs> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Partial<NavPrefs>) : null;
  } catch {
    return null;
  }
}

function tidy(p: Partial<NavPrefs>): NavPrefs {
  return {
    collapsed: p.collapsed === true,
    width: clampWidth(typeof p.width === 'number' ? p.width : PANEL_DEFAULT),
    labels: p.labels !== false,
  };
}

/**
 * The old setting, read once. The icon rail (`wide: 'collapsed'`) becomes the
 * rail alone; anything else, the rail and panel. The old middle-width choice
 * goes: narrow windows always open with the panel hidden now. The old key is
 * removed so this never runs twice.
 */
export function migrateOld(): NavPrefs | null {
  try {
    const store = globalThis.localStorage;
    if (!store) return null;
    const raw = store.getItem(OLD_KEY);
    if (raw === null) return null;
    const old = parse(raw) as { wide?: unknown } | null;
    const prefs: NavPrefs = { ...DEFAULT_PREFS, collapsed: old?.wide === 'collapsed' };
    store.setItem(KEY, JSON.stringify(prefs));
    store.removeItem(OLD_KEY);
    return prefs;
  } catch {
    return null;
  }
}

/** The stored choice for a person (or the device), migrating the old one on first read. */
export function readPrefs(userId: string | null = null): NavPrefs {
  try {
    const store = globalThis.localStorage;
    const mine = parse(store?.getItem(keyFor(userId)));
    if (mine) return tidy(mine);
    // A person with nothing stored yet starts from this computer's choice.
    const device = parse(store?.getItem(KEY));
    if (device) return tidy(device);
  } catch {
    return { ...DEFAULT_PREFS };
  }
  return migrateOld() ?? { ...DEFAULT_PREFS };
}

export function writePrefs(prefs: NavPrefs, userId: string | null = null): void {
  try {
    globalThis.localStorage?.setItem(keyFor(userId), JSON.stringify(tidy(prefs)));
  } catch {
    /* nothing to do */
  }
}

export interface RailSnapshot {
  band: NavBand;
  /** The panel is hidden. Never on a phone, where the slide-over shows both. */
  collapsed: boolean;
  width: number;
  labels: boolean;
  /** What the panel shows (and which rail item is lit). */
  dest: NavDest;
  /** The panel shown over the page while it is collapsed, or null. */
  peek: NavDest | null;
}

function currentWidth(): number {
  return typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : 1280;
}

/**
 * One navigation state for the whole window.
 *
 * An external store rather than component state because several things read
 * it -- the rail, the top bar's toggle, the palette's "Toggle sidebar", the
 * menu, the room tabs -- and ⌘B is handled in App.
 */
export class RailState {
  #snap: RailSnapshot;
  #prefs: NavPrefs;
  #user: string | null = null;
  #subs = new Set<() => void>();

  constructor(width = currentWidth()) {
    const band = navBandFor(width);
    this.#prefs = readPrefs(null);
    this.#snap = {
      band,
      collapsed: this.#collapsedFor(band),
      width: this.#prefs.width,
      labels: this.#prefs.labels,
      dest: 'home',
      peek: null,
    };
  }

  #collapsedFor(band: NavBand): boolean {
    if (band === 'phone') return false;
    if (band === 'narrow') return true;
    return this.#prefs.collapsed;
  }

  getSnapshot = (): RailSnapshot => this.#snap;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  #set(patch: Partial<RailSnapshot>): void {
    const next = { ...this.#snap, ...patch };
    if ((Object.keys(next) as Array<keyof RailSnapshot>).every((k) => next[k] === this.#snap[k])) return;
    this.#snap = next;
    for (const fn of this.#subs) fn();
  }

  #save(patch: Partial<NavPrefs>): void {
    this.#prefs = { ...this.#prefs, ...patch };
    writePrefs(this.#prefs, this.#user);
  }

  /** The window changed size. A new band brings that band's own state. */
  resize(width: number): void {
    const band = navBandFor(width);
    if (band === this.#snap.band) return;
    this.#set({ band, collapsed: this.#collapsedFor(band), peek: null });
  }

  /** Whose layout this is: the signed-in account's id, or null for the device's. */
  setUser(userId: string | null): void {
    if (userId === this.#user) return;
    this.#user = userId;
    this.#prefs = readPrefs(userId);
    this.#set({
      collapsed: this.#collapsedFor(this.#snap.band),
      width: this.#prefs.width,
      labels: this.#prefs.labels,
    });
  }

  /** ⌘B, the top bar's button, the panel's own ⇤. Remembered on a wide window only. */
  toggle(): void {
    if (this.#snap.band === 'phone') return;
    const collapsed = !this.#snap.collapsed;
    if (this.#snap.band === 'wide') this.#save({ collapsed });
    this.#set({ collapsed, peek: null });
  }

  /** While dragging the panel's edge; `persist` on letting go. */
  setWidth(width: number, persist = false): void {
    const w = clampWidth(width);
    if (persist) this.#save({ width: w });
    this.#set({ width: w });
  }

  setLabels(labels: boolean): void {
    this.#save({ labels });
    this.#set({ labels });
  }

  /** A rail item was picked: its panel shows. */
  choose(dest: NavDest): void {
    this.#set({ dest });
  }

  /** The panel over the page while collapsed. Null closes it. A place with no panel has nothing to peek. */
  peekAt(dest: NavDest | null): void {
    if (dest && (!this.#snap.collapsed || !hasPanel(dest))) return;
    this.#set(dest ? { peek: dest, dest } : { peek: null });
  }
}

export const railState = new RailState();

let listening = false;
function listen(): void {
  if (listening || typeof globalThis.addEventListener !== 'function') return;
  listening = true;
  globalThis.addEventListener('resize', () => railState.resize(currentWidth()));
}

export function useRail(): RailSnapshot {
  listen();
  return useSyncExternalStore(railState.subscribe, railState.getSnapshot, railState.getSnapshot);
}

/** The panel is on screen, pushed or peeking, showing `dest`. */
export function panelShows(snap: RailSnapshot, dest: NavDest): boolean {
  if (snap.band === 'phone' || !hasPanel(dest)) return false;
  return snap.dest === dest && (!snap.collapsed || snap.peek === dest);
}

/* ---------- which panel a page belongs to ---------- */

/** The rail item a view lives under. `inTeam`: a thread in a team, not a direct conversation. */
export function destForView(kind: string, inTeam: boolean): NavDest | null {
  switch (kind) {
    case 'home':
      return 'home';
    case 'approvals':
      return 'approvals';
    case 'library':
    case 'tables':
      return 'library';
    case 'routines':
    case 'triggers':
      return 'automations';
    case 'runs':
    case 'run':
    case 'jobs':
    case 'spend':
    case 'performance':
      return 'spend';
    case 'agents':
      return 'agents';
    case 'teams':
      return 'teams';
    case 'apps':
    case 'connectors':
    case 'skills':
      return 'apps';
    case 'channel':
    case 'new_channel':
      return 'teams';
    case 'first_bot':
      return 'agents';
    case 'thread':
      return inTeam ? 'teams' : 'agents';
    default:
      return null;
  }
}

/**
 * The panel after going somewhere. It follows the page -- except that a
 * conversation opened from Home keeps Home's recent list, so the list you
 * came from stays where it was.
 */
export function nextDest(current: NavDest, kind: string, inTeam: boolean): NavDest {
  const to = destForView(kind, inTeam);
  if (!to) return current;
  if (kind === 'thread' && current === 'home') return current;
  return to;
}
