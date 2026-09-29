import { useSyncExternalStore } from 'react';

/**
 * Whether the rail is a column of names or a column of icons.
 *
 * Pattern: ReUI c-sidebar-2 (https://reui.io/r/c-sidebar-2.json) -- a rail that
 * collapses to icons, labels as tooltips, one toggle in the header and a grab
 * strip on the panel's edge. Rebuilt here without a provider or Tailwind.
 *
 * THREE WIDTHS, TWO REMEMBERED CHOICES.
 *
 *  - Phone (760px and under): the rail is today's slide-over and never an icon
 *    column. Nothing is stored for it and ⌘B does nothing there.
 *  - Middle (761-1100px): starts collapsed, because a 248px column in a
 *    1000px window leaves a thread about 700px, and a 64px one gives it back.
 *  - Wide (over 1100px): starts expanded, exactly as before.
 *
 * The toggle remembers a choice for the width you made it at, and only that
 * one. Expanding the rail on a laptop keeps it expanded on that laptop the
 * next time -- but does not follow you into the narrow window you drag beside
 * an editor, where the collapsed default is the reason this exists. Crossing a
 * boundary while the window is open applies that band's choice.
 *
 * Per device, in localStorage, with a try/catch on both sides like every other
 * preference here (`readTheme`, `readRailFoot`): a private window throws.
 */

export type RailBand = 'phone' | 'mid' | 'wide';

export const PHONE_MAX = 760;
export const MID_MAX = 1100;
const KEY = 'harness.rail';

export function bandFor(width: number): RailBand {
  if (width <= PHONE_MAX) return 'phone';
  if (width <= MID_MAX) return 'mid';
  return 'wide';
}

type Stored = Partial<Record<'mid' | 'wide', 'collapsed' | 'expanded'>>;

function readStored(): Stored {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Stored) : {};
  } catch {
    return {};
  }
}

/** Collapsed or not, for a band: the stored choice, else the band's default. */
export function readRailCollapsed(band: RailBand): boolean {
  if (band === 'phone') return false;
  const choice = readStored()[band];
  if (choice === 'collapsed') return true;
  if (choice === 'expanded') return false;
  return band === 'mid';
}

export function writeRailCollapsed(band: RailBand, collapsed: boolean): void {
  if (band === 'phone') return;
  try {
    const next: Stored = { ...readStored(), [band]: collapsed ? 'collapsed' : 'expanded' };
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* nothing to do */
  }
}

export interface RailSnapshot {
  band: RailBand;
  collapsed: boolean;
}

function currentWidth(): number {
  return typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : 1280;
}

/**
 * One rail state for the whole window.
 *
 * An external store rather than component state because three things read it
 * -- the rail, the top bar's toggle and the palette's "Toggle sidebar" -- and
 * ⌘B is handled in App. None of them should have to be handed it.
 */
export class RailState {
  #snap: RailSnapshot;
  #subs = new Set<() => void>();

  constructor(width = currentWidth()) {
    const band = bandFor(width);
    this.#snap = { band, collapsed: readRailCollapsed(band) };
  }

  getSnapshot = (): RailSnapshot => this.#snap;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  #set(next: RailSnapshot): void {
    if (next.band === this.#snap.band && next.collapsed === this.#snap.collapsed) return;
    this.#snap = next;
    for (const fn of this.#subs) fn();
  }

  /** The window changed size. A new band brings that band's own choice. */
  resize(width: number): void {
    const band = bandFor(width);
    if (band === this.#snap.band) return;
    this.#set({ band, collapsed: readRailCollapsed(band) });
  }

  toggle(): void {
    if (this.#snap.band === 'phone') return;
    const collapsed = !this.#snap.collapsed;
    writeRailCollapsed(this.#snap.band, collapsed);
    this.#set({ band: this.#snap.band, collapsed });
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
