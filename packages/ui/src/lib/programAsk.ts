import { cameFromLine, type Approval, type CameFrom, type ProgramAsk } from '@harness/core';
import { parseJsonObject } from './format.js';

/**
 * A program's request, for every screen that shows one: exactly what a yes
 * does, worked out by the daemon from the code, each part of it with where it
 * came from, and what the program says about it, kept apart.
 */
export interface Part {
  label: string;
  value: string;
  /** "From an email from ana@oak.example" */
  from: string | null;
}
export interface Doing {
  act: string;
  /** "Pay Ben Oak $40.00" */
  title: string;
  parts: Part[];
  /** The words that would go out, whole. */
  words: string | null;
  /** The program's own question. */
  says: string | null;
  /** The money, when it pays. */
  usd: number | null;
  firstTime: boolean;
  list: ProgramAsk['list'] | null;
}

/** For each act, its parts in order: its place in the act, its label, and what the language calls it when it says where it came from. */
const PARTS: Record<string, Array<[at: number, label: string, came: string]>> = {
  'pay.send': [[0, 'To', 'Who gets it'], [1, 'Amount', 'How much'], [2, 'Note', 'The note']],
  'mail.send': [[0, 'To', 'Who it goes to'], [1, 'Subject', '']],
  'web.read': [[0, 'Address', 'The address']],
  'web.send': [[0, 'Address', 'The address']],
  'calendar.invite': [[0, 'To', 'Who is invited'], [1, 'Event', 'The event'], [2, 'Day', ''], [3, 'Time', '']],
  'calendar.remove': [[0, 'Event', 'The event'], [1, 'Day', '']],
  'files.write': [[0, 'File', 'Which file']],
  'files.delete': [[0, 'File', 'Which file']],
};
/** What goes out, and where the words of it came from. */
const WORDS: Record<string, [at: number, label: string, came: string]> = {
  'mail.send': [2, 'What it says', 'What it says'],
  'web.send': [1, 'What is sent', 'What is sent'],
  'files.write': [1, 'What goes in it', 'What goes in it'],
};

const usdOf = (s: string | undefined): number | null => {
  const n = Number((s ?? '').replace(/[$,\s]/g, ''));
  return s && Number.isFinite(n) ? n : null;
};

/** "From an email from ana@oak.example", then "From the same email". */
function saying(): (words: string | undefined) => string | null {
  const seen = new Set<string>();
  return (words) => {
    if (!words) return null;
    if (!seen.has(words)) return seen.add(words), `From ${words}`;
    return `From the same ${/^(?:an?|the) (email|file|page|answer)\b/.exec(words)?.[1] ?? 'place'}`;
  };
}

const hostOf = (address: string): string => /^(?:https?:\/\/)?([^/?#\s]+)/i.exec(address)?.[1] ?? address;

const has = (d: Record<string, unknown> | null): d is { program: ProgramAsk; cameFrom?: CameFrom[] } => typeof (d?.['program'] as ProgramAsk | undefined)?.act?.do === 'string';

/** Null when no program asked, or when a yes does more than one thing, which takes a card that says all of it. */
export function doingOf(a: Pick<Approval, 'detailJson'>): Doing | null {
  const d = parseJsonObject(a.detailJson ?? '');
  if (!has(d)) return null;
  const { does, says, act, firstTime, list } = d.program;
  const from = saying();
  const came = d.cameFrom ?? [];
  const wordsOf = (what: string): string | undefined => (what ? came.find((c) => c.what === what)?.words : undefined);
  const args = act!.args;
  const parts: Part[] = (PARTS[act!.do] ?? []).flatMap(([at, label, what]) => (args[at] ? [{ label, value: args[at]!, from: from(wordsOf(what)) }] : []));
  const w = WORDS[act!.do];
  const words = w ? (args[w[0]] ?? null) : null;
  let title = does;
  if (act!.do === 'web.read' && parts[0]?.from) {
    const src = wordsOf('The address')!;
    title = `Open ${hostOf(args[0]!)} with something ${/^the file /.test(src) ? 'from your files' : 'it read'}`;
    parts[0].from = `It has something from ${src} in it. Opening it tells the website`;
  }
  if (firstTime && parts[0]) parts[0].from = [parts[0].from, 'You haven’t paid them before'].filter(Boolean).join('. ');
  if (w && wordsOf(w[2])) parts.push({ label: 'Its words', value: `Written with ${wordsOf(w[2])!}`, from: null });
  return { act: act!.do, title, parts, words, says: says && says !== does ? says : null, usd: act!.do === 'pay.send' ? usdOf(args[1]) : null, firstTime: firstTime === true, list: list ?? null };
}

/** Why it is a card at all, without where its parts came from: those are beside the parts. */
export function whyOnly(a: Pick<Approval, 'detailJson'>, line: string | undefined): string | null {
  const d = parseJsonObject(a.detailJson ?? '');
  const came = has(d) ? cameFromLine(d.cameFrom ?? []) : null;
  return (line && came ? line.replace(came, '').replace(/\.\s*$/, '') : line) || null;
}

/** Requests as cards: the ones a program asked about together are one, where the first of them was. */
export function asCards(all: readonly Approval[]): Approval[][] {
  const lists = new Map<string, Approval[]>();
  const out: Approval[][] = [];
  for (const a of all) {
    const id = a.state === 'pending' ? doingOf(a)?.list?.id : undefined;
    const there = id ? lists.get(id) : undefined;
    if (there) {
      there.push(a);
      continue;
    }
    const card = [a];
    if (id) lists.set(id, card);
    out.push(card);
  }
  for (const l of lists.values()) l.sort((a, b) => doingOf(a)!.list!.at - doingOf(b)!.list!.at);
  return out;
}

const money = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const total = (items: readonly Doing[]): number | null => (items.every((x) => x.usd !== null) ? items.reduce((n, x) => n + Math.round(x.usd! * 100), 0) / 100 : null);

/** For each act on a list: what several are called, and the word on the button. */
const MANY: Record<string, [title: (n: number, people: boolean) => string, yes: string]> = {
  'pay.send': [(n, people) => (people ? `Pay ${n} people` : `Make ${n} payments`), 'Pay'],
  'mail.send': [(n, people) => (people ? `Email ${n} people` : `Send ${n} emails`), 'Send'],
  'calendar.invite': [(n) => `Send ${n} invites`, 'Send'],
  'files.delete': [(n) => `Delete ${n} files`, 'Delete'],
  'files.write': [(n) => `Save ${n} files`, 'Save'],
  'web.read': [(n) => `Open ${n} pages`, 'Open'],
};
/** "Pay 4 people, $1,072.50 in all". */
export function listTitle(items: readonly Doing[]): string {
  if (items.length === 1) return items[0]!.title;
  const act = items[0]!.act;
  const people = new Set(items.map((x) => x.parts[0]?.value.toLowerCase())).size === items.length;
  const sum = total(items);
  const words = items.every((x) => x.act === act) ? MANY[act]?.[0](items.length, people) : undefined;
  return `${words ?? `Do ${items.length} things`}${sum !== null ? `, ${money(sum)} in all` : ''}`;
}
/** "Pay 3, $172.50": always how many, and how much. */
export function listYes(items: readonly Doing[], chosen: readonly Doing[]): string {
  if (chosen.length === 0) return 'Choose at Least One';
  const act = items[0]!.act;
  const word = items.every((x) => x.act === act) ? (MANY[act]?.[1] ?? 'Approve') : 'Approve';
  const sum = total(chosen);
  return `${word} ${chosen.length}${sum !== null ? `, ${money(sum)}` : ''}`;
}
/** One row: who or what, then the one thing worth seeing without opening it. */
export function rowOf(x: Doing): { who: string; end: string | null; from: string | null } {
  const [first, second] = x.parts;
  if (!first) return { who: x.title, end: null, from: null };
  return { who: first.value, end: second && (x.act === 'pay.send' || x.act === 'mail.send') ? second.value : null, from: first.from };
}
/** What a no came to, once it is said. */
export const notDone = (act: string): string => ({ 'pay.send': 'Not paid', 'mail.send': 'Not sent', 'web.send': 'Not sent', 'calendar.invite': 'Not sent', 'web.read': 'Not opened', 'files.delete': 'Not deleted', 'files.write': 'Not saved' })[act] ?? 'Not done';

const HEADS: Record<string, string> = {
  'pay.send': 'pay',
  'mail.send': 'send an email',
  'web.read': 'open a website',
  'web.send': 'send something to a website',
  'calendar.invite': 'invite someone',
  'calendar.remove': 'take something off your calendar',
  'files.write': 'change a file',
  'files.delete': 'delete a file',
  'code.push': 'send its code to GitHub',
};
/** "Bills wants to pay", or null for an app's own action, which the card has better words for. */
export const wantsTo = (name: string, act: string): string | null => (HEADS[act] ? `${name} wants to ${HEADS[act]}` : null);
