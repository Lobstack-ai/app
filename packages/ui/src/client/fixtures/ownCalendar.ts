import type { CalendarEvent, CalendarEventInput, CalendarGuest, CalendarInfo, CalendarList, CalendarRepeat } from '@harness/core';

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
}
const kept = (id: string, calendarId: string, title: string, d: number, h: number, l: number, more: Partial<Kept> = {}): Kept => ({ id, calendarId, title, allDay: false, from: day(d, h), to: day(d, h + l), repeat: '', skip: [], place: '', notes: '', remind: 10, guests: [], ...more });
const guest = (name: string, address: string, answer: CalendarGuest['answer']): CalendarGuest => ({ name, address, answer });

let events: Kept[] = [
  kept('standup', 'cal_work', 'Team stand-up', -21, 9, 0.5, { repeat: 'weekdays', place: 'meet.example/northwind-daily' }),
  kept('hire', 'cal_work', 'Hiring sync', -21, 13, 1.5, { repeat: 'weekly' }),
  kept('board', 'cal_work', 'Board prep', 1, 15, 2),
  kept('lunch', 'cal_personal', 'Lunch with Sam', 2, 11, 1, { place: 'Cedar Table, West Loop', remind: 30 }),
  kept('acme', 'cal_work', 'Acme Freight call', 3, 14, 1, {
    place: 'meet.example/acme-freight',
    guests: [guest('Priya Nair', 'priya@acme-freight.example', 'yes'), guest('Tom Okafor', 'tom@northwind.example', 'waiting')],
    notes: '1. The new Leeds depot\n2. Pricing for both depots, slide 4\n3. A start date for the pilot',
  }),
  kept('dentist', 'cal_personal', 'Dentist', 8, 15.5, 0.5, { place: 'Lakeview Dental', remind: 60 }),
  kept('off', 'cal_work', 'Office closed', 4, 0, 0, { allDay: true, from: day(4), to: day(5), remind: null }),
];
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
  const step = (): { undo: string } => {
    n += 1;
    past.set(`undo_${n}`, events);
    setTimeout(changed, 0);
    return { undo: `undo_${n}` };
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
            repeats: e.repeat !== '', repeat: e.repeat, repeatText: '', place: e.place, notes: e.notes, remind: e.remind, guests: e.guests, readOnly: false,
          })),
        );
      return { events: out.sort((x, y) => x.start.localeCompare(y.start)) };
    }
    case 'calendar.save': {
      const i = p['event'] as CalendarEventInput;
      const undo = step();
      const from = new Date(i.allDay ? `${i.start}T00:00` : i.start);
      const to = new Date(i.allDay ? `${i.end}T00:00` : i.end);
      const what = { calendarId: i.calendarId, title: i.title.trim() || 'New event', allDay: i.allDay, place: i.place, notes: i.notes, remind: i.remind };
      const [key, slot] = (i.id ?? '|').split('|') as [string, string];
      const had = events.find((e) => e.id === key);
      if (!had) events = [...events, { ...what, id: `new_${n}`, from, to, repeat: i.repeat ?? '', skip: [], guests: [] }];
      else if (slot && i.scope !== 'all') events = [...events.map((e) => (e === had ? { ...e, skip: [...e.skip, slot] } : e)), { ...had, ...what, id: `new_${n}`, from, to, repeat: '', skip: [] }];
      else {
        const by = slot ? Math.round((new Date(text(from)).getTime() - new Date(slot).getTime()) / DAY) : 0;
        const first = slot ? new Date(had.from.getFullYear(), had.from.getMonth(), had.from.getDate() + by, from.getHours(), from.getMinutes()) : from;
        events = events.map((e) => (e === had ? { ...e, ...what, from: first, to: new Date(first.getTime() + to.getTime() - from.getTime()), repeat: i.repeat ?? e.repeat } : e));
      }
      return undo;
    }
    case 'calendar.delete': {
      const undo = step();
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
