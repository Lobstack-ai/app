import { isTypingTarget } from './shortcuts.js';

/**
 * Moving around by keyboard (UX 22).
 *
 * The audit counted 26 Tab presses from launch to the first Review: every
 * row in the sidebar was its own Tab stop. Now:
 *
 *   - the sidebar is one Tab stop, and the arrow keys move inside it (a
 *     roving tabindex: the row you are on, or last left, is the stop);
 *   - F6 and Shift+F6 go round the three places a person works in: the
 *     sidebar, the page, the message box;
 *   - Alt+↑ / Alt+↓ open the agent above or below in the sidebar, and
 *     Alt+Shift+↓ the next one that is waiting on you;
 *   - "Skip to content" is the first Tab stop in the window.
 *
 * None of them gets in the way of typing. F6 types nothing, so it works from
 * a text box too. Alt+arrows do something in a text box -- on a Mac, Option+↑
 * and Option+↓ move the caret by paragraph, and with Shift they select -- so
 * in a text box, a select or an open list they are left alone. On a Mac the
 * keys are Option, shown as ⌥, and never Command or Control with it.
 *
 * They are not menu accelerators on purpose: an accelerator in the shell's
 * menu is taken before the page sees it, text box or not, and Option+↓ would
 * stop moving the caret. They are listed on the shortcuts sheet instead
 * (NAV_SHEET).
 */

export type NavKey = 'prevAgent' | 'nextAgent' | 'nextNeedsYou' | 'nextRegion' | 'prevRegion';

export interface NavKeyEvent {
  key: string;
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  target?: EventTarget | null;
}

/** Somewhere arrows already mean something: a list, a menu, a dialog over the page. */
function arrowsTaken(target: EventTarget | null | undefined): boolean {
  if (isTypingTarget(target)) return true;
  const el = target as Element | null | undefined;
  if (!el || typeof (el as Element).closest !== 'function') return false;
  return (
    el.closest('[role="listbox"], [role="menu"], [role="menubar"], [role="combobox"], [role="dialog"], [aria-modal="true"]') !==
    null
  );
}

/** Which of the keys above this keydown is, or null. */
export function navKeyOf(e: NavKeyEvent): NavKey | null {
  if (e.isComposing || e.ctrlKey || e.metaKey) return null;
  if (e.key === 'F6') {
    if (e.altKey) return null;
    return e.shiftKey ? 'prevRegion' : 'nextRegion';
  }
  if (!e.altKey) return null;
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return null;
  if (arrowsTaken(e.target)) return null;
  if (e.shiftKey) return e.key === 'ArrowDown' ? 'nextNeedsYou' : null;
  return e.key === 'ArrowDown' ? 'nextAgent' : 'prevAgent';
}

/**
 * The agent above or below `current` in the sidebar's order. From nowhere
 * (Home, a team), ↓ starts at the top and ↑ at the bottom. Stops at the ends:
 * wrapping round would put the last agent one key from the first, which
 * reads as a jump, not a step.
 */
export function stepAgent(ids: readonly string[], current: string | null, dir: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const at = current ? ids.indexOf(current) : -1;
  if (at < 0) return dir === 1 ? ids[0]! : ids.at(-1)!;
  const next = at + dir;
  return next >= 0 && next < ids.length ? ids[next]! : null;
}

/**
 * The next agent after `current`, in the sidebar's order and round from the
 * top, that has something waiting on you. `current` itself counts last, so
 * with one agent waiting you land there from anywhere, and null only when
 * nobody is waiting.
 */
export function nextNeedingAgent(
  ids: readonly string[],
  current: string | null,
  waiting: (id: string) => number,
): string | null {
  if (ids.length === 0) return null;
  const at = current ? ids.indexOf(current) : -1;
  for (let i = 1; i <= ids.length; i++) {
    const id = ids[(at + i + ids.length) % ids.length]!;
    if (waiting(id) > 0) return id;
  }
  return null;
}

/* ---------- the sidebar's one Tab stop ---------- */

/** Where an arrow key moves within a list of `count` rows, or null when it is not one of ours. */
export function roveIndex(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown':
      return Math.min(index + 1, count - 1);
    case 'ArrowUp':
      return Math.max(index - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/**
 * The row that is the sidebar's Tab stop: the one you last had focus on, if
 * it is still there; else the one for where you are; else the first.
 */
export function rovingStop(keys: readonly string[], focused: string | null, active: string | null): string | null {
  if (focused && keys.includes(focused)) return focused;
  if (active && keys.includes(active)) return active;
  return keys[0] ?? null;
}

/* ---------- F6: sidebar, page, message box ---------- */

export type Region = 'rail' | 'main' | 'composer';
const REGIONS: readonly Region[] = ['rail', 'main', 'composer'];

/** The region after (or before) `from` that is on screen. From nowhere, F6 starts at the sidebar. */
export function nextRegion(from: Region | null, present: ReadonlySet<Region>, dir: 1 | -1): Region | null {
  const start = from ? REGIONS.indexOf(from) : dir === 1 ? -1 : 0;
  for (let i = 1; i <= REGIONS.length; i++) {
    const r = REGIONS[(start + dir * i + REGIONS.length * 2) % REGIONS.length]!;
    if (present.has(r)) return r;
  }
  return null;
}

/** The page's own landing place: Skip to content and F6 both go here. */
export const CONTENT_ID = 'content';

function visible(el: Element | null): el is HTMLElement {
  return !!el && (el as HTMLElement).getClientRects().length > 0;
}

function composerEl(): HTMLTextAreaElement | null {
  const all = document.querySelectorAll<HTMLTextAreaElement>(`#${CONTENT_ID} textarea.composer__input`);
  for (const el of all) if (visible(el) && !el.disabled) return el;
  return null;
}

function railStop(): HTMLElement | null {
  // The side navigation's rail first: its stop is where F6 lands (docs/design/dual-side-nav.md).
  const rail = document.querySelector('.sidenav nav.rail');
  if (!visible(rail)) return null;
  return rail.querySelector<HTMLElement>('[data-rove][tabindex="0"]') ?? rail.querySelector<HTMLElement>('[data-rove]');
}

function regionOf(el: Element | null): Region | null {
  if (!el || el === document.body) return null;
  // The rail and the panel beside it are one region.
  if (el.closest('.sidenav')) return 'rail';
  if (el.matches('textarea.composer__input') || el.closest('.composer')) return 'composer';
  if (el.closest(`#${CONTENT_ID}`)) return 'main';
  return null;
}

/** Move focus to the next (or previous) region. False when there was nowhere to go. */
/** What the window knows is open over the page, for `regionKeysBlocked`. */
export interface OverPage {
  palette: boolean;
  settings: boolean;
  /** The Apps & Skills window over a view (not the Apps page itself). */
  appsOver: boolean;
  shortcutsSheet: boolean;
}

/** A modal anywhere in the page: a dialog that says so, a confirm, a native one. */
const MODAL = '[aria-modal="true"], [role="alertdialog"], dialog[open]';

/**
 * Whether F6 and Shift+F6 must do nothing: a modal is open (Settings, the
 * palette, the shortcuts sheet, the Apps window over a view, or any dialog
 * marked modal), and moving focus to the sidebar or the message box behind
 * it would take the person out of the one thing they can act on. A popover
 * that is not modal (Conversations, a team card) is left as F6's to leave.
 */
export function regionKeysBlocked(
  over: OverPage,
  doc: Pick<Document, 'querySelector'> | undefined = globalThis.document,
): boolean {
  if (over.palette || over.settings || over.appsOver || over.shortcutsSheet) return true;
  return !!doc?.querySelector(MODAL);
}

export function cycleRegion(dir: 1 | -1): boolean {
  if (typeof document === 'undefined') return false;
  const targets: Record<Region, HTMLElement | null> = {
    rail: railStop(),
    main: document.getElementById(CONTENT_ID),
    composer: composerEl(),
  };
  const present = new Set(REGIONS.filter((r) => targets[r] !== null));
  const to = nextRegion(regionOf(document.activeElement), present, dir);
  const el = to ? targets[to] : null;
  if (!el) return false;
  el.focus();
  return true;
}

/** Skip to content: the page, so the next Tab is its first control. */
export function skipToContent(): void {
  document.getElementById(CONTENT_ID)?.focus();
}

/* ---------- on the shortcuts sheet ---------- */

export interface SheetRow {
  label: string;
  keys: string;
}

/** The sheet's "Moving around" group, in the platform's own symbols. */
export function navSheet(mac: boolean): SheetRow[] {
  const alt = mac ? '⌥' : 'Alt+';
  const shift = mac ? '⇧' : 'Shift+';
  return [
    { label: 'Next area', keys: 'F6' },
    { label: 'Previous area', keys: `${shift}F6` },
    { label: 'Move in the sidebar', keys: '↑ ↓' },
    { label: 'Previous agent', keys: `${alt}↑` },
    { label: 'Next agent', keys: `${alt}↓` },
    { label: 'Next agent that needs you', keys: mac ? `⌥⇧↓` : 'Alt+Shift+↓' },
  ];
}
