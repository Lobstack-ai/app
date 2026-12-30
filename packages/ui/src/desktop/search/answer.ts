import type { MoneyRates } from '@harness/core';
import { lengthWords } from '../timers.js';

/** What the search box works out by itself: sums, units, the time somewhere, money and timers. No code is ever run. */

export interface Answer {
  /** The answer, large. */
  answer: string;
  /** What it was asked. */
  note: string;
  icon: 'clock' | 'globe' | 'swap' | 'equals' | 'money';
  button: string;
  copy?: string;
  timer?: { seconds: number; name: string };
  /** Its row, where that isn't the answer itself. */
  title?: string;
}

/* ---- sums ---- */

const NOT_A_SUM = /^\s*(\d{4}-\d\d?-\d\d?|[(]?\d{3}[)]?[- .]\d{3}[- .]\d{4}|\d\d?\/\d\d?\/\d{2,4})\s*$/;
export function sum(words: string): number | null {
  if (NOT_A_SUM.test(words)) return null; // a date or a phone number
  const s = words
    .toLowerCase()
    .replace(/,(?=\d{3}\b)/g, '')
    .replace(/[×x](?=\s*[\d(])/g, '*')
    .replace(/÷/g, '/')
    .replace(/\$/g, '')
    .replace(/(\d+(?:\.\d+)?)\s*%\s*(?:of)\s*/g, '($1/100)*')
    .replace(/\bplus\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\btimes\b/g, '*')
    .replace(/\bdivided by\b/g, '/')
    .replace(/([\d.)]+)\s*([+-])\s*(\d+(?:\.\d+)?)\s*%/g, (_m, a: string, o: string, b: string) => `${a}*(1${o}${b}/100)`);
  if (s.length > 200 || !/^[\d\s.+\-*/^()]+$/.test(s) || !/\d\s*[+\-*/^]\s*[\d(.-]/.test(s)) return null;
  let i = 0;
  const skip = (): void => {
    while (s[i] === ' ') i += 1;
  };
  const num = (): number => {
    skip();
    if (s[i] === '(') {
      i += 1;
      const v = add();
      skip();
      if (s[i++] !== ')') throw new Error('unclosed');
      return v;
    }
    if (s[i] === '-') {
      i += 1;
      return -num();
    }
    const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i));
    if (!m) throw new Error('no number');
    i += m[0].length;
    return Number(m[0]);
  };
  const power = (): number => {
    const v = num();
    skip();
    if (s[i] !== '^') return v;
    i += 1;
    return v ** power();
  };
  const times = (): number => {
    let v = power();
    for (;;) {
      skip();
      if (s[i] === '*') (i += 1), (v *= power());
      else if (s[i] === '/') (i += 1), (v /= power());
      else return v;
    }
  };
  function add(): number {
    let v = times();
    for (;;) {
      skip();
      if (s[i] === '+') (i += 1), (v += times());
      else if (s[i] === '-') (i += 1), (v -= times());
      else return v;
    }
  }
  try {
    const v = add();
    skip();
    return i >= s.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export const plain = (v: number): string => {
  const a = Math.abs(v);
  return v.toLocaleString('en-US', { maximumFractionDigits: a >= 1000 ? 2 : a >= 1 ? 3 : 6 });
};

/* ---- units ---- */

const UNITS: Record<string, Record<string, number>> = {
  length: { m: 1, meter: 1, metre: 1, km: 1000, kilometer: 1000, kilometre: 1000, cm: 0.01, centimeter: 0.01, centimetre: 0.01, mm: 0.001, mi: 1609.344, mile: 1609.344, ft: 0.3048, foot: 0.3048, feet: 0.3048, in: 0.0254, inch: 0.0254, inches: 0.0254, yd: 0.9144, yard: 0.9144 },
  weight: { g: 1, gram: 1, kg: 1000, kilo: 1000, kilogram: 1000, lb: 453.59237, pound: 453.59237, oz: 28.349523125, ounce: 28.349523125, st: 6350.29318, stone: 6350.29318 },
  volume: { l: 1, liter: 1, litre: 1, ml: 0.001, gal: 3.785411784, gallon: 3.785411784, cup: 0.2365882365, pint: 0.473176473, quart: 0.946352946, tbsp: 0.01478676478, tsp: 0.00492892159, floz: 0.0295735295625 },
  speed: { mph: 0.44704, kmh: 1 / 3.6, 'km/h': 1 / 3.6, 'm/s': 1, knot: 0.514444 },
  size: { kb: 1, mb: 1e3, gb: 1e6, tb: 1e9 },
  area: { sqft: 0.09290304, sqm: 1, acre: 4046.8564224, hectare: 1e4 },
  time: { second: 1, sec: 1, minute: 60, min: 60, hour: 3600, hr: 3600, day: 86_400, week: 604_800 },
};
function unit(said: string): { kind: string; by: number } | null {
  const u = said
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^(square|sq)\s+(ft|feet|foot)$/, 'sqft')
    .replace(/^(square|sq)\s+(m|meters?|metres?)$/, 'sqm')
    .replace(/^(fl|fluid)\s+(oz|ounces?)$/, 'floz');
  for (const [kind, of] of Object.entries(UNITS)) {
    const by = Object.hasOwn(of, u) ? of[u] : Object.hasOwn(of, u.replace(/s$/, '')) ? of[u.replace(/s$/, '')] : undefined;
    if (by !== undefined) return { kind, by };
  }
  return null;
}

/* ---- the time somewhere ---- */

const CITIES: Record<string, string> = {
  london: 'Europe/London', leeds: 'Europe/London', manchester: 'Europe/London', edinburgh: 'Europe/London', paris: 'Europe/Paris', berlin: 'Europe/Berlin', munich: 'Europe/Berlin', madrid: 'Europe/Madrid', barcelona: 'Europe/Madrid', rome: 'Europe/Rome', milan: 'Europe/Rome', amsterdam: 'Europe/Amsterdam', brussels: 'Europe/Brussels', vienna: 'Europe/Vienna', prague: 'Europe/Prague', warsaw: 'Europe/Warsaw', athens: 'Europe/Athens', helsinki: 'Europe/Helsinki', oslo: 'Europe/Oslo', copenhagen: 'Europe/Copenhagen', dublin: 'Europe/Dublin', lisbon: 'Europe/Lisbon', zurich: 'Europe/Zurich', stockholm: 'Europe/Stockholm', istanbul: 'Europe/Istanbul', kyiv: 'Europe/Kyiv',
  dubai: 'Asia/Dubai', 'tel aviv': 'Asia/Jerusalem', riyadh: 'Asia/Riyadh', mumbai: 'Asia/Kolkata', delhi: 'Asia/Kolkata', bangalore: 'Asia/Kolkata', karachi: 'Asia/Karachi', lahore: 'Asia/Karachi', dhaka: 'Asia/Dhaka', bangkok: 'Asia/Bangkok', jakarta: 'Asia/Jakarta', manila: 'Asia/Manila', singapore: 'Asia/Singapore', 'hong kong': 'Asia/Hong_Kong', taipei: 'Asia/Taipei', shanghai: 'Asia/Shanghai', beijing: 'Asia/Shanghai', tokyo: 'Asia/Tokyo', seoul: 'Asia/Seoul',
  sydney: 'Australia/Sydney', melbourne: 'Australia/Melbourne', perth: 'Australia/Perth', brisbane: 'Australia/Brisbane', auckland: 'Pacific/Auckland', honolulu: 'Pacific/Honolulu',
  'new york': 'America/New_York', boston: 'America/New_York', miami: 'America/New_York', atlanta: 'America/New_York', washington: 'America/New_York', philadelphia: 'America/New_York', toronto: 'America/Toronto', montreal: 'America/Toronto', chicago: 'America/Chicago', dallas: 'America/Chicago', austin: 'America/Chicago', houston: 'America/Chicago', denver: 'America/Denver', phoenix: 'America/Phoenix', 'los angeles': 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles', seattle: 'America/Los_Angeles', vancouver: 'America/Vancouver', 'mexico city': 'America/Mexico_City', bogota: 'America/Bogota', lima: 'America/Lima', santiago: 'America/Santiago', 'sao paulo': 'America/Sao_Paulo', 'buenos aires': 'America/Argentina/Buenos_Aires',
  cairo: 'Africa/Cairo', lagos: 'Africa/Lagos', nairobi: 'Africa/Nairobi', johannesburg: 'Africa/Johannesburg', casablanca: 'Africa/Casablanca',
};
function wall(zone: string, at: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p['year']!, p['month']! - 1, p['day'], p['hour'], p['minute']);
}
function timeIn(city: string, now: Date, here: string): Answer | null {
  const zone = Object.hasOwn(CITIES, city.toLowerCase()) ? CITIES[city.toLowerCase()]! : null;
  if (!zone) return null;
  const say = (o: Intl.DateTimeFormatOptions): string => now.toLocaleString('en-US', { timeZone: zone, ...o });
  const apart = Math.round((wall(zone, now) - wall(here, now)) / 360_000) / 10;
  const answer = say({ hour: 'numeric', minute: '2-digit' });
  const far = apart ? `${Math.abs(apart)} ${Math.abs(apart) === 1 ? 'hour' : 'hours'} ${apart > 0 ? 'ahead' : 'behind'}` : 'same as here';
  return { answer, note: `${city.replace(/\b[a-z]/g, (c) => c.toUpperCase())} · ${say({ weekday: 'long' })} · ${far}`, icon: 'globe', button: 'Copy', copy: answer };
}

/* ---- money ---- */

const NAMES: Record<string, string> = {
  dollar: 'USD', buck: 'USD', euro: 'EUR', pound: 'GBP', quid: 'GBP', sterling: 'GBP', yen: 'JPY', yuan: 'CNY', renminbi: 'CNY', rmb: 'CNY', rupee: 'INR', won: 'KRW', franc: 'CHF', real: 'BRL', reais: 'BRL', zloty: 'PLN', lira: 'TRY', shekel: 'ILS', baht: 'THB', rand: 'ZAR', peso: 'MXN', ringgit: 'MYR', forint: 'HUF',
  'us dollar': 'USD', 'canadian dollar': 'CAD', 'australian dollar': 'AUD', 'hong kong dollar': 'HKD', 'singapore dollar': 'SGD', 'swiss franc': 'CHF', 'british pound': 'GBP', 'mexican peso': 'MXN', 'danish krone': 'DKK', 'danish kroner': 'DKK', 'swedish krona': 'SEK', 'norwegian krone': 'NOK',
};
const SIGNS: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₩': 'KRW' };
const CODES = new Set('EUR USD JPY CZK DKK GBP HUF PLN RON SEK CHF ISK NOK TRY AUD BRL CAD CNY HKD IDR ILS INR KRW MXN MYR NZD PHP SGD THB ZAR'.split(' '));
const MONEY = /^([$€£¥₹₩])?\s*([\d,]*\.?\d+)\s*(k|m)?\s*([a-z ]+?)?\s*(?:in|to|into|as|=)\s*([$€£¥₹₩]|[a-z ]+?)\??$/i;
function currency(said: string | undefined): string | null {
  const x = (said ?? '').trim().toLowerCase();
  if (!x) return null;
  return SIGNS[x] ?? (CODES.has(x.toUpperCase()) ? x.toUpperCase() : Object.hasOwn(NAMES, x) ? NAMES[x]! : Object.hasOwn(NAMES, x.replace(/s$/, '')) ? NAMES[x.replace(/s$/, '')]! : null);
}
/** One money into another, whether or not there is a rate for it yet. */
export function moneyAsked(q: string): { amount: number; from: string; to: string } | null {
  const m = MONEY.exec(q.trim());
  if (!m) return null;
  const from = currency(m[1] ?? m[4]);
  const to = currency(m[5]);
  const amount = Number(m[2]!.replace(/,/g, '')) * ({ k: 1e3, m: 1e6 }[(m[3] ?? '').toLowerCase()] ?? 1);
  return from && to && from !== to && Number.isFinite(amount) ? { amount, from, to } : null;
}
const inMoney = (v: number, c: string): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol' }).format(v);
function money(q: string, list: MoneyRates | null): Answer | null {
  const asked = moneyAsked(q);
  const from = asked && list?.rates[asked.from];
  const to = asked && list?.rates[asked.to];
  if (!asked || !from || !to) return null;
  const answer = `${inMoney((asked.amount / from) * to, asked.to)}${/^(USD|CAD|AUD|HKD|SGD|NZD|MXN)$/.test(asked.to) ? ` ${asked.to}` : ''}`;
  const day = new Date(`${list!.date}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  return { answer, note: `${inMoney(asked.amount, asked.from)} ${asked.from} · ${list!.source} rate, ${day}`, icon: 'money', button: 'Copy', copy: answer };
}

/* ---- timers ---- */

const PER = { h: 3600, m: 60, s: 1 } as const;
export function seconds(words: string): number {
  let s = 0;
  for (const m of words.matchAll(/(\d+(?:\.\d+)?)\s*(h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)\b/gi)) s += Number(m[1]) * PER[m[2]![0]!.toLowerCase() as keyof typeof PER];
  return Math.round(s);
}
const LONGEST = 7 * 86_400;

export function answerTo(q: string, o: { rates?: MoneyRates | null; now?: Date; here?: string } = {}): Answer | null {
  const t = q.trim();
  if (!t || t.length > 200) return null;
  const rate = money(t, o.rates ?? null);
  if (rate) return rate;

  let m = /^(?:set\s+)?(?:an?\s+)?(?:(.+?)\s+)?timer(?:\s+(?:for|of))?\s+(.+)$/i.exec(t) ?? /^(?:set\s+)?(?:an?\s+)?()(\d.*?)\s+timer$/i.exec(t);
  const long = m ? seconds(m[2]!) : 0;
  if (m && long > 0 && long <= LONGEST) {
    const name = (m[1] ?? '').replace(/^(set|start|a)\s*/i, '');
    return { answer: lengthWords(long), title: `Start a ${lengthWords(long)} timer`, note: 'Counts down in the top bar', icon: 'clock', button: 'Start', timer: { seconds: long, name: name || 'Timer' } };
  }
  m = /^remind me in\s+((?:\d+(?:\.\d+)?\s*[a-z]+\s*)+?)\s*(?:to|about)\s+(.+)$/i.exec(t);
  const wait = m ? seconds(m[1]!) : 0;
  if (m && wait > 0 && wait <= LONGEST) {
    const what = m[2]![0]!.toUpperCase() + m[2]!.slice(1);
    return { answer: what, title: `Remind me in ${lengthWords(wait)}`, note: what, icon: 'clock', button: 'Remind Me', timer: { seconds: wait, name: what } };
  }
  m = /^(?:what(?:'s|’s| is)?\s+)?(?:the\s+)?time\s+(?:is it\s+)?(?:in|at)\s+([a-z ]+?)\??$/i.exec(t);
  const place = m ? timeIn(m[1]!, o.now ?? new Date(), o.here ?? Intl.DateTimeFormat().resolvedOptions().timeZone) : null;
  if (place) return place;

  m = /^(-?[\d,.]+)\s*(?:°\s*|degrees?\s+)?(c|f|celsius|fahrenheit)\s+(?:in|to|as)\s+(?:°\s*)?(c|f|celsius|fahrenheit)$/i.exec(t);
  if (m) {
    const n = Number(m[1]!.replace(/,/g, ''));
    const [from, to] = [m[2]![0]!.toUpperCase(), m[3]![0]!.toUpperCase()];
    if (from !== to && Number.isFinite(n)) {
      const answer = `${plain(Number((from === 'C' ? (n * 9) / 5 + 32 : ((n - 32) * 5) / 9).toFixed(1)))} °${to}`;
      return { answer, note: `${n} °${from}`, icon: 'swap', button: 'Copy', copy: answer };
    }
  }
  m = /^(-?[\d,.]+)\s*([a-z/. ]+?)\s+(?:in|to|as)\s+([a-z/. ]+)$/i.exec(t);
  if (m) {
    const n = Number(m[1]!.replace(/,/g, ''));
    const from = unit(m[2]!.trim());
    const to = unit(m[3]!.trim());
    if (from && to && from.kind === to.kind && Number.isFinite(n)) {
      const answer = `${plain((n * from.by) / to.by)} ${m[3]!.trim()}`;
      return { answer, note: `${m[1]} ${m[2]!.trim()}`, icon: 'swap', button: 'Copy', copy: answer };
    }
  }
  const v = sum(t);
  if (v === null) return null;
  const answer = /\$/.test(t) ? `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : plain(v);
  return { answer, note: t, icon: 'equals', button: 'Copy', copy: answer };
}
