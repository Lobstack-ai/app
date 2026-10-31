import { useSyncExternalStore } from 'react';
import type { ViewerTarget } from '../components/ArtifactViewer.js';
import { bandFor, type RailBand } from './railState.js';

/*
 * The canvas (E5): the tabs open beside the conversation -- files, a bot's
 * browser, automations, runs -- which one is in front, and how wide the pane
 * is.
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

/**
 * One tab in the canvas. A file is keyed by its series, so a bot's revision
 * replaces the tab it revises instead of opening another; everything else is
 * keyed by what it shows.
 */
export type CanvasItem =
  | { kind: 'file'; key: string; target: ViewerTarget }
  /** A bot's live browser (E8.1, B1-B3). */
  | { kind: 'browser'; key: string; botId: string }
  /** A routine or workflow as a recipe (A1, W2). */
  | { kind: 'routine'; key: string; routineId: string }
  | { kind: 'trigger'; key: string; triggerId: string }
  /** A finished run's browser steps, as a filmstrip (B4). */
  | { kind: 'run'; key: string; runId: string }
  /** A workflow run, each step lit as it goes (W4). */
  | { kind: 'workflowRun'; key: string; workflowRunId: string }
  /**
   * A repository's code, read-only: branches, the tree, a file, a search.
   * One tab per repository. `threadId` is the conversation it was opened
   * from, whose branch it shows when that conversation has worked there;
   * `ref` is a branch picked instead. `reveal` is a file to show, and its
   * `seq` moves each time, so asking for the same file again still lands.
   */
  | {
      kind: 'code';
      key: string;
      repoId: string;
      threadId: string | null;
      ref: string | null;
      reveal: CodeReveal | null;
    }
  /**
   * A media link from a message, fetched by the daemon and previewed here
   * (lib/links.ts). Shows the address and Open in Your Browser when it
   * cannot be shown.
   */
  | { kind: 'link'; key: string; url: string }
  /** The canvas opened with nothing in it: says what goes here. Gone when anything opens. */
  | { kind: 'blank'; key: string };

export interface CodeReveal {
  path: string;
  line: number | null;
  /** Diff rather than the file. */
  changes?: boolean;
  seq: number;
}

export const BLANK_KEY = 'blank';

export type CanvasKind = CanvasItem['kind'];

/** More than this and the oldest tab in the background closes. */
export const MAX_TABS = 8;

export interface CanvasSnapshot {
  /** The tabs, in the order they were opened. */
  items: CanvasItem[];
  /** The tab in front, or null when the canvas is closed. */
  active: string | null;
  /** Tabs a bot opened behind the one in front, not yet looked at. */
  unseen: string[];
  /** The file in front, when the tab in front is a file. */
  target: ViewerTarget | null;
  /** The bot whose browser is in front, when the tab in front is a browser. */
  browser: string | null;
  /** Opened by the person (focus goes to it), not by a bot posting (it does not). */
  focus: boolean;
  /**
   * Put away with its tabs kept (the Canvas button, Ctrl/Cmd+\\). Closing is
   * the X, and takes the tabs with it.
   */
  hidden: boolean;
  /** The pane's width in pixels, already fitted to the window. */
  width: number;
  band: RailBand;
}

export function fileKey(target: ViewerTarget): string {
  return `file:${target.seriesId ?? target.artifactId ?? target.sha256}`;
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
    this.#snap = {
      items: [],
      active: null,
      unseen: [],
      target: null,
      browser: null,
      focus: false,
      hidden: false,
      width: readWidth(width),
      band: bandFor(width),
    };
  }

  getSnapshot = (): CanvasSnapshot => this.#snap;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  #set(next: Partial<CanvasSnapshot>): void {
    const snap = { ...this.#snap, ...next };
    const front = snap.items.find((i) => i.key === snap.active) ?? null;
    snap.target = front?.kind === 'file' ? front.target : null;
    snap.browser = front?.kind === 'browser' ? front.botId : null;
    this.#snap = snap;
    for (const fn of this.#subs) fn();
  }

  /**
   * Put an item in the canvas. An item already there (same key) is replaced
   * where it stands, so a file's new version takes its own tab's place.
   * `front` brings it forward; a bot posting while the person reads another
   * tab adds it behind, marked unseen.
   */
  #put(item: CanvasItem, front: boolean, focus: boolean, show = front): void {
    /* The empty tab only ever stands in for nothing: anything real replaces it. */
    const current = item.kind === 'blank' ? this.#snap.items : this.#snap.items.filter((i) => i.kind !== 'blank');
    const at = current.findIndex((i) => i.key === item.key);
    let items = at >= 0 ? current.map((i, n) => (n === at ? item : i)) : [...current, item];
    const kept = this.#snap.active !== null && items.some((i) => i.key === this.#snap.active);
    const active = front || !kept ? item.key : this.#snap.active;
    /* Too many: the oldest tab that is not in front goes. */
    while (items.length > MAX_TABS) {
      const drop = items.find((i) => i.key !== active);
      if (!drop) break;
      items = items.filter((i) => i !== drop);
    }
    const keys = new Set(items.map((i) => i.key));
    const unseen = this.#snap.unseen.filter((k) => keys.has(k) && k !== active);
    if (active !== item.key && !unseen.includes(item.key)) unseen.push(item.key);
    this.#set({
      items,
      active,
      unseen,
      focus: front ? focus || (this.#snap.active !== null && this.#snap.focus) : this.#snap.focus,
      // Something the person opened is something they want to see; a bot's
      // post does not bring back a canvas they put away.
      hidden: show ? false : this.#snap.hidden && kept,
    });
  }

  /** A file, in front. A revision of a file already open replaces its tab. */
  open(target: ViewerTarget, focus = false): void {
    this.#put({ kind: 'file', key: fileKey(target), target }, true, focus);
  }

  /** A file a bot posted while another tab is in front: added behind it. */
  add(target: ViewerTarget): void {
    const key = fileKey(target);
    const front = this.#snap.active === null || this.#snap.active === key;
    this.#put({ kind: 'file', key, target }, front, false, false);
  }

  /** Watch a bot's browser. */
  openBrowser(botId: string): void {
    this.#put({ kind: 'browser', key: `browser:${botId}`, botId }, true, true);
  }

  /**
   * An agent started browsing (canvas/browserAutoOpen.ts): its browser shows
   * in the canvas without taking the keyboard -- in front when the canvas was
   * closed or empty, behind (marked unseen) when the person is reading
   * another tab there.
   */
  watchBrowser(botId: string): void {
    const key = `browser:${botId}`;
    const s = this.#snap;
    const front = s.active === null || s.hidden || s.active === key;
    this.#put({ kind: 'browser', key, botId }, front, false, true);
  }

  openRoutine(routineId: string): void {
    this.#put({ kind: 'routine', key: `routine:${routineId}`, routineId }, true, true);
  }

  openTrigger(triggerId: string): void {
    this.#put({ kind: 'trigger', key: `trigger:${triggerId}`, triggerId }, true, true);
  }

  openRun(runId: string): void {
    this.#put({ kind: 'run', key: `run:${runId}`, runId }, true, true);
  }

  openWorkflowRun(workflowRunId: string): void {
    this.#put({ kind: 'workflowRun', key: `workflowRun:${workflowRunId}`, workflowRunId }, true, true);
  }

  #seq = 0;

  /** A repository's code; with `reveal`, one file in it, at a line. */
  openCode(
    repoId: string,
    opts: { threadId?: string | null; ref?: string | null; reveal?: Omit<CodeReveal, 'seq'> | null } = {},
  ): void {
    const key = `code:${repoId}`;
    const was = this.#snap.items.find((i): i is Extract<CanvasItem, { kind: 'code' }> => i.key === key && i.kind === 'code');
    const threadId = opts.threadId !== undefined ? opts.threadId : (was?.threadId ?? null);
    // A different conversation's branch is a different thing to show; a
    // branch picked by hand stays picked only within the same one.
    const ref = opts.ref !== undefined ? opts.ref : was && was.threadId === threadId ? was.ref : null;
    const reveal = opts.reveal ? { ...opts.reveal, seq: ++this.#seq } : (was?.reveal ?? null);
    this.#put({ kind: 'code', key, repoId, threadId, ref, reveal }, true, true);
  }

  /** A media link, previewed. The person clicked it, so it comes forward. */
  openLink(url: string): void {
    this.#put({ kind: 'link', key: `link:${url}`, url }, true, true);
  }

  /** The canvas with nothing in it yet. */
  openBlank(): void {
    this.#put({ kind: 'blank', key: BLANK_KEY }, true, true);
  }

  /** Put the canvas away, keeping its tabs. */
  hide(): void {
    if (this.#snap.items.length && !this.#snap.hidden) this.#set({ hidden: true });
  }

  /** Bring a put-away canvas back. */
  show(): void {
    if (this.#snap.hidden) this.#set({ hidden: false, focus: true });
  }

  /**
   * The Canvas button: away if it is showing, back if it was put away, and
   * opened on `empty` (the code of the conversation's repository, or the
   * empty tab) when there is nothing in it.
   */
  toggle(empty: () => void): void {
    if (!this.#snap.items.length) empty();
    else if (this.#snap.hidden) this.show();
    else this.hide();
  }

  /** Bring a tab forward. */
  activate(key: string): void {
    if (!this.#snap.items.some((i) => i.key === key) || key === this.#snap.active) return;
    this.#set({ active: key, unseen: this.#snap.unseen.filter((k) => k !== key) });
  }

  /** Close one tab; the one to its left comes forward (or the next, for the first). */
  closeItem(key: string): void {
    const at = this.#snap.items.findIndex((i) => i.key === key);
    if (at < 0) return;
    const items = this.#snap.items.filter((i) => i.key !== key);
    let active = this.#snap.active;
    if (active === key) active = (items[at - 1] ?? items[at] ?? null)?.key ?? null;
    this.#set({ items, active, unseen: this.#snap.unseen.filter((k) => k !== key) });
  }

  /** Keep one tab, in front; close the rest. */
  closeOthers(key: string): void {
    const keep = this.#snap.items.find((i) => i.key === key);
    if (!keep) return;
    this.#set({ items: [keep], active: key, unseen: [] });
  }

  /** Close the canvas: every tab. */
  close(): void {
    if (this.#snap.items.length || this.#snap.hidden) this.#set({ items: [], active: null, unseen: [], hidden: false });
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
