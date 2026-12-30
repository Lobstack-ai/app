/**
 * Performance: what an agent's runs cost, how its asks were answered, and what
 * stopped it -- per agent and for the whole workspace, week by week.
 *
 * Everything here is worked out on this computer from rows the app already
 * keeps: the run ledger (cost, tokens, steps and time of every run), the
 * approval trail, feedback, delegated jobs' decisions and trigger refusals.
 * Nothing is sent anywhere, and nothing is estimated or filled in: a week with
 * nothing to count is a gap, never a zero.
 *
 * Pure functions over plain rows, so the arithmetic is tested without a
 * database (metrics.test.ts) and the daemon only has to fetch.
 *
 * DEFINITIONS, SO EACH NUMBER CAN BE CHECKED
 *
 * - A finished run is one whose status is `done`. Its cost is the run's own
 *   `costUsd` -- the figure the ledger and Spend use -- and its time is
 *   `endedAt - startedAt`.
 * - Runs are counted in the week they ENDED. A run still going is not counted.
 *   Dry runs are tests and are left out before anything gets here.
 * - Median and p90 interpolate between neighbours (`quantile`), so the p90 of
 *   a handful of runs is between its two most expensive, not one of them.
 * - Approvals: `approved` is a person's yes to one call; `alwaysAllowed` is a
 *   call allowed by a standing rule -- the person's "always allow", the
 *   agent's own setting, or an earned permission; `denied` is a person's no.
 *   `edited` is a person changing what the agent made before keeping it (an
 *   approval card cannot be edited, so this comes from feedback). Each rate is
 *   its count over the sum of the four. A no from the policy (an unattended
 *   run that may not act) is about the rules, not the agent, and is counted
 *   apart as `autoDenied`.
 * - Weeks are seven local days ending today, like the scorecard's trend.
 */

import type { Id, IsoDate, RunStatus } from './domain.js';
import { addDays, localDay, type DayKey } from './outcomes.js';

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

export interface MetricRun {
  runId: Id;
  botId: Id;
  status: RunStatus;
  startedAt: IsoDate;
  endedAt: IsoDate | null;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  steps: number;
  /** First line of what was asked. */
  prompt: string;
  /** Approvals in this run a person had to answer. */
  asks: number;
  /** Questions it put to a person (`ask_human`). */
  questions: number;
  /**
   * Pages its browser left because they wanted a human check and nobody
   * passed one (the tool result says "<host> requires a human check;
   * skipped"). A check a person passed leaves no record, so it is not here.
   * Optional: absent counts as none.
   */
  humanChecksSkipped?: number;
}

export interface MetricApproval {
  botId: Id;
  state: 'granted' | 'denied';
  decidedBy: 'person' | 'policy';
  /** A person chose "always allow" with this yes. */
  remembered: boolean;
  decidedAt: IsoDate;
}

/** A person edited what the agent made (feedback kind `edit`). */
export interface MetricEdit {
  botId: Id;
  at: IsoDate;
}

export type JobDecisionStage = 'plan' | 'review';
export type PlanAction = 'approve' | 'edit' | 'cancel';
export type ReviewAction = 'accept' | 'changes' | 'discard';
export type JobDecisionAction = PlanAction | ReviewAction;

export const PLAN_ACTIONS: readonly PlanAction[] = ['approve', 'edit', 'cancel'];
export const REVIEW_ACTIONS: readonly ReviewAction[] = ['accept', 'changes', 'discard'];

/** One answer a person gave a delegated job: to its plan, or to its result. */
export interface JobDecision {
  id: Id;
  jobId: Id;
  botId: Id;
  stage: JobDecisionStage;
  action: JobDecisionAction;
  at: IsoDate;
}

/** A run that did not start because the agent was over its monthly budget. */
export interface BudgetRefusal {
  botId: Id;
  at: IsoDate;
}

export interface MetricsInput {
  runs: readonly MetricRun[];
  approvals: readonly MetricApproval[];
  edits: readonly MetricEdit[];
  decisions: readonly JobDecision[];
  budgetRefusals: readonly BudgetRefusal[];
}

/* ------------------------------------------------------------------ */
/* Outputs                                                             */
/* ------------------------------------------------------------------ */

export interface RunCostStats {
  /** Runs that ended in the window, by how. */
  done: number;
  failed: number;
  cancelled: number;
  /** Stopped to wait on someone. */
  blocked: number;
  /** Over finished runs. Null with none. */
  medianUsd: number | null;
  p90Usd: number | null;
  medianMs: number | null;
  medianSteps: number | null;
  medianTokens: number | null;
  /** All finished runs' cost, for "over N runs". */
  totalUsd: number;
}

export interface ApprovalStats {
  approved: number;
  alwaysAllowed: number;
  edited: number;
  denied: number;
  /** Refused by the rules on a run nobody was watching. Not in the rates. */
  autoDenied: number;
  /** approved + alwaysAllowed + edited + denied. */
  total: number;
}

export interface DecisionStats {
  plan: Record<PlanAction, number>;
  review: Record<ReviewAction, number>;
}

export interface InterruptionStats {
  /** Runs that ended in the window. */
  runs: number;
  /** Approvals a person had to answer. */
  asks: number;
  /** Questions put to a person. */
  questions: number;
  /** Runs that stopped to wait on someone. */
  blocked: number;
  /** Runs that did not start because of the monthly budget. */
  budgetRefusals: number;
  /** Pages skipped for a human check nobody passed. */
  humanChecksSkipped: number;
  /** asks / runs and questions / runs; null with no runs. */
  asksPerRun: number | null;
  questionsPerRun: number | null;
}

export interface MetricsWeek {
  /** First and last local day of the week, inclusive. */
  from: DayKey;
  to: DayKey;
  cost: RunCostStats;
  approvals: ApprovalStats;
  decisions: DecisionStats;
  interruptions: InterruptionStats;
}

export interface ExpensiveRun {
  runId: Id;
  botId: Id;
  prompt: string;
  status: RunStatus;
  costUsd: number;
  endedAt: IsoDate;
}

/** A plain sentence for something worth a look. Never alarming; never coloured. */
export interface MetricsNote {
  kind: 'denied' | 'discarded' | 'failed';
  text: string;
}

export interface AgentPerformance {
  /** Null for the whole workspace. */
  botId: Id | null;
  from: DayKey;
  to: DayKey;
  cost: RunCostStats;
  approvals: ApprovalStats;
  decisions: DecisionStats;
  interruptions: InterruptionStats;
  weeks: MetricsWeek[];
  expensive: ExpensiveRun[];
  notes: MetricsNote[];
}

/** One agent's line in the workspace overview. */
export interface AgentPerformanceRow {
  botId: Id;
  cost: RunCostStats;
  approvals: ApprovalStats;
  /** Denied share of its approvals; null with none. */
  deniedRate: number | null;
  notes: MetricsNote[];
}

export interface WorkspacePerformance extends AgentPerformance {
  agents: AgentPerformanceRow[];
}

/* ------------------------------------------------------------------ */
/* Arithmetic                                                          */
/* ------------------------------------------------------------------ */

export const METRICS_WEEKS = 8;
export const EXPENSIVE_RUNS = 5;
/** A rate is called out at or above this share... */
export const NOTE_RATE = 0.3;
/** ...and only with at least this many to count, so one no is not a pattern. */
export const NOTE_MIN_COUNT = 5;
export const NOTE_MIN_REVIEWS = 3;

/**
 * The `q` quantile (0..1) of some numbers, interpolating between the two
 * nearest ranks (the "type 7" definition spreadsheets use). Null for none.
 */
export function quantile(values: readonly number[], q: number): number | null {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const pos = (xs.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return xs[lo]! + (xs[hi]! - xs[lo]!) * (pos - lo);
}

export const median = (values: readonly number[]): number | null => quantile(values, 0.5);

/** `num / den`, or null when there is nothing to divide by. */
export const rate = (num: number, den: number): number | null => (den > 0 ? num / den : null);

/**
 * `count` weeks of seven local days, oldest first, the last ending on `today`.
 */
export function weekBuckets(today: DayKey, count = METRICS_WEEKS): Array<{ from: DayKey; to: DayKey }> {
  return Array.from({ length: count }, (_, i) => {
    const to = addDays(today, -7 * (count - 1 - i));
    return { from: addDays(to, -6), to };
  });
}

/** Which bucket an instant falls in, or -1 outside them all. */
export function bucketOf(at: IsoDate, buckets: ReadonlyArray<{ from: DayKey; to: DayKey }>): number {
  const day = localDay(at);
  return buckets.findIndex((b) => day >= b.from && day <= b.to);
}

export function costStats(runs: readonly MetricRun[]): RunCostStats {
  const ended = runs.filter((r) => r.endedAt !== null);
  const done = ended.filter((r) => r.status === 'done');
  const count = (s: RunStatus) => ended.filter((r) => r.status === s).length;
  const ms = done.map((r) => Date.parse(r.endedAt!) - Date.parse(r.startedAt)).filter((v) => Number.isFinite(v) && v >= 0);
  return {
    done: done.length,
    failed: count('failed'),
    cancelled: count('cancelled'),
    blocked: count('blocked'),
    medianUsd: median(done.map((r) => r.costUsd)),
    p90Usd: quantile(done.map((r) => r.costUsd), 0.9),
    medianMs: median(ms),
    medianSteps: median(done.map((r) => r.steps)),
    medianTokens: median(done.map((r) => r.tokensIn + r.tokensOut)),
    // Summed in millionths, like the ledger, so it agrees with it to the digit.
    totalUsd: done.reduce((s, r) => s + Math.round(r.costUsd * 1_000_000), 0) / 1_000_000,
  };
}

export function approvalStats(approvals: readonly MetricApproval[], edits: readonly MetricEdit[]): ApprovalStats {
  let approved = 0;
  let alwaysAllowed = 0;
  let denied = 0;
  let autoDenied = 0;
  for (const a of approvals) {
    if (a.state === 'granted') {
      if (a.decidedBy === 'policy' || a.remembered) alwaysAllowed += 1;
      else approved += 1;
    } else if (a.decidedBy === 'person') denied += 1;
    else autoDenied += 1;
  }
  const edited = edits.length;
  return { approved, alwaysAllowed, edited, denied, autoDenied, total: approved + alwaysAllowed + edited + denied };
}

export function decisionStats(decisions: readonly JobDecision[]): DecisionStats {
  const plan: Record<PlanAction, number> = { approve: 0, edit: 0, cancel: 0 };
  const review: Record<ReviewAction, number> = { accept: 0, changes: 0, discard: 0 };
  for (const d of decisions) {
    if (d.stage === 'plan' && (PLAN_ACTIONS as readonly string[]).includes(d.action)) plan[d.action as PlanAction] += 1;
    if (d.stage === 'review' && (REVIEW_ACTIONS as readonly string[]).includes(d.action)) review[d.action as ReviewAction] += 1;
  }
  return { plan, review };
}

export function interruptionStats(runs: readonly MetricRun[], budgetRefusals: readonly BudgetRefusal[]): InterruptionStats {
  const ended = runs.filter((r) => r.endedAt !== null);
  const asks = ended.reduce((s, r) => s + r.asks, 0);
  const questions = ended.reduce((s, r) => s + r.questions, 0);
  return {
    runs: ended.length,
    asks,
    questions,
    blocked: ended.filter((r) => r.status === 'blocked').length,
    budgetRefusals: budgetRefusals.length,
    humanChecksSkipped: ended.reduce((s, r) => s + (r.humanChecksSkipped ?? 0), 0),
    asksPerRun: rate(asks, ended.length),
    questionsPerRun: rate(questions, ended.length),
  };
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;

/**
 * What is worth a look, in plain words: a high share of denials in the last
 * week, of discarded results over the window, of failed runs over the window.
 * Only with enough to count, so a single no is not called a pattern.
 */
export function notesFor(p: {
  thisWeek: ApprovalStats;
  window: { decisions: DecisionStats; cost: RunCostStats };
}): MetricsNote[] {
  const notes: MetricsNote[] = [];
  const w = p.thisWeek;
  const deniedRate = rate(w.denied, w.total);
  if (deniedRate !== null && w.total >= NOTE_MIN_COUNT && deniedRate >= NOTE_RATE) {
    notes.push({ kind: 'denied', text: `Denied ${pct(deniedRate)} of its changes this week — check its instructions.` });
  }
  const r = p.window.decisions.review;
  const reviews = r.accept + r.changes + r.discard;
  const discardRate = rate(r.discard, reviews);
  if (discardRate !== null && reviews >= NOTE_MIN_REVIEWS && discardRate >= NOTE_RATE) {
    notes.push({
      kind: 'discarded',
      text: `${r.discard} of its last ${reviews} results were discarded — check its instructions.`,
    });
  }
  const c = p.window.cost;
  const ended = c.done + c.failed + c.cancelled + c.blocked;
  const failRate = rate(c.failed, ended);
  if (failRate !== null && ended >= NOTE_MIN_COUNT && failRate >= NOTE_RATE) {
    notes.push({ kind: 'failed', text: `${pct(failRate)} of its runs failed in these weeks — open one to see why.` });
  }
  return notes;
}

/* ------------------------------------------------------------------ */
/* Putting it together                                                 */
/* ------------------------------------------------------------------ */

function inBucket<T>(rows: readonly T[], at: (r: T) => IsoDate | null, b: { from: DayKey; to: DayKey }): T[] {
  return rows.filter((r) => {
    const t = at(r);
    if (!t) return false;
    const day = localDay(t);
    return day >= b.from && day <= b.to;
  });
}

/**
 * One agent's performance (or the workspace's, with `botId` null) over
 * `weeks` weeks ending `today`. Rows outside the window, or for another agent,
 * are ignored, so the caller may hand over a little more than it needs.
 */
export function buildPerformance(
  input: MetricsInput,
  botId: Id | null,
  today: DayKey,
  weeks = METRICS_WEEKS,
): AgentPerformance {
  const mine = <T extends { botId: Id }>(rows: readonly T[]): T[] => (botId === null ? [...rows] : rows.filter((r) => r.botId === botId));
  const buckets = weekBuckets(today, weeks);
  const window = { from: buckets[0]!.from, to: today };

  const runs = inBucket(mine(input.runs), (r) => r.endedAt, window);
  const approvals = inBucket(mine(input.approvals), (a) => a.decidedAt, window);
  const edits = inBucket(mine(input.edits), (e) => e.at, window);
  const decisions = inBucket(mine(input.decisions), (d) => d.at, window);
  const refusals = inBucket(mine(input.budgetRefusals), (r) => r.at, window);

  const weekly: MetricsWeek[] = buckets.map((b) => ({
    from: b.from,
    to: b.to,
    cost: costStats(inBucket(runs, (r) => r.endedAt, b)),
    approvals: approvalStats(inBucket(approvals, (a) => a.decidedAt, b), inBucket(edits, (e) => e.at, b)),
    decisions: decisionStats(inBucket(decisions, (d) => d.at, b)),
    interruptions: interruptionStats(inBucket(runs, (r) => r.endedAt, b), inBucket(refusals, (r) => r.at, b)),
  }));

  const cost = costStats(runs);
  const decided = decisionStats(decisions);
  const expensive = runs
    .filter((r) => r.costUsd > 0)
    .sort((a, b) => b.costUsd - a.costUsd || (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
    .slice(0, EXPENSIVE_RUNS)
    .map((r) => ({ runId: r.runId, botId: r.botId, prompt: r.prompt, status: r.status, costUsd: r.costUsd, endedAt: r.endedAt! }));

  return {
    botId,
    from: window.from,
    to: window.to,
    cost,
    approvals: approvalStats(approvals, edits),
    decisions: decided,
    interruptions: interruptionStats(runs, refusals),
    weeks: weekly,
    expensive,
    notes: notesFor({ thisWeek: weekly[weekly.length - 1]!.approvals, window: { decisions: decided, cost } }),
  };
}

/** The workspace's performance, with a line per agent that did anything. */
export function buildWorkspacePerformance(
  input: MetricsInput,
  botIds: readonly Id[],
  today: DayKey,
  weeks = METRICS_WEEKS,
): WorkspacePerformance {
  const all = buildPerformance(input, null, today, weeks);
  const agents: AgentPerformanceRow[] = [];
  for (const id of botIds) {
    const p = buildPerformance(input, id, today, weeks);
    const ended = p.cost.done + p.cost.failed + p.cost.cancelled + p.cost.blocked;
    if (ended === 0 && p.approvals.total === 0) continue;
    agents.push({
      botId: id,
      cost: p.cost,
      approvals: p.approvals,
      deniedRate: rate(p.approvals.denied, p.approvals.total),
      notes: p.notes,
    });
  }
  agents.sort((a, b) => b.cost.totalUsd - a.cost.totalUsd || b.cost.done - a.cost.done);
  // The workspace's own notes would only repeat the agents'; each agent says its own.
  return { ...all, notes: [], agents };
}
