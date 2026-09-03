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
  if (!expr || !expr.trim()) return 'Manual trigger only';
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
