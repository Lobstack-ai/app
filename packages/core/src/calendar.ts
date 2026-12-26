/**
 * The person's own calendars, for the Calendar app. Owner only: see
 * server/src/rpcCalendar.ts. Nothing here is a tool an agent has.
 *
 * Every event is kept as the iCalendar text any other calendar would read,
 * whether it was made here, lives on a CalDAV server, or comes from a link.
 */

export type CalendarService = 'icloud' | 'fastmail' | 'other';

export const CALENDAR_SERVICES: Record<Exclude<CalendarService, 'other'>, { name: string; url: string; password: string; help: string }> = {
  icloud: { name: 'iCloud', url: 'https://caldav.icloud.com', password: 'Apple needs an app-specific password here, not your usual one', help: 'https://account.apple.com/account/manage' },
  fastmail: { name: 'Fastmail', url: 'https://caldav.fastmail.com', password: 'Fastmail needs an app password here, not your usual one', help: 'https://app.fastmail.com/settings/security/apps' },
};

/** The design's colours for calendars, in the order they are given out. */
export const CALENDAR_COLORS = ['#94A9F2', '#8BD3A0', '#F0B65A', '#E58F8F', '#B79AE8', '#7CC7D9'] as const;

export interface CalendarInfo {
  id: string;
  /** `here`: kept on this computer. `account`: on a CalDAV server. `link`: read from an address. */
  kind: 'here' | 'account' | 'link';
  name: string;
  color: string;
  hidden: boolean;
  readOnly: boolean;
  accountId: string | null;
  /** When it was last read from where it lives, and what went wrong if it could not be. */
  syncedAt: string | null;
  problem: string | null;
}

export interface CalendarAccount {
  id: string;
  service: CalendarService;
  username: string;
  problem: string | null;
}

export interface CalendarAccountInput {
  service: CalendarService;
  username: string;
  /** Goes to the vault. Never comes back. */
  password: string;
  /** Only for `other`. */
  url?: string;
}

export type CalendarRepeat = '' | 'daily' | 'weekdays' | 'weekly' | 'two' | 'monthly' | 'yearly';

export interface CalendarGuest {
  name: string;
  address: string;
  answer: 'yes' | 'no' | 'maybe' | 'waiting';
}

/** One time an event happens. A repeating event is many of these, one for each time. */
export interface CalendarEvent {
  /** This time of it. */
  id: string;
  calendarId: string;
  title: string;
  allDay: boolean;
  /** An instant ("…Z"), or for an all-day event its first day ("2026-12-25"). */
  start: string;
  /** When it ends, or for an all-day event the day after its last. */
  end: string;
  repeats: boolean;
  /** Null when it repeats some other way: `repeatText` says how. */
  repeat: CalendarRepeat | null;
  repeatText: string;
  place: string;
  notes: string;
  /** Minutes before, or null for no reminder. */
  remind: number | null;
  guests: CalendarGuest[];
  readOnly: boolean;
}

export interface CalendarEventInput {
  /** Absent for a new one. */
  id?: string;
  /** Which times to change when it repeats. */
  scope?: 'this' | 'all';
  calendarId: string;
  title: string;
  allDay: boolean;
  /** Wall time where the person is ("2026-12-26T09:00"), or a day ("2026-12-25"). */
  start: string;
  /** The same, and for an all-day event the day after its last. */
  end: string;
  /** Where the person is: an IANA zone. */
  zone: string;
  /** Absent: leave the way it repeats alone. */
  repeat?: CalendarRepeat;
  place: string;
  notes: string;
  remind: number | null;
}

export interface CalendarList {
  calendars: CalendarInfo[];
  accounts: CalendarAccount[];
}
