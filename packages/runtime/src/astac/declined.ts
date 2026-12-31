/**
 * What the person said no to, for the agent that improves the others (language
 * `workshop.declined`), when they let it look.
 *
 * It comes from the runs that are kept (pastRuns.ts), so what isn't kept can't
 * be read, and never from the newest third: those are what a new version is
 * judged on, and its author mustn't have seen them. Only noes by a person are
 * in it, never a yes and never a rule's no. Whatever looks like a password or
 * a card or account number is taken out first.
 *
 * Whether it may look is the person's: standing, for the agents they picked,
 * or once, on a card. Both are kept on this computer (`<dir>/declined.json`),
 * where no agent's tools reach.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DeclinedChoice, DeclinedRead } from '@harness/core';
import { pastRuns } from './pastRuns.js';
import { split } from './rehearse.js';

export interface DeclinedAction {
  day: string;
  question: string;
  about: string;
  /** What the person said with their no, or empty. */
  why: string;
}

/** The most one look gives. */
const MOST = 30;
const MOST_LETTERS = 600;
/** More than is given, so a number is never cut in half before it is looked for. */
const MOST_READ = 4_000;
const MOST_LOG = 20;

const OFF: DeclinedChoice = { on: false, from: [], days: 30 };
interface Kept {
  choice: DeclinedChoice;
  read: DeclinedRead[];
}

const fileOf = (dir: string): string => join(dir, 'declined.json');

function all(dir: string): Record<string, Kept> {
  if (!existsSync(fileOf(dir))) return {};
  try {
    const v = JSON.parse(readFileSync(fileOf(dir), 'utf8')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Kept>) : {};
  } catch {
    /* Can't be read, so nothing was allowed. */
    return {};
  }
}

function write(dir: string, all: Record<string, Kept>): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${fileOf(dir)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
  renameSync(tmp, fileOf(dir));
}
const put = (dir: string, reader: string, k: Kept): void => write(dir, { ...all(dir), [reader]: k });

/** What the person chose for one agent that reads, and what it has read. */
export function declinedKept(dir: string, reader: string): Kept {
  const a = all(dir);
  const k = Object.hasOwn(a, reader) ? a[reader]! : null;
  const c = k?.choice;
  return {
    choice: { on: c?.on === true, from: Array.isArray(c?.from) ? c.from.map(String) : [], days: c?.days === null ? null : Number.isInteger(c?.days) && c!.days! > 0 ? c!.days : OFF.days },
    read: Array.isArray(k?.read) ? k.read : [],
  };
}

export function chooseDeclined(dir: string, reader: string, choice: DeclinedChoice): void {
  put(dir, reader, { ...declinedKept(dir, reader), choice });
}

/** What was chosen goes with the agent, so another of the same name starts at no. */
export function pruneDeclined(dir: string, here: ReadonlySet<string>): void {
  const a = all(dir);
  const gone = Object.entries(a).some(([n, k]) => !here.has(n) || (k.choice?.from ?? []).some((x) => !here.has(x)));
  if (gone) write(dir, Object.fromEntries(Object.entries(a).filter(([n]) => here.has(n)).map(([n, k]) => [n, { ...k, choice: { ...k.choice, from: (k.choice?.from ?? []).filter((x) => here.has(x)) } }])));
}

export function noteDeclinedRead(dir: string, reader: string, r: DeclinedRead): void {
  const k = declinedKept(dir, reader);
  put(dir, reader, { ...k, read: [r, ...k.read].slice(0, MOST_LOG) });
}

/** The version it wrote after looking was installed. */
export function noteDeclinedUsed(dir: string, reader: string, at: string, who: string, version: number): void {
  const k = declinedKept(dir, reader);
  put(dir, reader, { ...k, read: k.read.map((r) => (r.at === at && r.who === who ? { ...r, version } : r)) });
}

const DATE = /^\d{4}-\d\d-\d\d(?: \d{1,4})?$/;

/** Without anything that looks like a password, or a card or account number. */
export function withoutNumbers(t: string): string {
  return t
    .replace(/\[card ending \d{4}\]/g, '[number hidden]')
    .replace(/\b(pass ?(?:word|code|phrase)|pin|cvv|cvc|security code|one[- ]time code|verification code|log ?in code)\b(\s*(?:is|was|:|=|-)?\s*)("[^"]*"|“[^”]*”|\S+)/gi, (_, what: string, sep: string) => `${what}${sep || ' '}[hidden]`)
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, '[number hidden]')
    .replace(/\d(?:[ .-]?\d){7,}/g, (n) => (DATE.test(n) ? n : '[number hidden]'));
}

/** What `who` was told no to, newest first, as an agent may read it. `redact`: the workspace's own, for saved secrets. */
export function declinedOf(dir: string, who: string, days: number | null, now: Date, redact: (s: string) => string = (s) => s): DeclinedAction[] {
  const since = days === null ? null : new Date(now.getTime() - days * 86_400_000).toISOString();
  const clean = (s: string): string => {
    const t = withoutNumbers(redact(s).slice(0, MOST_READ)).replace(/\s+/g, ' ').trim();
    return t.length > MOST_LETTERS ? `${t.slice(0, MOST_LETTERS)}…` : t;
  };
  const out: DeclinedAction[] = [];
  for (const run of split(pastRuns(dir, who)).practice) {
    if (since !== null && run.at < since) continue;
    for (const e of run.journal) {
      if (out.length >= MOST) return out;
      if ('ask' in e) {
        if (!e.yes && !e.rule) out.push({ day: run.day, question: clean(e.ask), about: clean((e.about ?? []).join('; ')), why: clean(e.why ?? '') });
      } else if ('denied' in e) out.push({ day: run.day, question: '', about: clean(`${e.do} ${(e.with ? Object.values(e.with) : e.args).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ')}`), why: clean(e.why ?? '') });
    }
  }
  return out;
}
