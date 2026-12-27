import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Approval, Bot, CalendarBusy, CalendarEvent, CalendarEventInput, CalendarList, Routine } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { sameService } from '../../lib/connector.js';
import { CONTENT_ID } from '../../lib/keyboardNav.js';
import { nextRun } from '../../lib/cron.js';
import { browserFor, openPage } from '../../lib/openUrl.js';
import { BotSigil } from '../../components/Sigil.js';
import { endsAt, startsAt, useCalendarAt } from '../agenda.js';
import { Face } from '../faces.js';
import { G, p } from '../p.js';
import { ApprovalCard } from '../lob/Approval.js';
import { holdsOnly, readAsk, type Asked } from '../lob/asks.js';
import { Btn, Pick, Pop, Side, Sure, WindowKeys } from '../parts.js';
import { usePrints } from '../printOf.js';
import { esc } from '../../lib/preview/escape.js';
import { useMinute, useOnline } from '../shell/Bar.js';
import { useAsked } from '../windowAsk.js';
import { CalendarSheet, EventSheet, VIDEO, dayOptions, endOptions, startOptions, type AddKind, type Draft } from './CalendarSheets.js';
import { GuestOnNotes, NotesOnEvent } from './MeetingNotes.js';
import { Strip, Under } from './states.js';
import { REPEATS, addDays, asLine, blocksOf, clockOf, dayShort, dayStart, dayText, dayWords, during, firstDay, freeTimes, hourOf, inputOf, lanesOf, longFor, monthGrid, monthOf, proposalIn, readSaid, remindWords, sameDay, spanOf, wallText, weekOf, whoIn, zoneHere, type Block, type Proposal, type Span } from './calendarTime.js';

/**
 * Calendar: the person's own events, and what their agents are set to do.
 *
 * Events are the daemon's (server calendar/service.ts): made here, on a
 * CalDAV account, or read from a link. The agents' automations are a calendar
 * of their own that nobody has to keep.
 */

const AGENTS = '#8E8E93';
const CALENDAR_APPS = ['google-calendar', 'calendar'];
const SHOW = 'lobstack.calendar.automations';
const PIN = 'M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21zM12 12.8a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z';
const AGAIN = 'M4 12a8 8 0 0 1 13.5-5.8L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.500 5.8L4 15.5M4 20v-4.5h4.5';
const BELL = 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4';

type Look = 'Day' | 'Week' | 'Month';
/** What a proposal's own line says, by every name a calendar app gives it. */
const SAID = /^(summary|title|name|subject|(start|end)[ _]?(date)?[ _]?time|start|end|from|to|attendees|guests|invitees|time[ _]?zone|calendar[ _]?id)$/i;
const LOOKS: readonly Look[] = ['Day', 'Week', 'Month'];

export interface Planned {
  id: string;
  at: Date;
  routine: Routine;
}

/** When each automation runs between two moments. One that runs every few minutes counts once an hour. */
export function plannedIn(routines: readonly Routine[], from: Date, to: Date, max = 200): Planned[] {
  const out: Planned[] = [];
  for (const routine of routines) {
    if (!routine.enabled || !routine.scheduleCron) continue;
    let at = nextRun(routine.scheduleCron, new Date(from.getTime() - 60_000));
    let hour = '';
    for (let i = 0; at && at < to && i < 2000 && out.length < max; i += 1) {
      const key = `${at.toDateString()} ${at.getHours()}`;
      if (key !== hour) out.push({ id: `${routine.id}:${at.toISOString()}`, at, routine });
      hour = key;
      at = nextRun(routine.scheduleCron, at);
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Automations that run within half an hour of each other are one thing on the page, so they never crowd out the person's own day. */
export function together(plans: readonly Planned[], minutes = 30): Planned[][] {
  const out: Planned[][] = [];
  for (const q of plans) {
    const last = out.at(-1);
    if (last && sameDay(last[0]!.at, q.at) && q.at.getTime() - last[0]!.at.getTime() < minutes * 60_000) last.push(q);
    else out.push([q]);
  }
  return out;
}

/** One thing on the page, whoever it belongs to. */
interface Item {
  id: string;
  title: string;
  from: Date;
  to: Date;
  allDay: boolean;
  color: string;
  sub: string;
  event: CalendarEvent | null;
  /** Agents' automations: one, or a few that run around the same time. */
  plans: Planned[];
  /** An event an agent wants to make. It is not on any calendar until the person says yes. */
  asks: { approval: Approval; what: Proposal } | null;
}

interface Quick {
  day: Date;
  h: number;
  l: number;
  raw: string;
  title: string;
  said: boolean;
  /** The person chose the time themselves: typing no longer moves it. */
  fixed: boolean;
}
type Drag =
  | { kind: 'move' | 'len'; item: Item; block: Block; x: number; y: number; off: number; on: boolean; day: Date; h: number; l: number }
  | { kind: 'month'; item: Item; x: number; y: number; on: boolean; day: Date | null; dx: number; dy: number }
  | { kind: 'new'; x: number; y: number; on: boolean; day: Date; h0: number; h: number; l: number };

const words = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
const argsOf = (a: Approval): unknown => {
  try {
    return (JSON.parse(a.detailJson ?? '{}') as { args?: unknown }).args ?? JSON.parse(a.detail || '{}');
  } catch {
    return null;
  }
};
const isLink = (place: string): string | null => (/^https?:\/\/\S+$/i.test(place) ? place : /^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S+$/i.test(place) ? `https://${place}` : null);

/** The calendar measures its own window: seven days when they fit, three when they don't, one on a sliver. */
export function fitOf(w: number, h: number, look: Look): { side: boolean; main: number; n: number; row: number } {
  const side = w >= 860;
  const main = w - (side ? 248 : 0);
  return { side, main, n: look === 'Day' ? 1 : main >= 600 ? 7 : main >= 330 ? 3 : 1, row: Math.max(46, Math.min(92, Math.floor((h - 148) / 11.5))) };
}

/** A popover beside its event when there is room, under it when there isn't. */
function placeOf(i: number, n: number, top: number, bottom: number, col: number, width: number, tall: number, max: number): CSSProperties {
  const right = (n - i - 1) * col;
  const left = i * col;
  if (right >= width + 12 || left >= width + 12) {
    return { width, top: Math.max(4, Math.min(top - 12, max - tall)), ...(right >= width + 12 ? { left: `calc(${i + 1}*100%/${n} + 4px)` } : { right: `calc(${n - i}*100%/${n} + 4px)` }) };
  }
  return {
    width: `min(${width}px,calc(100% - 8px))`,
    left: `clamp(4px,calc(${i}*100%/${n}),calc(100% - min(${width}px,100% - 8px) - 4px))`,
    top: bottom + tall < max ? bottom + 6 : Math.max(4, top - tall - 6),
  };
}

/** What a guest said: about notes when they were asked, else whether they are coming. */
function GuestSays({ id, guest }: { id: string; guest: CalendarEvent['guests'][number] }): JSX.Element {
  const notes = GuestOnNotes({ id, address: guest.address });
  return notes ?? <small className={p(guest.answer === 'no' ? 'amb' : 'muted')}>{{ yes: 'Going', no: 'Can’t go', maybe: 'Maybe', waiting: 'Hasn’t answered', out: 'Not invited yet' }[guest.answer]}</small>;
}

export function CalendarApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const ask = actions.transport;
  const now = useMinute();
  const first = useMemo(firstDay, []);
  const [look, setLook] = useState<Look>('Week');
  const [at, setAt] = useState(() => dayStart(new Date()));
  const [mini, setMini] = useState<Date | null>(null);
  const [list, setList] = useState<CalendarList | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [plans, setPlans] = useState(() => {
    try {
      return globalThis.localStorage?.getItem(SHOW) !== 'off';
    } catch {
      return true;
    }
  });
  const [pop, setPop] = useState<string | null>(null);
  /* `del`: how to take it off. `tell`: its time changed, and its guests don't know. */
  const [sure, setSure] = useState<'del' | 'tell' | null>(null);
  const [alt, setAlt] = useState(false);
  const [shared, setShared] = useState<CalendarBusy>({});
  const [read, setRead] = useState(false);
  const [trying, setTrying] = useState(false);
  const online = useOnline();
  const [quick, setQuick] = useState<Quick | null>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [adding, setAdding] = useState<AddKind | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; of: string | null } | null>(null);
  const [over, setOver] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hint, setHint] = useState<{ i: number; h: number } | null>(null);
  const [size, setSize] = useState({ w: 1180, h: 720 });
  const main = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  const fit = fitOf(size.w, size.h, look);
  const days = look === 'Month' ? [] : fit.n === 7 ? weekOf(at, first) : Array.from({ length: fit.n }, (_, i) => addDays(at, i));
  const cells = look === 'Month' ? monthGrid(at, first) : [];
  const span = look === 'Month' ? cells : days;
  const from = span[0]!;
  const to = addDays(span.at(-1)!, 1);

  useLayoutEffect(() => {
    const box = main.current?.closest('section') ?? main.current;
    if (!box) return;
    const measure = (): void => {
      if (box.clientWidth) setSize({ w: box.clientWidth, h: box.clientHeight });
    };
    measure();
    const o = new ResizeObserver(measure);
    o.observe(box);
    return () => o.disconnect();
  }, []);

  /* ---------------- reading ---------------- */

  const turn = useRef(0);
  const load = useCallback((): void => {
    const mine = ++turn.current;
    ask.request('calendar.list', {}).then(
      (l) => {
        setList(l);
        setProblem(null);
      },
      (err: unknown) => setProblem(words(err)),
    );
    // A day either side: an event that began the night before is on this page too.
    ask.request('calendar.events', { from: addDays(from, -1).toISOString(), to: addDays(to, 1).toISOString() }).then(
      (r) => {
        if (mine !== turn.current) return;
        setEvents(r.events);
        setRead(true);
      },
      () => undefined,
    );
  }, [ask, from.getTime(), to.getTime()]);
  useEffect(load, [load]);
  useEffect(() => ask.on('calendar.changed', load), [ask, load]);

  const calendars = list?.calendars ?? [];
  const colorOf = (id: string): string => calendars.find((c) => c.id === id)?.color ?? AGENTS;
  const bot = (r: Routine): Bot | undefined => botById(state, r.botId);
  const proposed = state.pendingApprovals.filter((a) => CALENDAR_APPS.some((k) => a.target.startsWith(`${k}.`) || a.target.startsWith(`${k}:`) || a.target.startsWith(`${k}/`)));
  const items = useMemo((): Item[] => {
    const mine = events.map((e): Item => ({ id: e.id, title: e.title || 'No title', from: startsAt(e), to: endsAt(e), allDay: e.allDay, color: colorOf(e.calendarId), sub: e.prep?.done ? `${e.prep.name} prepared the agenda` : '', event: e, plans: [], asks: null }));
    const wanted = proposed.flatMap((approval): Item[] => {
      const what = proposalIn(argsOf(approval));
      return what ? [{ id: approval.id, title: what.title, from: what.from, to: what.to, allDay: false, color: calendars.find((c) => !c.readOnly)?.color ?? AGENTS, sub: '', event: null, plans: [], asks: { approval, what } }] : [];
    });
    const theirs = !plans
      ? []
      : together(plannedIn(state.routines, from, to, 1_000), look === 'Month' ? 1_440 : 30).map((q): Item => ({
          id: q[0]!.id,
          title: q.length === 1 ? q[0]!.routine.name : `${q.length} automations`,
          from: q[0]!.at,
          to: new Date(q[0]!.at.getTime() + 30 * 60_000),
          allDay: false,
          color: AGENTS,
          sub: q.length === 1 ? (bot(q[0]!.routine)?.name ?? 'An agent') : '',
          event: null,
          plans: q,
          asks: null,
        }));
    // The person's own come first wherever there isn't room for everything.
    return [...[...mine, ...wanted].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.from.getTime() - b.from.getTime()), ...theirs];
  }, [events, list, plans, look, state.routines, state.bots, proposed.map((a) => a.id).join(), from.getTime(), to.getTime()]);
  const timed = useMemo(() => items.filter((i) => !i.allDay).flatMap((i) => blocksOf(i.id, i.from, i.to, days).map((b) => ({ item: i, b }))), [items, days.map(dayText).join()]);
  /* An automation never takes half of the person's own event: where they meet, it is a small tile at the edge. */
  const { lane, edge, beside } = useMemo(() => {
    const own = timed.filter((x) => x.item.event || x.item.asks);
    const meets = (a: Block, c: Block): boolean => a.day === c.day && a.h < c.h + Math.max(c.l, 0.4) && c.h < a.h + Math.max(a.l, 0.4);
    const small = timed.filter((x) => x.item.plans.length > 0 && own.some((o) => meets(x.b, o.b)));
    const rest = timed.filter((x) => !small.includes(x));
    return { lane: lanesOf(rest.map((x) => x.b)), edge: new Set(small.map((x) => x.b.key)), beside: new Set(own.filter((o) => small.some((x) => meets(x.b, o.b))).map((o) => o.b.key)) };
  }, [timed]);
  const whole = items.filter((i) => i.allDay && i.to > from && i.from < to);
  const opened = items.find((i) => i.id === pop) ?? null;

  const clash = (day: Date, h: number, l: number, not: string | null): string | null => {
    const s = new Date(wallText(day, h));
    const e = new Date(wallText(day, h + l));
    return items.find((i) => i.event && i.id !== not && !i.allDay && i.from < e && s < i.to)?.title ?? null;
  };

  const guestsAsked = (opened?.asks?.what.guests ?? []).join();
  useEffect(() => {
    if (!opened?.asks || !guestsAsked) return;
    const d = dayStart(opened.asks.what.from);
    ask.request('calendar.busy', { people: guestsAsked.split(',').map((g) => ({ name: g, address: g })), from: d.toISOString(), to: addDays(d, 15).toISOString() }).then((r) => setShared((had) => ({ ...had, ...r.busy })), () => undefined);
  }, [ask, guestsAsked, opened?.id]);

  /* ---------------- where the page is ---------------- */

  /* The height of an hour when the page was last put somewhere; 0 until it has been. */
  const placed = useRef(0);
  useLayoutEffect(() => {
    const b = scroller.current;
    if (!b || size.h <= 0) return;
    // The working day first, not midnight; and the same hour stays at the top when the window changes height.
    b.scrollTop = placed.current ? (b.scrollTop / placed.current) * fit.row : fit.row * 7.6;
    placed.current = fit.row;
  }, [look === 'Month', fit.row, size.h > 0]);
  useEffect(() => {
    if (look === 'Month') placed.current = 0;
  }, [look]);
  const show = (h: number): void => {
    requestAnimationFrame(() => {
      const b = scroller.current;
      if (!b) return;
      const seen = b.clientHeight - ((b.firstElementChild as HTMLElement | null)?.offsetHeight ?? 90);
      if (h * fit.row < b.scrollTop || (h + 1.5) * fit.row > b.scrollTop + seen) b.scrollTop = Math.max(0, (h - 1.5) * fit.row);
    });
  };
  const go = (d: Date): void => {
    setAt(dayStart(d));
    setMini(null);
  };
  /** A new event that was typed but not added can be brought back. */
  const drop = (q: Quick | null): void => {
    if (q?.raw.trim())
      actions.store.toast('info', `“${q.raw.trim()}” wasn’t added`, {
        label: 'Keep Editing',
        run: () => {
          setPop(null);
          setQuick(q);
        },
      });
    setQuick(null);
  };
  const shut = (): void => {
    setPop(null);
    drop(quick);
    setSure(null);
    setAlt(false);
  };
  const step = (by: 1 | -1): void => {
    shut();
    go(look === 'Month' ? new Date(at.getFullYear(), at.getMonth() + by, Math.min(at.getDate(), 28)) : addDays(at, by * fit.n));
  };
  const calendarOf = (id: string): string => calendars.find((c) => c.id === id)?.name ?? 'a calendar';
  const today = (): void => {
    shut();
    go(new Date());
    show(Math.max(0, hourOf(new Date()) - 1));
  };

  /* Asked for from Notifications, Home or a reminder: its day, with it open. */
  const asked = useCalendarAt();
  useEffect(() => {
    if (!asked.event) return;
    setLook((l) => (l === 'Month' ? 'Week' : l));
    setQuick(null);
    setPop(asked.event.id);
    go(asked.event.at);
    show(hourOf(asked.event.at));
  }, [asked]);

  /* A popover always sits fully inside what can be seen. */
  useLayoutEffect(() => {
    const box = main.current;
    const el = box?.querySelector<HTMLElement>('[data-pop]');
    if (!box || !el) return;
    const f = box.getBoundingClientRect();
    if (look === 'Month' || el.dataset.pop === 'free') {
      const day = quick?.day ?? opened?.from;
      const cell = day && box.querySelector<HTMLElement>(`[data-cell="${dayText(day)}"]`);
      if (!cell) return;
      const c = cell.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = c.right - f.left;
      Object.assign(el.style, { margin: '0', left: `${Math.max(8, left + w + 12 < f.width ? left + 6 : c.left - f.left - w - 6)}px`, top: `${Math.max(8, Math.min(c.top - f.top, f.height - h - 12))}px` });
      return;
    }
    const b = scroller.current;
    if (!b) return;
    const r = el.getBoundingClientRect();
    const low = b.firstElementChild!.getBoundingClientRect().bottom + 6;
    const high = b.getBoundingClientRect().bottom - 10;
    let dy = r.bottom > high ? high - r.bottom : 0;
    if (r.top + dy < low) dy = low - r.top;
    if (dy) el.style.top = `${el.offsetTop + dy}px`;
  });

  /* ---------------- changing ---------------- */

  const undo = (token: string) => ({
    label: 'Undo',
    run: () => void ask.request('calendar.undo', { token }).catch((err: unknown) => actions.store.toast('warn', words(err))),
  });
  /** Its id now, true when it has none to give, or false when it was not saved. */
  const save = async (input: CalendarEventInput, said: string, fresh = false): Promise<string | boolean> => {
    try {
      const { undo: token, told, id } = await ask.request('calendar.save', { event: input });
      const guests = input.guests ?? [];
      if (told) actions.store.toast('info', fresh ? `Invite sent to ${whoIn(guests)}` : `New time sent to ${whoIn(guests)}`);
      else actions.store.toast('info', said, undo(token));
      load();
      return id ?? true;
    } catch (err) {
      actions.store.toast('warn', words(err));
      load();
      return false;
    }
  };
  const remove = async (e: CalendarEvent, scope: 'this' | 'all', tell = false): Promise<void> => {
    shut();
    setEdit(null);
    try {
      const { undo: token, told } = await ask.request('calendar.delete', { id: e.id, scope, ...(tell ? { tell } : {}) });
      if (told) actions.store.toast('info', `Canceled. ${whoIn(e.guests)} ${e.guests.length > 1 ? 'were' : 'was'} told`);
      else actions.store.toast('info', scope === 'this' && e.repeats ? `Deleted “${e.title}” on ${dayShort(startsAt(e), now)}` : `Deleted “${e.title}”`, undo(token));
    } catch (err) {
      actions.store.toast('warn', words(err));
    }
    load();
  };
  const askDelete = (e: CalendarEvent): void => {
    if (e.repeats || (e.yours && e.guests.some((g) => g.answer !== 'out'))) {
      setEdit(null);
      setPop(e.id);
      setSure('del');
    } else void remove(e, 'all');
  };
  const move = (item: Item, day: Date, h: number, l: number): void => {
    const e = item.event;
    if (!e || (sameDay(day, item.from) && h === hourOf(item.from) && Math.abs(l - (item.to.getTime() - item.from.getTime()) / 3_600_000) < 1e-6)) return;
    const input = { ...inputOf(e, { day, h, l }), scope: 'this' as const };
    // Where it was dropped, at once: the daemon's answer only confirms it.
    setEvents((had) => had.map((x) => (x.id === e.id ? { ...x, start: new Date(wallText(day, h)).toISOString(), end: new Date(wallText(day, h + l)).toISOString() } : x)));
    setPop(null);
    const len = sameDay(day, item.from) && h === hourOf(item.from);
    void save(input, len ? `“${e.title}” is now ${longFor(l)}` : `Moved ${e.repeats ? 'just this one' : `“${e.title}”`} to ${day.toLocaleDateString(undefined, { weekday: 'short' })} ${clockOf(h)}`).then((id) => {
      // Its guests don't know. Ask before telling them.
      if (!id || !e.yours || !e.guests.some((g) => g.answer !== 'out')) return;
      setPop(id === true ? e.id : id);
      setSure('tell');
      if (look !== 'Month') show(h);
    });
  };
  const moveDay = (item: Item, day: Date): void => {
    const e = item.event;
    if (!e || sameDay(day, item.from)) return;
    if (!e.allDay) return move(item, day, hourOf(item.from), (item.to.getTime() - item.from.getTime()) / 3_600_000);
    const n = Math.round((item.to.getTime() - item.from.getTime()) / 86_400_000);
    void save({ ...inputOf(e), scope: 'this', start: dayText(day), end: dayText(addDays(day, n)) }, `Moved “${e.title}” to ${day.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`);
  };

  const writable = calendars.find((c) => !c.readOnly && !c.hidden) ?? calendars.find((c) => !c.readOnly);
  const startNew = (o: { day?: Date; h?: number; l?: number } = {}): void => {
    const day = o.day ?? (look === 'Month' || days.some((d) => sameDay(d, now)) ? dayStart(now) : days[0]!);
    let h = o.h ?? (sameDay(day, now) ? Math.min(22, Math.ceil(hourOf(now) * 2) / 2) : 9);
    if (o.h === undefined && !sameDay(day, now)) while (clash(day, h, 1, null) && h < 17) h += 0.5;
    setPop(null);
    setEdit(null);
    setHint(null);
    setQuick({ day, h, l: o.l ?? 1, raw: '', title: '', said: false, fixed: o.h !== undefined && o.l !== undefined });
    show(h);
  };
  const type = (raw: string): void => {
    if (!quick) return;
    const r = readSaid(raw, now);
    const q: Quick = { ...quick, raw, title: r.title, said: r.day !== undefined || r.h !== undefined || r.l !== undefined };
    if (!quick.fixed) {
      if (r.day) q.day = r.day;
      if (r.h !== undefined) q.h = Math.min(23.75, r.h);
      if (r.l) q.l = Math.min(r.l, 24 - q.h);
      if (q.h + q.l > 24) q.l = 24 - q.h;
    }
    setQuick(q);
    if (look !== 'Month' && !days.some((d) => sameDay(d, q.day))) go(q.day);
    if (q.h !== quick.h) show(q.h);
  };
  const addQuick = async (): Promise<void> => {
    if (!quick || !writable) return;
    const title = (quick.said ? quick.title : quick.raw).trim() || 'New event';
    const q = quick;
    setQuick(null);
    await save({ calendarId: writable.id, title, allDay: false, start: wallText(q.day, q.h), end: wallText(q.day, q.h + q.l), zone: zoneHere(), repeat: '', place: '', notes: '', remind: 10 }, `Added “${title}”`);
    if (look !== 'Month') show(q.h);
  };
  const openEditor = (e: CalendarEvent | null, q?: Quick): void => {
    const s = e ? startsAt(e) : (q?.day ?? dayStart(now));
    const f = e ? endsAt(e) : s;
    setEdit({
      event: e,
      title: e?.title ?? (q?.said ? q.title : (q?.raw ?? '')),
      day: dayStart(s),
      h: e && !e.allDay ? hourOf(s) : (q?.h ?? 9),
      l: e && !e.allDay ? Math.max(0.25, (f.getTime() - s.getTime()) / 3_600_000) : (q?.l ?? 1),
      allDay: e?.allDay ?? false,
      until: e?.allDay ? addDays(f, -1) : dayStart(s),
      calendarId: e?.calendarId ?? writable?.id ?? '',
      place: e?.place ?? '',
      notes: e?.notes ?? '',
      remind: e ? e.remind : 10,
      guests: e?.guests ?? [],
      prep: e?.prep ? { botId: e.prep.botId, name: e.prep.name } : null,
    });
    setPop(null);
    setQuick(null);
    setSure(null);
  };
  const calendarCall = (run: Promise<CalendarList>): void => {
    run.then(
      (l) => {
        setList(l);
        load();
      },
      (err: unknown) => actions.store.toast('warn', words(err)),
    );
  };

  /* ---------------- pointer: click a time, drag across times, move an event, pull its end ---------------- */

  const spot = (e: { clientX: number; clientY: number }): { i: number; y: number } | null => {
    const r = grid.current?.getBoundingClientRect();
    if (!r) return null;
    return { i: Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - r.left) / r.width) * days.length))), y: Math.max(0, Math.min(24, (e.clientY - r.top) / (r.height / (24 * fit.row + 12)) / fit.row)) };
  };
  const half = (y: number): number => Math.max(0, Math.min(23.5, Math.floor(y * 2 + 1e-6) / 2));
  const quarter = (y: number): number => Math.round(y * 4) / 4;
  const eaten = useRef(0);
  const dragging = useRef<Drag | null>(null);
  const setD = (d: Drag | null): void => {
    dragging.current = d;
    setDrag(d);
  };
  const grab = (d: Drag): void => {
    setD(d);
    const onMove = (e: PointerEvent): void => {
      const g = dragging.current;
      if (!g) return;
      if (!g.on && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) return;
      e.preventDefault();
      setHint(null);
      if (g.kind === 'month') {
        const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-cell]');
        setD({ ...g, on: true, day: cell ? new Date(`${cell.dataset.cell}T00:00`) : null, dx: e.clientX - g.x, dy: e.clientY - g.y });
        return;
      }
      const s = spot(e);
      if (!s) return;
      const b = scroller.current!;
      const r = b.getBoundingClientRect();
      if (e.clientY > r.bottom - 24) b.scrollTop += 14;
      else if (e.clientY < b.firstElementChild!.getBoundingClientRect().bottom + 16) b.scrollTop -= 14;
      if (g.kind === 'new') {
        const to = quarter(s.y);
        const lo = Math.min(g.h0, to);
        setD({ ...g, on: true, h: lo, l: Math.max(0.25, Math.max(g.h0 + 0.25, to) - lo) });
      } else if (g.kind === 'len') setD({ ...g, on: true, l: Math.max(0.25, Math.min(24 - g.h, quarter(s.y - g.h))) });
      else setD({ ...g, on: true, day: days[s.i]!, h: Math.max(0, Math.min(24 - Math.min(24, g.l), quarter(s.y - g.off))) });
    };
    const end = (drop: boolean) => (): void => {
      globalThis.removeEventListener('pointermove', onMove);
      globalThis.removeEventListener('pointerup', up);
      globalThis.removeEventListener('pointercancel', lost);
      const g = dragging.current;
      setD(null);
      if (!g?.on) return;
      eaten.current = Date.now();
      if (!drop) return;
      if (g.kind === 'new') startNew({ day: g.day, h: g.h, l: g.l });
      else if (g.kind === 'month') {
        if (g.day) moveDay(g.item, g.day);
      } else move(g.item, g.day, g.h, g.l);
    };
    const up = end(true);
    const lost = end(false);
    globalThis.addEventListener('pointermove', onMove, { passive: false });
    globalThis.addEventListener('pointerup', up);
    globalThis.addEventListener('pointercancel', lost);
  };
  const wasDrag = (): boolean => Date.now() - eaten.current < 250;
  const empty = (e: { target: EventTarget }): boolean => !(e.target as Element).closest('[data-item], [data-pop]');

  const pick = (item: Item): void => {
    if (wasDrag()) return;
    drop(quick);
    setSure(null);
    setAlt(false);
    setPop(pop === item.id ? null : item.id);
  };

  const onKeys = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape' && (pop || quick || over || drag)) {
      e.stopPropagation();
      shut();
      setOver(false);
      return;
    }
    if ((e.target as Element).closest('input, textarea, [role="dialog"]') || e.ctrlKey || e.metaKey || edit) return;
    const focused = items.find((i) => i.id === (e.target as HTMLElement).dataset?.item);
    if (e.altKey && focused?.event && !focused.event.readOnly && !focused.allDay && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const h = hourOf(focused.from);
      const l = (focused.to.getTime() - focused.from.getTime()) / 3_600_000;
      const [dd, dh] = ({ ArrowUp: [0, -0.25], ArrowDown: [0, 0.25], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, [number, number]>)[e.key]!;
      move(focused, addDays(dayStart(focused.from), dd), Math.max(0, Math.min(24 - l, h + dh)), l);
      return;
    }
    if (e.altKey) return;
    const to = ({ d: 'Day', w: 'Week', m: 'Month' } as Record<string, Look>)[e.key];
    if (to) {
      shut();
      setLook(to);
    } else if (e.key === 't') today();
    else if (e.key === 'n') {
      e.preventDefault();
      startNew();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && opened?.event && !opened.event.readOnly) askDelete(opened.event);
  };

  /* ---------------- words ---------------- */

  const say = (d: Date, o: Intl.DateTimeFormatOptions): string => d.toLocaleDateString(undefined, o);
  const a = days[0];
  const b = days.at(-1);
  const long = days.length < 7 ? 'short' : 'long';
  const small = fit.main < 620;
  const title = !a || !b
    ? say(at, { month: 'long' })
    : days.length === 1
      ? say(a, { weekday: small ? 'short' : 'long', month: small ? 'short' : 'long', day: 'numeric' })
      : a.getMonth() === b.getMonth()
        ? `${say(a, { month: long, day: 'numeric' })} to ${b.getDate()}`
        : `${say(a, { month: 'short', day: 'numeric' })} to ${say(b, { month: 'short', day: 'numeric' })}`;
  const year = (b ?? at).getFullYear();
  const month = mini ?? (look !== 'Month' && days.length === 7 ? days[3]! : at);
  const names = weekOf(new Date(), first).map((d) => say(d, { weekday: 'short' }));

  /* ---------------- pieces ---------------- */

  const left = (
    <>
      <div className={p('cx-mt')}>
        <span>{say(month, { month: 'long', year: 'numeric' })}</span>
        <button type="button" className={p('cx-ib sm')} aria-label="Month before" onClick={() => setMini(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
          <G i="chev_l" s={14} />
        </button>
        <button type="button" className={p('cx-ib sm')} aria-label="Month after" onClick={() => setMini(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
          <G i="chev_r" s={14} />
        </button>
      </div>
      <div className={p('cx-mini')}>
        {names.map((d, i) => (
          <span key={i} className={p('cx-mh')}>
            {[...d][0]}
          </span>
        ))}
        {monthOf(month, first).map((d, i) => {
          if (!d) return <span key={i} />;
          const on = days.some((x) => sameDay(x, d));
          const isToday = sameDay(d, now);
          const starts = on && (i % 7 === 0 || sameDay(d, days[0]!) || d.getDate() === 1);
          const ends = on && (i % 7 === 6 || sameDay(d, days.at(-1)!));
          return (
            <button
              key={i}
              type="button"
              className={p('cx-md', isToday && 'today', on && 'on', starts && 's', ends && 'e')}
              aria-label={say(d, { weekday: 'long', month: 'long', day: 'numeric' })}
              onClick={() => {
                shut();
                setOver(false);
                if (look === 'Month') setLook('Week');
                go(d);
              }}
            >
              <span>{d.getDate()}</span>
            </button>
          );
        })}
      </div>
      <div className={p('cx-cap')}>Calendars</div>
      {calendars.map((c) => (
        <div key={c.id} className="os-cal-li">
          <button type="button" className={p('cx-li')} role="checkbox" aria-checked={!c.hidden} title={c.problem ?? c.name} onClick={() => calendarCall(ask.request('calendar.change', { id: c.id, hidden: !c.hidden }))}>
            <i className={p('cx-ck', !c.hidden && 'on')} style={{ '--c': c.color } as CSSProperties}>
              {c.hidden ? null : <G i="check" s={10} w={3} c="#111215" />}
            </i>
            <span className={p('two')}>
              <span className={p('clip')}>{c.name}</span>
              {c.problem ? <small>{c.problem}</small> : null}
            </span>
          </button>
          <button
            type="button"
            className={p('cx-ib sm')}
            aria-label={`More for ${c.name}`}
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.left, y: r.bottom + 4, of: c.id });
            }}
          >
            <G i="more" s={14} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className={p('cx-li')}
        role="checkbox"
        aria-checked={plans}
        onClick={() => {
          setPlans(!plans);
          try {
            globalThis.localStorage?.setItem(SHOW, plans ? 'off' : 'on');
          } catch {
            // They show again next time.
          }
        }}
      >
        <i className={p('cx-ck', plans && 'on')} style={{ '--c': AGENTS } as CSSProperties}>
          {plans ? <G i="check" s={10} w={3} c="#111215" /> : null}
        </i>
        <span>Agents’ Automations</span>
      </button>
      <button
        type="button"
        className={p('cx-li')}
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.left + 8, y: r.bottom + 4, of: null });
        }}
      >
        <G i="plus" s={16} />
        <span className={p('muted')}>Add a Calendar</span>
      </button>
      {problem ? <p className={p('cx-no')}>{problem}</p> : null}
      <div className={p('cx-cap')}>Proposed by Agents</div>
      {proposed.length === 0 ? <p className={p('cx-no')}>Nothing waiting</p> : null}
      {proposed.map((q) => {
        const what = proposalIn(argsOf(q));
        return (
        <button
          key={q.id}
          type="button"
          className={p('cx-li two-l')}
          onClick={() => {
            if (!what) return actions.setView({ kind: 'approvals', focus: q.id });
            if (look === 'Month') setLook('Week');
            setQuick(null);
            setSure(null);
            setAlt(false);
            setOver(false);
            go(what.from);
            setPop(q.id);
            show(hourOf(what.from));
          }}
        >
          <BotSigil id={q.botId} name={botById(state, q.botId)?.name} size={28} />
          <span className={p('two')}>
            <span>{what?.title ?? q.intention}</span>
            <small>{what ? `${say(what.from, { weekday: 'short' })} ${clockOf(hourOf(what.from))} · waiting for you` : 'Waiting for you'}</small>
          </span>
        </button>
        );
      })}
    </>
  );

  const line = (d: string, what: React.ReactNode): JSX.Element => (
    <div className={p('cx-ln')}>
      <G d={d} s={16} />
      <span className={p('grow')}>{what}</span>
    </div>
  );
  const shut_ = (
    <button type="button" className={p('cx-ib')} aria-label="Close" onClick={shut}>
      <G i="x" s={14} />
    </button>
  );
  /** Somebody on an event here has a name; anyone else is their address. */
  const named = (address: string): string => events.flatMap((e) => e.guests).find((g) => g.address.toLowerCase() === address.toLowerCase() && g.name)?.name ?? address;
  /** The same request in a calendar's words. What isn't a time, a title or a guest stays a row, so nothing in it goes unsaid. */
  const asCard = (approval: Approval, what: Proposal): Partial<Asked> => {
    const asked = readAsk(approval, botById(state, approval.botId)?.name ?? 'An agent');
    const who = what.guests.map(named);
    const l = (what.to.getTime() - what.from.getTime()) / 3_600_000;
    return {
      icon: 'mail',
      head: who.length ? `Calendar invite${who.length > 1 ? 's' : ''} · sends as you` : 'New event',
      title: `${what.title} · ${say(what.from, { weekday: 'short', month: 'short', day: 'numeric' })} · ${spanOf(hourOf(what.from), l)}`,
      why: who.length ? [`To ${who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0]}`] : [],
      rows: asked.rows.filter(([k]) => !SAID.test(k)),
      raw: holdsOnly(approval, SAID) ? null : asked.raw,
    };
  };
  /** An agent's proposal: its question, who is free then as far as anyone's calendar says, and other times. */
  const asksFor = (i: Item, { approval, what }: NonNullable<Item['asks']>, style: CSSProperties, free: boolean): JSX.Element => {
    const l = (what.to.getTime() - what.from.getTime()) / 3_600_000;
    const known = what.guests.filter((g) => shared[g]);
    const spans: Span[] = [...items.filter((x) => x.event && !x.allDay), ...known.flatMap((g) => shared[g]!.map((x) => ({ from: new Date(x.start), to: new Date(x.end) })))].map(({ from: a, to: z }) => ({ from: a, to: z }));
    const others = alt ? freeTimes(what.from, l, spans, items.filter((x) => x.event && x.allDay), now).filter((f) => !(sameDay(f.day, what.from) && f.h === hourOf(what.from))) : [];
    return (
      <div className={p('cal-pop cx-pop wide')} role="dialog" aria-label={i.title} style={style} data-pop={free ? 'free' : 'in'} onPointerDown={(ev) => ev.stopPropagation()}>
        <ApprovalCard approval={approval} onDone={shut} as={asCard(approval, what)} />
        {what.guests.length ? (
          <div className={p('cal-att')}>
            {what.guests.map((g) => {
              const theirs = shared[g];
              const busy = theirs && during(theirs.map((x) => ({ from: new Date(x.start), to: new Date(x.end) })), what.from, what.to);
              return (
                <span key={g} className={p('row')}>
                  <span className={p('grow')}>{named(g)}</span>
                  <small className={p(busy ? 'amb' : 'muted')}>{!theirs ? 'doesn’t share a calendar' : busy ? 'busy then' : 'free then'}</small>
                </span>
              );
            })}
          </div>
        ) : null}
        {alt ? (
          <div className={p('row g8 cx-alt')}>
            {others.map((f) => (
              <Btn
                key={`${dayText(f.day)}${f.h}`}
                title="Tells the agent to propose this time instead"
                onClick={() => {
                  shut();
                  const when = `${dayWords(f.day, now)}, ${spanOf(f.h, l)}`;
                  actions.transport.request('approval.decide', { approvalId: approval.id, decision: 'deny', feedback: `Not then. Propose ${when} instead, and ask me again` }).then(
                    () => {
                      void actions.refreshApprovals();
                      actions.store.toast('info', `${botById(state, approval.botId)?.name ?? 'The agent'} asks again with ${when}`);
                    },
                    (err: unknown) => actions.store.toast('warn', words(err)),
                  );
                }}
              >
                {sameDay(f.day, now) ? 'Today' : `${say(f.day, { weekday: 'short' })} ${f.day.getDate()}`}, {clockOf(f.h)}
              </Btn>
            ))}
            {others.length ? null : <small className={p('muted')}>Nothing free in the next two weeks</small>}
          </div>
        ) : (
          <button type="button" className={p('link')} onClick={() => setAlt(true)}>
            {known.length === what.guests.length && known.length ? 'See Other Times Everyone Is Free' : 'See Other Times You Are Free'}
          </button>
        )}
      </div>
    );
  };
  const about = (i: Item, style: CSSProperties, free: boolean): JSX.Element => {
    const e = i.event;
    const l = (i.to.getTime() - i.from.getTime()) / 3_600_000;
    const link = e ? isLink(e.place) : null;
    const lastDay = addDays(i.to, -1);
    const when = i.allDay
      ? `${dayWords(i.from, now)}${sameDay(lastDay, i.from) ? '' : ` to ${say(lastDay, { weekday: 'long', month: 'long', day: 'numeric' })}`}, all day`
      : sameDay(i.from, i.to) || l <= 24
        ? `${dayWords(i.from, now)}, ${i.plans.length ? (i.plans.length > 1 ? 'around ' : '') + clockOf(hourOf(i.from)) : spanOf(hourOf(i.from), l)}`
        : `${dayWords(i.from, now)}, ${clockOf(hourOf(i.from))} to ${say(i.to, { weekday: 'long', month: 'long', day: 'numeric' })}, ${clockOf(hourOf(i.to))}`;
    if (i.asks) return asksFor(i, i.asks, style, free);
    const guestsKnow = e?.yours ? e.guests.some((g) => g.answer !== 'out') : false;
    return (
      <div className={p('cal-pop cx-pop')} role="dialog" aria-label={i.title} style={style} data-pop={free ? 'free' : 'in'} onPointerDown={(ev) => ev.stopPropagation()}>
        <div className={p('cx-ph')}>
          <i className={p('cx-dot')} style={{ '--c': i.color } as CSSProperties} />
          <b>{i.title}</b>
          {e && !e.readOnly ? (
            <>
              <button type="button" className={p('cx-ib')} aria-label="Edit" title="Edit" onClick={() => openEditor(e)}>
                <G i="edit" s={15} />
              </button>
              <button type="button" className={p('cx-ib')} aria-label="Delete" title="Delete" onClick={() => askDelete(e)}>
                <G i="trash" s={15} />
              </button>
            </>
          ) : null}
          {shut_}
        </div>
        <p>{when}</p>
        {e?.repeats ? line(AGAIN, asLine((e.repeat && REPEATS.find(([k]) => k === e.repeat)?.[1]) || e.repeatText || 'Repeats')) : null}
        {e?.place
          ? line(
              link ? VIDEO : PIN,
              link ? (
                <button type="button" className={p('link')} onClick={(ev) => void openPage(link, browserFor(ev)).catch(() => undefined)}>
                  {e.place}
                </button>
              ) : (
                e.place
              ),
            )
          : null}
        {e && e.remind !== null ? line(BELL, asLine(remindWords(e.remind))) : null}
        {e && e.guests.length > 0 ? (
          <div className={p('cx-gs')}>
            {e.guests.slice(0, 8).map((g) => (
              <div key={g.address} className={p('cx-g')}>
                <Face name={g.name} size={20} />
                <span className={p('grow')} title={g.address}>
                  {g.name}
                </span>
                <GuestSays id={e.id} guest={g} />
              </div>
            ))}
            {e.guests.length > 8 ? <small className={p('muted')}>and {e.guests.length - 8} more</small> : null}
          </div>
        ) : null}
        {e?.notes ? <p className={p('cx-note')}>{e.notes.length > 600 ? `${e.notes.slice(0, 600)}…` : e.notes}</p> : null}
        {e?.prep ? (
          <p className={p('by')}>
            <BotSigil id={e.prep.botId} name={e.prep.name} size={20} />
            <span>{e.prep.done ? `${e.prep.name} prepared the agenda` : `${e.prep.name} puts notes here an hour before`}</span>
          </p>
        ) : null}
        {i.plans.length > 0 ? (
          <>
            {i.plans.slice(0, 8).map((q) => (
              <p key={q.id} className={p('by')}>
                <BotSigil id={q.routine.botId} name={bot(q.routine)?.name} size={20} />
                <span>{i.plans.length === 1 ? `${bot(q.routine)?.name ?? 'An agent'} does this on its own` : `${clockOf(hourOf(q.at))}, ${q.routine.name}`}</span>
              </p>
            ))}
            {i.plans.length > 8 ? <small className={p('muted')}>and {i.plans.length - 8} more</small> : null}
            <Btn onClick={() => actions.setView({ kind: 'routines' })}>Open Automations</Btn>
          </>
        ) : null}
        {e?.readOnly ? <small className={p('muted')}>From {calendarOf(e.calendarId)}, which is read only here</small> : null}
        {e && sure === 'del' ? (
          <div className={p('cx-ask')}>
            <p>{e.repeats ? 'This event repeats.' : `${whoIn(e.guests)} ${e.guests.length > 1 ? 'were' : 'was'} invited.`}</p>
            <div className={p('cx-abs')}>
              {e.repeats ? (
                <>
                  <Btn onClick={() => void remove(e, 'this')}>Delete This One</Btn>
                  <Btn onClick={() => void remove(e, 'all')}>Delete Every One</Btn>
                </>
              ) : (
                <>
                  <Btn onClick={() => void remove(e, 'all', true)}>Delete and Tell Them</Btn>
                  <Btn onClick={() => void remove(e, 'all')}>Just Delete</Btn>
                </>
              )}
              <Btn kind="ghost" onClick={() => setSure(null)}>
                Keep It
              </Btn>
            </div>
          </div>
        ) : e && sure === 'tell' && guestsKnow ? (
          <div className={p('cx-ask')}>
            <p>You changed the time. Send {whoIn(e.guests)} the new one?</p>
            <div className={p('cx-abs')}>
              <Btn
                kind="white"
                onClick={() => {
                  setSure(null);
                  ask.request('calendar.tell', { id: e.id }).then(
                    () => actions.store.toast('info', `New time sent to ${whoIn(e.guests)}`),
                    (err: unknown) => actions.store.toast('warn', words(err)),
                  );
                }}
              >
                Send Update
              </Btn>
              <Btn kind="ghost" onClick={() => setSure(null)}>
                Not Now
              </Btn>
            </div>
          </div>
        ) : e ? (
          <NotesOnEvent event={e} now={now} />
        ) : null}
      </div>
    );
  };
  const adder = (style: CSSProperties, free: boolean): JSX.Element | null => {
    if (!quick) return null;
    const busy = clash(quick.day, quick.h, quick.l, null);
    return (
      <form
        id="cal-add"
        className={p('cal-pop cx-pop')}
        aria-label="New event"
        style={style}
        data-pop={free ? 'free' : 'in'}
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void addQuick();
        }}
      >
        <input className={p('cx-t')} placeholder="Event name" aria-label="Event name" autoComplete="off" value={quick.raw} ref={(el) => el && document.activeElement?.closest('[data-pop]') === null && el.focus({ preventScroll: true })} onChange={(e) => type(e.target.value)} />
        <small className={p('cx-hint')}>{quick.said ? `${dayWords(quick.day, now)}, ${spanOf(quick.h, quick.l)}` : 'You can type the time too, like “Friday 12 to 1”'}</small>
        <Pick
          label="Day"
          value={dayText(quick.day)}
          options={dayOptions(quick.day, now, 21)}
          onPick={(v) => {
            const day = new Date(`${v}T00:00`);
            setQuick({ ...quick, day, fixed: true });
            if (look !== 'Month' && !days.some((d) => sameDay(d, day))) go(day);
          }}
        />
        <div className={p('cx-f')}>
          <Pick label="Starts" value={String(quick.h)} options={startOptions(quick.h)} onPick={(v) => (setQuick({ ...quick, h: Number(v), fixed: true }), show(Number(v)))} />
          <Pick label="Ends" value={String(quick.l)} options={endOptions(quick.h, quick.l)} onPick={(v) => setQuick({ ...quick, l: Number(v), fixed: true })} />
        </div>
        {busy ? <small className={p('amb')}>You have “{busy}” then</small> : null}
        <div className={p('cx-fb')}>
          <Btn kind="ghost" onClick={() => openEditor(null, quick)}>
            More Options
          </Btn>
          <span className={p('grow')} />
          <button type="submit" className={p('btn white')} disabled={!writable}>
            Add
          </button>
        </div>
      </form>
    );
  };

  const n = days.length;
  const col = (fit.main - 76) / Math.max(1, n);
  /* Room kept at the edge of the person's own event for an automation's tile. */
  const rim = col < 110 ? 16 : 26;
  const cols = { gridTemplateColumns: `repeat(${n},minmax(0,1fr))` };
  const boxOf = (i: number, h: number, l: number, inLane = { lane: 0, of: 1 }, off = 0): CSSProperties => ({
    left: `calc(${i}*100%/${n} + ${inLane.lane}*(100%/${n} - ${8 + off}px)/${inLane.of} + 4px)`,
    width: `calc((100%/${n} - ${8 + off}px)/${inLane.of} - ${inLane.of > 1 ? 2 : 0}px)`,
    top: h * fit.row + 1,
    height: Math.max(l * fit.row - 3, 20),
  });
  const block = ({ item: i, b: k }: { item: Item; b: Block }): JSX.Element => {
    const g = drag?.on && (drag.kind === 'move' || drag.kind === 'len') && drag.item.id === i.id ? drag : null;
    const gd = g ? days.findIndex((d) => sameDay(d, g.day)) : -1;
    const where = lane.get(k.key) ?? { lane: 0, of: 1 };
    const l = g ? g.l : k.l;
    const h = g ? g.h : k.h;
    const tall = Math.max(l * fit.row - 3, 20);
    const room = Math.floor((tall - 10) / 16);
    const lines = Math.max(1, Math.min(2, room - 1));
    const wide = g ? col : col / where.of;
    const can = Boolean(i.event && !i.event.readOnly);
    if (edge.has(k.key)) {
      return (
        <button
          key={k.key}
          type="button"
          data-item={i.id}
          className="os-cal-edge"
          style={{ left: `calc(${k.day + 1}*100%/${n} - ${rim + 2}px)`, width: rim - 2, top: k.h * fit.row + 1 }}
          title={`${clockOf(k.h)}, ${i.title}`}
          aria-label={`${i.title}, ${say(days[k.day]!, { weekday: 'long' })}, ${clockOf(k.h)}`}
          onClick={() => pick(i)}
        >
          {i.plans.length > 1 || rim < 26 ? <small className={p('num')}>{i.plans.length}</small> : <BotSigil id={i.plans[0]!.routine.botId} name={i.sub} size={18} />}
        </button>
      );
    }
    return (
      <button
        key={k.key}
        type="button"
        data-item={i.id}
        className={p('cx-ev', i.asks && 'prop', pop === i.id && 'sel', room < 2 && 'one')}
        style={{ ...(g ? boxOf(gd < 0 ? k.day : gd, h, l) : boxOf(k.day, h, l, where, beside.has(k.key) ? rim : 0)), '--c': i.color, '--tl': lines, ...(g ? { zIndex: 5 } : {}) } as CSSProperties}
        aria-label={`${i.title}, ${say(days[k.day]!, { weekday: 'long' })}, ${i.plans.length ? clockOf(h) : spanOf(h, l)}${i.asks ? ', waiting for you' : ''}`}
        onPointerDown={(e) => {
          if (e.button || e.pointerType === 'touch' || !can || !(k.starts && k.ends)) return;
          const s = spot(e);
          if (s) grab({ kind: (e.target as Element).closest('[data-end]') ? 'len' : 'move', item: i, block: k, x: e.clientX, y: e.clientY, off: s.y - k.h, on: false, day: days[k.day]!, h: k.h, l: k.l });
        }}
        onClick={() => pick(i)}
      >
        <b>{i.title}</b>
        {g ? <small className={p('num')}>{spanOf(h, l)}</small> : room >= 2 ? <small className={p('num')}>{i.asks ? 'Waiting for you' : wide > 150 && !i.plans.length ? spanOf(h, l) : wide < 84 ? clockOf(h).replace(/\s?[AP]M/i, '') : clockOf(h)}</small> : wide > 170 ? <small className={p('num')}>{clockOf(h)}</small> : null}
        {i.sub && room >= lines + 2 && wide > 110 ? <small className={p('sub')}>{i.sub}</small> : null}
        {can && k.ends ? <i className={p('cx-rs')} data-end aria-hidden="true" /> : null}
      </button>
    );
  };

  const tallOf = (i: Item): number => 150 + (i.event?.guests.length ? 40 + i.event.guests.length * 26 : 0) + (i.event?.place ? 26 : 0) + (i.event?.notes ? 60 : 0) + (i.event?.repeats ? 26 : 0) + (i.sub ? 30 : 0);
  const now0 = days.findIndex((d) => sameDay(d, now));
  const popAt = opened && !opened.allDay ? timed.find((x) => x.item.id === opened.id)?.b : undefined;
  const quickAt = quick ? days.findIndex((d) => sameDay(d, quick.day)) : -1;
  const slot = drag?.on && drag.kind === 'new' ? { i: days.findIndex((d) => sameDay(d, drag.day)), h: drag.h, l: drag.l } : null;
  const max = 24 * fit.row;

  const late = calendars.filter((c) => c.problem);
  const again = (): void => {
    setTrying(true);
    ask.request('calendar.refresh', {}).then(
      (l) => {
        setList(l);
        load();
        setTrying(false);
        actions.store.toast('info', l.calendars.some((c) => c.problem) ? 'Still not answering. It keeps trying by itself' : 'Calendar is up to date');
      },
      (err: unknown) => {
        setTrying(false);
        actions.store.toast('warn', words(err));
      },
    );
  };
  const tryAgain = (
    <Btn kind="sm" disabled={trying} onClick={again}>
      {trying ? 'Trying…' : 'Try Again'}
    </Btn>
  );
  const synced = late.map((c) => c.syncedAt).find((x) => x !== null);
  const strip = !online ? (
    <Strip title="You’re offline." action={tryAgain}>
      Changes save here now. Invites go out when you’re back
    </Strip>
  ) : late.length ? (
    <Strip title={late.length === 1 ? `${late[0]!.name} isn’t answering.` : `${late.length} calendars aren’t answering.`} action={tryAgain}>
      {synced ? `Showing it as it was at ${clockOf(hourOf(new Date(synced)))}. ` : ''}Changes you make here are kept
    </Strip>
  ) : null;
  const bare = read && list !== null && events.length === 0 && proposed.length === 0 && !quick && !edit && calendars.every((c) => c.kind === 'here');

  useAsked('calendar', {
    new: () => startNew(),
    today: () => {
      setLook('Day');
      today();
    },
  });
  usePrints('calendar', () => {
    const name = look === 'Week' ? `Week of ${say(span[0]!, { month: 'long', day: 'numeric' })}` : `${title} ${year}`;
    const days = span.map((d) => [d, items.filter((i) => i.event && (i.allDay ? i.from <= d && i.to > d : sameDay(i.from, d)))] as const).filter(([, on]) => on.length > 0);
    return {
      name,
      pages: [`<h1>${esc(name)}</h1>${days
        .map(([d, on]) => `<h2>${esc(say(d, { weekday: 'long', month: 'short', day: 'numeric' }))}</h2>${on.map((i) => `<p class="ev"><span>${esc(i.allDay ? 'All day' : clockOf(hourOf(i.from)))}</span>${esc(i.title)}</p>`).join('')}`)
        .join('')}`],
    };
  });


  return (
    <>
      {fit.side ? (
        <Side label="Calendar" className="cx-side">
          {left}
        </Side>
      ) : null}
      <Under strip={strip}>
      <div ref={main} className={p('wfull cx')} style={{ position: 'relative' }} {...(front ? { id: CONTENT_ID } : {})} tabIndex={-1} onKeyDown={onKeys}>
        <div className={p('cx-head')}>
          {fit.side ? null : (
            <>
              <WindowKeys />
              <button type="button" className={p('cx-ib')} aria-label="Calendars" aria-expanded={over} onClick={() => setOver(!over)}>
                <G d="M4 5h16v14H4zM9 5v14" s={18} />
              </button>
            </>
          )}
          <h2>
            {title} <span>{year}</span>
          </h2>
          <span className={p('cx-nav')}>
            <button type="button" className={p('cx-ib')} aria-label="Before" onClick={() => step(-1)}>
              <G i="chev_l" s={18} />
            </button>
            <button type="button" className={p('cx-td')} onClick={today}>
              Today
            </button>
            <button type="button" className={p('cx-ib')} aria-label="After" onClick={() => step(1)}>
              <G i="chev_r" s={18} />
            </button>
          </span>
          <span className={p('cx-seg')} role="group" aria-label="Show">
            {LOOKS.map((v) => (
              <button
                key={v}
                type="button"
                className={p(look === v && 'on')}
                aria-pressed={look === v}
                aria-label={v}
                onClick={() => {
                  shut();
                  setLook(v);
                }}
              >
                {v[0]}
                <span>{v.slice(1)}</span>
              </button>
            ))}
          </span>
          <Btn kind="white" className="cx-new" aria-label="New event" disabled={!writable} onClick={() => startNew()}>
            <G i="plus" s={16} />
            <span>New Event</span>
          </Btn>
        </div>
        {look === 'Month' ? (
          <div className={p('cx-mw')}>
            <div className={p('cx-mhs')}>
              {names.map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <div className={p('cx-mg')} style={{ gridTemplateRows: `repeat(${cells.length / 7},minmax(0,1fr))` }}>
              {cells.map((d) => {
                const all = items.filter((i) => (i.allDay ? i.from <= d && i.to > d : sameDay(i.from, d)));
                const fits = Math.max(1, Math.floor(((size.h || 720) - 110) / (cells.length / 7) / 24 - 1.6));
                const some = all.length > fits ? all.slice(0, Math.max(1, fits - 1)) : all;
                const out = d.getMonth() !== at.getMonth();
                const weekend = d.getDay() % 6 === 0;
                const isToday = sameDay(d, now);
                const dropped = drag?.on && drag.kind === 'month' && drag.day !== null && sameDay(drag.day, d);
                return (
                  <div
                    key={dayText(d)}
                    data-cell={dayText(d)}
                    className={p('cx-mo', out && 'out', weekend && 'we', dropped && 'drop')}
                    onClick={(e) => {
                      if (wasDrag() || (e.target as Element).closest('button')) return;
                      if (pop || quick) shut();
                      else startNew({ day: d });
                    }}
                  >
                    <button
                      type="button"
                      className={p('cx-mn num', isToday && 'today')}
                      aria-label={`Open ${say(d, { weekday: 'long', month: 'long', day: 'numeric' })}`}
                      onClick={() => {
                        shut();
                        go(d);
                        setLook('Day');
                      }}
                    >
                      {d.getDate()}
                    </button>
                    <div className={p('cx-me')}>
                      {some.map((i) => {
                        const g = drag?.on && drag.kind === 'month' && drag.item.id === i.id ? drag : null;
                        return (
                          <button
                            key={i.id}
                            type="button"
                            data-item={i.id}
                            className={p(i.asks && 'prop', i.allDay && 'ooo')}
                            style={{ '--c': i.color, ...(g ? { transform: `translate(${g.dx}px,${g.dy}px)`, pointerEvents: 'none' } : {}) } as CSSProperties}
                            onPointerDown={(e) => {
                              if (e.button || e.pointerType === 'touch' || !i.event || i.event.readOnly) return;
                              grab({ kind: 'month', item: i, x: e.clientX, y: e.clientY, on: false, day: null, dx: 0, dy: 0 });
                            }}
                            onClick={() => pick(i)}
                          >
                            <i />
                            <span>{i.title}</span>
                            {i.allDay || fit.main < 1260 ? null : <small className={p('num')}>{clockOf(hourOf(i.from)).replace(':00', '').replace(' ', '')}</small>}
                          </button>
                        );
                      })}
                      {all.length > some.length ? (
                        <button
                          type="button"
                          className={p('more')}
                          onClick={() => {
                            go(d);
                            setLook('Day');
                          }}
                        >
                          {all.length - some.length} more
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className={p('cal-body cx-body')} ref={scroller}>
            <div className={p('cx-top')}>
              <div className={p('cx-hdr')} style={cols}>
                {days.map((d) => {
                  const weekend = d.getDay() % 6 === 0;
                  const isToday = sameDay(d, now);
                  return (
                  <button
                    key={dayText(d)}
                    type="button"
                    className={p('cx-dh', weekend && 'we', isToday && 'today')}
                    aria-label={say(d, { weekday: 'long', month: 'long', day: 'numeric' })}
                    onClick={() => {
                      shut();
                      go(d);
                      setLook(look === 'Day' ? 'Week' : 'Day');
                    }}
                  >
                    <small>{say(d, { weekday: 'short' })}</small>
                    <span className={p('num')}>{d.getDate()}</span>
                  </button>
                  );
                })}
              </div>
              {whole.length > 0 ? (
                <div className={p('cx-ad')} style={cols}>
                  <small>All day</small>
                  {whole.map((i) => {
                    const s = Math.max(0, days.findIndex((d) => d >= i.from));
                    const e = days.filter((d) => d < i.to).length;
                    return (
                      <button key={i.id} type="button" data-item={i.id} className={p('cx-ooo')} title={i.title} style={{ gridColumn: `${s + 1} / ${Math.max(s + 2, e + 1)}`, '--c': i.color } as CSSProperties} onClick={() => pick(i)}>
                        {col > 170 ? i.title : i.title.split(',')[0]}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
            <div
              ref={grid}
              className={p('cx-in')}
              style={{ height: 24 * fit.row + 12 }}
              onPointerMove={(e) => {
                if (drag || pop || quick || edit || e.pointerType === 'touch') return;
                const s = empty(e) ? spot(e) : null;
                const next = s ? { i: s.i, h: half(s.y) } : null;
                if (next?.i !== hint?.i || next?.h !== hint?.h) setHint(next);
              }}
              onPointerLeave={() => setHint(null)}
              onPointerDown={(e) => {
                if (e.button || e.pointerType === 'touch' || !empty(e) || pop || quick || !writable) return;
                const s = spot(e);
                if (s) grab({ kind: 'new', x: e.clientX, y: e.clientY, on: false, day: days[s.i]!, h0: half(s.y), h: half(s.y), l: 0.5 });
              }}
              onClick={(e) => {
                if (wasDrag() || !empty(e)) return;
                const s = spot(e);
                if (!s) return;
                /* Something half typed is moved to where was pressed, not thrown away. */
                if (quick?.raw.trim()) setQuick({ ...quick, day: days[s.i]!, h: half(s.y), fixed: true });
                else if (pop || quick) shut();
                else if (writable) startNew({ day: days[s.i]!, h: half(s.y) });
              }}
            >
              {days.map((d, i) => {
                const weekend = d.getDay() % 6 === 0;
                const isToday = sameDay(d, now);
                return <div key={i} className={p('cx-vl', weekend && 'we', isToday && 'td')} style={{ left: `calc(${i}*100%/${n})`, width: `calc(100%/${n})` }} />;
              })}
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className={p('cx-hl')} style={{ top: h * fit.row }}>
                  {h && !(now0 >= 0 && Math.abs(hourOf(now) - h) * fit.row < 16) ? <small className={p('num')}>{new Date(2026, 0, 5, h).toLocaleTimeString(undefined, { hour: 'numeric' })}</small> : null}
                </div>
              ))}
              {slot ? (
                <div className={p('cx-slot')} style={{ ...boxOf(slot.i, slot.h, slot.l), height: Math.max(16, slot.l * fit.row - 3) }}>
                  <small className={p('num')}>{spanOf(slot.h, slot.l)}</small>
                </div>
              ) : hint && !drag ? (
                <div className={p('cx-slot')} aria-hidden="true" style={boxOf(hint.i, hint.h, 0.5)} />
              ) : null}
              {timed.map(block)}
              {now0 >= 0 ? (
                <>
                  <div className={p('cal-now cx-now')} style={{ left: `calc(${now0}*100%/${n})`, width: `calc(100%/${n})`, top: hourOf(now) * fit.row }} />
                  <div className={p('cal-nowt cx-nowt num')} style={{ top: hourOf(now) * fit.row }}>
                    {clockOf(hourOf(now)).replace(/\s?[AP]M/i, '')}
                  </div>
                </>
              ) : null}
              {quick && quickAt >= 0 ? (
                <>
                  <div className={p('cx-ev ghost', quick.l < 0.75 && 'one')} style={{ ...boxOf(quickAt, quick.h, quick.l), '--c': writable?.color ?? AGENTS, '--tl': 1 } as CSSProperties}>
                    <b>{(quick.said ? quick.title : quick.raw) || 'New event'}</b>
                    {quick.l >= 0.75 ? <small className={p('num')}>{col > 150 ? spanOf(quick.h, quick.l) : clockOf(quick.h)}</small> : null}
                  </div>
                  {adder(placeOf(quickAt, n, quick.h * fit.row, (quick.h + quick.l) * fit.row, col, 320, 210, max), false)}
                </>
              ) : null}
              {opened && popAt && !quick ? about(opened, placeOf(popAt.day, n, popAt.h * fit.row, (popAt.h + popAt.l) * fit.row, col, opened.asks ? 380 : 320, opened.asks ? 380 : tallOf(opened), max), false) : null}
            </div>
          </div>
        )}
        {look === 'Month' && quick ? adder({ width: 320 }, true) : null}
        {opened && !quick && (look === 'Month' || opened.allDay) ? about(opened, { width: 320, left: '50%', marginLeft: -160, top: 84 }, true) : null}
        {!fit.side && over ? <div className={p('cx-ov')}>{left}</div> : null}
        {bare ? (
          <div className={p('sx-fl')}>
            <span className={p('two grow')}>
              <b>Nothing on your calendar</b>
              <small className={p('muted')}>Add an event, or bring in a calendar you already use</small>
            </span>
            <Btn
              aria-haspopup="menu"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4, of: null });
              }}
            >
              Add a Calendar
            </Btn>
            <Btn kind="white" onClick={() => startNew()}>
              New Event
            </Btn>
          </div>
        ) : null}
      </div>
      </Under>
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={
            menu.of
              ? [
                  { label: 'Name and Color', run: () => setChanging(menu.of) },
                  ...(calendars.find((c) => c.id === menu.of)?.kind === 'here' ? [] : [{ label: 'Read It Again Now', run: () => calendarCall(ask.request('calendar.refresh', {})) }]),
                  null,
                  { label: calendars.find((c) => c.id === menu.of)?.kind === 'account' ? 'Remove Its Account' : 'Remove', run: () => setRemoving(menu.of) },
                ]
              : [
                  { label: 'New Calendar', run: () => setAdding('new') },
                  { label: 'iCloud, Fastmail or Another Account', run: () => setAdding('account') },
                  { label: 'Google or Any Calendar by Link', run: () => setAdding('link') },
                  null,
                  {
                    label: state.connectors.some((c) => sameService(c.kind, 'google-calendar')) ? 'Calendar for Your Agents' : 'Let Agents Use a Calendar',
                    run: () => actions.store.openApps({ filter: 'all', sheet: { kind: 'add', connectorKind: 'google-calendar' } }),
                  },
                ]
          }
        />
      ) : null}
      {edit ? (
        <EventSheet
          draft={edit}
          calendars={calendars}
          bots={state.bots.filter((b) => !b.archived)}
          now={now}
          clash={clash}
          taken={async (from_, not) => {
            const r = await ask.request('calendar.events', { from: from_.toISOString(), to: addDays(from_, 15).toISOString() }).catch(() => ({ events: [] as CalendarEvent[] }));
            const rest = r.events.filter((e) => e.id !== not).map((e) => ({ allDay: e.allDay, from: startsAt(e), to: endsAt(e) }));
            return { spans: rest.filter((e) => !e.allDay), whole: rest.filter((e) => e.allDay) };
          }}
          onClose={() => setEdit(null)}
          onDelete={() => edit.event && askDelete(edit.event)}
          onSave={async (input) => {
            const ok = await save(input, input.id ? `Saved “${input.title.trim() || 'New event'}”` : `Added “${input.title.trim() || 'New event'}”`, edit.guests.length < (input.guests?.length ?? 0) || edit.guests.some((g) => g.answer === 'out'));
            if (ok) {
              setEdit(null);
              const day = new Date(`${input.start.slice(0, 10)}T00:00`);
              if (!span.some((d) => sameDay(d, day))) go(day);
              if (!input.allDay) show(Number(input.start.slice(11, 13)));
            }
            return ok !== false;
          }}
        />
      ) : null}
      {adding || changing ? (
        <CalendarSheet
          kind={adding ?? 'new'}
          {...(changing ? { had: calendars.find((c) => c.id === changing) } : {})}
          onClose={() => {
            setAdding(null);
            setChanging(null);
          }}
          onDone={(l) => {
            setList(l);
            setAdding(null);
            setChanging(null);
            load();
          }}
        />
      ) : null}
      {removing
        ? (() => {
            const c = calendars.find((x) => x.id === removing);
            if (!c) return null;
            const account = c.kind === 'account' ? list?.accounts.find((x) => x.id === c.accountId) : undefined;
            return (
              <Sure
                title={account ? `Remove ${account.username}?` : `Remove “${c.name}”?`}
                yes="Remove"
                onClose={() => setRemoving(null)}
                onYes={() => {
                  setRemoving(null);
                  calendarCall(account ? ask.request('calendar.removeAccount', { accountId: account.id }) : ask.request('calendar.remove', { id: c.id }));
                }}
              >
                {account
                  ? 'All of its calendars leave this computer. The events stay with your provider'
                  : c.kind === 'here'
                    ? 'Its events are only on this computer, and they go with it. This can’t be undone'
                    : 'It leaves this computer. The calendar itself is not changed'}
              </Sure>
            );
          })()
        : null}
    </>
  );
}
