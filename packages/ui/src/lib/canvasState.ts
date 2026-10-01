import { useSyncExternalStore } from 'react';
import type { ViewerTarget } from '../components/ArtifactViewer.js';
import { bandFor, type RailBand } from './railState.js';

/*
 * The canvas (E5): which file is open beside the conversation, and how wide
 * the pane is.
 *
 * Its own small store rather than a field on the app's, for the same reason
 * the rail's collapse is: it is a property of this window and this device,
 * not of the workspace -- a second window can have a different file open, and
 * the width someone dragged to on a 27-inch screen means nothing on a laptop.
 *
 * WIDTH. A fraction of the window is what "40% by default" means, but a
 * person who drags the edge chose pixels, so that is what is kept. Clamped on
 * the way in and again on read, because a width saved on a wide screen must
 * not swallow the conversation on a narrow one.
 */

const KEY = 'harness.canvas.width';
export const CANVAS_MIN = 360;
/** The conversation keeps at least this much beside the canvas. */
const CENTRE_MIN = 420;
const DEFAULT_SHARE = 0.4;

export interface CanvasSnapshot {
  target: ViewerTarget | null;
  /** A bot's live browser in the canvas slot instead of a file (E8.1). */
  browser: string | null;
  /** Opened by the person (focus goes to it), not by a bot posting (it does not). */
  focus: boolean;
  /** The pane's width in pixels, already fitted to the window. */
  width: number;
  band: RailBand;
}

function innerWidth(): number {
  return typeof globalThis.innerWidth === 'number' ? globalThis.innerWidth : 1280;
}

/** The widest the pane may be in a window this wide, past the rail and a readable conversation. */
export function canvasMax(windowWidth: number): number {
  return Math.max(CANVAS_MIN, windowWidth - 248 - CENTRE_MIN);
}

export function fitCanvasWidth(px: number, windowWidth: number): number {
  return Math.round(Math.min(canvasMax(windowWidth), Math.max(CANVAS_MIN, px)));
}

function readWidth(windowWidth: number): number {
  let saved: number | null = null;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) saved = Number.parseInt(raw, 10);
  } catch {
    saved = null;
  }
  return fitCanvasWidth(saved && Number.isFinite(saved) ? saved : windowWidth * DEFAULT_SHARE, windowWidth);
}

export class CanvasState {
  #snap: CanvasSnapshot;
  #subs = new Set<() => void>();

  constructor(width = innerWidth()) {
    this.#snap = { target: null, browser: null, focus: false, width: readWidth(width), band: bandFor(width) };
  }

  getSnapshot = (): CanvasSnapshot => this.#snap;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  #set(next: Partial<CanvasSnapshot>): void {
    this.#snap = { ...this.#snap, ...next };
    for (const fn of this.#subs) fn();
  }

  open(target: ViewerTarget, focus = false): void {
    this.#set({ target, browser: null, focus: focus || (this.#snap.target !== null && this.#snap.focus) });
  }

  /** Watch a bot's browser in the canvas slot. */
  openBrowser(botId: string): void {
    this.#set({ browser: botId, target: null, focus: true });
  }

  close(): void {
    if (this.#snap.target || this.#snap.browser) this.#set({ target: null, browser: null });
  }

  /** The person dragged the edge. Kept for this device. */
  setWidth(px: number, windowWidth = innerWidth()): void {
    const width = fitCanvasWidth(px, windowWidth);
    if (width === this.#snap.width) return;
    try {
      globalThis.localStorage?.setItem(KEY, String(width));
    } catch {
      /* private mode: it lasts as long as the window */
    }
    this.#set({ width });
  }

  resize(windowWidth: number): void {
    const band = bandFor(windowWidth);
    const width = readWidth(windowWidth);
    if (band !== this.#snap.band || width !== this.#snap.width) this.#set({ band, width });
  }
}

export const canvasState = new CanvasState();

export function useCanvas(): CanvasSnapshot {
  return useSyncExternalStore(canvasState.subscribe, canvasState.getSnapshot, canvasState.getSnapshot);
}
