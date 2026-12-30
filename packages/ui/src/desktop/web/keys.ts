import type { WebInput, WebModifier } from '@harness/core';

/**
 * What a key means in the Browser window. The browser's own shortcuts come
 * first, as they do in any browser; a few belong to the desktop and are left
 * alone; everything else goes to the page.
 */

export type WebDo =
  | 'new' | 'close' | 'reopen' | 'address' | 'reload' | 'find' | 'mark' | 'history' | 'downloads' | 'pdf' | 'print'
  | 'bigger' | 'smaller' | 'same' | 'next' | 'last' | 'back' | 'forward' | `tab${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;

type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & { getModifierState?: (k: string) => boolean };

export function browserKey(e: Key, mac: boolean): WebDo | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.key === 'Tab' && e.ctrlKey && !e.altKey && !e.metaKey) return e.shiftKey ? 'last' : 'next';
  if (e.key === 'F5' && !e.altKey) return 'reload';
  if (!mac && e.altKey && !mod && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return e.key === 'ArrowLeft' ? 'back' : 'forward';
  if (!mod || e.altKey) return null;
  if (k === '=' || k === '+') return 'bigger';
  if (e.shiftKey) return k === 't' ? 'reopen' : null;
  if (/^[1-9]$/.test(k)) return `tab${k}` as WebDo;
  if (mac && k === '[') return 'back';
  if (mac && k === ']') return 'forward';
  return (
    ({ t: 'new', w: 'close', l: 'address', r: 'reload', f: 'find', d: 'mark', j: 'downloads', p: 'print', '-': 'smaller', '0': 'same', [mac ? 'y' : 'h']: 'history' } as Record<string, WebDo>)[k] ?? null
  );
}

/** Shortcuts of the desktop itself, whatever window is in front. */
export function desktopKey(e: Key): boolean {
  if ((e.key === ' ' || e.key === 'Spacebar') && e.ctrlKey && !e.altKey && !e.metaKey) return true;
  if (e.key === 'F3' || e.key === 'F11') return true;
  return e.ctrlKey && e.altKey && !e.metaKey && !(e.getModifierState?.('AltGraph') ?? false) && /^(Arrow|Page)/.test(e.key);
}

const NAMED = /^(Enter|Tab|Backspace|Delete|Escape|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Insert|F([1-9]|1[0-2])|Shift|Control|Alt|Meta)$/;

export const heldKeys = (e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): WebModifier[] => [
  ...(e.altKey ? (['Alt'] as const) : []),
  ...(e.ctrlKey ? (['Control'] as const) : []),
  ...(e.metaKey ? (['Meta'] as const) : []),
  ...(e.shiftKey ? (['Shift'] as const) : []),
];

/** A key for the page: the key itself, or the character it typed on this keyboard. Null leaves it to the browser this window runs in. */
export function pageKey(e: Key, type: 'down' | 'up', mac: boolean): WebInput | null {
  if (NAMED.test(e.key)) return { kind: 'key', type, key: e.key, modifiers: heldKeys(e) };
  if (e.key.length !== 1) return null;
  // AltGr, and Option on a Mac, are how a keyboard writes @ or é: the character is what was meant.
  const wrote = (e.getModifierState?.('AltGraph') ?? false) || (mac && e.altKey && !e.metaKey && !e.ctrlKey);
  if (wrote || !/^[ -~]$/.test(e.key)) return type === 'down' && (wrote || (!e.ctrlKey && !e.metaKey)) ? { kind: 'text', text: e.key } : null;
  return { kind: 'key', type, key: e.key, modifiers: heldKeys(e) };
}
