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
 * shell's own: the menu bar (lib/menu.ts) shows these same keys and runs the
 * same commands, and none of them is a WebView2 or WKWebView default. In a desktop browser tab Ctrl+1–3
 * can belong to the browser; the app is not built for a tab.
 *
 * All of them stand down while you are typing. A shortcut that fires from
 * inside the composer is a keystroke eaten out of a sentence.
 */

export type ShortcutId =
  | 'home'
  | 'library'
  | 'approvals'
  | 'rail'
  | 'drawer'
  | 'back'
  | 'forward'
  | 'settings'
  | 'canvas'
  | 'newConversation'
  | 'newAgent';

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
/*
 * 1-2-3 follow the rail from the top: Home, Approvals, Library. Approvals was
 * ⌘3 while it sat at the foot of the rail; it moved up under Home on
 * 2026-10-01, and a number that does not match the order on screen is one a
 * person has to learn instead of read.
 */
const KEY: Record<ShortcutId, string> = {
  home: '1',
  approvals: '2',
  library: '3',
  rail: 'B',
  drawer: '.',
  back: '[',
  forward: ']',
  settings: ',',
  /*
   * The canvas, beside the conversation (2026-10-03). Backslash: free in the
   * app, in WebView2 and WKWebView, and the sidebar's opposite number sits
   * on the opposite side of the keyboard from ⌘B.
   */
  canvas: '\\',
  /*
   * UX 11: ⌘N, a new conversation with the agent you are talking to (New
   * agent from anywhere else), and ⇧⌘N, a new agent -- the File menu's own
   * keys, as in Slack and every mail app.
   */
  newConversation: 'N',
  newAgent: 'N',
};

/** The ones held with Shift as well. */
const SHIFTED: ReadonlySet<ShortcutId> = new Set(['newAgent']);

/**
 * The ones that work from inside a text field too. ⌘N types nothing, so it
 * eats no keystroke out of a sentence -- and the composer is exactly where a
 * person is when they want the next conversation.
 */
const WHILE_TYPING: ReadonlySet<ShortcutId> = new Set(['newConversation', 'newAgent']);

/** `code` too, because `key` for `[` moves around on other layouts. */
const CODE: Record<ShortcutId, string> = {
  home: 'Digit1',
  approvals: 'Digit2',
  library: 'Digit3',
  rail: 'KeyB',
  drawer: 'Period',
  back: 'BracketLeft',
  forward: 'BracketRight',
  settings: 'Comma',
  canvas: 'Backslash',
  newConversation: 'KeyN',
  newAgent: 'KeyN',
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
  if (!mod || e.altKey) return null;
  const typing = isTypingTarget(e.target);
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  for (const id of Object.keys(KEY) as ShortcutId[]) {
    if (SHIFTED.has(id) !== e.shiftKey) continue;
    if (typing && !WHILE_TYPING.has(id)) continue;
    if (key === KEY[id] || (e.code !== undefined && e.code === CODE[id])) return id;
  }
  return null;
}

/**
 * "⌘B" on a Mac, "Ctrl+B" elsewhere -- the form ReUI's c-kbd-1 shows. The
 * terminal's Ctrl+` is Ctrl on every platform (lib/terminalState.ts), so a
 * Mac reads ⌃` for it.
 */
export function shortcutLabel(id: ShortcutId | 'palette' | 'terminal', mac: boolean): string {
  if (id === 'terminal') return mac ? '⌃`' : 'Ctrl+`';
  const key = id === 'palette' ? 'K' : KEY[id];
  const shift = id !== 'palette' && SHIFTED.has(id);
  if (mac) return `${shift ? '⇧' : ''}⌘${key}`;
  return `Ctrl+${shift ? 'Shift+' : ''}${key}`;
}
