import { actionClass, type Approval, type FeedbackEvent, type Id } from '@harness/core';
import { commandWords } from '../../../lib/commandWords.js';
import { humanTool, splitToolId } from '../../../lib/toolNames.js';

/** An agent's track record: one mark for each thing the person decided. */

export type MarkKind = 'pay' | 'mail' | 'ev' | 'push' | 'work';
export interface Mark {
  id: string;
  at: string;
  kind: MarkKind;
  words: string;
  /** As it was, changed first, or refused. */
  how: 'same' | 'edit' | 'no';
  runId: Id | null;
  was?: string;
  now?: string;
}
export const HOW: Record<Mark['how'], string> = { same: 'As it was', edit: 'You changed it', no: 'You said no' };

export function kindOf(a: Pick<Approval, 'kind' | 'target' | 'detail'>): MarkKind {
  if (a.kind === 'payment') return 'pay';
  if (a.kind === 'shell' || a.kind === 'write') return 'push';
  if (/calendar|invite|\bevent\b|booking/i.test(a.target)) return 'ev';
  const server = /^([\w-]+)[./]/.exec(a.target)?.[1] ?? null;
  return a.kind === 'mcp' && actionClass({ kind: a.kind, server, target: a.target, args: null, money: false }) === 'message_send' ? 'mail' : 'work';
}

/** Until 0.14.2 an outside agent's own question about one of our tools was asked too, so one yes was kept as two (`lobstack-a1b2c3: notion__update-page`). */
const TWICE = /^lobstack-[0-9a-f]{6}: /;
/** "Run notion-update-page on notion-hosted" is a tool's name, not what was done. */
function wordsOf(a: Approval): string {
  if (a.kind === 'shell') return commandWords(a.intention);
  const id = a.kind === 'mcp' && /^Run \S+ on \S+$/.test(a.intention) ? splitToolId(a.target) : null;
  return id ? humanTool(id.server, id.tool, a.state === 'granted' ? 'past' : 'ask') : a.intention;
}

const DAYS_90 = 90 * 86_400_000;
export function marksOf(botId: Id, approvals: readonly Approval[], edits: readonly FeedbackEvent[], now = Date.now()): Mark[] {
  const fresh = (at: string): boolean => now - Date.parse(at) < DAYS_90;
  const out: Mark[] = [];
  for (const a of approvals) {
    if (a.botId !== botId || a.decidedBy !== 'person' || (a.state !== 'granted' && a.state !== 'denied') || TWICE.test(a.intention)) continue;
    const at = a.decidedAt ?? a.createdAt;
    if (fresh(at)) out.push({ id: a.id, at, kind: kindOf(a), words: wordsOf(a), how: a.state === 'granted' ? 'same' : 'no', runId: a.runId });
  }
  for (const e of edits) {
    if (e.kind !== 'edit' || (e.botId !== null && e.botId !== botId) || !e.before || !e.after || !fresh(e.createdAt)) continue;
    out.push({ id: e.id, at: e.createdAt, kind: 'work', words: e.text.trim() || 'Something it wrote', how: 'edit', runId: e.runId ?? null, was: e.before, now: e.after });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** "You kept 26 of 28 as they were", and the rest in a line. */
export function summary(marks: readonly Mark[]): { title: string; rest: string } {
  const n = (how: Mark['how']): number => marks.filter((m) => m.how === how).length;
  const same = n('same');
  const rest = [n('edit') > 0 ? `you changed ${n('edit')} first` : '', n('no') > 0 ? `you said no to ${n('no')}` : ''].filter(Boolean).join(', ');
  const few = marks.length < 5;
  return {
    title: few ? `Too early to say. ${marks.length === 1 ? 'One decision' : `${marks.length} decisions`} so far` : same === marks.length ? `You kept all ${same} as they were` : `You kept ${same} of ${marks.length} as they were`,
    rest: rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : few ? 'It takes a few more before this says anything' : 'You haven’t changed or refused anything',
  };
}
/** One bar: an hour, a day or a week of them. */
export interface Span {
  from: number;
  label: string;
  /** Under it, where there is room to say so. */
  tick: string | null;
  marks: Mark[];
}
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Oldest first, up to now, and no wider than what there is: hours in a first day, then days, then 13 weeks. */
export function spans(marks: readonly Mark[], now = Date.now(), locale?: string): Span[] {
  const oldest = Math.min(now, ...marks.map((m) => Date.parse(m.at)));
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  const say = (t: number, o: Intl.DateTimeFormatOptions): string => new Date(t).toLocaleString(locale, o);
  const date = (t: number): string => say(t, { month: 'short', day: 'numeric' });
  const cut = (n: number, size: number, end: number, label: (from: number, last: boolean) => string, tick: (from: number, i: number) => string | null): Span[] =>
    Array.from({ length: n }, (_, i) => {
      const from = end - (n - i) * size;
      return { from, label: label(from, i === n - 1), tick: tick(from, i), marks: marks.filter((m) => Date.parse(m.at) >= from && Date.parse(m.at) < from + size) };
    });
  const wide = (size: number, end: number, least: number): number => Math.max(least, Math.ceil((end - oldest) / size));
  const nextHour = new Date(now).setMinutes(60, 0, 0);
  const every = (n: number, i: number): boolean => (n - 1 - i) % Math.ceil(n / 5) === 0;
  if (now - oldest < 23 * HOUR) {
    const n = wide(HOUR, nextHour, 8);
    return cut(n, HOUR, nextHour, (t) => say(t, { hour: 'numeric' }), (t, i) => (every(n, i) ? say(t, { hour: 'numeric' }) : null));
  }
  if (oldest >= midnight - 14 * DAY) {
    const n = wide(DAY, midnight, 7);
    return cut(n, DAY, midnight, (t, last) => (last ? 'Today' : date(t + HOUR)), (t, i) => (i === n - 1 ? 'Today' : every(n, i) ? date(t + HOUR) : null));
  }
  return cut(13, 7 * DAY, midnight, (t, last) => (last ? 'This week' : `${date(t + HOUR)} to ${date(t + 7 * DAY - HOUR)}`), (t, i) => (i === 12 ? 'This week' : i % 3 === 0 ? date(t + HOUR) : null));
}

export type Piece = { words: string; changed: boolean };
/** Two versions, word by word: what was taken out of the first, and what was put into the second. */
export function compare(a: string, b: string): { was: Piece[]; now: Piece[] } {
  const A = a.split(/\s+/).filter(Boolean);
  const B = b.split(/\s+/).filter(Boolean);
  if (A.length * B.length > 400_000) return { was: [{ words: a, changed: false }], now: [{ words: b, changed: false }] };
  const M = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) M[i]![j] = A[i] === B[j] ? M[i + 1]![j + 1]! + 1 : Math.max(M[i + 1]![j]!, M[i]![j + 1]!);
  const ka = A.map(() => true);
  const kb = B.map(() => true);
  let run: Array<[number, number]> = [];
  /* One word alone in the middle of a change is not worth keeping. */
  const end = (): void => {
    if (run.length > 1) for (const [x, y] of run) { ka[x] = false; kb[y] = false; }
    run = [];
  };
  for (let i = 0, j = 0; i < A.length && j < B.length; ) {
    if (A[i] === B[j]) run.push([i++, j++]);
    else {
      end();
      if (M[i + 1]![j]! >= M[i]![j + 1]!) i++;
      else j++;
    }
  }
  end();
  const say = (W: string[], k: boolean[]): Piece[] => {
    const out: Piece[] = [];
    W.forEach((w, x) => {
      const last = out.at(-1);
      if (last && last.changed === k[x]) last.words += ` ${w}`;
      else out.push({ words: w, changed: k[x]! });
    });
    return out;
  };
  return { was: say(A, ka), now: say(B, kb) };
}
