import { useSyncExternalStore } from 'react';
import { tell } from './tell.js';

/** Timers set from the search box: a small countdown in the top bar. They are kept, so closing the window doesn't lose one. */
export interface Timer {
  id: number;
  name: string;
  seconds: number;
  /** When it ends, in epoch ms. */
  end: number;
  /** Paused, with this many ms left. */
  held: number | null;
}
const KEY = 'harness.timers';
let list: readonly Timer[] = read();
const heard = new Set<() => void>();

function read(): Timer[] {
  try {
    const got = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]') as Timer[];
    return Array.isArray(got) ? got.filter((t) => typeof t.end === 'number' && typeof t.name === 'string' && typeof t.seconds === 'number') : [];
  } catch {
    return [];
  }
}
export function setTimers(next: readonly Timer[]): void {
  list = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* until the window closes */
  }
  heard.forEach((h) => h());
}
export const timersNow = (): readonly Timer[] => list;
export const useTimers = (): readonly Timer[] =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    timersNow,
    timersNow,
  );

export const leftOf = (t: Timer, now = Date.now()): number => Math.max(0, t.held ?? t.end - now);
export const lengthWords = (s: number): string =>
  s >= 3600 ? `${Math.floor(s / 3600)} hr${s % 3600 ? ` ${Math.round((s % 3600) / 60)} min` : ''}` : s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} sec` : ''}` : `${s} sec`;
export const clockOf = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = h ? `${h}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : String(Math.floor(s / 60));
  return `${mm}:${String(s % 60).padStart(2, '0')}`;
};

export function startTimer(seconds: number, name = 'Timer'): void {
  const t: Timer = { id: list.reduce((n, x) => Math.max(n, x.id), 0) + 1, name, seconds, end: Date.now() + seconds * 1000, held: null };
  setTimers([...list, t]);
  tell(`${name} set for ${lengthWords(seconds)}`, { act: 'Undo', run: () => stopTimer(t.id) });
}
export const stopTimer = (id: number): void => setTimers(list.filter((t) => t.id !== id));
const change = (id: number, f: (t: Timer) => Timer): void => setTimers(list.map((t) => (t.id === id ? f(t) : t)));
export const holdTimer = (id: number): void => change(id, (t) => (t.held === null ? { ...t, held: leftOf(t) } : { ...t, end: Date.now() + t.held, held: null }));
export const addMinute = (id: number): void => change(id, (t) => (t.held === null ? { ...t, end: t.end + 60_000 } : { ...t, held: t.held + 60_000 }));

/** The ones that are over, taken off the list. */
export function takeDone(now = Date.now()): Timer[] {
  const done = list.filter((t) => t.held === null && t.end <= now);
  if (done.length > 0) setTimers(list.filter((t) => !done.includes(t)));
  return done;
}
