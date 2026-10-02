import { useSyncExternalStore } from 'react';

/*
 * The terminal panel's own state: open or not, its height, maximised, and
 * which tab is in front. Kept per device, like the rail and the canvas width:
 * someone who keeps a terminal open at 320px expects it there tomorrow.
 *
 * The tabs themselves are not here. They are shells in the daemon, and the
 * daemon is the one record of which are open (terminal.list), so a window
 * that reloads or reconnects shows the same ones.
 */

const KEY = 'harness.terminal';
export const TERMINAL_MIN = 140;
const DEFAULT_HEIGHT = 300;
/** The tab that shows bots' commands. Always first, never closed. */
export const BOTS_TAB = 'bots';

export interface TerminalSnapshot {
  open: boolean;
  height: number;
  maximized: boolean;
  active: string;
  /** Bumped by "New Terminal" from a menu or the palette; the panel opens one when it changes. */
  wantNew: number;
}

interface Saved {
  open?: boolean;
  height?: number;
}

function read(): Saved {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return raw ? (JSON.parse(raw) as Saved) : {};
  } catch {
    return {};
  }
}

function windowHeight(): number {
  return typeof globalThis.innerHeight === 'number' ? globalThis.innerHeight : 900;
}

/** Room for the panel: at least the minimum, and never so tall the view above disappears. */
export function fitTerminalHeight(px: number, winHeight = windowHeight()): number {
  return Math.round(Math.min(Math.max(TERMINAL_MIN, winHeight - 220), Math.max(TERMINAL_MIN, px)));
}

class TerminalState {
  #snap: TerminalSnapshot;
  #subs = new Set<() => void>();

  constructor() {
    const saved = read();
    this.#snap = {
      open: saved.open === true,
      height: fitTerminalHeight(typeof saved.height === 'number' ? saved.height : DEFAULT_HEIGHT),
      maximized: false,
      active: BOTS_TAB,
      wantNew: 0,
    };
  }

  get = (): TerminalSnapshot => this.#snap;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  #set(patch: Partial<TerminalSnapshot>): void {
    this.#snap = { ...this.#snap, ...patch };
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify({ open: this.#snap.open, height: this.#snap.height }));
    } catch {
      /* private window: kept for this session */
    }
    this.#subs.forEach((fn) => fn());
  }

  toggle(): void {
    this.#set({ open: !this.#snap.open });
  }
  show(tab?: string): void {
    this.#set({ open: true, ...(tab ? { active: tab } : {}) });
  }
  /** Open the panel and ask it for a new terminal where the person is. */
  requestNew(): void {
    this.#set({ open: true, wantNew: this.#snap.wantNew + 1 });
  }
  hide(): void {
    this.#set({ open: false, maximized: false });
  }
  setActive(tab: string): void {
    this.#set({ active: tab });
  }
  setHeight(px: number): void {
    this.#set({ height: fitTerminalHeight(px), maximized: false });
  }
  toggleMaximized(): void {
    this.#set({ maximized: !this.#snap.maximized });
  }
}

export const terminalState = new TerminalState();

export function useTerminalState(): TerminalSnapshot {
  return useSyncExternalStore(terminalState.subscribe, terminalState.get, terminalState.get);
}

/**
 * Ctrl+` toggles the panel, on every platform, the way VS Code and Cursor do
 * it -- including on a Mac, where ⌘` is the system's own "next window".
 * Checked by `code` as well as `key`, because the backquote moves on other
 * layouts.
 */
export function isTerminalToggle(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean {
  return e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.code === 'Backquote' || e.key === '`');
}
