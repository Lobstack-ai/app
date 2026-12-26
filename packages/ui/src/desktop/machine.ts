import { useEffect, useSyncExternalStore } from 'react';
import type { ComputerState, LockState, PowerAction, SystemSettingsPage } from '@harness/core';
import { useActions } from '../state/app.js';

type Actions = ReturnType<typeof useActions>;
type Change = { wifi?: boolean; bluetooth?: boolean; volume?: number; muted?: boolean; brightness?: number };

/**
 * This computer's controls, one copy for the bar, Quick Settings and Settings.
 * `null` until it has answered, and for good in a window that isn't at this
 * computer (a teammate's, or a daemon that can't): then nothing is shown.
 */
let machine: ComputerState | null = null;
let lock: LockState | null = null;
let pending: PowerAction | null = null;
const heard = new Set<() => void>();
const say = (): void => heard.forEach((h) => h());
const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};

let reading: Promise<void> | null = null;
export function readMachine(actions: Actions): Promise<void> {
  return (reading ??= actions.transport
    .request('machine.state', {})
    .then(
      (s) => {
        machine = s;
        say();
      },
      () => undefined,
    )
    .finally(() => (reading = null)));
}
export function readLock(actions: Actions): Promise<void> {
  return actions.transport.request('lock.state', {}).then(
    (s) => setLock(s),
    () => undefined,
  );
}
export function setLock(s: LockState | null): void {
  lock = s;
  say();
}

export const useLock = (): LockState | null => useSyncExternalStore(hear, () => lock, () => lock);
export function useMachine(): ComputerState | null {
  const actions = useActions();
  const now = useSyncExternalStore(hear, () => machine, () => machine);
  useEffect(() => {
    if (!machine) void readMachine(actions);
  }, [actions]);
  return now;
}

/** What it will be, shown at once; what it is, once the computer has done it. */
export function after(s: ComputerState, c: Change): ComputerState {
  return {
    ...s,
    wifi: s.wifi && c.wifi !== undefined ? { on: c.wifi, ssid: c.wifi ? s.wifi.ssid : null } : s.wifi,
    bluetooth: s.bluetooth && c.bluetooth !== undefined ? { ...s.bluetooth, on: c.bluetooth, connected: c.bluetooth ? s.bluetooth.connected : [] } : s.bluetooth,
    sound: s.sound && (c.volume !== undefined || c.muted !== undefined) ? { level: c.volume ?? s.sound.level, muted: c.muted ?? s.sound.muted } : s.sound,
    brightness: s.brightness && c.brightness !== undefined ? { level: c.brightness } : s.brightness,
  };
}

let waiting: Change = {};
let sending = false;
/** Change something. A slider being dragged sends the newest value once the last one is done, not every step. */
export async function changeMachine(actions: Actions, change: Change): Promise<void> {
  if (!machine) return;
  machine = after(machine, change);
  say();
  waiting = { ...waiting, ...change };
  if (sending) return;
  sending = true;
  try {
    while (Object.keys(waiting).length > 0) {
      const next = waiting;
      waiting = {};
      await actions.transport.request('machine.set', next);
    }
  } catch (err) {
    waiting = {};
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    await readMachine(actions);
  } finally {
    sending = false;
  }
  if (change.wifi !== undefined || change.bluetooth !== undefined) setTimeout(() => void readMachine(actions), 2_500);
}

/** The computer's own settings, for what only it may change. */
export async function openSystemSettings(actions: Actions, page: SystemSettingsPage): Promise<void> {
  try {
    await actions.transport.request('machine.openSettings', { page });
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
}

export async function lockNow(actions: Actions): Promise<void> {
  try {
    setLock(await actions.transport.request('lock.lock', {}));
    actions.store.set({ locked: true });
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
}

/** Sleep, restart or shut down, now. */
export async function powerNow(actions: Actions, action: PowerAction): Promise<void> {
  powerLater(null);
  try {
    await actions.transport.request('machine.power', { action });
  } catch (err) {
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
}
/** What happens when the agents finish. */
export function powerLater(action: PowerAction | null): void {
  pending = action;
  say();
}
export const usePowerLater = (): PowerAction | null => useSyncExternalStore(hear, () => pending);
