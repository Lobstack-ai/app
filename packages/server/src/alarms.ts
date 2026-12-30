/**
 * The clock that rings (core alarms.ts). One timer, aimed at the next alarm
 * and never more than half a minute away, so a laptop that slept or a clock
 * that jumped is noticed the moment it is awake. What should have gone off
 * while the computer was off goes off once, late, and says so.
 *
 * Ringing costs nothing: no model is called. Only a follow-up (`then`) starts
 * its agent, and only a person's yes made it one.
 */
import {
  ALARM_AHEAD_MS,
  ALARM_LABEL_MAX,
  ALARM_LATE_MS,
  ALARM_REPEATS,
  ALARMS_MAX,
  ErrorCodes,
  ProtocolError,
  type Alarm,
  type AlarmRepeat,
  type Id,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import { nextRunAt, personTimeZone } from './routines.js';
import { redact } from './vault.js';

const STEP_MS = 30_000;
const no = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);

/** The clock on the wall in a zone: what an alarm's time is read against. */
export function wallClock(at: Date, zone: string): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts['year']),
    month: Number(parts['month']),
    day: Number(parts['day']),
    hour: Number(parts['hour']),
    minute: Number(parts['minute']),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts['weekday'] ?? ''),
  };
}

/**
 * When somebody said it should ring. "7:30", "7:30 pm" and "19:30" are the next
 * time the clock says so; "2027-01-04 09:00" is that day, on their clock; a
 * time with its own offset is taken as it is.
 */
export function readTime(said: string, zone: string, now: Date): Date {
  const s = said.trim();
  const clock = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?$/i.exec(s);
  const hour = (h: string, half: string | undefined): number => {
    const n = Number(h);
    if (!half) return n;
    if (n < 1 || n > 12) return 99;
    return (n % 12) + (/^p/i.test(half) ? 12 : 0);
  };
  if (clock && (clock[2] || clock[3])) {
    const h = hour(clock[1]!, clock[3]);
    const m = Number(clock[2] ?? 0);
    if (h > 23 || m > 59) throw no(`${s} is not a time of day.`);
    return new Date(nextRunAt(`${m} ${h} * * *`, now, zone)!);
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(am|pm)?$/i.exec(s);
  if (day) {
    const [, y, mo, d] = day;
    const h = hour(day[4]!, day[6]);
    const at = nextRunAt(`${Number(day[5])} ${h} ${Number(d)} ${Number(mo)} *`, now, zone);
    if (at && wallClock(new Date(at), zone).year === Number(y)) return new Date(at);
    if (at) throw no(`${s} is over, or more than a year away.`);
    throw no(`${s} is not a day and time.`);
  }
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(s) && !Number.isNaN(Date.parse(s))) return new Date(s);
  throw no('Say when as a clock time ("7:30 am", "19:30") or a day and time ("2027-01-04 09:00").');
}

export interface NewAlarm {
  label: string;
  at: Date;
  repeat?: AlarmRepeat;
  botId?: Id | null;
  threadId?: Id | null;
  then?: string | null;
}

export class Alarms {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    /** Starts the agent of a follow-up. */
    private readonly wake: (alarm: Alarm, late: boolean) => Promise<unknown>,
    private readonly now: () => Date = () => new Date(),
    private readonly zone: () => string = personTimeZone,
  ) {}

  start(): void {
    this.running = true;
    this.look();
  }
  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  list(): Alarm[] {
    return this.store.alarms.list().filter((a) => a.state === 'set' || !a.seen);
  }

  set(wanted: NewAlarm): Alarm {
    const label = redact(wanted.label).replace(/\s+/g, ' ').trim().slice(0, ALARM_LABEL_MAX) || 'Alarm';
    const now = this.now().getTime();
    const at = wanted.at.getTime();
    if (!Number.isFinite(at) || at <= now) throw no('That time is already over.');
    if (at - now > ALARM_AHEAD_MS) throw no('An alarm can be up to a year away.');
    const repeat = wanted.repeat ?? 'once';
    if (!ALARM_REPEATS.includes(repeat)) throw no('Repeat is once, daily, weekdays or weekly.');
    const botId = wanted.botId ?? null;
    if (this.store.alarms.list().filter((a) => a.state === 'set' && a.botId === botId).length >= ALARMS_MAX) throw no(`${ALARMS_MAX} alarms are waiting already. Turn one off first.`);
    const alarm = this.store.alarms.create({ label, at: wanted.at.toISOString(), repeat, timezone: this.zone(), botId, threadId: wanted.threadId ?? null, then: wanted.then ? redact(wanted.then).trim().slice(0, 2000) : null });
    this.changed();
    return alarm;
  }

  /** Turned off, or its bell was heard and it is not needed any more. */
  off(id: Id): boolean {
    const gone = this.store.alarms.delete(id);
    if (gone) this.changed();
    return gone;
  }
  seen(id: Id): void {
    const a = this.store.alarms.get(id);
    if (!a) return;
    if (a.state === 'rang') this.store.alarms.delete(id);
    else this.store.alarms.set(id, { seen: true });
    this.changed();
  }
  snooze(id: Id, minutes: number): Alarm {
    const a = this.store.alarms.get(id);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) throw no('Ring again in 1 minute to a day.');
    if (a?.state === 'rang') this.store.alarms.delete(id);
    /* A snooze only rings: the agent of a follow-up was already started. */
    return this.set({ label: a?.label ?? 'Alarm', at: new Date(this.now().getTime() + minutes * 60_000), botId: a?.botId ?? null, threadId: a?.threadId ?? null });
  }

  private changed(): void {
    this.bus.emit('alarm.changed', { alarms: this.list() });
    if (this.running) this.aim();
  }

  private aim(): void {
    if (this.timer) clearTimeout(this.timer);
    const next = this.store.alarms.list().find((a) => a.state === 'set');
    if (!this.running || !next) return void (this.timer = null);
    this.timer = setTimeout(() => this.look(), Math.min(STEP_MS, Math.max(0, Date.parse(next.at) - this.now().getTime())));
    this.timer.unref?.();
  }

  /** Ring whatever is due. */
  look(): void {
    const now = this.now();
    let rang = false;
    for (const a of this.store.alarms.list()) {
      if (a.state !== 'set' || Date.parse(a.at) > now.getTime()) continue;
      rang = true;
      this.ring(a, now);
    }
    if (rang) this.bus.emit('alarm.changed', { alarms: this.list() });
    if (this.running) this.aim();
  }

  private ring(a: Alarm, now: Date): void {
    const late = now.getTime() - Date.parse(a.at) > ALARM_LATE_MS;
    const next = a.repeat === 'once' ? null : this.after(a, now);
    /* Written down before anything is told, so a crash here can't ring it twice. */
    const kept = this.store.alarms.set(a.id, next ? { at: next, seen: false } : { state: 'rang', seen: false })!;
    this.bus.emit('alarm.rang', { alarm: { ...kept, at: a.at }, late });
    if (!a.then) return;
    this.wake(a, late).catch((err: unknown) => {
      log().warn('alarms', 'a follow-up could not start', { err });
      this.bus.emit('notice', { level: 'warn', message: `“${a.label}” could not start: ${err instanceof Error ? err.message : 'something went wrong'}` });
    });
  }

  private after(a: Alarm, now: Date): string | null {
    const w = wallClock(new Date(a.at), a.timezone);
    const days = a.repeat === 'weekdays' ? '1-5' : a.repeat === 'weekly' ? String(w.weekday) : '*';
    return nextRunAt(`${w.minute} ${w.hour} * * ${days}`, now, a.timezone);
  }
}
