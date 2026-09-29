/**
 * The app's keyboard shortcuts, in one table.
 *
 * ⌘K was the only one. These are the rest of the moves a person makes all day:
 * the three places you go most, the rail, the drawer, and back and forward.
 * Command on a Mac, Ctrl everywhere else -- and only that one, so a Mac's
 * Ctrl+B (caret back a character, system-wide) and a Linux desk's Super key
 * are never taken.
 *
 * Checked against every other key handler in the app (Composer's Ctrl/⌘+Home
 * and End, the approval inbox's bare letters, Escape in the overlays) and the
 * shell's own: the desktop window has no app menu beyond the tray, and none of
 * these is a WebView2 or WKWebView default. In a desktop browser tab Ctrl+1–3
 * can belong to the browser; the app is not built for a tab.
 *
 * All of them stand down while you are typing. A shortcut that fires from
 * inside the composer is a keystroke eaten out of a sentence.
 */

export type ShortcutId = 'home' | 'library' | 'approvals' | 'rail' | 'drawer' | 'back' | 'forward';

interface Keyish {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  target?: EventTarget | null;
}

/** The character after the modifier, as the table and the Kbd show it. */
const KEY: Record<ShortcutId, string> = {
  home: '1',
  library: '2',
  approvals: '3',
  rail: 'B',
  drawer: '.',
  back: '[',
  forward: ']',
};

/** `code` too, because `key` for `[` moves around on other layouts. */
const CODE: Record<ShortcutId, string> = {
  home: 'Digit1',
  library: 'Digit2',
  approvals: 'Digit3',
  rail: 'KeyB',
  drawer: 'Period',
  back: 'BracketLeft',
  forward: 'BracketRight',
};

export function isMacPlatform(): boolean {
  const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  if (!nav) return false;
  const p = nav.userAgentData?.platform ?? nav.platform ?? '';
  return /mac|iphone|ipad/i.test(p) || /Mac OS X/.test(nav.userAgent ?? '');
}

/** Is the caret somewhere a letter means a letter? */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  const el = target as (HTMLElement & { isContentEditable?: boolean }) | null | undefined;
  if (!el || typeof el !== 'object') return false;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/** Which shortcut this keydown is, or null -- including whenever you are typing. */
export function matchShortcut(e: Keyish, mac: boolean): ShortcutId | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey || e.shiftKey) return null;
  if (isTypingTarget(e.target)) return null;
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  for (const id of Object.keys(KEY) as ShortcutId[]) {
    if (key === KEY[id] || (e.code !== undefined && e.code === CODE[id])) return id;
  }
  return null;
}

/** "⌘B" on a Mac, "Ctrl+B" elsewhere -- the form ReUI's c-kbd-1 shows. */
export function shortcutLabel(id: ShortcutId | 'palette', mac: boolean): string {
  const key = id === 'palette' ? 'K' : KEY[id];
  return mac ? `⌘${key}` : `Ctrl+${key}`;
}
