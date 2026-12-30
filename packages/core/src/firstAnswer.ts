/**
 * Install-to-first-answer: how long it took from opening Lobstack for the
 * first time to the first answer an agent finished for the person.
 *
 * Brandon, 2026-11-02: "App should coin install-to-first-answer, this is a
 * powerful metric."
 *
 * THE TWO MOMENTS
 *
 *   installed      the workspace was created: the first launch of a fresh
 *                  install (store.ts `ensureWorkspace`), written in the same
 *                  statement batch as the workspace row.
 *   first answer   the end of the first run that
 *                    - a person started (initiator `person`: not a routine,
 *                      a trigger, a hand-off or a dispatch),
 *                    - finished `done` (not stopped, not failed, not blocked),
 *                    - was not a rehearsal (`dryRun`),
 *                    - left a reply with words in it, and
 *                    - was not the agent asking a question back (`ask_human`).
 *                  Recorded at the run's own `ended_at`, in any conversation.
 *
 * Both are written once and never overwritten: the store's `milestone` table
 * has the key as its primary key and is only ever written with INSERT OR
 * IGNORE (migration 54).
 *
 * WHAT A THUMBS-DOWN DOES
 *
 * Nothing, live. A rating arrives after the answer, often much later, and a
 * figure that a later click could move is not "written once". So a "stopped"
 * answer is excluded by its status (`cancelled`), and a thumbs-down is only
 * excluded when it is already there -- which is the case for one thing: the
 * backfill of an install from before this existed, where the first qualifying
 * run whose reply has no `thumb_down` is taken (schema.ts, migration 54).
 *
 * The install figure is the earliest of each across this computer's
 * workspaces (server firstAnswer.ts): a second workspace made a month later
 * does not restart the clock.
 */

import type { Initiator, RunStatus } from './domain.js';

/** The milestone keys. Strings in the database; this is the whole list. */
export const MILESTONES = ['workspace_created', 'first_answer'] as const;
export type MilestoneKey = (typeof MILESTONES)[number];

/**
 * `live`: recorded as it happened. `backfill`: worked out by migration 54 from
 * what an older install already had. A backfilled figure is shown, never sent.
 */
export type MilestoneSource = 'live' | 'backfill';

export interface Milestone {
  key: MilestoneKey;
  at: string;
  source: MilestoneSource;
  /** first_answer: the reply it was (a message id), so the window can ask under it. Null otherwise. */
  ref?: string | null;
}

/** What the run looked like as it finished. */
export interface FinishedRun {
  status: RunStatus;
  initiator: Initiator;
  dryRun?: boolean;
  /** The reply as the agent left it, before any `_No reply._` stamp. */
  bodyMd: string;
  /** The agent ended its turn on a question to the person. */
  askedHuman?: boolean;
}

/** Whether this run's end is a first answer, if none has been recorded yet. */
export function countsAsFirstAnswer(run: FinishedRun): boolean {
  return (
    run.status === 'done' &&
    run.initiator === 'person' &&
    !run.dryRun &&
    !run.askedHuman &&
    run.bodyMd.trim().length > 0
  );
}

/** Whole seconds between the two, or null when either is missing or they are out of order. */
export function secondsBetween(fromIso: string | null | undefined, toIso: string | null | undefined): number | null {
  if (!fromIso || !toIso) return null;
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  return Math.round((to - from) / 1000);
}

/** "45 s", "3 min 12 s", "2 h 5 min", "3 days". */
export function formatSpan(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rest = s % 60;
    return rest ? `${m} min ${rest} s` : `${m} min`;
  }
  if (s < 86_400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.round(s / 86_400);
  return d === 1 ? '1 day' : `${d} days`;
}

/** The one question, asked once under the first answer (founder, 2026-11-03: "Ask once, right after."). */
export function firstAnswerAskLine(seconds: number): string {
  return `That took ${formatSpan(seconds)} from install. Share this number with Lobstack anonymously?`;
}

/** What "What's sent" opens to, word for word in the window. */
export const FIRST_ANSWER_WHATS_SENT =
  'Only this number, your system (Mac, Windows or Linux) and the app version. Nothing about you or your work.';

/** The sentence Settings shows. `product` is the display name ("Lobstack"). */
export function firstAnswerLine(seconds: number | null, product: string): string {
  if (seconds === null) return 'Your first answer will show here when an agent finishes one for you.';
  return `Your first answer came ${formatSpan(seconds)} after you installed ${product}.`;
}

/**
 * What Settings › Updates reads (`firstAnswer.get`), and what
 * `firstAnswer.share` answers with.
 */
export interface FirstAnswerView {
  installedAt: string | null;
  firstAnswerAt: string | null;
  /** Whole seconds from one to the other; null until there is a first answer. */
  seconds: number | null;
  /** Either moment was worked out from an older install's history, not seen happen. */
  backfilled: boolean;
  /** The reply that was the first answer, for the question under it. Null when unknown. */
  firstAnswerMessageId: string | null;
  share: {
    /** This build has somewhere to send it (product.config `funnelUrl`). False: no switch. */
    available: boolean;
    /** The person said yes (under the answer, or in Settings). Off until they do. */
    on: boolean;
    /** The person has answered, either way: the question is never shown again. */
    asked: boolean;
    /** When it went, once. Null: not sent (yet, or ever). */
    sentAt: string | null;
  };
}

/**
 * Whether to ask under this reply: it is the first answer, measured live (a
 * backfilled figure is never sent, so never asked about), this build has
 * somewhere to send it, and the person has not answered yet. Ignoring it is
 * not an answer: it stays until they say Yes or No.
 */
export function asksUnder(view: FirstAnswerView | null | undefined, messageId: string): boolean {
  return (
    !!view &&
    view.share.available &&
    !view.share.asked &&
    !view.backfilled &&
    view.seconds !== null &&
    view.firstAnswerMessageId === messageId
  );
}

/* ------------------------------------------------------------------ */
/* The one report                                                      */
/* ------------------------------------------------------------------ */

/**
 * Everything that leaves the computer, and only when the person has said yes:
 * the step name, the number, the operating system's family and the app
 * version. No workspace, no device, no account, no id of any kind. The
 * request goes without the Gateway key or any other credential, so the server
 * cannot join it to anyone either.
 */
export interface FirstAnswerReport {
  step: 'first_answer';
  seconds: number;
  /** windows, macos, linux, or other: the same words the downloads count uses. */
  platform: 'windows' | 'macos' | 'linux' | 'other';
  version: string;
}

/** Thirty days. A first answer later than that is sent as thirty days. */
export const FIRST_ANSWER_MAX_SECONDS = 30 * 86_400;

/** `process.platform` in the downloads count's words. */
export function reportPlatform(nodePlatform: string): FirstAnswerReport['platform'] {
  if (nodePlatform === 'win32') return 'windows';
  if (nodePlatform === 'darwin') return 'macos';
  if (nodePlatform === 'linux') return 'linux';
  return 'other';
}

export function firstAnswerReport(input: { seconds: number; platform: string; version: string }): FirstAnswerReport {
  return {
    step: 'first_answer',
    seconds: Math.min(Math.max(0, Math.round(input.seconds)), FIRST_ANSWER_MAX_SECONDS),
    platform: reportPlatform(input.platform),
    version: /^[0-9A-Za-z.+-]{1,32}$/.test(input.version) ? input.version : 'unknown',
  };
}
