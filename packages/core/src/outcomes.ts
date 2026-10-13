/**
 * How each run turned out, and how a bot is doing (bots that learn, phase 1;
 * docs/specs/bots-that-learn.md).
 *
 * DERIVED, NOT REPORTED. Every outcome here is worked out from rows that
 * already exist -- the run's status and error, its tool calls, its approvals,
 * the feedback that names it, and whether a person answered it. Nothing asks
 * the bot how it went, and nothing is guessed from the prose of a reply: a
 * bot that says "done!" over a failed tool call is a failed run.
 *
 * The rules live in one pure function so the daemon, the backfill and the
 * tests cannot disagree about what "finished" means.
 */

import type { ApprovalState, IsoDate, RunStatus } from './domain.js';
import type { FeedbackKind } from './taste.js';

export type RunOutcome =
  /** Done, with no denial and nothing the person had to change. */
  | 'finished'
  /** Done, but the person edited the output or corrected the bot. */
  | 'finished_with_changes'
  /** The person (or the bot's own approval setting) said no to something it asked to do. */
  | 'denied'
  /** An error, or the last tool it called failed. */
  | 'failed'
  /** Stopped by the person, or by the round limit. */
  | 'stopped'
  /** It asked the person something and nobody answered within a day. */
  | 'abandoned';

export const RUN_OUTCOMES: readonly RunOutcome[] = ['finished', 'finished_with_changes', 'denied', 'failed', 'stopped', 'abandoned'];

/** How long a question may go unanswered before the run that asked it counts as abandoned. */
export const ABANDON_AFTER_MS = 24 * 60 * 60 * 1000;

/** Feedback that means the person had to change what the bot did. */
export const CHANGE_KINDS: ReadonlySet<FeedbackKind> = new Set<FeedbackKind>(['edit', 'correction', 'reject']);

/** The words the runtime ends a turn with when it runs out of tool rounds (runtime/src/lobstack.ts `wrapUp`). */
const ROUND_LIMIT = /\bof its tool rounds\b/i;

/** `ask_human`, however an engine prefixes it. */
export function isAskHuman(tool: string): boolean {
  return tool === 'ask_human' || /(^|[_./:-])ask_human$/.test(tool);
}

export interface OutcomeRun {
  status: RunStatus;
  error: string | null;
  endedAt: IsoDate | null;
}

export interface OutcomeContext {
  /** When a person first wrote in the run's thread after it ended, or null. */
  repliedAt: IsoDate | null;
  /** Now, as an ISO instant. A parameter so the rule is testable without a clock. */
  now: IsoDate;
}

/**
 * The outcome of one run, or null while it cannot be known yet: the run is
 * still going, or it asked the person something less than a day ago and
 * nobody has answered.
 *
 * In order, the first that applies:
 *
 *   1. failed      the run failed -- except running out of tool rounds, which is stopped
 *   2. stopped     the person stopped it
 *   3. denied      any approval it asked for was denied
 *   4. failed      the last tool call that returned, failed
 *   5. abandoned   it asked the person something (`ask_human`, or a blocked run) and
 *                  nobody wrote in the thread within a day; null until the day is up
 *   6. finished_with_changes   the person edited its output, corrected it, or sent a job back
 *   7. finished
 *
 * Tool calls are in the order they were made. A call that never returned
 * (`ok` null, interrupted) is not "the last tool".
 */
export function classifyOutcome(
  run: OutcomeRun,
  toolCalls: ReadonlyArray<{ tool: string; ok: boolean | null }>,
  approvals: ReadonlyArray<{ state: ApprovalState }>,
  feedback: ReadonlyArray<{ kind: FeedbackKind }>,
  ctx: OutcomeContext,
): RunOutcome | null {
  if (!run.endedAt) return null;
  if (run.status === 'queued' || run.status === 'running' || run.status === 'awaiting_approval') return null;

  if (run.status === 'failed') return ROUND_LIMIT.test(run.error ?? '') ? 'stopped' : 'failed';
  if (run.status === 'cancelled') return 'stopped';
  if (approvals.some((a) => a.state === 'denied')) return 'denied';

  const returned = toolCalls.filter((c) => c.ok !== null);
  if (returned.length > 0 && returned[returned.length - 1]!.ok === false) return 'failed';

  const asked = run.status === 'blocked' || toolCalls.some((c) => isAskHuman(c.tool));
  if (asked && !ctx.repliedAt) {
    const waited = Date.parse(ctx.now) - Date.parse(run.endedAt);
    return waited >= ABANDON_AFTER_MS ? 'abandoned' : null;
  }

  if (feedback.some((f) => CHANGE_KINDS.has(f.kind))) return 'finished_with_changes';
  return 'finished';
}

/* ------------------------------------------------------------------ */
/* Days                                                                */
/* ------------------------------------------------------------------ */

/** A calendar day on this computer's clock, `YYYY-MM-DD`. The scorecard's unit. */
export type DayKey = string;

const pad = (n: number): string => String(n).padStart(2, '0');

/** The local day an instant falls on. Local, like Spend's month: "today" means the person's today. */
export function localDay(iso: IsoDate | Date): DayKey {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** `[start, end)` of a local day, as ISO instants -- what a range query on stored timestamps needs. */
export function dayRange(day: DayKey): { from: IsoDate; to: IsoDate } {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return { from: new Date(y, m - 1, d).toISOString(), to: new Date(y, m - 1, d + 1).toISOString() };
}

/** A day `n` days after (or before, for negative `n`) another. Calendar arithmetic, so a DST change cannot skip a day. */
export function addDays(day: DayKey, n: number): DayKey {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/* ------------------------------------------------------------------ */
/* The scorecard                                                       */
/* ------------------------------------------------------------------ */

/**
 * One bot's day (migration 42, `bot_score_day`). Runs are counted on the day
 * they ended; feedback on the day it was given; approvals on the day they
 * were decided. Dry runs are tests and are not counted.
 */
export interface BotScoreDay {
  botId: string;
  day: DayKey;
  /** Runs with an outcome. A run still waiting on an answer is not counted yet. */
  runs: number;
  finished: number;
  finishedWithChanges: number;
  denied: number;
  failed: number;
  stopped: number;
  abandoned: number;
  /** Approvals a person decided, yes or no. */
  approvals: number;
  /** Approved and sent exactly as the bot drafted it (`sent_unedited`). */
  approvedUnedited: number;
  /** Edits, corrections and jobs sent back. */
  corrections: number;
  thumbsUp: number;
  thumbsDown: number;
  costUsd: number;
  /** Wall-clock minutes the bot's runs took. */
  activeMinutes: number;
}

export type ScoreMetricKey = 'first_try' | 'kept_unedited' | 'corrections_per_run' | 'failure_rate' | 'cost_per_finished' | 'asks_per_run';

export interface ScorePoint {
  /** The first day of the week this point covers. */
  from: DayKey;
  value: number | null;
}

export interface ScoreMetric {
  key: ScoreMetricKey;
  label: string;
  /** Null when there is nothing to divide by: no runs, no approvals. */
  value: number | null;
  /** What it was worked out from, so the number can be checked. */
  num: number;
  den: number;
  /** Which way is good. */
  better: 'up' | 'down';
  /** One point a week, oldest first. */
  trend: ScorePoint[];
}

export interface Scorecard {
  botId: string;
  /** The window, inclusive. */
  from: DayKey;
  to: DayKey;
  runs: number;
  metrics: ScoreMetric[];
}

export const SCORE_WINDOW_DAYS = 30;
export const SCORE_TREND_WEEKS = 6;

type Totals = Omit<BotScoreDay, 'botId' | 'day'>;

const ZERO: Totals = {
  runs: 0,
  finished: 0,
  finishedWithChanges: 0,
  denied: 0,
  failed: 0,
  stopped: 0,
  abandoned: 0,
  approvals: 0,
  approvedUnedited: 0,
  corrections: 0,
  thumbsUp: 0,
  thumbsDown: 0,
  costUsd: 0,
  activeMinutes: 0,
};

function total(rows: readonly BotScoreDay[], from: DayKey, to: DayKey): Totals {
  const t: Totals = { ...ZERO };
  for (const r of rows) {
    if (r.day < from || r.day > to) continue;
    for (const k of Object.keys(ZERO) as Array<keyof Totals>) t[k] += r[k];
  }
  return t;
}

const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);

const DEFS: ReadonlyArray<{ key: ScoreMetricKey; label: string; better: 'up' | 'down'; of: (t: Totals) => [number, number] }> = [
  /* Finished first time, with nothing for the person to fix. */
  { key: 'first_try', label: 'Right first time', better: 'up', of: (t) => [t.finished, t.runs] },
  { key: 'kept_unedited', label: 'Approvals sent as drafted', better: 'up', of: (t) => [t.approvedUnedited, t.approvals] },
  { key: 'corrections_per_run', label: 'Corrections per run', better: 'down', of: (t) => [t.corrections, t.runs] },
  { key: 'failure_rate', label: 'Failure rate', better: 'down', of: (t) => [t.failed, t.runs] },
  /* Everything it spent, over the runs that got done -- the price of a result, not of an attempt. */
  { key: 'cost_per_finished', label: 'Cost per finished run', better: 'down', of: (t) => [t.costUsd, t.finished + t.finishedWithChanges] },
  /*
   * How often it stopped to ask a person (step 4). Counts approvals a person
   * answered; ones an earned permission or the bot's setting decided are not
   * asks. Falling, with corrections per run not rising, is the proof that
   * autonomy was earned rather than given.
   */
  { key: 'asks_per_run', label: 'Asks per run', better: 'down', of: (t) => [t.approvals, t.runs] },
];

/**
 * The six headline numbers for the last `windowDays` days, each with a
 * weekly trend over the last `weeks` weeks. `today` is the last day counted.
 */
export function buildScorecard(
  botId: string,
  rows: readonly BotScoreDay[],
  today: DayKey,
  windowDays = SCORE_WINDOW_DAYS,
  weeks = SCORE_TREND_WEEKS,
): Scorecard {
  const mine = rows.filter((r) => r.botId === botId);
  const from = addDays(today, -(windowDays - 1));
  const window = total(mine, from, today);
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const end = addDays(today, -7 * (weeks - 1 - i));
    const start = addDays(end, -6);
    return { from: start, totals: total(mine, start, end) };
  });
  return {
    botId,
    from,
    to: today,
    runs: window.runs,
    metrics: DEFS.map((d) => {
      const [num, den] = d.of(window);
      return {
        key: d.key,
        label: d.label,
        better: d.better,
        value: ratio(num, den),
        num,
        den,
        trend: buckets.map((b) => {
          const [n, dd] = d.of(b.totals);
          return { from: b.from, value: ratio(n, dd) };
        }),
      };
    }),
  };
}

/** One row of the scorecard's recent-runs list. */
export interface ScoredRun {
  runId: string;
  threadId: string;
  /** The first line of what was asked. */
  prompt: string;
  startedAt: IsoDate;
  endedAt: IsoDate | null;
  /** Null: still going, or waiting on an answer. */
  outcome: RunOutcome | null;
  costUsd: number;
}
