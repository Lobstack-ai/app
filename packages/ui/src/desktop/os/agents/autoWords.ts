import type { Trigger, TriggerSource } from '@harness/core';
import { cronToEnglish } from '../../../lib/cron.js';

/** Automations in the design's words: what is typed, what it says back, and the schedule or event under it. */

export const DAYS: ReadonlyArray<readonly [id: string, words: string, cron: string]> = [
  ['weekday', 'Every Weekday', '1-5'],
  ['day', 'Every Day', '*'],
  ['1', 'Every Monday', '1'],
  ['2', 'Every Tuesday', '2'],
  ['3', 'Every Wednesday', '3'],
  ['4', 'Every Thursday', '4'],
  ['5', 'Every Friday', '5'],
  ['6', 'Every Saturday', '6'],
  ['0', 'Every Sunday', '0'],
];
/** "8:15 AM" from hours as a number. */
export const clock = (h: number): string => {
  const m = Math.round((h % 1) * 60);
  return `${Math.floor(h) % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const TIMES: ReadonlyArray<readonly [string, string]> = Array.from({ length: 96 }, (_, i) => [String(i / 4), clock(i / 4)] as const);

export const cronOf = (days: string, h: number): string => `${Math.round((h % 1) * 60)} ${Math.floor(h)} * * ${DAYS.find(([id]) => id === days)?.[2] ?? '*'}`;
/** The two pickers' answer, or null for a schedule they can't say. */
export function readCron(cron: string | null): { days: string; h: number } | null {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(cron?.trim() ?? '');
  const day = m ? DAYS.find(([, , c]) => c === m[3] || (m[3] === '7' && c === '0')) : undefined;
  if (!m || !day || Number(m[1]) % 15 !== 0) return null;
  return { days: day[0], h: Number(m[2]) + Number(m[1]) / 60 };
}

const NAMES = /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|^(January|February|March|April|May|June|July|August|September|October|November|December)\b|^I\b/;
export const low1 = (s: string): string => (/^[A-Z][a-z' ]/.test(s) && !NAMES.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
export const up1 = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "Every Friday at 4, list what's still open": the whole thing said in one go. */
export function readWords(raw: string): { days: string; h: number; do: string } | null {
  const m = /^every\s+(weekday|day|morning|evening|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s?(?:\s+at\s+(\d{1,2})(?::(\d\d))?\s*(am|pm)?|\s+at\s+(noon))?\s*,\s*(\S.*)$/i.exec(raw.trim().replace(/\.$/, ''));
  if (!m) return null;
  const k = m[1]!.toLowerCase();
  const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  let h = m[5] ? 12 : m[2] ? Number(m[2]) + Math.round(Number(m[3] ?? 0) / 15) / 4 : k === 'evening' ? 18 : 8;
  if (/p/i.test(m[4] ?? '') && h < 12) h += 12;
  else if (/a/i.test(m[4] ?? '') && h >= 12) h -= 12;
  /* "At 4" is the afternoon: nobody asks for the small hours without saying so. */
  else if (!m[4] && !m[5] && m[2] && h >= 1 && h < 6) h += 12;
  if (h >= 24) return null;
  return { days: k === 'weekday' ? 'weekday' : names.includes(k) ? String(names.indexOf(k)) : 'day', h, do: m[6]! };
}

/** "Every weekday at 8 AM" */
export const whenWords = (days: string, h: number): string => `${low1Every(DAYS.find(([id]) => id === days)?.[1] ?? 'Every Day')} at ${clock(h).replace(':00', '')}`;
const low1Every = (s: string): string => s.replace(/Weekday|Day\b/, (x) => x.toLowerCase());

/** Whether what it was asked to do is something that always stops for a yes. */
export const asksFirst = (words: string): boolean => /\b(send|post|reply|email|message|pay|buy|book|delete|remove|publish|invite|refund|cancel)\b/i.test(words) && !/\bdraft/i.test(words);

/* ---- something happens ---- */

export type EventKey = string;
/** What can start an agent, in a person's words. GitHub's own list comes from the service. */
export const EVENTS: ReadonlyArray<readonly [key: EventKey, words: string]> = [
  ['folder', 'A file lands in a folder'],
  ['table', 'A table gets a new row'],
  ['web', 'A web page changes'],
  ['connector', 'Something changes in an app'],
  ['app:run_failed', 'An agent’s job fails'],
  ['app:approval_waiting', 'An approval has waited too long'],
  ['app:spend_over', 'Spending today passes an amount'],
  ['webhook', 'Something is sent to a web address'],
];
export const sourceOf = (key: EventKey): TriggerSource => key.split(':')[0] as TriggerSource;
export const firstConfig = (key: EventKey): Record<string, unknown> => {
  switch (key) {
    case 'folder':
      return { path: '', glob: '**/*', change: 'both' };
    case 'table':
      return { tableId: '', change: 'added' };
    case 'web':
      return { url: '' };
    case 'connector':
      return { connectorId: '', tool: '' };
    case 'webhook':
      return { signature: 'none' };
    default:
      return key.startsWith('app:') ? { event: key.slice(4) } : {};
  }
};
export const keyOf = (t: Pick<Trigger, 'source' | 'kind' | 'config'>): EventKey => (t.source === 'github' ? `github:${t.kind}` : t.source === 'app' ? `app:${String(t.config.event ?? 'run_failed')}` : t.source);

/** A schedule's title on its row: "Every weekday at 7 AM, post the sales summary". */
export const routineTitle = (r: { name: string; scheduleCron: string | null }): string => {
  const at = readCron(r.scheduleCron);
  const when = at ? whenWords(at.days, at.h) : r.scheduleCron ? cronToEnglish(r.scheduleCron) : null;
  return !when ? r.name : /^every\b/i.test(r.name) ? r.name : `${when}, ${low1(r.name)}`;
};

/** "tomorrow, 7:00 AM", "Friday, 8:00 AM", "Jan 4, 8:00 AM" */
export function soon(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  const day = days <= 0 ? 'today' : days === 1 ? 'tomorrow' : days < 7 ? d.toLocaleDateString(undefined, { weekday: 'long' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${day}, ${clock(d.getHours() + d.getMinutes() / 60)}`;
}

/** What starts it, the way a person says it: "a PDF lands in Invoices". `named`: a connection, a table or an agent, by id. */
export function eventWords(t: Pick<Trigger, 'source' | 'kind' | 'config' | 'repoFilter'>, named: { app?: string | undefined; table?: string | undefined; agent?: string | undefined; github?: string | undefined }): string {
  const c = t.config;
  const verb = c.change === 'added' ? 'is new' : c.change === 'changed' ? 'changes' : 'is new or changes';
  switch (t.source) {
    case 'folder': {
      const kind = /\*\.(\w+)$/.exec(String(c.glob ?? ''))?.[1];
      const folder = String(c.path ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? 'a folder';
      return `a ${kind ? `${kind.toUpperCase()} ` : ''}file in ${folder} ${verb}`;
    }
    case 'table':
      return `a row in ${named.table ?? 'a table'} ${verb}`;
    case 'web':
      return `${String(c.url ?? 'a page').replace(/^https?:\/\/(www\.)?/, '')} changes`;
    case 'connector':
      return `something changes in ${named.app ?? 'an app'}`;
    case 'app':
      return c.event === 'spend_over' ? `spending today passes $${String(c.dollars ?? 5)}` : c.event === 'approval_waiting' ? `an approval${named.agent ? ` for ${named.agent}` : ''} has waited ${String(c.minutes ?? 15)} minutes` : `${named.agent ?? 'an agent'}’s job fails`;
    case 'webhook':
      return 'something arrives at its web address';
    case 'github':
      return `${low1(named.github ?? 'something happens on GitHub')}${t.repoFilter ? ` in ${t.repoFilter.split('/').at(-1)!}` : ''}`;
  }
}
