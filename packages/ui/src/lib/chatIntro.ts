import { useSyncExternalStore } from 'react';

/**
 * The first agent's introduction, as the window remembers it.
 *
 * WHY IT IS NOT IN THE THREAD
 *
 * The intro is a few messages "from" the agent -- hello, the first task waiting
 * in the box, what it can do, the app it works best with, what it always asks
 * first -- shown in its conversation in simple mode, in place of the
 * "Meet {name}" form. None of it is the agent speaking. It is the app's own
 * onboarding, written here, costing nothing.
 *
 * So it is never written to the daemon. A message row in the thread would be
 * read back as history on the agent's next turn (the runtime builds the
 * model's context from the thread's stored messages), and the agent would be
 * told it had said things it never said -- or a later change to this copy
 * would rewrite what it "remembers". Kept here, it cannot reach the model: the
 * thread's stored messages, and therefore everything the runtime sends, are
 * exactly what they would have been without it. The only things the intro
 * does to the workspace are the ones a person chooses in it, through the
 * ordinary calls: a rename (`bot.update`), a connector given to the agent, a
 * routine.
 *
 * WHAT IS KEPT
 *
 * Per agent, the conversation it lives in, the job it was made for and each
 * answer given so far --
 * so the intro reads the same after a restart, answered steps as the person's
 * own replies. localStorage, per device, like every preference of the
 * window's; with no storage it lasts as long as the window.
 */

/*
 * UX 7 took out the 'name' and 'try' steps (the name is changed in the
 * header, the first task is typed in the box from the start). An answer to
 * either in an older record is kept and simply never asked about again.
 */
export type IntroAnswer =
  | { step: 'connect'; choice: 'connect' | 'skip' }
  | { step: 'schedule'; choice: 'yes' | 'no' };

export interface IntroRecord {
  botId: string;
  /**
   * The conversation it is shown in. Null for the moment between the agent
   * being made and its conversation opening; the first of that agent's
   * conversations to open takes it (`bindIntro`).
   */
  threadId: string | null;
  jobId: string;
  /** The name it introduced itself with, so a rename does not rewrite its first line. */
  firstName?: string;
  answers: IntroAnswer[];
}

const KEY = 'harness.chatIntro';
const memory = new Map<string, IntroRecord>();
const listeners = new Set<() => void>();
let version = 0;

function readAll(): Record<string, IntroRecord> {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, IntroRecord>) : {};
  } catch {
    return {};
  }
}

function write(record: IntroRecord): void {
  memory.set(record.botId, record);
  try {
    if (globalThis.localStorage) {
      const all = readAll();
      all[record.botId] = record;
      globalThis.localStorage.setItem(KEY, JSON.stringify(all));
    }
  } catch {
    /* kept in memory */
  }
  version += 1;
  for (const l of listeners) l();
}

function recordOf(botId: string): IntroRecord | null {
  const r = memory.get(botId) ?? readAll()[botId];
  return r && Array.isArray(r.answers) ? r : null;
}

/** The intro shown in this conversation, if it is the one the agent's intro lives in. */
export function introFor(thread: { id: string; botId: string | null } | null | undefined): IntroRecord | null {
  if (!thread?.botId) return null;
  const r = recordOf(thread.botId);
  if (!r) return null;
  return r.threadId === null || r.threadId === thread.id ? r : null;
}

/**
 * Start an agent's intro (FirstBot, simple mode, first agent). Called before
 * its conversation opens, so the conversation never renders without it.
 */
export function startIntro(botId: string, jobId: string, firstName?: string): IntroRecord {
  const record: IntroRecord = { botId, threadId: null, jobId, ...(firstName ? { firstName } : {}), answers: [] };
  write(record);
  return record;
}

/** Pin the intro to the conversation it first appeared in. */
export function bindIntro(botId: string, threadId: string): void {
  const r = recordOf(botId);
  if (r && r.threadId === null) write({ ...r, threadId });
}

/** Record one answer. A step already answered is not answered twice. */
export function answerIntro(botId: string, answer: IntroAnswer): IntroRecord | null {
  const r = recordOf(botId);
  if (!r) return null;
  if (r.answers.some((a) => a.step === answer.step)) return r;
  const next = { ...r, answers: [...r.answers, answer] };
  write(next);
  return next;
}

export function answerOf<S extends IntroAnswer['step']>(
  r: IntroRecord,
  step: S,
): Extract<IntroAnswer, { step: S }> | undefined {
  return r.answers.find((a) => a.step === step) as Extract<IntroAnswer, { step: S }> | undefined;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The intro for a conversation, re-rendering when it is answered. */
export function useIntro(thread: { id: string; botId: string | null } | null | undefined): IntroRecord | null {
  useSyncExternalStore(subscribe, () => version, () => version);
  return introFor(thread);
}

/** For tests. */
export function resetIntros(): void {
  memory.clear();
  version += 1;
}
