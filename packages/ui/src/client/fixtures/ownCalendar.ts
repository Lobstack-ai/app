import type { Approval, CalendarBusy, CalendarEvent, CalendarEventInput, CalendarGuest, CalendarInfo, CalendarList, CalendarRepeat } from '@harness/core';

/** Sample mode's calendar: a made-up week around today, kept in memory. */

const DAY = 86_400_000;
const today = new Date();
today.setHours(0, 0, 0, 0);
const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
const day = (n: number, h = 0): Date => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + n, Math.floor(h), Math.round((h % 1) * 60));
const text = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let calendars: CalendarInfo[] = [
  { id: 'cal_work', kind: 'here', name: 'Work', color: '#94A9F2', hidden: false, readOnly: false, accountId: null, syncedAt: null, problem: null },
  { id: 'cal_personal', kind: 'here', name: 'Personal', color: '#8BD3A0', hidden: false, readOnly: false, accountId: null, syncedAt: null, problem: null },
];

/** `?cal=none` or `trouble`: nothing in it yet, or one of them not answering. */
const SHOWN = new URLSearchParams(globalThis.location?.search ?? '').get('cal');
if (SHOWN === 'trouble') calendars[0] = { ...calendars[0]!, kind: 'account', accountId: 'dav_sample', syncedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), problem: 'calendar.example didn’t answer in time' };

interface Kept {
  id: string;
  calendarId: string;
  title: string;
  allDay: boolean;
  from: Date;
  to: Date;
  repeat: CalendarRepeat;
  skip: string[];
  place: string;
  notes: string;
  remind: number | null;
  guests: CalendarGuest[];
  prep?: CalendarEvent['prep'];
}
const kept = (id: string, calendarId: string, title: string, d: number, h: number, l: number, more: Partial<Kept> = {}): Kept => ({ id, calendarId, title, allDay: false, from: day(d, h), to: day(d, h + l), repeat: '', skip: [], place: '', notes: '', remind: 10, guests: [], ...more });
const guest = (name: string, address: string, answer: CalendarGuest['answer']): CalendarGuest => ({ name, address, answer });

/** The sample event with this id, for Meeting Notes. */
export const demoEvent = (id: string): Kept | undefined => events.find((e) => e.id === id.split('|')[0]);

let events: Kept[] = [
  kept('standup', 'cal_work', 'Team stand-up', -21, 9, 0.5, { repeat: 'weekdays', place: 'meet.example/northwind-daily', guests: [guest('Tom Okafor', 'tom@northwind.example', 'yes'), guest('Sam Whitfield', 'sam@northwind.example', 'yes')] }),
  kept('hire', 'cal_work', 'Hiring sync', -21, 13, 1.5, { repeat: 'weekly', guests: [guest('Tom Okafor', 'tom@northwind.example', 'yes')] }),
  kept('board', 'cal_work', 'Board prep', 1, 15, 2),
  kept('lunch', 'cal_personal', 'Lunch with Sam', 2, 11, 1, { place: 'Cedar Table, West Loop', remind: 30, guests: [guest('Sam Okafor', 'sam.okafor@home.example', 'yes')] }),
  kept('acme', 'cal_work', 'Acme Freight call', 3, 14, 1, {
    place: 'meet.example/acme-freight',
    guests: [guest('Priya Nair', 'priya@acme-freight.example', 'yes'), guest('Tom Okafor', 'tom@northwind.example', 'waiting')],
    notes: '1. The new Leeds depot\n2. Pricing for both depots, slide 4\n3. A start date for the pilot',
    prep: { botId: 'bot_triage', name: 'Inbox Triage', done: true },
  }),
  kept('dentist', 'cal_personal', 'Dentist', 8, 15.5, 0.5, { place: 'Lakeview Dental', remind: 60 }),
  kept('off', 'cal_work', 'Office closed', 4, 0, 0, { allDay: true, from: day(4), to: day(5), remind: null }),
];
if (SHOWN === 'none') events = [];
/** A meeting an agent would like to make, once. */
let asks: Approval[] = SHOWN === 'none' ? [] : [
  ((args) => ({
    id: 'apr_kickoff', runId: 'run_triage', threadId: 'th_triage_morning', botId: 'bot_triage', requestId: 'rq_kickoff', kind: 'mcp', intention: 'Set up the Acme pilot kickoff', target: 'google-calendar/create_event', detail: JSON.stringify(args, null, 2),
    detailJson: JSON.stringify({ kind: 'mcp', server: 'google-calendar', target: 'google-calendar/create_event', readOnly: false, canRememberForSession: false, args }),
    state: 'pending', initiator: 'event', irreversible: true, decidedBy: null, rememberRule: null, decidedAt: null, createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  }) as Approval)({ summary: 'Acme pilot kickoff', start: { dateTime: day(3, 10).toISOString() }, end: { dateTime: day(3, 10.5).toISOString() }, attendees: [{ email: 'priya@acme-freight.example' }, { email: 'tom@northwind.example' }] }),
];
export function demoCalendarAsks(): Approval[] {
  const now = asks;
  asks = [];
  return now;
}
/** Who shares when they are busy: days from Monday, and hours. */
const BUSY: Record<string, Array<[day: number, from: number, to: number]>> = {
  'tom@northwind.example': [[3, 11, 12.5], [4, 9, 17], [2, 15, 16], [7, 10, 11]],
  'sam@northwind.example': [[3, 13, 14], [2, 16, 17], [7, 9, 10]],
  'sam.okafor@home.example': [[2, 13, 15]],
  'marco@northwind.example': [[3, 9, 12], [7, 13, 17]],
};
const past = new Map<string, Kept[]>();
let n = 0;

function times(e: Kept, a: Date, b: Date): Array<{ slot: string; from: Date; to: Date }> {
  const long = e.to.getTime() - e.from.getTime();
  if (!e.repeat) return e.from < b && e.to > a ? [{ slot: '', from: e.from, to: e.to }] : [];
  const out: Array<{ slot: string; from: Date; to: Date }> = [];
  for (let i = 0; i < 800; i += 1) {
    const from = new Date(e.from.getFullYear(), e.from.getMonth(), e.from.getDate() + i, e.from.getHours(), e.from.getMinutes());
    if (from >= b) break;
    const on =
      e.repeat === 'daily' ||
      (e.repeat === 'weekdays' && from.getDay() % 6 !== 0) ||
      (e.repeat === 'weekly' && i % 7 === 0) ||
      (e.repeat === 'two' && i % 14 === 0) ||
      (e.repeat === 'monthly' && from.getDate() === e.from.getDate()) ||
      (e.repeat === 'yearly' && from.getDate() === e.from.getDate() && from.getMonth() === e.from.getMonth());
    if (on && from.getTime() + long > a.getTime() && !e.skip.includes(text(from))) out.push({ slot: text(from), from, to: new Date(from.getTime() + long) });
  }
  return out;
}

export function demoCalendar(method: string, p: Record<string, unknown>, changed: () => void): unknown {
  const list = (): CalendarList => ({ calendars, accounts: [] });
  const id = String(p['id'] ?? '');
  const step = (): { undo: string; id: string | null; told: number } => {
    n += 1;
    past.set(`undo_${n}`, events);
    setTimeout(changed, 0);
    return { undo: `undo_${n}`, id: null, told: 0 };
  };
  switch (method) {
    case 'calendar.list':
    case 'calendar.refresh':
      return list();
    case 'calendar.events': {
      const a = new Date(String(p['from']));
      const b = new Date(String(p['to']));
      const out: CalendarEvent[] = events
        .filter((e) => !calendars.find((c) => c.id === e.calendarId)?.hidden)
        .flatMap((e) =>
          times(e, a, b).map(({ slot, from, to }) => ({
            id: `${e.id}|${slot}`, calendarId: e.calendarId, title: e.title, allDay: e.allDay, start: e.allDay ? text(from) : from.toISOString(), end: e.allDay ? text(to) : to.toISOString(),
            repeats: e.repeat !== '', repeat: e.repeat, repeatText: '', place: e.place, notes: e.notes, remind: e.remind, guests: e.guests, yours: true, prep: e.prep ?? null, readOnly: false,
          })),
        );
      return { events: out.sort((x, y) => x.start.localeCompare(y.start)) };
    }
    case 'calendar.save': {
      const i = p['event'] as CalendarEventInput;
      const undo = step();
      const from = new Date(i.allDay ? `${i.start}T00:00` : i.start);
      const to = new Date(i.allDay ? `${i.end}T00:00` : i.end);
      const guests = (had: CalendarGuest[]): CalendarGuest[] =>
        (i.guests ?? had).map((g) => {
          const was = had.find((x) => x.address === g.address);
          return { name: g.name, address: g.address, answer: was && was.answer !== 'out' ? was.answer : i.send ? 'waiting' : 'out' };
        });
      const what = { calendarId: i.calendarId, title: i.title.trim() || 'New event', allDay: i.allDay, place: i.place, notes: i.notes, remind: i.remind };
      const [key, slot] = (i.id ?? '|').split('|') as [string, string];
      const had = events.find((e) => e.id === key);
      if (!had) events = [...events, { ...what, id: `new_${n}`, from, to, repeat: i.repeat ?? '', skip: [], guests: guests([]), prep: i.prep ? { ...i.prep, done: false } : null }];
      else if (slot && i.scope !== 'all') events = [...events.map((e) => (e === had ? { ...e, skip: [...e.skip, slot] } : e)), { ...had, ...what, id: `new_${n}`, from, to, repeat: '', skip: [], guests: guests(had.guests) }];
      else {
        const by = slot ? Math.round((new Date(text(from)).getTime() - new Date(slot).getTime()) / DAY) : 0;
        const first = slot ? new Date(had.from.getFullYear(), had.from.getMonth(), had.from.getDate() + by, from.getHours(), from.getMinutes()) : from;
        events = events.map((e) => (e === had ? { ...e, ...what, from: first, to: new Date(first.getTime() + to.getTime() - from.getTime()), repeat: i.repeat ?? e.repeat, guests: guests(had.guests), ...(i.prep === undefined ? {} : { prep: i.prep ? { ...i.prep, done: false } : null }) } : e));
      }
      const made = had && !(slot && i.scope !== 'all') ? `${had.id}|${slot ? text(from) : ''}` : `new_${n}|${i.repeat ? text(from) : ''}`;
      return { ...undo, id: made, told: i.send ? (events.find((e) => e.id === made.split('|')[0])?.guests.length ?? 0) : 0 };
    }
    case 'calendar.tell':
      return { told: events.find((e) => e.id === id.split('|')[0])?.guests.length ?? 0 };
    case 'calendar.busy': {
      const busy: CalendarBusy = {};
      for (const g of p['people'] as Array<{ address: string }>) {
        const theirs = BUSY[g.address];
        busy[g.address] = theirs ? theirs.map(([d, a, b]) => ({ start: day(d, a).toISOString(), end: day(d, b).toISOString() })) : null;
      }
      return { busy };
    }
    case 'calendar.delete': {
      const undo = { ...step(), told: p['tell'] ? 1 : 0 };
      const [key, slot] = id.split('|') as [string, string];
      events = slot && p['scope'] !== 'all' ? events.map((e) => (e.id === key ? { ...e, skip: [...e.skip, slot] } : e)) : events.filter((e) => e.id !== key);
      return undo;
    }
    case 'calendar.undo':
      events = past.get(String(p['token'])) ?? events;
      setTimeout(changed, 0);
      return { ok: true };
    case 'calendar.add':
      n += 1;
      calendars = [...calendars, { ...calendars[0]!, id: `cal_${n}`, name: String(p['name']), color: String(p['color'] ?? '#F0B65A') }];
      return list();
    case 'calendar.change':
      calendars = calendars.map((c) => (c.id === id ? { ...c, ...(p['name'] === undefined ? {} : { name: String(p['name']) }), ...(p['color'] === undefined ? {} : { color: String(p['color']) }), ...(p['hidden'] === undefined ? {} : { hidden: p['hidden'] === true }) } : c));
      return list();
    case 'calendar.remove':
      calendars = calendars.filter((c) => c.id !== id);
      return list();
    case 'calendar.addAccount':
    case 'calendar.removeAccount':
    case 'calendar.addLink':
      throw new Error('Sample mode has no internet. In the app this adds your calendar');
    default:
      throw new Error(`No sample answer for ${method}`);
  }
}
