/**
 * What an agent reads in Gmail, Google Calendar, Google Drive or QuickBooks
 * reaches only the AI that may read it (core careful.ts says which, and why).
 *
 * THREE LOCKS
 *
 *   1. A session that has one of these apps opens only on such an AI. The
 *      orchestrator picks one; when the agent has none, it runs without the app
 *      and is told so.
 *   2. A conversation that has used one is marked, for good. Every AI call made
 *      for it -- a turn, a side job, an Astac program's question, another agent
 *      answering in it -- goes to such an AI or is refused. This is checked
 *      where every session opens (runtimeHost.ts), so a new kind of call can't
 *      forget it.
 *   3. The mark follows the words: to a conversation the work was handed to or
 *      came from, to a post in another channel, to a note the agent kept, to a
 *      table it filled. An AI that may not read them doesn't find them there.
 *
 * AND NOTES DON'T STAY. Google lets an agent keep what it worked out from
 * somebody's Gmail, Calendar or Drive for 30 days (its Workspace AI Tools
 * Addendum, in force 2027-02-01), and no longer once the app is disconnected.
 * Such notes are deleted then, with their history (`tidy`, `disconnected`).
 *
 * NOT COVERED: a file an agent saves in the person's folders. It is the
 * person's own file from then on, as if they had saved it.
 */

import { CAREFUL_READERS, OUTSIDE_APP_MODEL, carefulNames, isCarefulApp, isOutsideAgentModel, type Id, type LocalToolSpec, type MemoryItem } from '@harness/core';
import type { Store } from '@harness/store';
import { parseVia } from './models/engines.js';

/** A model Ollama lists here but runs on its own servers. */
const AWAY = /[:-]cloud$/i;

/** Whether what runs this model may read such an app. `engine`: the daemon's default, for a model that names none. */
export function mayReadCareful(model: string, engine: string): boolean {
  if (model === OUTSIDE_APP_MODEL || isOutsideAgentModel(model)) return false;
  /* The program runs here and reads nothing to anybody; a question it puts to a model is a session of its own. */
  if (model.startsWith('astac:')) return true;
  const via = parseVia(model);
  const runs = via?.engine ?? engine;
  if (runs === 'local' || runs === 'ollama') return !AWAY.test(via?.rest ?? model);
  return runs === 'gateway' || runs === 'lobstack' || runs === 'openai' || runs === 'anthropic' || runs === 'mock';
}

/** Said when nothing that may read it is connected, or the one picked may not. */
export const carefulRefusal = (apps: string, who = 'this agent'): string =>
  `This conversation has read ${apps}. Only ${CAREFUL_READERS} can go on with it. Pick one of those for ${who} in its settings, or start a new conversation.`;

/** What one session may read of other conversations, and what follows when it does. */
export interface CarefulReads {
  /** False: leave this conversation out. True also marks the one reading, when that one is marked. */
  thread(id: Id): boolean;
  /** The same answer, marking nothing: for a list of names. */
  sees(id: Id): boolean;
  note(item: MemoryItem): boolean;
}

/** Said beside results something was left out of. */
export const LEFT_OUT = `Some were left out: they come from an app like Gmail, which only ${CAREFUL_READERS} can read.`;

/** The longest a note from one of these apps is kept. */
export const NOTE_DAYS = 30;
const HOUR_MS = 3_600_000;

const SHARED: ReadonlySet<string> = new Set(['remember_about_person', 'save_skill']);
const MAKES: ReadonlySet<string> = new Set(['make_image', 'make_video']);
const FILLS: ReadonlySet<string> = new Set(['create_table', 'add_rows', 'upsert_rows', 'update_rows']);
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export class Careful {
  constructor(private readonly store: Store) {}

  /** The apps a conversation (or a note, or a table) has words from. Empty: none. */
  apps(id: Id): string[] {
    return this.store.careful.apps(id);
  }
  marked(id: Id): boolean {
    return this.apps(id).length > 0;
  }

  /** And the conversation the work was handed from, which gets the result. */
  mark(id: Id, apps: readonly string[]): void {
    const fresh = apps.filter((a) => isCarefulApp(a) && !this.apps(id).includes(a));
    if (!fresh.length) return;
    for (const a of fresh) this.store.careful.mark(id, a);
    const from = this.store.jobs.forThread(id)?.originThreadId;
    if (from && from !== id) this.mark(from, fresh);
  }

  /** What one has words from, the other has now. */
  follow(from: Id, to: Id): void {
    this.mark(to, this.apps(from));
  }

  threadOfRun(runId: Id): Id | null {
    return this.store.runs.get(runId)?.threadId ?? null;
  }

  /** The apps a note has words from: marked when it was kept, or written from a conversation that is marked. */
  appsOfNote(item: MemoryItem): string[] {
    const refs = [item.sourceRef, ...(item.evidence ?? []).map((e) => e.id)].filter((x): x is string => Boolean(x));
    const threads = refs.flatMap((r) => this.store.runs.get(r)?.threadId ?? this.store.messages.get(r)?.threadId ?? []);
    return [...new Set([item.id, ...(item.scope === 'thread' ? [item.scopeId] : []), ...threads].flatMap((id) => this.apps(id)))];
  }

  reads(threadId: Id, mayRead: boolean): CarefulReads {
    const take = (apps: string[]): boolean => {
      if (!apps.length) return true;
      if (mayRead) this.mark(threadId, apps);
      return mayRead;
    };
    return { sees: (id) => mayRead || !this.apps(id).length, thread: (id) => take(id === threadId && mayRead ? [] : this.apps(id)), note: (item) => take(this.appsOfNote(item)) };
  }

  private tidied = 0;
  /** Delete the notes that are past their days. Once an hour at most, so a run can ask each time. Which agents' notes changed. */
  tidy(now = Date.now()): Id[] {
    if (now - this.tidied < HOUR_MS) return [];
    this.tidied = now;
    const old = new Date(now - NOTE_DAYS * 24 * HOUR_MS).toISOString();
    return this.erase((i) => i.createdAt < old && this.appsOfNote(i).length > 0);
  }

  /** The app was disconnected, and no other account of it is left: its notes go too. */
  disconnected(app: string): Id[] {
    return isCarefulApp(app) ? this.erase((i) => this.appsOfNote(i).includes(app)) : [];
  }

  private erase(which: (item: MemoryItem) => boolean): Id[] {
    const gone = this.store.memory.list({ includeForgotten: true }).filter(which);
    for (const i of gone) {
      /* Out of the agent's text first: a note is a line there too. */
      if (!i.forgottenAt) this.store.memory.forget(i.id, { kind: 'person', id: 'owner' });
      this.store.careful.eraseNote(i.id);
    }
    return [...new Set(gone.filter((i) => i.scope === 'bot').map((i) => i.scopeId))];
  }

  /** An agent's notes, or the workspace's, without the lines this session may not read. */
  notes(text: string, scope: 'bot' | 'workspace', scopeId: Id, mayRead: boolean, threadId: Id): string {
    if (!text.trim()) return text;
    const reads = this.reads(threadId, mayRead);
    const out = new Set(this.store.memory.list({ scope, scopeId }).filter((i) => !reads.note(i)).map((i) => i.text.trim()));
    return out.size ? text.split('\n').filter((l) => !out.has(l.trim()) && !out.has(l.trim().replace(/^[-*]\s+/, ''))).join('\n') : text;
  }

  /** The tools that could carry such words somewhere every AI reads, or bring them in. */
  guard(tool: LocalToolSpec, threadId: Id, mayRead: boolean): LocalToolSpec {
    const run = tool.handler;
    const table = (args: unknown): Id | null => {
      const a = record(args);
      const named = typeof a['table'] === 'string' ? a['table'] : typeof a['name'] === 'string' ? a['name'] : '';
      const key = named.trim().toLowerCase();
      return key ? (this.store.tables.list().find((t) => t.id === named.trim() || t.name.trim().toLowerCase() === key)?.id ?? null) : null;
    };
    const no = (why: string): { ok: false; error: string } => ({ ok: false, error: why });
    return {
      ...tool,
      handler: async (args, shown) => {
        const here = this.apps(threadId);
        const names = carefulNames(here);
        if (here.length) {
          if (MAKES.has(tool.name)) return no(`This conversation has read ${names}, so nothing from it goes to a company that makes pictures. Ask for it in a new conversation.`);
          if (SHARED.has(tool.name) || (tool.name === 'remember' && record(args)['scope'] === 'workspace') || (tool.name === 'update_brief' && record(args)['add'] !== undefined))
            return no(`This conversation has read ${names}, so nothing from it is kept where every agent reads it. Say it in your reply instead.`);
        }
        const t = tool.name === 'query_table' || FILLS.has(tool.name) ? table(args) : null;
        if (t && tool.name === 'query_table' && !this.reads(threadId, mayRead).thread(t)) return no(`That table has words from ${carefulNames(this.apps(t))} in it. Only ${CAREFUL_READERS} can read it.`);
        const got = await run(args, shown);
        const now = this.apps(threadId);
        if (now.length) {
          const g = record(got);
          if (FILLS.has(tool.name)) {
            const at = t ?? table(args);
            if (at) this.mark(at, now);
          } else if (tool.name === 'remember' && typeof g['id'] === 'string') this.mark(g['id'], now);
          else if (tool.name === 'post_to_channel' && typeof g['threadId'] === 'string') this.mark(g['threadId'], now);
        }
        return got;
      },
    };
  }
}
