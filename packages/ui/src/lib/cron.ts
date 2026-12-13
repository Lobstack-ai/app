/**
 * Cron -> English, for the shapes a person actually schedules.
 *
 * Anything outside those shapes falls back to the raw expression rather than
 * guessing: a wrong sentence about when a bot will go and spend money is worse
 * than five fields the user can read for themselves.
 */

const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function clock(hour: string, minute: string): string | null {
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function dayPhrase(dow: string, dom: string, month: string): string | null {
  if (month !== '*') return null;
  if (dow === '*' && dom === '*') return 'every day';
  if (dow === '*' && /^\d+$/.test(dom)) return `on the ${ordinal(Number(dom))} of each month`;
  if (dom !== '*') return null;
  if (dow === '1-5') return 'on weekdays';
  if (dow === '0,6' || dow === '6,0' || dow === '6-7') return 'at weekends';
  if (/^\d$/.test(dow)) {
    const name = DAY_NAMES[Number(dow) % 7];
    return name ? `every ${name}` : null;
  }
  if (/^\d(,\d)+$/.test(dow)) {
    const names = dow
      .split(',')
      .map((d) => DAY_NAMES[Number(d) % 7])
      .filter((n): n is string => Boolean(n));
    if (names.length === 0) return null;
    const last = names[names.length - 1] as string;
    return `every ${names.slice(0, -1).join(', ')} and ${last}`;
  }
  return null;
}

function everyN(n: number, unit: string): string {
  return n === 1 ? `every ${unit}` : `every ${n} ${unit}s`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Render a 5-field cron in plain English, or hand back the expression unchanged. */
export function cronToEnglish(expr: string | null | undefined): string {
  if (!expr || !expr.trim()) return 'Only when you run it';
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return expr;
  const minute = parts[0] as string;
  const hour = parts[1] as string;
  const dom = parts[2] as string;
  const month = parts[3] as string;
  const dow = parts[4] as string;

  // Every N minutes, optionally inside a window of hours.
  const minStep = /^\*\/(\d+)$/.exec(minute);
  if (minStep && dom === '*' && month === '*') {
    const every = everyN(Number(minStep[1]), 'minute');
    if (hour === '*' && dow === '*') return cap(every);
    const window = /^(\d{1,2})-(\d{1,2})$/.exec(hour);
    const day = dayPhrase(dow, dom, month);
    if (window && day) {
      const from = clock(window[1] as string, '0');
      const to = clock(window[2] as string, '0');
      if (from && to) return cap(`${every}, ${from}-${to}, ${day}`);
    }
    if (hour === '*' && day) return cap(`${every}, ${day}`);
    return expr;
  }

  if (minute === '*' && hour === '*' && dom === '*' && month === '*' && dow === '*') {
    return 'Every minute';
  }

  // Every N hours, on the hour.
  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (hourStep && /^\d+$/.test(minute) && dom === '*' && month === '*' && dow === '*') {
    const every = everyN(Number(hourStep[1]), 'hour');
    return cap(Number(minute) === 0 ? every : `${every}, at ${minute} past`);
  }

  if (hour === '*' && /^\d+$/.test(minute) && dom === '*' && month === '*' && dow === '*') {
    return Number(minute) === 0 ? 'Every hour, on the hour' : `Every hour at ${minute} past`;
  }

  // A specific time of day.
  if (/^\d{1,2}$/.test(minute) && /^\d{1,2}$/.test(hour)) {
    const time = clock(hour, minute);
    const day = dayPhrase(dow, dom, month);
    if (time && day) {
      if (day === 'every day') return `Every day at ${time}`;
      if (day === 'on weekdays') return `Weekdays at ${time}`;
      if (day === 'at weekends') return `Weekends at ${time}`;
      return `${cap(day)} at ${time}`;
    }
  }

  return expr;
}

/* ------------------------------------------------------------------ */
/* When does this fire next?                                           */
/* ------------------------------------------------------------------ */

/**
 * A cron field, expanded into the set of values it matches.
 *
 * A star, a star with a step, a range, a range with a step, and comma-
 * separated lists of those -- every shape the builder below can produce and
 * every shape a person is likely to type. Anything else returns null and the caller says nothing
 * rather than saying something wrong.
 */
function expand(field: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) return null;
    const range = m[1] as string;
    const step = m[2] ? Number(m[2]) : 1;
    if (step < 1) return null;
    let lo: number;
    let hi: number;
    if (range === '*') {
      lo = min;
      hi = max;
    } else if (range.includes('-')) {
      const [a, b] = range.split('-').map(Number) as [number, number];
      lo = a;
      hi = b;
    } else {
      lo = Number(range);
      hi = step === 1 ? lo : max;
    }
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) {
      return null;
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out.size > 0 ? out : null;
}

interface CronFields {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

function parseCron(expr: string): CronFields | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = expand(parts[0] as string, 0, 59);
  const hour = expand(parts[1] as string, 0, 23);
  const dom = expand(parts[2] as string, 1, 31);
  const month = expand(parts[3] as string, 1, 12);
  // 7 is Sunday in most crons; normalise it to 0 so the sets compare cleanly.
  const dowRaw = expand(parts[4] as string, 0, 7);
  if (!minute || !hour || !dom || !month || !dowRaw) return null;
  const dow = new Set([...dowRaw].map((d) => d % 7));
  return {
    minute,
    hour,
    dom,
    month,
    dow,
    domRestricted: (parts[2] as string) !== '*',
    dowRestricted: (parts[4] as string) !== '*',
  };
}

/** Is this expression one this client can read? Used to validate custom input. */
export function isValidCron(expr: string | null | undefined): boolean {
  if (!expr || !expr.trim()) return false;
  return parseCron(expr) !== null;
}

/**
 * The next time a cron expression fires, in local time.
 *
 * The daemon computes the authoritative `nextRunAt` when the routine is saved;
 * this exists so the editor can answer "and when is that?" while you are still
 * choosing, before anything has been written. Day by day, then hour and minute
 * inside a matching day, so an expression that never matches costs a few
 * hundred cheap comparisons rather than half a million.
 *
 * Cron's own quirk is kept: when both day-of-month and day-of-week are
 * restricted, a day matching *either* one fires.
 */
export function nextRun(expr: string | null | undefined, from: Date = new Date()): Date | null {
  if (!expr) return null;
  const f = parseCron(expr);
  if (!f) return null;

  const cursor = new Date(from.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  const startDay = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());

  for (let day = 0; day < 400; day += 1) {
    const date = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate() + day);
    if (!f.month.has(date.getMonth() + 1)) continue;
    const domHit = f.dom.has(date.getDate());
    const dowHit = f.dow.has(date.getDay());
    const dayHit =
      f.domRestricted && f.dowRestricted ? domHit || dowHit : domHit && dowHit;
    if (!dayHit) continue;

    for (const hour of [...f.hour].sort((a, b) => a - b)) {
      for (const minute of [...f.minute].sort((a, b) => a - b)) {
        const when = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
        if (when.getTime() >= cursor.getTime()) return when;
      }
    }
  }
  return null;
}

/**
 * "today at 14:00", "tomorrow at 06:30", "Mon 8 Sep at 09:00".
 *
 * Twenty-four hour, to match `cronToEnglish` -- the two of them appear one
 * line apart in the schedule builder, and "Weekdays at 06:30 / next today at
 * 6:30 AM" reads as two different facts.
 */
export function describeWhen(when: Date | null, now: Date = new Date()): string {
  if (!when) return '';
  const time = `${String(when.getHours()).padStart(2, '0')}:${String(
    when.getMinutes(),
  ).padStart(2, '0')}`;
  const days = Math.round(
    (new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000,
  );
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days < 7) {
    return `${when.toLocaleDateString(undefined, { weekday: 'long' })} at ${time}`;
  }
  return `${when.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })} at ${time}`;
}

/* ------------------------------------------------------------------ */
/* The schedule builder's vocabulary                                   */
/* ------------------------------------------------------------------ */

/**
 * The handful of shapes people actually schedule, plus an escape hatch.
 *
 * Presets write cron; cron is still what is stored and still what is shown,
 * because a routine that spends money on a clock should show you the clock.
 */
export type SchedulePreset = 'manual' | 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'custom';

export interface ScheduleDraft {
  preset: SchedulePreset;
  /** "HH:MM", for the presets that need a time of day. */
  time: string;
  /** 0-6, Sunday first, for the weekly preset. */
  weekday: number;
  /** Whatever the user typed, for the custom preset. */
  custom: string;
}

export const EMPTY_SCHEDULE: ScheduleDraft = {
  preset: 'manual',
  time: '09:00',
  weekday: 1,
  custom: '',
};

/**
 * Where a new schedule starts: every weekday at 09:00. It used to start on
 * "Only when I run it", which is not a schedule, so the first thing anyone
 * making one did was change it.
 */
export const NEW_SCHEDULE: ScheduleDraft = { ...EMPTY_SCHEDULE, preset: 'weekdays' };

function splitTime(time: string): [number, number] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return [9, 0];
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return [h, min];
}

/** The cron a draft describes, or null when the routine is manual-only. */
export function cronFromDraft(draft: ScheduleDraft): string | null {
  const [h, m] = splitTime(draft.time);
  switch (draft.preset) {
    case 'manual':
      return null;
    case 'hourly':
      return '0 * * * *';
    case 'daily':
      return `${m} ${h} * * *`;
    case 'weekdays':
      return `${m} ${h} * * 1-5`;
    case 'weekly':
      return `${m} ${h} * * ${draft.weekday}`;
    case 'custom':
      return draft.custom.trim() || null;
    default:
      return null;
  }
}

/**
 * Recover a draft from a stored expression, so opening an existing routine
 * lands on the control that made it rather than dumping you into Custom.
 */
export function draftFromCron(expr: string | null | undefined): ScheduleDraft {
  if (!expr || !expr.trim()) return { ...EMPTY_SCHEDULE };
  const raw = expr.trim();
  if (raw === '0 * * * *') return { ...EMPTY_SCHEDULE, preset: 'hourly' };

  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(raw);
  if (m) {
    const time = `${String(Number(m[2])).padStart(2, '0')}:${String(Number(m[1])).padStart(2, '0')}`;
    const dow = m[3] as string;
    if (dow === '*') return { ...EMPTY_SCHEDULE, preset: 'daily', time };
    if (dow === '1-5') return { ...EMPTY_SCHEDULE, preset: 'weekdays', time };
    return { ...EMPTY_SCHEDULE, preset: 'weekly', time, weekday: Number(dow) };
  }
  return { ...EMPTY_SCHEDULE, preset: 'custom', custom: raw };
}

export const WEEKDAY_NAMES = DAY_NAMES;

/**
 * This window's IANA time zone, sent with every schedule so the daemon reads
 * "9am" as the person's 9am -- on both sides of a clock change, and on a
 * daemon whose own clock is set somewhere else.
 */
export function localTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}
