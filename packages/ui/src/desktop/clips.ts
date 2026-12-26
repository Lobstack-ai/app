import { useSyncExternalStore } from 'react';
import { kept } from './kept.js';

/** What was copied in LobstackOS: the last 30, in memory only, so they go when it closes. Never a password. */
export interface Clip {
  text: string;
  from: string;
  at: Date;
  pin: boolean;
}
export const clipPrefs = kept('harness.clips', { on: true });
let list: readonly Clip[] = [];
const heard = new Set<() => void>();
export const setClips = (next: readonly Clip[]): void => {
  list = next;
  heard.forEach((h) => h());
};
export const clips = (): readonly Clip[] => list;
export const useClips = (): readonly Clip[] =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    clips,
    clips,
  );

const MOST = 30;
export function addClip(text: string, from: string): void {
  if (!clipPrefs.get().on || !text.trim() || text.length > 20_000) return;
  const old = list.find((c) => c.text === text);
  const next = [{ text, from, at: new Date(), pin: old?.pin ?? false }, ...list.filter((c) => c !== old)];
  let left = MOST;
  setClips(next.filter((c) => c.pin || left-- > 0));
}

/** Somewhere a password, a PIN or recovery words are typed or shown. */
export const secret = (el: Element | null): boolean => el?.closest('input[type="password"], [data-secret], .p-words, #lock, #oobe') != null;

/** Hears every copy, for the desktop's life. */
export function hearCopies(): () => void {
  const where = (el: Element | null): string => el?.closest('section[aria-label]')?.getAttribute('aria-label') ?? 'LobstackOS';
  const copied = (e: Event): void => {
    const a = document.activeElement;
    if (secret(e.target as Element | null) || secret(a)) return;
    const field = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ? a : null;
    const text = field && field.selectionStart !== field.selectionEnd ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : String(getSelection() ?? '');
    addClip(text, where(a));
  };
  document.addEventListener('copy', copied);
  document.addEventListener('cut', copied, true);
  /* The app's own Copy buttons write straight to the clipboard. */
  const board = navigator.clipboard as (Clipboard & { writeText: Clipboard['writeText'] }) | undefined;
  const write = board?.writeText.bind(board);
  if (board && write) {
    board.writeText = (text) => {
      if (!secret(document.activeElement)) addClip(text, where(document.activeElement));
      return write(text);
    };
  }
  return () => {
    document.removeEventListener('copy', copied);
    document.removeEventListener('cut', copied, true);
    if (board && write) board.writeText = write;
  };
}
