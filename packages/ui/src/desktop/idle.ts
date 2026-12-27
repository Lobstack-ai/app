import { useEffect, useSyncExternalStore } from 'react';
import type { useActions } from '../state/app.js';
import { lockNow } from './machine.js';

/** Lock when nobody has touched anything here for a while. Kept in this window: it is about this screen. */

const KEY = 'harness.lock.after';
export type LockAfter = '0' | '1' | '5' | '15' | '60';
export const LOCK_AFTER: ReadonlyArray<readonly [LockAfter, string]> = [
  ['0', 'Never'],
  ['1', '1 Minute'],
  ['5', '5 Minutes'],
  ['15', '15 Minutes'],
  ['60', '1 Hour'],
];
const heard = new Set<() => void>();

export function lockAfter(): LockAfter {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return LOCK_AFTER.some(([id]) => id === v) ? (v as LockAfter) : '0';
  } catch {
    return '0';
  }
}
export function setLockAfter(v: LockAfter): void {
  try {
    globalThis.localStorage?.setItem(KEY, v);
  } catch {
    // It works until the window closes.
  }
  heard.forEach((h) => h());
}
export const useLockAfter = (): LockAfter =>
  useSyncExternalStore((h) => {
    heard.add(h);
    return () => heard.delete(h);
  }, lockAfter);

const TOUCH = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'focus'] as const;

export function useIdleLock(actions: ReturnType<typeof useActions>): void {
  const minutes = Number(useLockAfter());
  useEffect(() => {
    if (minutes === 0) return undefined;
    let last = Date.now();
    const touched = (): void => {
      last = Date.now();
    };
    for (const t of TOUCH) globalThis.addEventListener(t, touched, { capture: true, passive: true });
    /* By the clock and not one long timer, which a sleeping computer stops. */
    const look = setInterval(() => {
      if (Date.now() - last < minutes * 60_000 || actions.store.getSnapshot().locked) return;
      last = Date.now();
      void lockNow(actions);
    }, 5_000);
    return () => {
      for (const t of TOUCH) globalThis.removeEventListener(t, touched, { capture: true });
      clearInterval(look);
    };
  }, [actions, minutes]);
}
