/**
 * A channel's shared brief: what the team has learned, decided and is waiting
 * on (tasks/2026-10-29-agent-channels.md, step 3).
 *
 * Without it every agent in a channel starts each turn from the conversation
 * alone, so a decision made last week in another thread is invisible to the
 * agent answering today, and "what are we waiting on?" has no answer anyone
 * keeps. The brief is the team's notes: every member reads it in each turn's
 * prompt ("## This channel", `briefBlock`), agents keep it with `update_brief`,
 * "Mark as Decision" adds to it, and the person edits it (`channel.setBrief`).
 *
 * This file is the pure half: adding, resolving and removing items with the
 * caps, matching near-identical text so nothing is noted twice, and rendering
 * the prompt block within its budget. The daemon does the reading and writing.
 *
 * THE CAPS, AND WHAT NEVER DROPS. 20 facts, 20 decisions, 10 questions, 280
 * characters each. A full list drops its oldest item to take a new one --
 * except that what the PERSON pinned (a fact or decision `by: 'person'`) is
 * never dropped to make room for an agent's note: the agent's note is the one
 * that does not fit (`full`). Only the person's own add can push out the
 * person's oldest item, because then it is their list they are pruning.
 */

import type { BriefItem, ChannelBrief, Id, IsoDate } from './domain.js';

export type BriefKind = 'fact' | 'decision' | 'question';

export const BRIEF_CAPS: Readonly<Record<BriefKind, number>> = { fact: 20, decision: 20, question: 10 };
/** Longest item, in characters. One line a teammate can take in at a glance. */
export const BRIEF_ITEM_MAX = 280;
/** About how long the "## This channel" block may be, in characters. */
export const BRIEF_PROMPT_BUDGET = 2_500;

const LIST: Record<BriefKind, 'facts' | 'decisions' | 'questions'> = {
  fact: 'facts',
  decision: 'decisions',
  question: 'questions',
};

export function emptyBrief(at: IsoDate): ChannelBrief {
  return { facts: [], decisions: [], questions: [], updatedAt: at };
}

/** One line, at most `BRIEF_ITEM_MAX` characters (cut on a word, with an ellipsis). Empty when nothing is left. */
export function briefText(raw: unknown): string {
  const text = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim();
  if (text.length <= BRIEF_ITEM_MAX) return text;
  const cut = text.slice(0, BRIEF_ITEM_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > BRIEF_ITEM_MAX * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Whether two notes say the same thing: the same words once case and
 * punctuation go ("Invoices go out on the 1st." / "invoices go out on the
 * 1st"), or nearly the same set of words (four in five shared). A looser match
 * would merge "We use Stripe" with "We stopped using Stripe".
 */
export function sameNote(a: string, b: string): boolean {
  const x = wordsOf(a);
  const y = wordsOf(b);
  if (x.length === 0 || y.length === 0) return false;
  if (x.join(' ') === y.join(' ')) return true;
  const xs = new Set(x);
  const ys = new Set(y);
  if (Math.min(xs.size, ys.size) < 4) return false;
  let shared = 0;
  for (const w of xs) if (ys.has(w)) shared += 1;
  return shared / (xs.size + ys.size - shared) >= 0.8;
}

/** Pinned: the person's own fact or decision, never dropped to make room for an agent's. */
function pinned(kind: BriefKind, item: BriefItem): boolean {
  return kind !== 'question' && item.by === 'person';
}

/**
 * A list held to its cap: the oldest droppable item goes first, and only when
 * everything left is pinned does the oldest pinned one go. Items are kept in
 * the order they were written (oldest first).
 */
function capList(kind: BriefKind, items: BriefItem[]): BriefItem[] {
  const out = [...items];
  const cap = BRIEF_CAPS[kind];
  while (out.length > cap) {
    const i = out.findIndex((item) => !pinned(kind, item));
    out.splice(i >= 0 ? i : 0, 1);
  }
  return out;
}

export interface BriefAdd {
  kind: BriefKind;
  text: string;
  by: 'person' | Id;
  at: IsoDate;
  id: Id;
  messageId?: Id | null;
}

export type BriefAddResult =
  | { ok: true; brief: ChannelBrief; item: BriefItem }
  /** Already there, in other words or the same ones: nothing changed. */
  | { ok: false; reason: 'duplicate'; brief: ChannelBrief; item: BriefItem }
  | { ok: false; reason: 'empty' | 'full'; brief: ChannelBrief };

/**
 * Add one note. A note that matches one already in its list is not added
 * twice (the one there is returned). An agent's note that would only fit by
 * dropping something the person pinned is refused as `full`.
 */
export function addBriefItem(brief: ChannelBrief | null, add: BriefAdd): BriefAddResult {
  const base = brief ?? emptyBrief(add.at);
  const text = briefText(add.text);
  if (!text) return { ok: false, reason: 'empty', brief: base };
  const key = LIST[add.kind];
  const existing = base[key].find((i) => sameNote(i.text, text));
  if (existing) return { ok: false, reason: 'duplicate', brief: base, item: existing };
  const item: BriefItem = { id: add.id, text, by: add.by, at: add.at, messageId: add.messageId ?? null };
  const list = capList(add.kind, [...base[key], item]);
  if (!list.includes(item)) return { ok: false, reason: 'full', brief: base };
  return { ok: true, brief: { ...base, [key]: list, updatedAt: add.at }, item };
}

/** Which list an item is in, or null when it is in none. */
export function briefKindOf(brief: ChannelBrief | null, id: Id): BriefKind | null {
  if (!brief) return null;
  for (const kind of ['fact', 'decision', 'question'] as const) {
    if (brief[LIST[kind]].some((i) => i.id === id)) return kind;
  }
  return null;
}

/** The brief without the items `drop` matches; the same object when nothing matched. */
export function removeBriefItems(
  brief: ChannelBrief | null,
  drop: (item: BriefItem, kind: BriefKind) => boolean,
  at: IsoDate,
): ChannelBrief | null {
  if (!brief) return null;
  let changed = false;
  const next = { ...brief };
  for (const kind of ['fact', 'decision', 'question'] as const) {
    const key = LIST[kind];
    const kept = brief[key].filter((i) => !drop(i, kind));
    if (kept.length !== brief[key].length) {
      next[key] = kept;
      changed = true;
    }
  }
  return changed ? { ...next, updatedAt: at } : brief;
}

/**
 * The person's own edit of the whole brief (`channel.setBrief`), made safe.
 *
 * An item that comes back with its id and its words unchanged keeps who wrote
 * it and when, so an agent's note the person left alone stays the agent's (and
 * droppable). An item the person wrote or reworded is theirs: `by: 'person'`,
 * dated now. Text is cut to one line of `BRIEF_ITEM_MAX`, empties and repeats
 * go, and every list is held to its cap.
 */
export function personBrief(
  prev: ChannelBrief | null,
  incoming: unknown,
  at: IsoDate,
  newItemId: () => Id,
): ChannelBrief {
  const raw = (incoming && typeof incoming === 'object' ? incoming : {}) as Record<string, unknown>;
  const before = new Map<Id, BriefItem>();
  for (const kind of ['fact', 'decision', 'question'] as const) for (const i of prev?.[LIST[kind]] ?? []) before.set(i.id, i);
  const out = emptyBrief(at);
  for (const kind of ['fact', 'decision', 'question'] as const) {
    const key = LIST[kind];
    const list = Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];
    const items: BriefItem[] = [];
    for (const entry of list) {
      const e = (entry && typeof entry === 'object' ? entry : { text: entry }) as Record<string, unknown>;
      const text = briefText(e.text);
      if (!text || items.some((i) => sameNote(i.text, text))) continue;
      const old = typeof e.id === 'string' ? before.get(e.id) : undefined;
      if (old && old.text === text) {
        items.push(old);
      } else {
        const messageId = old?.messageId ?? (typeof e.messageId === 'string' ? e.messageId : null);
        items.push({ id: old?.id ?? newItemId(), text, by: 'person', at, messageId });
      }
    }
    out[key] = capList(kind, items);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* The prompt block                                                     */
/* ------------------------------------------------------------------ */

export interface BriefMember {
  name: string;
  role: string;
  lead: boolean;
  /** The agent this prompt is for. */
  self: boolean;
}

/**
 * How to use the team and the brief, said once at the foot of the block.
 *
 * Written without the words the mock engine acts on (read, list, search,
 * write, send...), because this text is in every channel turn's prompt and the
 * mock reads the whole prompt as its instructions.
 */
const BRIEF_GUIDANCE =
  'Before you ask the person anything, check this brief; when a teammate\'s job covers it, ask them with ' +
  'ask_teammate and wait:true. Ask the person only for what only they can decide or know. Keep the brief ' +
  'with update_brief: note a decision when one is made, a fact the others will need, a question the team is ' +
  'waiting on; resolve a question once it is answered; never note what is already here.';

/**
 * "## This channel": purpose, who is on the team and what each does, the
 * decisions, facts and open questions -- for every run in a channel thread,
 * before the conversation. Ids are shown so an agent can resolve a question.
 *
 * Kept to about `BRIEF_PROMPT_BUDGET` characters. The heading, purpose, team
 * and guidance always go in; then open questions (few, and the ones a turn is
 * most likely to settle), then decisions, then facts, the person's own and the
 * newest first, until the budget is spent. What did not fit is counted, so the
 * agent knows the brief is longer than what it sees. Each section is shown
 * oldest first, as it was written.
 */
export function briefBlock(input: {
  purpose: string;
  brief: ChannelBrief | null;
  members: readonly BriefMember[];
  budget?: number;
}): string {
  const budget = input.budget ?? BRIEF_PROMPT_BUDGET;
  const head: string[] = ['## This channel'];
  const purpose = input.purpose.replace(/\s+/g, ' ').trim();
  if (purpose) head.push(`Purpose: ${purpose.slice(0, 500)}`);
  if (input.members.length > 0) {
    head.push("Who's on the team (ask the one whose job covers it):");
    for (const m of input.members) {
      const tags = [m.self ? 'you' : '', m.lead ? 'lead' : ''].filter(Boolean).join(', ');
      head.push(`- ${m.name}${tags ? ` (${tags})` : ''}: ${m.role.replace(/\s+/g, ' ').trim().slice(0, 160) || 'no stated role'}`);
    }
  }
  const foot = BRIEF_GUIDANCE;

  const brief = input.brief;
  const sections: Array<{ kind: BriefKind; title: string; items: BriefItem[] }> = [
    { kind: 'question', title: 'Open questions:', items: brief?.questions ?? [] },
    { kind: 'decision', title: 'Decisions:', items: brief?.decisions ?? [] },
    { kind: 'fact', title: 'Facts:', items: brief?.facts ?? [] },
  ];

  let left = budget - head.join('\n').length - foot.length - 4;
  const shown = new Map<BriefKind, Set<Id>>();
  let hidden = 0;
  for (const s of sections) {
    const picked = new Set<Id>();
    shown.set(s.kind, picked);
    if (s.items.length === 0) continue;
    left -= s.title.length + 2;
    const order = [...s.items].reverse().sort((a, b) => Number(b.by === 'person') - Number(a.by === 'person'));
    for (const item of order) {
      const line = `- [${item.id}] ${item.text}`;
      if (line.length + 1 > left) {
        hidden += 1;
        continue;
      }
      left -= line.length + 1;
      picked.add(item.id);
    }
  }

  const body: string[] = [];
  for (const s of [sections[1]!, sections[2]!, sections[0]!]) {
    const picked = shown.get(s.kind)!;
    const lines = s.items.filter((i) => picked.has(i.id)).map((i) => `- [${i.id}] ${i.text}`);
    if (lines.length === 0) continue;
    body.push('', s.title, ...lines);
  }
  if (!brief || (brief.facts.length + brief.decisions.length + brief.questions.length === 0)) {
    body.push('', 'Nothing has been noted in the brief yet.');
  }
  if (hidden > 0) body.push(`(${hidden} older note${hidden === 1 ? '' : 's'} not shown.)`);
  return [...head, ...body, '', foot].join('\n');
}
