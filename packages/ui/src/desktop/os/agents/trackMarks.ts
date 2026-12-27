import { actionClass, type Approval, type FeedbackEvent, type Id } from '@harness/core';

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

const DAYS_90 = 90 * 86_400_000;
export function marksOf(botId: Id, approvals: readonly Approval[], edits: readonly FeedbackEvent[], now = Date.now()): Mark[] {
  const fresh = (at: string): boolean => now - Date.parse(at) < DAYS_90;
  const out: Mark[] = [];
  for (const a of approvals) {
    if (a.botId !== botId || a.decidedBy !== 'person' || (a.state !== 'granted' && a.state !== 'denied')) continue;
    const at = a.decidedAt ?? a.createdAt;
    if (fresh(at)) out.push({ id: a.id, at, kind: kindOf(a), words: a.intention, how: a.state === 'granted' ? 'same' : 'no', runId: a.runId });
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
export const kept = (marks: readonly Mark[]): string => {
  const same = marks.filter((m) => m.how === 'same').length;
  return marks.length === 1 ? HOW[marks[0]!.how] : same === marks.length ? `All ${same} as they were` : `${same} of ${marks.length} as they were`;
};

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
