import { localeNow } from '../../lib/region.js';
import { regionPrefs } from '../prefs.js';
import type { CalendarEvent, CalendarEventInput, CalendarRepeat } from '@harness/core';
import { endsAt, startsAt } from '../agenda.js';

/** Calendar's sums and words: which days, how tall, and what a typed line means. No screen in here. */

export const dayStart = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** The week a day is in, from its first day: Sunday (0) unless the person's country starts it elsewhere. */
export const weekOf = (d: Date, first = 0): Date[] => Array.from({ length: 7 }, (_, i) => addDays(d, i - ((d.getDay() - first + 7) % 7)));
/** Six rows at most: the month, with blanks before its first day. */
export const monthOf = (d: Date, first = 0): Array<Date | null> => {
  const one = new Date(d.getFullYear(), d.getMonth(), 1);
  const days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return [...Array.from({ length: (one.getDay() - first + 7) % 7 }, () => null), ...Array.from({ length: days }, (_, i) => new Date(d.getFullYear(), d.getMonth(), i + 1))];
};
/** Whole weeks, with the days of the months on either side. */
export function monthGrid(d: Date, first = 0): Date[] {
  const from = weekOf(new Date(d.getFullYear(), d.getMonth(), 1), first)[0]!;
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const weeks = Math.ceil((Math.round((last.getTime() - from.getTime()) / 86_400_000) + 1) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(from, i));
}
export function firstDay(): number {
  const { week } = regionPrefs.get();
  if (week !== 'auto') return week === 'mon' ? 1 : 0;
  try {
    const l = new Intl.Locale(localeNow() ?? navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const day = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
    return day === undefined ? 0 : day % 7;
  } catch {
    return 0;
  }
}

export const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();
const pad = (n: number): string => String(n).padStart(2, '0');
export const dayText = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** A day and an hour as wall time. The hour may run past midnight. */
export function wallText(day: Date, h: number): string {
  const m = Math.round(h * 60);
  const d = addDays(day, Math.floor(m / 1440));
  const left = ((m % 1440) + 1440) % 1440;
  return `${dayText(d)}T${pad(Math.floor(left / 60))}:${pad(left % 60)}`;
}
export const hourOf = (d: Date): number => d.getHours() + d.getMinutes() / 60;

export function clockOf(h: number): string {
  const m = Math.round((((h % 24) + 24) % 24) * 60);
  return new Date(2026, 0, 5, Math.floor(m / 60), m % 60).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
/** "2:00 to 3:00 PM", "11:30 AM to 1:00 PM" */
export function spanOf(h: number, l: number): string {
  const a = clockOf(h);
  const b = clockOf(h + l);
  const half = /\s?[AP]M$/i;
  return half.test(a) && a.slice(-2) === b.slice(-2) ? `${a.replace(half, '')} to ${b}` : `${a} to ${b}`;
}
export const lengthOf = (l: number): string => (l < 1 ? `${Math.round(l * 60)} Min` : l === 1 ? '1 Hr' : `${+l.toFixed(2)} Hr`);
export function dayWords(d: Date, now: Date): string {
  if (sameDay(d, now)) return 'Today';
  if (sameDay(d, addDays(now, 1))) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
export const dayShort = (d: Date, now: Date): string => (sameDay(d, now) ? 'Today' : sameDay(d, addDays(now, 1)) ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));

/* ---------------- what goes where ---------------- */

/** A piece of something on one day: an event that crosses midnight is two of these. */
export interface Block {
  key: string;
  /** Which column. */
  day: number;
  h: number;
  l: number;
  /** Starts here, ends here: an event's middle can't be dragged by an edge it doesn't have. */
  starts: boolean;
  ends: boolean;
}

export function blocksOf(key: string, from: Date, to: Date, days: readonly Date[]): Block[] {
  const out: Block[] = [];
  days.forEach((d, day) => {
    const next = addDays(d, 1);
    if (from >= next || to < d || (to.getTime() === d.getTime() && from < d)) return;
    const h = from > d ? hourOf(from) : 0;
    const end = to < next ? hourOf(to) : 24;
    out.push({ key: `${key}#${day}`, day, h, l: Math.max(0, end - h), starts: from >= d, ends: to <= next });
  });
  return out;
}

/** Side by side when they would cover each other: which lane, of how many. */
export function lanesOf(blocks: readonly Block[], least = 0.4): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>();
  const end = (b: Block): number => b.h + Math.max(b.l, least);
  const byDay = new Map<number, Block[]>();
  for (const b of blocks) byDay.set(b.day, [...(byDay.get(b.day) ?? []), b]);
  for (const list of byDay.values()) {
    let group: Array<{ b: Block; lane: number }> = [];
    let until = -1;
    const close = (): void => {
      const of = Math.max(0, ...group.map((x) => x.lane)) + 1;
      for (const x of group) out.set(x.b.key, { lane: x.lane, of });
      group = [];
    };
    for (const b of [...list].sort((x, y) => x.h - y.h || y.l - x.l)) {
      if (b.h >= until - 1e-6) close();
      const busy = new Set(group.filter((x) => end(x.b) > b.h + 1e-6).map((x) => x.lane));
      let lane = 0;
      while (busy.has(lane)) lane += 1;
      group.push({ b, lane });
      until = Math.max(group.length === 1 ? -1 : until, end(b));
    }
    close();
  }
  return out;
}

/* ---------------- choices ---------------- */

export const REPEATS: ReadonlyArray<readonly [CalendarRepeat, string]> = [
  ['', 'Doesn’t Repeat'],
  ['daily', 'Every Day'],
  ['weekdays', 'Every Weekday'],
  ['weekly', 'Every Week'],
  ['two', 'Every Two Weeks'],
  ['monthly', 'Every Month'],
  ['yearly', 'Every Year'],
];
const REMINDS: ReadonlyArray<readonly [string, string]> = [
  ['', 'No Reminder'],
  ['0', 'When It Starts'],
  ['10', '10 Minutes Before'],
  ['30', '30 Minutes Before'],
  ['60', '1 Hour Before'],
  ['1440', '1 Day Before'],
];
export const remindWords = (minutes: number): string =>
  REMINDS.find(([v]) => v === String(minutes))?.[1] ??
  (minutes % 1440 === 0 ? `${minutes / 1440} Days Before` : minutes % 60 === 0 ? `${minutes / 60} Hours Before` : `${minutes} Minutes Before`);
/** With the event's own reminder among them, when it is some other time. */
export const remindOptions = (now: number | null): ReadonlyArray<readonly [string, string]> =>
  now === null || REMINDS.some(([v]) => v === String(now)) ? REMINDS : [...REMINDS, [String(now), remindWords(now)]];

export const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** An event as it is, ready to be sent back with something changed. */
export function inputOf(e: CalendarEvent, at?: { day: Date; h: number; l: number }): CalendarEventInput {
  const s = startsAt(e);
  const t = endsAt(e);
  const wall = (d: Date): string => wallText(dayStart(d), hourOf(d));
  return {
    id: e.id,
    calendarId: e.calendarId,
    title: e.title,
    allDay: e.allDay && !at,
    start: at ? wallText(at.day, at.h) : e.allDay ? e.start : wall(s),
    end: at ? wallText(at.day, at.h + at.l) : e.allDay ? e.end : wall(t),
    zone: zoneHere(),
    place: e.place,
    notes: e.notes,
    remind: e.remind,
  };
}

/* ---------------- typing it the way you'd say it ---------------- */

export interface Said {
  title: string;
  day?: Date;
  h?: number;
  l?: number;
}
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "Lunch with Priya tomorrow 12 to 1": what it is, which day, when and for how long. */
export function readSaid(raw: string, now: Date): Said {
  let s = ` ${raw} `;
  const today = dayStart(now);
  const out: Said = { title: '' };
  const cut = (x: string): void => {
    s = s.replace(x, ' ');
  };
  let m = /\s(today|tonight|tomorrow)\b/i.exec(s);
  if (m) {
    out.day = /tom/i.test(m[1]!) ? addDays(today, 1) : today;
    if (/night/i.test(m[1]!)) out.h = 19;
    cut(m[0]);
  }
  if (!out.day && (m = /\s(?:on\s+|this\s+)?(next\s+)?(mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b(?=\s|,)/i.exec(s))) {
    const k = WEEKDAYS.indexOf(m[2]!.toLowerCase().slice(0, 3));
    const ahead = (k - today.getDay() + 7) % 7 || 7;
    out.day = addDays(today, ahead + (m[1] && ahead < 7 ? 7 : 0));
    cut(m[0]);
  }
  if (!out.day && (m = /\s(?:on\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(s)) && +m[2]! >= 1 && +m[2]! <= 31) {
    const month = MONTHS.indexOf(m[1]!.toLowerCase());
    const here = new Date(today.getFullYear(), month, +m[2]!);
    out.day = here < today ? new Date(today.getFullYear() + 1, month, +m[2]!) : here;
    cut(m[0]);
  }
  if ((m = /\sfor\s+(an|a|\d+(?:\.\d+)?)\s*(half\s+hour|h(?:ou)?rs?|h|min(?:ute)?s?|m)\b/i.exec(s))) {
    const n = /^an?$/i.test(m[1]!) ? 1 : +m[1]!;
    out.l = /half/i.test(m[2]!) ? 0.5 : /^m/i.test(m[2]!) ? n / 60 : n;
    cut(m[0]);
  }
  /* With no AM or PM, an hour before seven is in the afternoon. */
  const hour = (a: string, b: string | undefined, half: string | undefined, end = false): number => {
    let x = +a + (b ? +b / 60 : 0);
    if (half) {
      if (/^p/i.test(half) && x < 12) x += 12;
      if (/^a/i.test(half) && x >= 12) x -= 12;
    } else if (!end && x < 7) x += 12;
    return x;
  };
  if ((m = /\s(?:from\s+|at\s+)?(\d{1,2})(?::(\d\d))?\s*(am|pm|a|p)?\s*(?:-|–|to|until|till)\s*(\d{1,2})(?::(\d\d))?\s*(am|pm|a|p)?(?=\s|,)/i.exec(s)) && +m[1]! < 24 && +m[4]! <= 24) {
    const half = m[3] ?? (m[6] ? (+m[1]! === 12 ? 'p' : +m[1]! <= +m[4]! ? m[6] : undefined) : undefined);
    out.h = hour(m[1]!, m[2], half);
    let b = hour(m[4]!, m[5], m[6], true);
    while (b <= out.h) b += 12;
    out.l = Math.min(b - out.h, 12);
    cut(m[0]);
  } else if ((m = /\s(?:at\s+)?(noon|midday|midnight)\b/i.exec(s))) {
    out.h = /midnight/i.test(m[1]!) ? 23.5 : 12;
    cut(m[0]);
  } else if (
    (m = /\sat\s+(\d{1,2})(?::(\d\d))?\s*(am|pm|a|p)?(?=\s|,)/i.exec(s) ?? /\s(\d{1,2})(?::(\d\d))?\s*(am|pm)(?=\s|,)/i.exec(s) ?? /\s(\d{1,2}):(\d\d)()(?=\s|,)/.exec(s)) &&
    +m[1]! < 24
  ) {
    out.h = hour(m[1]!, m[2], m[3] || undefined);
    cut(m[0]);
  }
  if (out.l !== undefined) out.l = Math.max(0.25, Math.min(12, Math.round(out.l * 4) / 4));
  out.title = s.replace(/\s+/g, ' ').replace(/\s,/g, ',').replace(/[\s,]+$/, '').trim();
  return out;
}

/** "a line in the middle of things": "10 minutes before", "Every weekday". The choices themselves are in Title Case. */
export const asLine = (s: string): string => s.replace(/(?<=\s)[A-Z](?=[a-z])/g, (c) => c.toLowerCase());
/** "45 min", "1 hour", "1.5 hours", in a sentence. */
export const longFor = (l: number): string => (l < 1 ? `${Math.round(l * 60)} min` : l === 1 ? '1 hour' : `${+l.toFixed(2)} hours`);
/** "Priya and Tom", "Priya and 3 others" */
export const whoIn = (people: ReadonlyArray<{ name: string }>): string => {
  const first = (n: string): string => n.split(/[\s@]/)[0] || n;
  return people.length > 2 ? `${first(people[0]!.name)} and ${people.length - 1} others` : people.map((x) => first(x.name)).join(' and ');
};

/* ---------------- when people are free ---------------- */

export interface Span {
  from: Date;
  to: Date;
}
export const during = (spans: readonly Span[], from: Date, to: Date): boolean => spans.some((s) => s.from < to && from < s.to);

/**
 * Up to three times in the working day that nobody's calendar says is taken,
 * two a day at most, over the next two weeks. `spans` is everything known to
 * be taken; whoever shares no calendar is in none of it, and the page says so.
 */
export function freeTimes(day: Date, l: number, spans: readonly Span[], wholeDays: readonly Span[], now: Date, max = 3): Array<{ day: Date; h: number }> {
  const out: Array<{ day: Date; h: number }> = [];
  for (let k = 0; k < 14 && out.length < max; k += 1) {
    const d = addDays(dayStart(day), k);
    if (d.getDay() % 6 === 0 || during(wholeDays, d, addDays(d, 1))) continue;
    let some = 0;
    for (let h = 9; h + l <= 17 && out.length < max && some < 2; h += 0.5) {
      const from = new Date(wallText(d, h));
      if (from < now || during(spans, from, new Date(wallText(d, h + l)))) continue;
      out.push({ day: d, h });
      some += 1;
      h += 1.5;
    }
  }
  return out;
}

/* ---------------- what an agent proposes ---------------- */

export interface Proposal {
  title: string;
  from: Date;
  to: Date;
  guests: string[];
}
/** The event in an agent's request, when the request says when it is. */
export function proposalIn(args: unknown): Proposal | null {
  if (!args || typeof args !== 'object') return null;
  const all = { ...(args as Record<string, unknown>), ...((args as { event?: object }).event ?? {}) } as Record<string, unknown>;
  const time = (...names: string[]): Date | null => {
    for (const [k, v] of Object.entries(all)) {
      if (!names.includes(k.toLowerCase().replace(/_/g, ''))) continue;
      const said = v && typeof v === 'object' ? ((v as { dateTime?: unknown }).dateTime ?? (v as { date?: unknown }).date) : v;
      const d = typeof said === 'string' ? new Date(said) : null;
      if (d && !Number.isNaN(d.getTime())) return d;
    }
    return null;
  };
  const from = time('start', 'starttime', 'startdatetime', 'from');
  if (!from) return null;
  const to = time('end', 'endtime', 'enddatetime', 'to') ?? new Date(from.getTime() + 30 * 60_000);
  const title = [all['summary'], all['title'], all['name'], all['subject']].find((x): x is string => typeof x === 'string' && x.trim() !== '') ?? 'New event';
  const list = [all['attendees'], all['guests'], all['invitees']].find(Array.isArray) as unknown[] | undefined;
  const guests = (list ?? []).map((g) => (typeof g === 'string' ? g : String((g as { email?: unknown; name?: unknown })?.email ?? (g as { name?: unknown })?.name ?? ''))).filter(Boolean);
  return { title, from, to: to > from ? to : new Date(from.getTime() + 30 * 60_000), guests };
}
