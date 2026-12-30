/**
 * The channel home and what is waiting on the person
 * (tasks/2026-10-29-agent-channels.md, steps 6-8).
 *
 * One read, `channel.overview`, backs three screens: the channel's home page,
 * the live team strip in a channel conversation's header, and that header's
 * "Waiting on you" tray. This is its pure half -- the daemon and the fixture
 * transport both load the rows and hand them here, so the two cannot disagree
 * about what counts as waiting or who is busy.
 *
 * Waiting on you is two things, and only two:
 *
 *   - an approval still pending in one of the channel's conversations: a run
 *     is stopped on it, and nothing moves until somebody answers;
 *   - a question an agent ended its turn on: the last thing said in a
 *     conversation is an agent's message with choices (`ask`), or one that
 *     ends in "?", and the person has not answered it. An OFFER ("I can draft
 *     follow-ups. Want me to?", step 5) is not one: it is a hand put up, and
 *     ignoring it is a fine answer. Nor is a question to a teammate
 *     (`askedBotId`), a team run's part (`partOf`, inside the lead's answer),
 *     or a reply still being written.
 */

import type { Approval, Channel, Id, IsoDate, Message, Run, Thread } from './domain.js';

/** How many conversations the home lists. The rest are a search away. */
export const OVERVIEW_THREADS = 20;

/** The longest question shown in a waiting row, in characters. */
export const WAITING_QUESTION_MAX = 200;

export type WaitingItem =
  | { kind: 'approval'; approval: Approval; threadTitle: string }
  | {
      kind: 'question';
      messageId: Id;
      threadId: Id;
      threadTitle: string;
      botId: Id;
      question: string;
      /** The agent's answers to pick from; empty for a plain question, answered in words. */
      choices: string[];
      at: IsoDate;
    };

/** What a member is doing in this channel right now. */
export interface MemberActivity {
  runId: Id;
  threadId: Id;
  threadTitle: string;
  /** `waiting`: the run is stopped on an approval. */
  state: 'working' | 'waiting';
  /**
   * The latest step's own summary, raw ('' before the first tool call). The
   * window says it in plain words with its `stepLabel`, which reads the call
   * too -- the words live there, not in the daemon.
   */
  label: string;
  call: { server: string; tool: string; argsJson: string } | null;
}

export interface ChannelMemberOverview {
  botId: Id;
  activity: MemberActivity | null;
  /** How many of the waiting items are this member's. */
  waiting: number;
}

/** A conversation row on the home: the thread, and who spoke last ('person', an agent's id, or nobody yet). */
export interface OverviewThread {
  thread: Thread;
  lastBy: 'person' | Id | null;
}

export interface ChannelOverview {
  channel: Channel;
  /** The most recent conversations, newest activity first. */
  threads: OverviewThread[];
  waiting: WaitingItem[];
  members: ChannelMemberOverview[];
}

/** A step, as much of it as the live line needs. */
export interface StepInfo {
  summary: string;
  call: { server: string; tool: string; argsJson: string } | null;
}

/** The conversation as people read it: no team-run parts, no system notices. */
function spoken(history: readonly Message[]): Message[] {
  return history.filter((m) => !m.partOf && m.authorKind !== 'system');
}

/** Markdown that may close a sentence: "**Ready?**", "`go`?", "(is it?)". */
const TRAILING_MARKS = /[\s*_`~)\]>"'”’]+$/u;

/** One line, no markdown emphasis, cut on a word. */
function plainLine(text: string, max = WAITING_QUESTION_MAX): string {
  const line = text
    .replace(/^[\s>#*-]+/u, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The question a reply ends on, or null: its last line's last sentence, when
 * that ends in "?". "The summary is ready.\n\nWhere should it go?" asks
 * "Where should it go?"; "Done. Anything else" asks nothing.
 */
export function endingQuestion(body: string): string | null {
  const lines = body.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines.at(-1);
  if (!last) return null;
  if (!last.replace(TRAILING_MARKS, '').endsWith('?')) return null;
  const sentences = last.split(/(?<=[.!?])\s+(?=\S)/u);
  const q = sentences.at(-1) ?? last;
  return plainLine(q) || null;
}

/**
 * The question waiting on the person in one conversation, or null.
 *
 * `live` holds the message ids of replies still being written: a reply that
 * ends in "?" halfway through is not a question yet.
 */
export function openQuestion(
  history: readonly Message[],
  live: ReadonlySet<Id> = new Set(),
): { messageId: Id; botId: Id; question: string; choices: string[]; at: IsoDate } | null {
  return flowQuestion(history, live) ?? partQuestion(history, live);
}

function flowQuestion(history: readonly Message[], live: ReadonlySet<Id>): ReturnType<typeof openQuestion> {
  const last = spoken(history).at(-1);
  if (!last || last.authorKind !== 'bot') return null;
  if (live.has(last.id) || last.askedBotId) return null;
  if (last.ask) {
    if (last.ask.offer) return null;
    const question = plainLine(last.ask.question) || endingQuestion(last.bodyMd);
    if (!question) return null;
    return { messageId: last.id, botId: last.authorId, question, choices: [...last.ask.choices], at: last.createdAt };
  }
  const question = endingQuestion(last.bodyMd);
  return question ? { messageId: last.id, botId: last.authorId, question, choices: [], at: last.createdAt } : null;
}

/**
 * A teammate's part of a team answer that asked the person on a card (review
 * fix). Parts are folded under the lead's answer, so they are never "the last
 * message" -- but their question is still the person's to answer, and the
 * card for it is in the folded row. Open until the person writes anything
 * after it; only a card's ask counts (a part ending in "?" is the lead's to
 * pass on, in its combined answer).
 */
function partQuestion(history: readonly Message[], live: ReadonlySet<Id>): ReturnType<typeof openQuestion> {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i]!;
    if (m.authorKind === 'human') return null;
    if (!m.partOf || m.authorKind !== 'bot' || !m.ask || m.ask.offer || m.askedBotId || live.has(m.id)) continue;
    const question = plainLine(m.ask.question) || endingQuestion(m.bodyMd);
    if (question) return { messageId: m.id, botId: m.authorId, question, choices: [...m.ask.choices], at: m.createdAt };
  }
  return null;
}

/** Who spoke last in a conversation: 'person', an agent's id, or null before anyone has. */
export function lastSpeaker(history: readonly Message[]): 'person' | Id | null {
  const last = spoken(history).at(-1);
  if (!last) return null;
  return last.authorKind === 'human' ? 'person' : last.authorId;
}

/**
 * Everything in a channel waiting on the person: approvals first (a run is
 * stopped on each), then questions; newest first within each.
 */
export function waitingItems(input: {
  threads: readonly Thread[];
  approvals: readonly Approval[];
  /** The conversations to look for questions in, with their messages (the tail is enough). */
  histories: ReadonlyMap<Id, readonly Message[]>;
  live?: ReadonlySet<Id>;
}): WaitingItem[] {
  const title = new Map(input.threads.map((t) => [t.id, t.title.trim()] as const));
  const approvals: WaitingItem[] = input.approvals
    .filter((a) => a.state === 'pending' && title.has(a.threadId))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((approval) => ({ kind: 'approval', approval, threadTitle: title.get(approval.threadId) ?? '' }));
  const questions: Array<Extract<WaitingItem, { kind: 'question' }>> = [];
  for (const [threadId, history] of input.histories) {
    if (!title.has(threadId)) continue;
    const q = openQuestion(history, input.live);
    if (q) questions.push({ kind: 'question', threadId, threadTitle: title.get(threadId) ?? '', ...q });
  }
  questions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return [...approvals, ...questions];
}

/**
 * What each member is doing in this channel. A run stopped on an approval
 * wins (it is the one that needs a person); otherwise the one started last.
 * Runs elsewhere -- the member's DM, another channel -- are not this
 * channel's business, so a member busy there is free here.
 */
export function memberActivities(input: {
  memberIds: readonly Id[];
  threads: readonly Thread[];
  liveRuns: readonly Run[];
  latestStep: (runId: Id) => StepInfo | null;
}): Map<Id, MemberActivity> {
  const title = new Map(input.threads.map((t) => [t.id, t.title.trim()] as const));
  const members = new Set(input.memberIds);
  const best = new Map<Id, Run>();
  const rank = (r: Run): number => (r.status === 'awaiting_approval' ? 1 : 0);
  for (const run of input.liveRuns) {
    if (!members.has(run.botId) || !title.has(run.threadId)) continue;
    if (run.status !== 'running' && run.status !== 'queued' && run.status !== 'awaiting_approval') continue;
    const had = best.get(run.botId);
    if (
      !had ||
      rank(run) > rank(had) ||
      (rank(run) === rank(had) && Date.parse(run.startedAt) > Date.parse(had.startedAt))
    ) {
      best.set(run.botId, run);
    }
  }
  const out = new Map<Id, MemberActivity>();
  for (const [botId, run] of best) {
    const step = input.latestStep(run.id);
    out.set(botId, {
      runId: run.id,
      threadId: run.threadId,
      threadTitle: title.get(run.threadId) ?? '',
      state: run.status === 'awaiting_approval' ? 'waiting' : 'working',
      label: step?.summary ?? '',
      call: step?.call ?? null,
    });
  }
  return out;
}

/** The latest tool step of a run's trace, for the live line. */
export function latestToolStep(
  steps: ReadonlyArray<{ id: Id; kind: string; summary: string; ordinal: number }>,
  calls: ReadonlyArray<{ stepId: Id; server: string; tool: string; argsJson: string }>,
): StepInfo | null {
  const step = [...steps].filter((s) => s.kind === 'tool').sort((a, b) => a.ordinal - b.ordinal).at(-1);
  if (!step) return null;
  const call = calls.find((c) => c.stepId === step.id);
  return { summary: step.summary, call: call ? { server: call.server, tool: call.tool, argsJson: call.argsJson } : null };
}

/**
 * The whole overview from rows the caller loaded: every thread in the
 * channel (archived ones drop), the tail of each recent one's messages, the
 * pending approvals, the live runs and a way to read a run's latest step.
 */
export function channelOverview(input: {
  channel: Channel;
  /** The members that can still be shown: the channel's, less any archived agent. */
  memberIds: readonly Id[];
  threads: readonly Thread[];
  histories: ReadonlyMap<Id, readonly Message[]>;
  approvals: readonly Approval[];
  liveRuns: readonly Run[];
  latestStep: (runId: Id) => StepInfo | null;
}): ChannelOverview {
  const threads = input.threads
    .filter((t) => t.status !== 'archived')
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
  const recent = threads.slice(0, OVERVIEW_THREADS);
  const live = new Set(input.liveRuns.map((r) => r.messageId));
  const recentHistories = new Map<Id, readonly Message[]>();
  for (const t of recent) recentHistories.set(t.id, input.histories.get(t.id) ?? []);
  const waiting = waitingItems({ threads, approvals: input.approvals, histories: recentHistories, live });
  const activity = memberActivities({ memberIds: input.memberIds, threads, liveRuns: input.liveRuns, latestStep: input.latestStep });
  const owner = (w: WaitingItem): Id => (w.kind === 'approval' ? w.approval.botId : w.botId);
  return {
    channel: input.channel,
    threads: recent.map((thread) => ({ thread, lastBy: lastSpeaker(recentHistories.get(thread.id) ?? []) })),
    waiting,
    members: input.memberIds.map((botId) => ({
      botId,
      activity: activity.get(botId) ?? null,
      waiting: waiting.filter((w) => owner(w) === botId).length,
    })),
  };
}
