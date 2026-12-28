import { useEffect, useRef } from 'react';
import { useActions } from '../../state/app.js';
import { lockNow } from '../machine.js';
import { printable } from '../menus.js';
import type { AppId, Side } from '../windows.js';
import { command } from './command.js';

/** The desktop's own keys, as its menus and Help › Keyboard Shortcuts list them. */
export interface KeyDoes {
  front: AppId | null;
  nudge: (side: Side) => void;
  /** Go to the workspace with this number, from 0. */
  space: (n: number) => void;
  shutAll: () => void;
}

/** Which command a press is, or null. Pure, so the table can be read and tested. */
export function commandFor(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, at: { front: AppId | null; typing: boolean; shell: boolean }): string | null {
  const k = e.key.toLowerCase();
  const { front, typing, shell } = at;
  if (e.key === 'F3') return 'overview';
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return null;
  if (e.altKey) {
    if (e.shiftKey) return null;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') return 'nextSpace';
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') return 'prevSpace';
    if (e.key === 'ArrowUp') return 'nudge:up';
    if (e.key === 'ArrowDown') return 'nudge:down';
    /* AltGr is Ctrl and Alt on many keyboards: a bracket typed that way is a bracket. */
    if (typing && !/^\d$/.test(e.key)) return null;
    return /^Digit[1-9]$/.test(e.code) ? `space:${Number(e.code.slice(5)) - 1}` : null;
  }
  if (e.code === 'Space' && !e.shiftKey) return 'search';
  if (e.shiftKey) {
    if (e.key === 'Escape') return 'work';
    if (k === 'n') return front === 'files' ? 'newInFiles' : null;
    return null;
  }
  if (k === '/') return 'keys';
  if (shell) return null; // Ctrl with a letter is the shell's own.
  if (k === 'l') return front === 'browser' ? null : 'lock';
  if (k === 'w') return front ? 'close' : null;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return typing || !front || front === 'code' || front === 'browser' ? null : e.key === 'ArrowLeft' ? 'snap:left' : 'snap:right';
  if (k === 'm') return typing || !front ? null : 'minimize';
  if (k === 'n') return front === 'mail' || front === 'calendar' || front === 'code' ? 'new' : null;
  if (k === 't') return front === 'browser' ? 'new' : null;
  if (k === 'f') return typing || front === 'code' || front === 'browser' ? null : 'find';
  if (k === 'p') return printable(front, true) ? 'print' : null;
  return null;
}

export function useDeskKeys(does: KeyDoes): void {
  const actions = useActions();
  const now = useRef(does);
  now.current = does;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey) return now.current.shutAll();
      const t = e.target as HTMLElement;
      const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable === true;
      const cmd = commandFor(e, { front: now.current.front, typing, shell: t.closest?.('.xterm') != null });
      if (!cmd) return;
      e.preventDefault();
      e.stopPropagation();
      if (cmd === 'search' && actions.store.getSnapshot().paletteOpen) return actions.store.setPalette(false);
      if (cmd === 'lock') return void lockNow(actions);
      if (cmd.startsWith('nudge:')) return now.current.nudge(cmd.slice(6) as Side);
      if (cmd.startsWith('space:')) return now.current.space(Number(cmd.slice(6)));
      command(cmd === 'newInFiles' ? 'new' : cmd);
    };
    /* Before the app's older keys, which know one window and not twelve. */
    globalThis.addEventListener('keydown', onKey, true);
    return () => globalThis.removeEventListener('keydown', onKey, true);
  }, [actions]);
}
