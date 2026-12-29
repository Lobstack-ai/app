/**
 * Delegation as jobs (E4 in docs/specs/agent-workspace.md).
 *
 * A job is one piece of work handed to a bot to do in the background:
 *
 *   planning ──► awaiting_plan ──► running ──► in_review ──► done
 *       ▲             │                │            │
 *       │           cancel          (fails)    changes_requested ──► planning
 *       │             ▼                ▼            │
 *       └──────── cancelled         failed       discarded
 *
 * It runs in a thread of its own (in the owner bot's direct messages), so the
 * person keeps talking where they were; the conversation it came from carries
 * one card that follows it: the plan to approve, progress while it runs, the
 * result to review.
 *
 * A plan comes first because a person deciding on the approach before any
 * work is done is the cheapest place to be wrong. A job a bot hands to another
 * bot (`handoff_to_bot`) skips it: there is no person to ask, and the result
 * still comes back for review.
 */

import type { Id, IsoDate } from './domain.js';

export type JobStatus =
  | 'planning'
  | 'awaiting_plan'
  | 'running'
  | 'in_review'
  | 'changes_requested'
  | 'done'
  | 'discarded'
  | 'cancelled'
  | 'failed';

export const JOB_STATUSES: readonly JobStatus[] = [
  'planning',
  'awaiting_plan',
  'running',
  'in_review',
  'changes_requested',
  'done',
  'discarded',
  'cancelled',
  'failed',
];

/** Who handed the work over. */
export type JobOrigin = 'person' | 'bot' | 'routine' | 'trigger';

export interface PlanStep {
  text: string;
  /** Set by the bot as it finishes each step (`plan_progress`). */
  done?: boolean;
}

export interface JobPlan {
  summary: string;
  steps: PlanStep[];
  /** The tools it expects to use, in its own words. Shown, never enforced. */
  tools?: string[];
  /** "About 10 minutes", "a few dollars": the bot's own estimate, shown as such. */
  estimate?: string;
}

export interface Job {
  id: Id;
  title: string;
  /** What was asked for, as the person (or the handing-over bot) wrote it. */
  brief: string;
  ownerBotId: Id;
  /** Where the work happens: a thread of its own in the owner's DMs. */
  threadId: Id;
  /** The conversation it was delegated from, and the card there. Null for a routine's job. */
  originThreadId: Id | null;
  originMessageId: Id | null;
  origin: JobOrigin;
  /** The bot that handed it over, when a bot did. */
  fromBotId: Id | null;
  status: JobStatus;
  plan: JobPlan | null;
  /** True when no person has to approve the plan (a handoff, or a routine set to). */
  autoApprovePlan: boolean;
  planApprovedAt: IsoDate | null;
  /** The bot's account of what it did, for the review card. */
  resultSummary: string | null;
  /** The last "request changes" note, kept so the card can show what was asked. */
  reviewNote: string | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
  finishedAt: IsoDate | null;
}

/** Statuses that need the person. */
export function jobNeedsPerson(status: JobStatus): boolean {
  return status === 'awaiting_plan' || status === 'in_review';
}

/** Statuses that are over. */
export function jobIsFinal(status: JobStatus): boolean {
  return status === 'done' || status === 'discarded' || status === 'cancelled' || status === 'failed';
}

/**
 * Which moves are allowed. Anything else is refused, so a double click, a
 * stale window or a bot calling the wrong tool cannot skip the plan or the
 * review.
 */
const MOVES: Record<JobStatus, readonly JobStatus[]> = {
  planning: ['awaiting_plan', 'running', 'cancelled', 'failed'],
  awaiting_plan: ['running', 'planning', 'cancelled'],
  running: ['in_review', 'failed', 'cancelled'],
  in_review: ['done', 'changes_requested', 'discarded'],
  changes_requested: ['planning', 'running', 'cancelled'],
  done: [],
  discarded: [],
  cancelled: [],
  failed: ['planning', 'cancelled'],
};

export function canMoveJob(from: JobStatus, to: JobStatus): boolean {
  return MOVES[from].includes(to);
}

/** "Step 2 of 5", or null before there is a plan. */
export function jobProgress(job: Pick<Job, 'plan'>): { done: number; total: number } | null {
  const steps = job.plan?.steps ?? [];
  if (steps.length === 0) return null;
  return { done: steps.filter((s) => s.done).length, total: steps.length };
}

/** What a job's card says it is doing, in a few words. */
export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  planning: 'Planning',
  awaiting_plan: 'Plan ready for you',
  running: 'Working',
  in_review: 'Ready for review',
  changes_requested: 'Changes requested',
  done: 'Accepted',
  discarded: 'Discarded',
  cancelled: 'Cancelled',
  /* "Failed", as a run says it (UX sweep A-16); "Stopped" is what a run you
     stopped is called, so the two must not share a word. */
  failed: 'Failed',
};

/** The most steps a plan may have. More is a project, not a job. */
export const MAX_PLAN_STEPS = 12;

/** What small models write among their steps and isn't one: the plan's own title, "Approve?", how long it takes. */
const NOT_A_STEP = /^((the |my )?(proposed |suggested )?(plan|steps)( of action)?\s*[:.]?|(do you |please )?(approve|confirm|proceed)( (this|the) plan)?\s*[?.!]|(shall|should|may|can) i (proceed|start|go ahead|begin)\??|(is (this|that) )?ok(ay)?\s*\?)$/i;
const ESTIMATE = /^(estimate|estimated time|time estimate|time|duration)\s*[:-]\s*(.+)$/i;
/** A step's words without the marks around them: numbering, a checkbox, bold. */
const bareStep = (t: string): string => t.replace(/^(?:[-*•]\s+|\[[ x]?\]\s*|(?:step\s*)?\d+[.):]\s+)+/i, '').replace(/\*\*|__|`/g, '').replace(/^#+\s*/, '').trim();

/** Clean a plan a model proposed: trimmed, non-empty steps, bounded. Throws on nothing usable. */
export function cleanPlan(raw: { summary?: unknown; steps?: unknown; tools?: unknown; estimate?: unknown }): JobPlan {
  const text = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const said = (Array.isArray(raw.steps) ? raw.steps : []).map((s) => bareStep(text(typeof s === 'object' && s !== null && 'text' in s ? (s as { text: unknown }).text : s, 400)));
  const steps = said
    .filter((t) => t && !NOT_A_STEP.test(t) && !ESTIMATE.test(t))
    .slice(0, MAX_PLAN_STEPS)
    .map((t) => ({ text: t }));
  if (steps.length === 0) throw new Error('A plan needs at least one step.');
  const tools = (Array.isArray(raw.tools) ? raw.tools : []).map((t) => text(t, 60)).filter(Boolean).slice(0, 12);
  const estimate = text(raw.estimate, 120) || (said.map((t) => ESTIMATE.exec(t)?.[2]).find(Boolean) ?? '').replace(/\.$/, '');
  return {
    summary: text(raw.summary, 600),
    steps,
    ...(tools.length ? { tools } : {}),
    ...(estimate ? { estimate } : {}),
  };
}

/** The instruction a planning run gets: look, then propose, and do nothing yet. */
export function planningPrompt(brief: string, revise?: { note: string; previous: JobPlan | null }): string {
  const again = revise
    ? `\n\nYou proposed a plan before and the person asked for changes:\n> ${revise.note.replace(/\n/g, '\n> ')}\n` +
      (revise.previous ? `\nYour previous plan:\n${revise.previous.steps.map((s, i) => `${i + 1}. ${s.text}`).join('\n')}\n` : '') +
      'Revise the plan to address that.'
    : '';
  return (
    `You have been delegated this task:\n\n${brief}${again}\n\n` +
    'Before doing any of it, propose a plan. Look around first if you need to (reading is fine), ' +
    'then call propose_plan with a short summary and numbered steps a person can approve or edit, ' +
    'the tools you expect to use, and a rough estimate. Do not change anything yet: the person ' +
    'approves the plan before you start.'
  );
}

/** The instruction an execution run gets once the plan is approved. */
export function executionPrompt(brief: string, plan: JobPlan): string {
  return (
    `Your plan for this task was approved:\n\n${brief}\n\n` +
    `Plan:\n${plan.steps.map((s, i) => `${i + 1}. ${s.text}`).join('\n')}\n\n` +
    'Carry it out. After you finish each step, call plan_progress with its number. When the work ' +
    'is done, call submit_for_review with a short account of what you did and anything the person ' +
    'should check. If you cannot finish, say what is blocking you and stop.'
  );
}

/** The instruction after a review asked for changes and the plan stands. */
export function changesPrompt(note: string): string {
  return (
    `The person reviewed your work and asked for changes:\n> ${note.replace(/\n/g, '\n> ')}\n\n` +
    'Make them, then call submit_for_review again.'
  );
}
