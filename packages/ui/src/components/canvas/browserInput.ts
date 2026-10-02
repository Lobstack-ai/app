import type { KeyModifier, LiveBrowserInput, PageBox, PagePoint } from '@harness/core';

/*
 * The person's hands on a bot's page, translated (BrowserTab.tsx).
 *
 * Everything here is arithmetic and naming, kept out of the component so it
 * can be held by tests: where on the page a click on a scaled picture lands,
 * where an element the bot touched sits over that picture, when a press that
 * moved is a drag, and what Playwright calls the key that was pressed.
 *
 * The page's size is the frame's `w` x `h`, in the page's CSS pixels; the
 * picture on screen is whatever size the pane gave it.
 */

export interface PageSize {
  w: number;
  h: number;
}

export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A point on the picture (client coordinates) as a point on the page, clamped inside it. */
export function toPage(clientX: number, clientY: number, rect: ScreenRect, page: PageSize): PagePoint {
  const fx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
  const fy = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
  const clamp = (v: number, max: number): number => Math.min(max, Math.max(0, v));
  return { x: Math.round(clamp(fx * page.w, page.w)), y: Math.round(clamp(fy * page.h, page.h)) };
}

/** Where a box on the page sits over the picture, in the picture's own pixels. */
export function boxOnPicture(box: PageBox, page: PageSize, shown: { width: number; height: number }): ScreenRect {
  const sx = page.w > 0 ? shown.width / page.w : 0;
  const sy = page.h > 0 ? shown.height / page.h : 0;
  return { left: box.x * sx, top: box.y * sy, width: box.w * sx, height: box.h * sy };
}

/**
 * The same box as percentages of the picture. What the overlay draws with:
 * a percentage follows the picture as the pane is resized, with nothing to
 * measure and nothing to redo on a resize.
 */
export function boxPercent(box: PageBox, page: PageSize): { left: string; top: string; width: string; height: string } {
  const pct = (v: number, of: number): string => `${of > 0 ? +((v / of) * 100).toFixed(3) : 0}%`;
  return { left: pct(box.x, page.w), top: pct(box.y, page.h), width: pct(box.w, page.w), height: pct(box.h, page.h) };
}

/** The middle of a box: where the ripple starts. */
export function boxCentre(box: PageBox): PagePoint {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

/** A press that moved further than this, in screen pixels, is a drag; less is a hand that wobbled. */
export const DRAG_SLOP = 4;

export function isDrag(from: { x: number; y: number }, to: { x: number; y: number }, slop = DRAG_SLOP): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > slop;
}

/** The pointer's button, by Playwright's name. */
export function buttonName(button: number): 'left' | 'right' | 'middle' {
  return button === 2 ? 'right' : button === 1 ? 'middle' : 'left';
}

export interface Modifierish {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** The modifiers held, in the order Playwright chords them. */
export function modifiersOf(e: Modifierish): KeyModifier[] {
  const out: KeyModifier[] = [];
  if (e.altKey) out.push('Alt');
  if (e.ctrlKey) out.push('Control');
  if (e.metaKey) out.push('Meta');
  if (e.shiftKey) out.push('Shift');
  return out;
}

export interface Keyish extends Modifierish {
  key: string;
  isComposing?: boolean;
}

/**
 * What a keydown on the stage means.
 *  - text:  a printable character, typed (batched with its neighbours).
 *  - send:  a named key or a chord, pressed on the page.
 *  - paste: the platform's paste shortcut: let the browser raise its `paste`
 *           event, which carries the clipboard, and send that.
 *  - leave: Escape. Reserved for stepping out of the page, so the person can
 *           always get their keyboard back.
 *  - null:  nothing to send (a lone modifier, a key the page cannot be sent).
 */
export type KeyOutcome =
  | { kind: 'text'; text: string }
  | { kind: 'send'; event: LiveBrowserInput }
  | { kind: 'paste' }
  | { kind: 'leave' }
  | null;

/** Keys Playwright knows by name and the daemon accepts. Escape is not one: it is the way out. */
const NAMED = new Set([
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);

const LONE = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock', 'Fn', 'FnLock', 'NumLock', 'ScrollLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock']);

function chord(key: string, mods: KeyModifier[]): KeyOutcome {
  return { kind: 'send', event: mods.length ? { kind: 'key', key, modifiers: mods } : { kind: 'key', key } };
}

export function mapKey(e: Keyish, mac: boolean): KeyOutcome {
  const { key } = e;
  /* Mid-composition (an IME, a dead key): the character arrives once it is finished. */
  if (e.isComposing || key === 'Process' || key === 'Dead' || key === 'Unidentified') return null;
  if (key === 'Escape') return { kind: 'leave' };
  if (LONE.has(key)) return null;
  const mods = modifiersOf(e);
  const command = mac ? e.metaKey : e.ctrlKey;
  if (command && !e.altKey && key.toLowerCase() === 'v') return { kind: 'paste' };
  if (NAMED.has(key)) return chord(key, mods);
  if ([...key].length !== 1) return null;
  /* AltGr on Windows and Linux reports Control+Alt and produces a character (@ on a German keyboard). */
  const altGraph = !mac && e.ctrlKey && e.altKey && !/^[a-z0-9]$/i.test(key);
  if (key === ' ') return e.ctrlKey || e.metaKey || e.altKey ? chord('Space', mods) : { kind: 'text', text: ' ' };
  if (altGraph) return { kind: 'text', text: key };
  if (e.ctrlKey || e.metaKey) return chord(key, mods);
  /* Option on a Mac is how accented characters are typed; elsewhere Alt is a shortcut. */
  if (e.altKey) return mac ? { kind: 'text', text: key } : chord(key, mods);
  return { kind: 'text', text: key };
}

/** The most text one `type` or `paste` sends; the daemon refuses more. */
export const MAX_TEXT = 2000;

interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const REAL_TIMERS: Timers = {
  set: (fn, ms) => globalThis.setTimeout(fn, ms),
  clear: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

/**
 * Printable keys, gathered into one `type` per burst: forty characters typed
 * quickly are one message and one `keyboard.type` on the page rather than
 * forty round trips. Anything else the person does flushes it first, so a
 * word and the Enter after it arrive in that order.
 */
export class TextBatch {
  #text = '';
  #timer: unknown = null;

  constructor(
    private readonly send: (text: string) => void,
    private readonly waitMs = 60,
    private readonly timers: Timers = REAL_TIMERS,
  ) {}

  add(text: string): void {
    this.#text += text;
    if (this.#text.length >= MAX_TEXT) {
      this.flush();
      return;
    }
    if (this.#timer === null) this.#timer = this.timers.set(() => this.flush(), this.waitMs);
  }

  flush(): void {
    if (this.#timer !== null) this.timers.clear(this.#timer);
    this.#timer = null;
    const text = this.#text;
    this.#text = '';
    if (text) this.send(text);
  }
}

/**
 * Wheel movement, summed for a frame's worth of time. A trackpad sends sixty
 * small deltas a second; the page needs a handful of scrolls.
 */
export class WheelBatch {
  #dx = 0;
  #dy = 0;
  #timer: unknown = null;

  constructor(
    private readonly send: (dx: number, dy: number) => void,
    private readonly waitMs = 50,
    private readonly timers: Timers = REAL_TIMERS,
  ) {}

  add(dx: number, dy: number): void {
    this.#dx += dx;
    this.#dy += dy;
    if (this.#timer === null) this.#timer = this.timers.set(() => this.flush(), this.waitMs);
  }

  flush(): void {
    if (this.#timer !== null) this.timers.clear(this.#timer);
    this.#timer = null;
    const dx = Math.round(this.#dx);
    const dy = Math.round(this.#dy);
    this.#dx = 0;
    this.#dy = 0;
    if (dx || dy) this.send(dx, dy);
  }
}

/** How a wheel event's delta is measured (WheelEvent.deltaMode), in pixels. */
export function wheelPixels(delta: number, mode: number, pageHeight: number): number {
  return mode === 1 ? delta * 16 : mode === 2 ? delta * pageHeight : delta;
}

/** Within this long, and this close, a second click makes a double click. */
export const DOUBLE_MS = 250;

/**
 * Left clicks, held for a moment to see whether a second one follows.
 *
 * The daemon plays `clicks: 2` as a whole double click (down, up, down, up),
 * so sending the first click at once and a double after it would give the
 * page three clicks -- a paragraph selected instead of a word. A quarter of
 * a second is less than a frame at the browser's own pace, so nobody feels
 * the wait. Right and middle clicks go at once.
 */
export class ClickGroup {
  #held: { point: PagePoint; screen: { x: number; y: number }; modifiers: KeyModifier[]; timer: unknown } | null = null;

  constructor(
    private readonly send: (event: LiveBrowserInput) => void,
    private readonly timers: Timers = REAL_TIMERS,
    private readonly windowMs = DOUBLE_MS,
  ) {}

  click(point: PagePoint, screen: { x: number; y: number }, button: 'left' | 'right' | 'middle', modifiers: KeyModifier[]): void {
    const held = this.#held;
    if (button === 'left' && held && !isDrag(held.screen, screen)) {
      this.timers.clear(held.timer);
      this.#held = null;
      this.send(clickEvent(held.point, 'left', 2, held.modifiers));
      return;
    }
    this.flush();
    if (button !== 'left') {
      this.send(clickEvent(point, button, 1, modifiers));
      return;
    }
    const timer = this.timers.set(() => this.flush(), this.windowMs);
    this.#held = { point, screen, modifiers, timer };
  }

  /** Send a held click now: something else is about to happen on the page. */
  flush(): void {
    const held = this.#held;
    if (!held) return;
    this.timers.clear(held.timer);
    this.#held = null;
    this.send(clickEvent(held.point, 'left', 1, held.modifiers));
  }
}

function clickEvent(p: PagePoint, button: 'left' | 'right' | 'middle', clicks: 1 | 2, modifiers: KeyModifier[]): LiveBrowserInput {
  return {
    kind: 'click',
    x: p.x,
    y: p.y,
    ...(button !== 'left' ? { button } : {}),
    ...(clicks === 2 ? { clicks } : {}),
    ...(modifiers.length ? { modifiers } : {}),
  };
}

/**
 * What the person typed in the address field, as an address the daemon will
 * open, or null. A bare host gets https, the way every browser does it.
 */
export function addressFrom(typed: string): string | null {
  const raw = typed.trim();
  if (!raw || /\s/.test(raw)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^:/]+:\d+(\/|$)/.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** An address split for showing: the host carries it, the rest is quiet. */
export function splitAddress(url: string): { host: string; rest: string } {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { host: url, rest: '' };
    const host = u.host.replace(/^www\./, '');
    const rest = `${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}`;
    return { host, rest };
  } catch {
    return { host: url, rest: '' };
  }
}
