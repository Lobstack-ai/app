import { useEffect, useSyncExternalStore } from 'react';
import type { Alarm } from '@harness/core';
import { useActions, type Actions } from '../state/app.js';

/** What is set on this computer, and what is ringing now. The daemon keeps the time (server alarms.ts); this only shows it. */
export interface Ringing {
  alarm: Alarm;
  /** The computer was off or asleep when it should have rung. */
  late: boolean;
}
interface Seen {
  set: readonly Alarm[];
  ringing: readonly Ringing[];
}
let now: Seen = { set: [], ringing: [] };
const heard = new Set<() => void>();
const put = (next: Partial<Seen>): void => {
  now = { ...now, ...next };
  heard.forEach((h) => h());
};

export const alarmsAt = {
  now: (): Seen => now,
  /** From the daemon: what is set, and anything that rang with nobody here to see it. */
  take(list: readonly Alarm[]): void {
    const rang = list.filter((a) => a.state === 'rang' && !now.ringing.some((r) => r.alarm.id === a.id));
    put({ set: list.filter((a) => a.state === 'set'), ringing: [...now.ringing, ...rang.map((alarm) => ({ alarm, late: true }))] });
  },
  ring(r: Ringing): void {
    put({ ringing: [...now.ringing.filter((x) => x.alarm.id !== r.alarm.id), r] });
  },
  quiet(id: string): void {
    put({ ringing: now.ringing.filter((r) => r.alarm.id !== id) });
  },
};

const hear = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
export const useAlarms = (): Seen => useSyncExternalStore(hear, alarmsAt.now, alarmsAt.now);

/** Listens for the desktop's life. */
export function useAlarmClock(told: (r: Ringing) => void): void {
  const actions = useActions();
  useEffect(() => {
    void actions.transport.request('alarm.list', {}).then(
      ({ alarms }) => alarmsAt.take(alarms),
      () => undefined,
    );
    const offs = [
      actions.transport.on('alarm.changed', ({ alarms }) => alarmsAt.take(alarms)),
      actions.transport.on('alarm.rang', (r) => {
        alarmsAt.ring(r);
        told(r);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [actions]);
}

export async function stopAlarm(actions: Actions, id: string): Promise<void> {
  alarmsAt.quiet(id);
  await actions.ask('alarm.seen', { id });
}
export async function snoozeAlarm(actions: Actions, id: string, minutes: number): Promise<void> {
  alarmsAt.quiet(id);
  await actions.ask('alarm.snooze', { id, minutes });
}

/** "7:30 AM", "Tomorrow 7:30 AM", "Mon 7:30 AM", "Jan 4, 9:00 AM". */
export function ringsWhen(iso: string, from = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = (d: Date): number => Math.floor((d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000);
  const off = day(at) - day(from);
  if (off === 0) return time;
  if (off === 1) return `Tomorrow ${time}`;
  if (off > 1 && off < 7) return `${at.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
  return `${at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}
