import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CalendarEvent } from '@harness/core';
import { useActions } from '../state/app.js';

/**
 * The person's own events for the days ahead: what Notifications and Home
 * call "Next", and what reminders are read from. Real events only; with no
 * calendar there is nothing to say and nothing is said.
 */

const DAY = 86_400_000;

/** A whole-day event's first moment where the person is; any other's own. */
export const startsAt = (e: CalendarEvent): Date => (e.allDay ? new Date(`${e.start}T00:00`) : new Date(e.start));
export const endsAt = (e: CalendarEvent): Date => (e.allDay ? new Date(`${e.end}T00:00`) : new Date(e.end));
const clock = (d: Date): string => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** What is on now and what starts next. Whole-day events are the day's, not next. */
export function nextOf(events: readonly CalendarEvent[], now: Date, n = 2): CalendarEvent[] {
  return events
    .filter((e) => !e.allDay && endsAt(e) > now)
    .sort((a, b) => startsAt(a).getTime() - startsAt(b).getTime())
    .slice(0, n);
}

/** "Now, until 3:00 PM", "In 12 minutes", "Today, 2:00 PM", "Tomorrow, 9:00 AM", "Thursday, 10:00 AM" */
export function whenWords(e: CalendarEvent, now: Date): string {
  const s = startsAt(e);
  if (!e.allDay && s <= now) return `Now, until ${clock(endsAt(e))}`;
  const minutes = Math.round((s.getTime() - now.getTime()) / 60_000);
  if (!e.allDay && minutes < 60) return minutes <= 1 ? 'In a minute' : `In ${minutes} minutes`;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime() - today.getTime()) / DAY);
  const day = days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : s.toLocaleDateString(undefined, days < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' });
  return e.allDay ? `${day}, all day` : `${day}, ${clock(s)}`;
}

/** The reminders whose moment falls between two looks at the clock. */
export function dueBetween(events: readonly CalendarEvent[], after: Date, upTo: Date): CalendarEvent[] {
  return events.filter((e) => {
    if (e.remind === null) return false;
    const at = startsAt(e).getTime() - e.remind * 60_000;
    return at > after.getTime() && at <= upTo.getTime();
  });
}

/** The next week's events, read again when a calendar changes. Empty when there are none, or they aren't this window's to see. */
export function useAgenda(days = 8): CalendarEvent[] {
  const actions = useActions();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  useEffect(() => {
    let live = true;
    const read = (): void => {
      const from = new Date();
      from.setHours(0, 0, 0, 0);
      actions.transport.request('calendar.events', { from: from.toISOString(), to: new Date(from.getTime() + days * DAY).toISOString() }).then(
        (r) => live && setEvents(r.events),
        () => live && setEvents([]),
      );
    };
    read();
    const off = actions.transport.on('calendar.changed', read);
    const timer = setInterval(read, 10 * 60_000);
    return () => {
      live = false;
      off();
      clearInterval(timer);
    };
  }, [actions, days]);
  return events;
}

/** Says when something is about to start, while the desktop is open. */
export function useReminders(events: readonly CalendarEvent[]): void {
  const actions = useActions();
  const seen = useRef(new Date());
  const now = useRef(events);
  now.current = events;
  useEffect(() => {
    const timer = setInterval(() => {
      const upTo = new Date();
      for (const e of dueBetween(now.current, seen.current, upTo)) {
        actions.store.toast('info', `${e.title}. ${whenWords(e, upTo)}`, { label: 'Open Calendar', run: () => calendarAt.open(e) });
      }
      seen.current = upTo;
    }, 15_000);
    return () => clearInterval(timer);
  }, [actions]);
}

export function useNext(n = 2): Array<{ event: CalendarEvent; words: string }> {
  const events = useAgenda();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return useMemo(() => nextOf(events, now, n).map((event) => ({ event, words: whenWords(event, now) })), [events, now, n]);
}

/** Where the Calendar window was asked to go, from Notifications, Home or a reminder. */
type Ask = { event: { id: string; at: Date } | null; seq: number };
let ask: Ask = { event: null, seq: 0 };
const subs = new Set<() => void>();
export const calendarAt = {
  open: (e?: CalendarEvent): void => {
    ask = { event: e ? { id: e.id, at: startsAt(e) } : null, seq: ask.seq + 1 };
    subs.forEach((f) => f());
  },
};
export const useCalendarAt = (): Ask =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => ask,
    () => ask,
  );
