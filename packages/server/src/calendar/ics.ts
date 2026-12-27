/**
 * iCalendar text: reading it, and changing one event in it.
 *
 * What repeats, and when that is in a zone with summer time, is worked out by
 * node-ical (rrule-temporal under it) and Temporal, never here. Changing an
 * event edits the lines that change and keeps every other one, so what
 * another calendar app put there (a video link, a colour, a guest's answer)
 * is still there afterwards.
 */

import ical, { type VEvent, type DateWithTimeZone, type EventInstance } from 'node-ical';
import { Temporal } from 'temporal-polyfill';
import { tzlib_get_ical_block } from 'timezones-ical-library';
import type { CalendarEventInput, CalendarGuest, CalendarRepeat } from '@harness/core';

/* ---------------- the text itself ---------------- */

interface Line {
  name: string;
  /** With its leading ";", as written. */
  params: string;
  value: string;
}
interface Part {
  part: string;
  body: Array<Line | Part>;
}
const isPart = (x: Line | Part): x is Part => 'part' in x;

export function readTree(ics: string): Part {
  const root: Part = { part: '', body: [] };
  const stack: Part[] = [root];
  for (const raw of ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (!raw.trim()) continue;
    // The value starts at the first colon outside quotes: a parameter may hold one inside them.
    let quoted = false;
    let colon = -1;
    for (let i = 0; i < raw.length; i += 1) {
      if (raw[i] === '"') quoted = !quoted;
      else if (raw[i] === ':' && !quoted) {
        colon = i;
        break;
      }
    }
    if (colon < 0) continue;
    const head = raw.slice(0, colon);
    const semi = head.indexOf(';');
    const line: Line = { name: (semi < 0 ? head : head.slice(0, semi)).toUpperCase(), params: semi < 0 ? '' : head.slice(semi), value: raw.slice(colon + 1) };
    if (line.name === 'BEGIN') {
      const part: Part = { part: line.value.trim().toUpperCase(), body: [] };
      stack.at(-1)!.body.push(part);
      stack.push(part);
    } else if (line.name === 'END') {
      if (stack.length > 1) stack.pop();
    } else stack.at(-1)!.body.push(line);
  }
  const cal = root.body.find((x): x is Part => isPart(x) && x.part === 'VCALENDAR');
  if (!cal) throw new Error('not a calendar');
  return cal;
}

/** At most 75 bytes a line, and never in the middle of a letter. */
function fold(line: string): string {
  let out = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > 74) {
      out += '\r\n ';
      bytes = 1;
    }
    out += ch;
    bytes += n;
  }
  return out;
}

export function writeTree(p: Part): string {
  const lines = (x: Part): string[] => [`BEGIN:${x.part}`, ...x.body.flatMap((b) => (isPart(b) ? lines(b) : [fold(`${b.name}${b.params}:${b.value}`)])), `END:${x.part}`];
  return `${lines(p).join('\r\n')}\r\n`;
}

const get = (p: Part, name: string): Line | undefined => p.body.find((x): x is Line => !isPart(x) && x.name === name);
const cut = (p: Part, ...names: string[]): void => {
  p.body = p.body.filter((x) => isPart(x) || !names.includes(x.name));
};
/** In its old place when it had one, else before the first thing inside. */
function set(p: Part, name: string, value: string | null, params = ''): void {
  const at = p.body.findIndex((x) => !isPart(x) && x.name === name);
  if (value === null || value === '') return cut(p, name);
  const line: Line = { name, params, value };
  if (at >= 0) p.body[at] = line;
  else {
    const inner = p.body.findIndex(isPart);
    p.body.splice(inner < 0 ? p.body.length : inner, 0, line);
  }
}
const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const events = (cal: Part, uid: string): Part[] => cal.body.filter((x): x is Part => isPart(x) && x.part === 'VEVENT' && get(x, 'UID')?.value.trim() === uid);
const copy = (p: Part): Part => structuredClone(p);

/* ---------------- times ---------------- */

/** How one event writes its times: in a zone, in UTC, as whole days, or as whatever the clock says here. */
type Form = { kind: 'day' } | { kind: 'utc' } | { kind: 'zone'; zone: string; tzid: string } | { kind: 'float' };
const hereZone = (): string => Temporal.Now.timeZoneId();
const zoneOf = (f: Form): string => (f.kind === 'zone' ? f.zone : f.kind === 'utc' ? 'UTC' : hereZone());

function formOf(start: Line | undefined, parsed: DateWithTimeZone | undefined): Form {
  if (!start) return { kind: 'utc' };
  if (/VALUE=DATE(?!-)/i.test(start.params) || /^\d{8}$/.test(start.value.trim())) return { kind: 'day' };
  if (start.value.trim().endsWith('Z')) return { kind: 'utc' };
  const tzid = /TZID=("([^"]*)"|[^;:]*)/i.exec(start.params);
  if (!tzid) return { kind: 'float' };
  return { kind: 'zone', zone: parsed?.tz ?? hereZone(), tzid: tzid[2] ?? tzid[1]! };
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
const dayText = (d: { year: number; month: number; day: number }): string => `${pad(d.year, 4)}${pad(d.month)}${pad(d.day)}`;
/** A wall time in the event's own form, as its line writes it. */
function stamp(form: Form, wall: Temporal.PlainDateTime): { value: string; params: string } {
  if (form.kind === 'day') return { value: dayText(wall), params: ';VALUE=DATE' };
  const value = `${dayText(wall)}T${pad(wall.hour)}${pad(wall.minute)}${pad(wall.second)}`;
  if (form.kind === 'utc') return { value: `${value}Z`, params: '' };
  return { value, params: form.kind === 'zone' ? `;TZID=${/[:;,]/.test(form.tzid) ? `"${form.tzid}"` : form.tzid}` : '' };
}
const wallOf = (instant: string, zone: string): Temporal.PlainDateTime => Temporal.Instant.from(instant).toZonedDateTimeISO(zone).toPlainDateTime();
/** What a line of times says, as wall time in its own form. */
function wallIn(text: string): Temporal.PlainDateTime | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)Z?)?$/.exec(text.trim());
  return m ? Temporal.PlainDateTime.from({ year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +(m[4] ?? 0), minute: +(m[5] ?? 0), second: +(m[6] ?? 0) }) : null;
}

/** The zone's rules, for apps that don't know the zone by name. */
function withZone(cal: Part, form: Form): void {
  if (form.kind !== 'zone') return;
  if (cal.body.some((x) => isPart(x) && x.part === 'VTIMEZONE' && get(x, 'TZID')?.value === form.tzid)) return;
  const block = tzlib_get_ical_block(form.zone);
  const text = Array.isArray(block) ? block[0] : block;
  if (!text) return;
  const zone = readTree(`BEGIN:VCALENDAR\r\n${text}\r\nEND:VCALENDAR`).body.find((x): x is Part => isPart(x) && x.part === 'VTIMEZONE');
  if (!zone) return;
  set(zone, 'TZID', form.tzid);
  cal.body.splice(Math.max(0, cal.body.findIndex(isPart)), 0, zone);
}

/** A zone as a calendar line names it. */
function zoneForm(zone: string): Form {
  try {
    const id = Temporal.Now.zonedDateTimeISO(zone).timeZoneId;
    return id === 'UTC' || id === 'Etc/UTC' ? { kind: 'utc' } : { kind: 'zone', zone: id, tzid: id };
  } catch {
    return { kind: 'utc' };
  }
}

/* ---------------- how it repeats ---------------- */

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
const RULES: Record<Exclude<CalendarRepeat, ''>, string> = {
  daily: 'FREQ=DAILY',
  weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  weekly: 'FREQ=WEEKLY',
  two: 'FREQ=WEEKLY;INTERVAL=2',
  monthly: 'FREQ=MONTHLY',
  yearly: 'FREQ=YEARLY',
};
const rulesOf = (text: string): Map<string, string> => new Map(text.split(';').filter(Boolean).map((x) => [x.slice(0, x.indexOf('=')).toUpperCase(), x.slice(x.indexOf('=') + 1).toUpperCase()]));

/** Which of the choices a rule is, or null when it is some other way of repeating. */
export function repeatOf(rule: string | undefined, start: Temporal.PlainDateTime | null): CalendarRepeat | null {
  if (!rule) return '';
  const r = rulesOf(rule);
  r.delete('WKST');
  if (r.get('INTERVAL') === '1') r.delete('INTERVAL');
  // The day it is on anyway says nothing new.
  if (r.get('FREQ') === 'WEEKLY' && start && r.get('BYDAY') === DAYS[start.dayOfWeek - 1]) r.delete('BYDAY');
  if (r.get('FREQ') === 'MONTHLY' && start && r.get('BYMONTHDAY') === String(start.day)) r.delete('BYMONTHDAY');
  if (r.get('FREQ') === 'YEARLY' && start) {
    if (r.get('BYMONTH') === String(start.month)) r.delete('BYMONTH');
    if (r.get('BYMONTHDAY') === String(start.day)) r.delete('BYMONTHDAY');
  }
  const said = [...r].map(([k, v]) => `${k}=${k === 'BYDAY' ? v.split(',').sort((a, b) => DAYS.indexOf(a as 'MO') - DAYS.indexOf(b as 'MO')).join() : v}`).sort().join(';');
  for (const [k, v] of Object.entries(RULES)) if (v.split(';').sort().join(';') === said) return k as CalendarRepeat;
  return null;
}

/** A rule that names its one day follows the event to its new day. */
function movedRule(rule: string, from: Temporal.PlainDateTime, to: Temporal.PlainDateTime): string {
  return rule
    .split(';')
    .map((x) => {
      if (x.toUpperCase() === `BYDAY=${DAYS[from.dayOfWeek - 1]}`) return `BYDAY=${DAYS[to.dayOfWeek - 1]}`;
      if (x.toUpperCase() === `BYMONTHDAY=${from.day}`) return `BYMONTHDAY=${to.day}`;
      return x;
    })
    .join(';');
}

/* ---------------- reading ---------------- */

/** A file of many events, as one calendar for each: its times, its zones and nothing of the others. */
export function eachEvent(ics: string): Array<{ uid: string; ics: string }> {
  const tree = readTree(ics);
  const kept = tree.body.filter((x) => (isPart(x) ? x.part === 'VTIMEZONE' : x.name !== 'METHOD'));
  const byUid = new Map<string, Part[]>();
  for (const x of tree.body) {
    if (!isPart(x) || x.part !== 'VEVENT') continue;
    const uid = get(x, 'UID')?.value.trim();
    if (uid) byUid.set(uid, [...(byUid.get(uid) ?? []), x]);
  }
  return [...byUid].map(([uid, events]) => ({ uid, ics: writeTree({ part: 'VCALENDAR', body: [...kept, ...events] }) }));
}

export interface ReadEvent {
  uid: string;
  /** Which time of a repeating one: when it was first meant to be. Empty when it happens once. */
  slot: string;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  repeats: boolean;
  repeat: CalendarRepeat | null;
  repeatText: string;
  place: string;
  notes: string;
  remind: number | null;
  guests: CalendarGuest[];
  /** Whose meeting it is, or null when it names nobody. */
  organizer: string | null;
  prep: { botId: string; name: string; done: boolean } | null;
}

export interface ReadCalendar {
  name: string;
  tree: Part;
  events: VEvent[];
  /** The lines of each event, for what the reader does not say. */
  lines: Map<string, Part[]>;
}

export function readCalendar(ics: string): ReadCalendar {
  const tree = readTree(ics);
  const got = ical.sync.parseICS(ics);
  const lines = new Map<string, Part[]>();
  for (const x of tree.body) {
    if (!isPart(x) || x.part !== 'VEVENT') continue;
    const uid = get(x, 'UID')?.value.trim() ?? '';
    lines.set(uid, [...(lines.get(uid) ?? []), x]);
  }
  return {
    name: get(tree, 'X-WR-CALNAME')?.value.replace(/\\([,;\\])/g, '$1').trim() ?? '',
    tree,
    events: Object.values(got).filter((e): e is VEvent => (e as { type?: string } | undefined)?.type === 'VEVENT'),
    lines,
  };
}

const words = (v: unknown): string => String((v && typeof v === 'object' && 'val' in v ? (v as { val: unknown }).val : v) ?? '').trim();
const dayOf = (d: Date): string => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nextDay = (day: string): string => Temporal.PlainDate.from(day).add({ days: 1 }).toString();
const ANSWER: Record<string, CalendarGuest['answer']> = { ACCEPTED: 'yes', DECLINED: 'no', TENTATIVE: 'maybe' };

/** One of a line's own settings: `CN="Priya Nair"`. */
const param = (l: Line, name: string): string => new RegExp(`;${name}=(?:"([^"]*)"|([^;:]*))`, 'i').exec(l.params)?.slice(1).find((x) => x !== undefined) ?? '';
const setParam = (l: Line, name: string, value: string | null): void => {
  l.params = l.params.replace(new RegExp(`;${name}=(?:"[^"]*"|[^;:]*)`, 'i'), '') + (value === null ? '' : `;${name}=${value}`);
};
const addressOf = (l: Line): string => l.value.trim().replace(/^mailto:/i, '');
const attendees = (p: Part): Line[] => p.body.filter((x): x is Line => !isPart(x) && x.name === 'ATTENDEE');
/** On a guest nobody has told yet. No other app reads it, and an invite never carries it. */
const UNTOLD = 'X-LOBSTACK-UNTOLD';
const PREP = 'X-LOBSTACK-PREP';

function guestsOf(p: Part | undefined): CalendarGuest[] {
  if (!p) return [];
  return attendees(p)
    .slice(0, 100)
    .map((l) => {
      const address = addressOf(l);
      return { address, name: param(l, 'CN') || address, answer: param(l, UNTOLD) ? 'out' : (ANSWER[param(l, 'PARTSTAT').toUpperCase()] ?? 'waiting') };
    });
}
function prepOf(p: Part | undefined): ReadEvent['prep'] {
  const l = p && get(p, PREP);
  return l && l.value.trim() ? { botId: l.value.trim(), name: param(l, 'CN') || 'An agent', done: param(l, 'DONE') !== '' } : null;
}

/** Minutes before the start, from the first alarm that rings before it. */
function remindOf(part: Part | undefined): number | null {
  for (const x of part?.body ?? []) {
    if (!isPart(x) || x.part !== 'VALARM') continue;
    const t = get(x, 'TRIGGER');
    if (!t || /VALUE=DATE-TIME|RELATED=END/i.test(t.params)) continue;
    try {
      const d = Temporal.Duration.from(t.value.trim());
      const minutes = Math.round(-d.total({ unit: 'minutes', relativeTo: Temporal.PlainDateTime.from('2026-01-05T00:00') }));
      if (minutes >= 0) return minutes;
    } catch {
      // An alarm written some other way is not one we can show.
    }
  }
  return null;
}

function shown(e: VEvent, at: { start: Date; end: Date; allDay: boolean; slot: string }, base: VEvent, cal: ReadCalendar): ReadEvent {
  const parts = cal.lines.get(e.uid) ?? [];
  const master = parts.find((x) => !get(x, 'RECURRENCE-ID'));
  const own = e === base ? master ?? parts[0] : parts.find((x) => get(x, 'RECURRENCE-ID') && wallKey(x) === wallKeyOf(e, parts)) ?? master;
  const rule = master ? get(master, 'RRULE')?.value : undefined;
  const repeats = Boolean(base.rrule) || Boolean(master && get(master, 'RDATE'));
  const begins = master ? wallIn(get(master, 'DTSTART')?.value ?? '') : null;
  const start = at.allDay ? dayOf(at.start) : at.start.toISOString();
  let end = at.allDay ? dayOf(at.end) : at.end.toISOString();
  if (at.allDay && end <= start) end = nextDay(start);
  return {
    uid: e.uid,
    slot: at.slot,
    title: words(e.summary),
    allDay: at.allDay,
    start,
    end,
    repeats,
    repeat: repeats ? repeatOf(rule, begins) || null : '',
    repeatText: base.rrule ? textOf(base) : '',
    place: words(e.location),
    notes: words(e.description),
    remind: remindOf(own),
    guests: guestsOf(own),
    organizer: (own && get(own, 'ORGANIZER') && addressOf(get(own, 'ORGANIZER')!)) || null,
    prep: prepOf(own),
  };
}
const wallKey = (p: Part): string => get(p, 'RECURRENCE-ID')?.value.trim() ?? '';
/** The lines of an override, found by the one that names the same moment. */
function wallKeyOf(e: VEvent, parts: Part[]): string {
  const at = e.recurrenceid;
  if (!at) return '';
  for (const p of parts) {
    const line = get(p, 'RECURRENCE-ID');
    const wall = line && wallIn(line.value);
    if (!line || !wall) continue;
    const form = formOf(line, at);
    if (form.kind === 'day' ? wall.toPlainDate().toString() === dayOf(at) : wall.toZonedDateTime(zoneOf(form)).epochMilliseconds === at.getTime()) return line.value.trim();
  }
  return '';
}
function textOf(e: VEvent): string {
  try {
    // Its time is already on the event, in the person's own zone.
    const t = e.rrule!.toText().replace(/ at \d[\d:, APMand]* [A-Z]{2,5}\b/, '');
    return t ? t[0]!.toUpperCase() + t.slice(1) : 'Repeats';
  } catch {
    return 'Repeats';
  }
}

/** Everything that touches the time between two moments. */
export function eventsBetween(cal: ReadCalendar, from: Date, to: Date): ReadEvent[] {
  const out: ReadEvent[] = [];
  const touches = (s: Date, e: Date): boolean => s < to && (e > from || (e.getTime() === s.getTime() && s >= from));
  // A moved one can sit far from the time it was meant for.
  const wide = { from: new Date(from.getTime() - 35 * 86_400_000), to: new Date(to.getTime() + 35 * 86_400_000) };
  for (const e of cal.events) {
    if (!(e.start instanceof Date) || Number.isNaN(e.start.getTime()) || String(e.status ?? '').toUpperCase() === 'CANCELLED') continue;
    if (!e.rrule) {
      const allDay = e.datetype === 'date';
      const start = e.start;
      const end = e.end instanceof Date ? e.end : allDay ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1) : start;
      if (touches(start, end)) out.push(shown(e, { start, end, allDay, slot: '' }, e, cal));
      continue;
    }
    let got: EventInstance[] = [];
    try {
      got = ical.expandRecurringEvent(e, { ...wide, expandOngoing: true });
    } catch {
      continue;
    }
    for (const i of got) {
      if (!touches(i.start, i.end) || String(i.event.status ?? '').toUpperCase() === 'CANCELLED') continue;
      const first = i.isOverride && i.event.recurrenceid ? i.event.recurrenceid : i.start;
      out.push(shown(i.event, { start: i.start, end: i.end, allDay: i.isFullDay, slot: e.datetype === 'date' ? dayOf(first) : first.toISOString() }, e, cal));
    }
  }
  return out;
}

/* ---------------- writing ---------------- */

const nowStamp = (): string => stamp({ kind: 'utc' }, Temporal.Now.plainDateTimeISO('UTC')).value;

function setRemind(p: Part, minutes: number | null, title: string): void {
  if (remindOf(p) === minutes) return;
  p.body = p.body.filter((x) => !isPart(x) || x.part !== 'VALARM');
  if (minutes === null) return;
  p.body.push({
    part: 'VALARM',
    body: [
      { name: 'ACTION', params: '', value: 'DISPLAY' },
      { name: 'DESCRIPTION', params: '', value: esc(title) },
      { name: 'TRIGGER', params: '', value: minutes === 0 ? 'PT0S' : `-PT${minutes}M` },
    ],
  });
}

function setWords(p: Part, input: CalendarEventInput): void {
  const title = input.title.trim() || 'New event';
  const put = (name: string, value: string): void => {
    const had = get(p, name);
    // Its own line stays as another app wrote it when the words are the same.
    if (had && had.value === esc(value)) return;
    set(p, name, value ? esc(value) : null);
  };
  put('SUMMARY', title);
  put('LOCATION', input.place.trim());
  put('DESCRIPTION', input.notes.trim());
  setRemind(p, input.remind, title);
  const n = nowStamp();
  set(p, 'DTSTAMP', n);
  set(p, 'LAST-MODIFIED', n);
  set(p, 'SEQUENCE', String((Number(get(p, 'SEQUENCE')?.value) || 0) + 1));
}

const quoted = (s: string): string => `"${s.replace(/["\r\n]/g, '')}"`;

/** Who is on it. Somebody already there keeps the answer they gave. */
function setGuests(p: Part, input: CalendarEventInput, host: Host | null): void {
  if (input.guests) {
    const had = new Map(attendees(p).map((l) => [addressOf(l).toLowerCase(), l]));
    const organizer = get(p, 'ORGANIZER');
    const self = organizer ? had.get(addressOf(organizer).toLowerCase()) : undefined;
    const lines = input.guests.map((g): Line => {
      const old = had.get(g.address.toLowerCase());
      if (old) return old;
      return { name: 'ATTENDEE', params: `;CN=${quoted(g.name || g.address)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;SCHEDULE-AGENT=CLIENT;${UNTOLD}=1`, value: `mailto:${g.address}` };
    });
    cut(p, 'ATTENDEE');
    const inner = p.body.findIndex(isPart);
    p.body.splice(inner < 0 ? p.body.length : inner, 0, ...(self && lines.length ? [self] : []), ...lines);
    if (!lines.length) cut(p, 'ORGANIZER');
    // We send the invites ourselves: a calendar server that also did would send everyone two.
    else if (!organizer && host) set(p, 'ORGANIZER', `mailto:${host.address}`, `;CN=${quoted(host.name || host.address)};SCHEDULE-AGENT=CLIENT`);
  }
  if (input.prep !== undefined) {
    const was = prepOf(p);
    if (input.prep === null) cut(p, PREP);
    else if (was?.botId !== input.prep.botId) set(p, PREP, input.prep.botId, `;CN=${quoted(input.prep.name)}`);
  }
}

function setTimes(p: Part, form: Form, start: Temporal.PlainDateTime, end: Temporal.PlainDateTime): void {
  const s = stamp(form, start);
  const e = stamp(form, end);
  set(p, 'DTSTART', s.value, s.params);
  cut(p, 'DURATION');
  set(p, 'DTEND', e.value, e.params);
}

/** What the person chose, as wall time in the event's own form. */
function chosen(input: CalendarEventInput, form: Form): { start: Temporal.PlainDateTime; end: Temporal.PlainDateTime } {
  const wall = (s: string): Temporal.PlainDateTime => {
    const w = Temporal.PlainDateTime.from(s);
    if (input.allDay || form.kind === 'day') return w;
    return w.toZonedDateTime(input.zone).withTimeZone(zoneOf(form)).toPlainDateTime();
  };
  return { start: wall(input.start), end: wall(input.end) };
}

/** Whose name invites go out in. */
export interface Host {
  name: string;
  address: string;
}

export function newEvent(input: CalendarEventInput, uid: string, host: Host | null = null): string {
  const form: Form = input.allDay ? { kind: 'day' } : zoneForm(input.zone);
  const e: Part = { part: 'VEVENT', body: [{ name: 'UID', params: '', value: uid }, { name: 'CREATED', params: '', value: nowStamp() }] };
  const { start, end } = chosen(input, form);
  setTimes(e, form, start, end);
  if (input.repeat) set(e, 'RRULE', RULES[input.repeat]);
  setWords(e, input);
  setGuests(e, input, host);
  set(e, 'SEQUENCE', '0');
  const cal: Part = {
    part: 'VCALENDAR',
    body: [{ name: 'VERSION', params: '', value: '2.0' }, { name: 'PRODID', params: '', value: '-//Lobstack//LobstackOS//EN' }, { name: 'CALSCALE', params: '', value: 'GREGORIAN' }, e],
  };
  withZone(cal, form);
  return writeTree(cal);
}

interface Found {
  cal: Part;
  master: Part;
  form: Form;
  begins: Temporal.PlainDateTime;
  override: Part | undefined;
  /** This time of it, as first meant, in the event's own form. */
  slot: Temporal.PlainDateTime;
}

function find(ics: string, uid: string, slot: string): Found {
  const read = readCalendar(ics);
  const cal = read.tree;
  const parts = events(cal, uid);
  const master = parts.find((x) => !get(x, 'RECURRENCE-ID')) ?? parts[0];
  const parsed = read.events.find((e) => e.uid === uid);
  const begins = master && wallIn(get(master, 'DTSTART')?.value ?? '');
  if (!master || !begins) throw new Error('no such event');
  const form = formOf(get(master, 'DTSTART'), parsed?.start);
  const at = !slot ? begins : /^\d{4}-\d\d-\d\d$/.test(slot) ? Temporal.PlainDateTime.from(slot) : wallOf(slot, zoneOf(form));
  const same = (p: Part): boolean => {
    const line = get(p, 'RECURRENCE-ID');
    const wall = line && wallIn(line.value);
    if (!line || !wall) return false;
    const own = formOf(line, (Object.values(parsed?.recurrences ?? {})[0] as VEvent | undefined)?.recurrenceid);
    return own.kind === 'day' || form.kind === 'day' ? wall.toPlainDate().equals(at.toPlainDate()) : wall.toZonedDateTime(zoneOf(own)).epochMilliseconds === at.toZonedDateTime(zoneOf(form)).epochMilliseconds;
  };
  return { cal, master, form, begins, override: slot ? parts.find((p) => p !== master && same(p)) : undefined, slot: at };
}

/** Change one time of it, or all of it. */
export function changedEvent(ics: string, uid: string, slot: string, scope: 'this' | 'all', input: CalendarEventInput, host: Host | null = null): string {
  const f = find(ics, uid, slot);
  const repeats = Boolean(get(f.master, 'RRULE') ?? get(f.master, 'RDATE'));
  // A form that stops fitting (whole days now, or hours now) is written the person's own way.
  const form: Form = input.allDay ? { kind: 'day' } : f.form.kind === 'day' ? zoneForm(input.zone) : f.form;
  const want = chosen(input, form);
  if (repeats && scope === 'this') {
    const e = f.override ?? copy(f.master);
    if (!f.override) {
      cut(e, 'RRULE', 'RDATE', 'EXDATE', 'EXRULE');
      const r = stamp(f.form, f.slot);
      set(e, 'RECURRENCE-ID', r.value, r.params);
      f.cal.body.push(e);
    }
    setTimes(e, form, want.start, want.end);
    setWords(e, input);
    setGuests(e, input, host);
  } else {
    const e = f.master;
    const others = events(f.cal, uid).filter((x) => x !== e);
    const drop = (): void => {
      f.cal.body = f.cal.body.filter((x) => !others.includes(x as Part));
      cut(e, 'EXDATE', 'RDATE', 'EXRULE');
    };
    const rule = get(e, 'RRULE')?.value;
    const was = repeats ? repeatOf(rule, f.begins) : '';
    const now = input.repeat ?? was;
    const reform = form.kind !== f.form.kind;
    const moved = (f.override && wallIn(get(f.override, 'DTSTART')?.value ?? '')) || f.slot;
    const by = reform ? null : moved.until(want.start, { largestUnit: 'days' });
    const shift = (w: Temporal.PlainDateTime): Temporal.PlainDateTime => (by ? w.add(by) : w);
    let start = repeats && now !== '' ? (reform ? f.begins.toPlainDate().toPlainDateTime(want.start.toPlainTime()) : shift(f.begins)) : want.start;
    if (repeats && now !== was) {
      // A new way of repeating starts over: the times it skipped belong to the old one.
      drop();
      set(e, 'RRULE', now ? RULES[now] : null);
    } else if (!repeats && now) {
      start = want.start;
      set(e, 'RRULE', RULES[now]);
    } else if (repeats && rule) {
      set(e, 'RRULE', movedRule(rule, f.begins, start));
      if (reform) drop();
      else if (by && !by.blank) {
        // What was skipped or changed stays skipped or changed, at the new time.
        const each = (value: string): string => value.split(',').map((v) => { const w = wallIn(v); return w ? stamp(v.trim().endsWith('Z') ? { kind: 'utc' } : /T/.test(v) ? { kind: 'float' } : { kind: 'day' }, shift(w)).value : v; }).join(',');
        for (const p of [e, ...others]) for (const x of p.body) if (!isPart(x) && (x.name === 'EXDATE' || x.name === 'RDATE' || x.name === 'RECURRENCE-ID')) x.value = each(x.value);
      }
    }
    setTimes(e, form, start, start.add(want.start.until(want.end, { largestUnit: 'days' })));
    setWords(e, input);
    setGuests(e, input, host);
  }
  withZone(f.cal, form);
  return writeTree(f.cal);
}

/** The lines this time of it is written in: its own when it was changed, else everyone's. */
const linesOf = (f: Found): Part => f.override ?? f.master;

/** Everyone on it has been told now. */
export function toldAll(ics: string, uid: string, slot: string): string {
  const f = find(ics, uid, slot);
  for (const l of attendees(linesOf(f))) setParam(l, UNTOLD, null);
  return writeTree(f.cal);
}

/** An agent got it ready: what it wrote goes under what the person had. */
export function preparedWith(ics: string, uid: string, slot: string, notes: string): string {
  const f = find(ics, uid, slot);
  let e = linesOf(f);
  if (get(f.master, 'RRULE') && !f.override) {
    e = copy(f.master);
    cut(e, 'RRULE', 'RDATE', 'EXDATE', 'EXRULE');
    const r = stamp(f.form, f.slot);
    const end = f.begins.until(wallIn(get(f.master, 'DTEND')?.value ?? '') ?? f.begins);
    setTimes(e, f.form, f.slot, f.slot.add(end));
    set(e, 'RECURRENCE-ID', r.value, r.params);
    f.cal.body.push(e);
  }
  const l = get(e, PREP);
  if (l) setParam(l, 'DONE', '1');
  const had = (get(e, 'DESCRIPTION')?.value ?? '').trim();
  if (notes.trim()) set(e, 'DESCRIPTION', `${had ? `${had}\\n\\n` : ''}${esc(notes.trim())}`);
  return writeTree(f.cal);
}

/**
 * The invite, the change or the cancelling as it goes to the guests: this
 * event alone, without a reminder of the person's own or anything only this
 * app reads.
 */
export function invitation(ics: string, uid: string, slot: string, method: 'REQUEST' | 'CANCEL'): string {
  const f = find(ics, uid, slot);
  const own = slot && f.override ? [f.override] : events(f.cal, uid);
  const zones = f.cal.body.filter((x) => isPart(x) && x.part === 'VTIMEZONE');
  const parts = own.map((x) => {
    const e = copy(x);
    e.body = e.body.filter((b) => (isPart(b) ? b.part !== 'VALARM' : !b.name.startsWith('X-LOBSTACK')));
    for (const l of [...attendees(e), get(e, 'ORGANIZER')]) if (l) for (const k of [UNTOLD, 'SCHEDULE-AGENT']) setParam(l, k, null);
    if (method === 'CANCEL') {
      if (slot && !get(e, 'RECURRENCE-ID') && get(e, 'RRULE')) {
        cut(e, 'RRULE', 'RDATE', 'EXDATE', 'EXRULE');
        const r = stamp(f.form, f.slot);
        setTimes(e, f.form, f.slot, f.slot.add(f.begins.until(wallIn(get(f.master, 'DTEND')?.value ?? '') ?? f.begins)));
        set(e, 'RECURRENCE-ID', r.value, r.params);
      }
      set(e, 'STATUS', 'CANCELLED');
      set(e, 'SEQUENCE', String((Number(get(e, 'SEQUENCE')?.value) || 0) + 1));
    }
    return e;
  });
  return writeTree({
    part: 'VCALENDAR',
    body: [{ name: 'VERSION', params: '', value: '2.0' }, { name: 'PRODID', params: '', value: '-//Lobstack//LobstackOS//EN' }, { name: 'METHOD', params: '', value: method }, ...zones, ...parts],
  });
}

export interface GuestAnswer {
  uid: string;
  address: string;
  answer: 'ACCEPTED' | 'DECLINED' | 'TENTATIVE';
}
/** What a guest's calendar app sent back, or null when this is something else. */
export function answerIn(ics: string): GuestAnswer | null {
  let cal: Part;
  try {
    cal = readTree(ics);
  } catch {
    return null;
  }
  if (get(cal, 'METHOD')?.value.trim().toUpperCase() !== 'REPLY') return null;
  const e = cal.body.find((x): x is Part => isPart(x) && x.part === 'VEVENT');
  const who = e && attendees(e)[0];
  const said = who ? param(who, 'PARTSTAT').toUpperCase() : '';
  if (!e || !who || (said !== 'ACCEPTED' && said !== 'DECLINED' && said !== 'TENTATIVE')) return null;
  return { uid: get(e, 'UID')?.value.trim() ?? '', address: addressOf(who).toLowerCase(), answer: said };
}
/** The event with a guest's answer on it, or null when they aren't on it. */
export function withAnswer(ics: string, a: GuestAnswer): string | null {
  const cal = readTree(ics);
  let hit = false;
  for (const p of events(cal, a.uid))
    for (const l of attendees(p)) {
      if (addressOf(l).toLowerCase() !== a.address) continue;
      setParam(l, 'PARTSTAT', a.answer);
      setParam(l, UNTOLD, null);
      hit = true;
    }
  return hit ? writeTree(cal) : null;
}

/** Take one time out of a repeating event. */
export function withoutSlot(ics: string, uid: string, slot: string): string {
  const f = find(ics, uid, slot);
  if (f.override) f.cal.body = f.cal.body.filter((x) => x !== f.override);
  const s = stamp(f.form, f.slot);
  const inner = f.master.body.findIndex(isPart);
  f.master.body.splice(inner < 0 ? f.master.body.length : inner, 0, { name: 'EXDATE', params: s.params, value: s.value });
  set(f.master, 'DTSTAMP', nowStamp());
  set(f.master, 'SEQUENCE', String((Number(get(f.master, 'SEQUENCE')?.value) || 0) + 1));
  return writeTree(f.cal);
}
