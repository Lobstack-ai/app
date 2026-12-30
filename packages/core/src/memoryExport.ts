/**
 * Memory as a person reads it: the plain buckets the Memory page groups by,
 * the words an item is shown with, and the two export files.
 *
 * THREE BUCKETS, NOT SIX SCOPES. The store knows six scopes and six kinds;
 * somebody looking after their agents needs to answer three questions:
 *
 *   About your business   what every agent reads (workspace knowledge)
 *   What <agent> knows    its facts, preferences, decisions and lessons
 *   What <agent> has done its past jobs (episodes)
 *
 * plus "About you" (the person, kept on this computer) and, only when there is
 * any, notes that belong to one client, repository or conversation. Everything
 * here is pure, so the daemon, the fixture client and the tests render the
 * same file from the same items.
 */

import { isStructuralLine, type MemoryItem, type MemoryKind, type MemoryScope } from './memory.js';
import { isPinnedNote, isUnverifiedNote } from './prompt.js';

/* ------------------------------------------------------------------ */
/* The starter text                                                    */
/* ------------------------------------------------------------------ */

/*
 * Until 0.11.29 a new workspace's knowledge was seeded with instructions about
 * the knowledge box itself. Being knowledge, it was prepended to every request
 * (paid for on every turn) and exported as if somebody had written it down as
 * a fact. Older builds said "bot", newer "agent"; both are recognised.
 */
const STARTER_LINES: readonly RegExp[] = [
  /^#\s*Workspace knowledge\s*$/i,
  /^Anything written here is read by every (?:bot|agent) on every task\. Use it for the facts\s*$/i,
  /^you would otherwise repeat in each conversation: what the company does, who the\s*$/i,
  /^customers are, which systems matter, how you like work reported back\.\s*$/i,
  /^Keep it short\. This text is prepended to every request, so it is the one piece of\s*$/i,
  /^context you pay for continuously\.\s*$/i,
];

/** True for a line of the old starter text, which is guidance about the box and not knowledge. */
export function isStarterKnowledgeLine(text: string): boolean {
  const t = text.trim();
  return STARTER_LINES.some((re) => re.test(t));
}

/**
 * The knowledge text with the old starter guidance taken out, and nothing else
 * changed. Only when the guidance is really there (its two telltale sentences
 * both present), so a person's own "# Workspace knowledge" heading over their
 * own facts is left alone.
 */
export function stripStarterKnowledge(md: string): string {
  const lines = md.split('\n');
  const has = (re: RegExp): boolean => lines.some((l) => re.test(l.trim()));
  if (!has(STARTER_LINES[1]!) || !has(STARTER_LINES[4]!)) return md;
  const kept = lines.filter((l) => !isStarterKnowledgeLine(l));
  // The blank lines that separated the starter paragraphs go with them.
  return tidyBlankLines(kept.join('\n'));
}

/*
 * Whitespace handled with plain string operations, not regexes: a pattern like
 * `\s+$` or `(\s*\n)+` backtracks quadratically on a long run of spaces, and
 * these run on text a person (or an agent) wrote.
 */

/** No blank lines at the start, at most one blank line in a row, nothing trailing. Linear. */
export function tidyBlankLines(text: string): string {
  const out: string[] = [];
  let blank = false;
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      blank = out.length > 0;
      continue;
    }
    if (blank) out.push('');
    blank = false;
    out.push(line);
  }
  return out.join('\n').trimEnd();
}

/** The text with any of `chars` taken off its end. Linear. */
function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && (chars.includes(text[end - 1]!) || text[end - 1]!.trim() === '')) end -= 1;
  return text.slice(0, end);
}

/** A Markdown heading's text (`## Customers` -> `Customers`), or null. Linear. */
export function headingText(line: string): string | null {
  const t = line.trimStart();
  let n = 0;
  while (n < t.length && t[n] === '#') n += 1;
  if (n < 1 || n > 6) return null;
  const rest = t.slice(n);
  if (rest === '' || rest[0]!.trim() !== '') return null;
  return rest.trim();
}

/* ------------------------------------------------------------------ */
/* One item, in words                                                  */
/* ------------------------------------------------------------------ */

/** The kind as a person reads it. */
export const MEMORY_KIND_LABEL: Record<MemoryKind, string> = {
  fact: 'Fact',
  preference: 'Preference',
  decision: 'Decision',
  lesson: 'Lesson',
  taste: 'Preference',
  episode: 'Past job',
};

export interface MemoryText {
  /** The words, with no bullet and no markers. */
  text: string;
  pinned: boolean;
  /** Saved while reading outside content: a fact to check, shown as "not yet confirmed". */
  unverified: boolean;
}

/** A stored line as a person reads it: no bullet, no `[pin]`, no `[unverified]`, whatever their order. */
export function memoryText(raw: string): MemoryText {
  const pinned = isPinnedNote(raw);
  const unverified = isUnverifiedNote(raw) || /^\s*(?:[-*+]\s+)?\[unverified\]/i.test(raw);
  let t = raw.replace(/^\s*[-*+]\s+/, '');
  for (let i = 0; i < 3; i += 1) t = t.replace(/^\s*\[(?:pin|unverified)\]\s*/i, '');
  return { text: t.trim(), pinned, unverified };
}

/**
 * Text cut to at most `max` characters, never mid-word. Whole sentences when
 * that keeps most of it; otherwise the last whole word and an ellipsis, so a
 * reader can see it was shortened.
 */
export function shortenAtBoundary(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max);
  const sentenceEnd = Math.max(...[...head.matchAll(/[.!?…]["'”’)]?(?=\s|$)/g)].map((m) => (m.index ?? -1) + m[0].length));
  if (sentenceEnd >= max * 0.6) return head.slice(0, sentenceEnd).trim();
  const space = head.lastIndexOf(' ');
  const cut = trimEndOf(space > max * 0.5 ? head.slice(0, space) : head, ',;:–—-');
  return `${cut}…`;
}

/** Where earlier builds cut a past job: at 400 characters, wherever that fell. */
const OLD_EPISODE_CAP = 400;

/**
 * A past job as written by builds that cut it mid-word ("…and saved the en").
 * The lost words are gone; what is left ends on a whole sentence or a whole
 * word with an ellipsis, so it never reads as a typo.
 */
export function tidyEpisodeText(text: string): string {
  const t = text.trim();
  if (/[.!?…"'”’)\]]$/.test(t)) return t;
  if (t.length < OLD_EPISODE_CAP - 30) return t;
  return shortenAtBoundary(t, t.length - 1);
}

/** The words an item is shown with, everywhere: tidied when it is a past job. */
export function memoryDisplay(item: Pick<MemoryItem, 'text' | 'kind' | 'pinned'>): MemoryText {
  const m = memoryText(item.text);
  return { ...m, pinned: item.pinned || m.pinned, text: item.kind === 'episode' ? tidyEpisodeText(m.text) : m.text };
}

/* ------------------------------------------------------------------ */
/* Buckets                                                             */
/* ------------------------------------------------------------------ */

export type MemoryBucket = 'you' | 'business' | 'knows' | 'done' | 'client' | 'repo' | 'thread';

/** Which plain bucket an item belongs in. */
export function memoryBucket(item: Pick<MemoryItem, 'scope' | 'kind'>): MemoryBucket {
  const by: Record<MemoryScope, MemoryBucket> = {
    user: 'you',
    workspace: 'business',
    bot: 'knows',
    client: 'client',
    repo: 'repo',
    thread: 'thread',
  };
  if (item.scope === 'bot' && item.kind === 'episode') return 'done';
  return by[item.scope];
}

/** True for an item a person would call a memory: not a heading in the notes, not the old starter text. */
export function isListedMemory(item: Pick<MemoryItem, 'text'>): boolean {
  return !isStructuralLine(item.text) && !isStarterKnowledgeLine(memoryText(item.text).text);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "15 Oct 2026", in UTC, so an export reads the same wherever it was made. */
export function memoryDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

/** One item in the .json export. `memory.import` reads scope, bot, kind, text and pinned. */
export interface MemoryExportItem {
  scope: MemoryScope;
  /** A bot's name for bot scope, so an import elsewhere can find the same agent. */
  bot?: string;
  /** A client's tag, for client scope. */
  client?: string;
  kind: MemoryKind;
  /** Exactly as stored, markers included, so an import puts back what was there. */
  text: string;
  pinned: boolean;
  source: string;
  createdAt: string;
  updatedAt?: string;
  useCount?: number;
}

export interface MemoryExportFile {
  format: 'lobstack-memory';
  version: 1;
  exportedAt: string;
  workspace?: string;
  items: MemoryExportItem[];
}

export interface MemoryExportInput {
  workspaceName: string;
  exportedAt: string;
  /** Live items (not forgotten). Headings and the old starter text are left out here. */
  items: readonly MemoryItem[];
  botName: (id: string) => string | undefined;
  repoName?: (id: string) => string | undefined;
}

export interface MemoryExport {
  json: string;
  markdown: string;
  /** Items in the files (headings and starter text not counted). */
  count: number;
  /** The items written, in file order, for the audit trail. */
  ids: string[];
}

const SCOPE_ORDER: Record<MemoryScope, number> = { user: 0, workspace: 1, bot: 2, client: 3, repo: 4, thread: 5 };

function byPlace(a: MemoryItem, b: MemoryItem): number {
  return SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope] || a.scopeId.localeCompare(b.scopeId) || a.ord - b.ord || a.createdAt.localeCompare(b.createdAt);
}

/** Pinned first, then in the person's own order. */
function pinnedFirst(list: MemoryItem[]): MemoryItem[] {
  return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.ord - b.ord || a.createdAt.localeCompare(b.createdAt));
}

function newestFirst(list: MemoryItem[]): MemoryItem[] {
  return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

function used(n: number): string {
  return n === 1 ? 'used once' : `used ${n} times`;
}

/** One bullet: the words, then a quiet line of what it is. */
function bullet(item: MemoryItem, opts: { kind?: boolean } = {}): string {
  const d = memoryDisplay(item);
  const meta = [
    opts.kind === false ? null : MEMORY_KIND_LABEL[item.kind],
    d.pinned ? 'pinned' : null,
    d.unverified ? 'not yet confirmed' : null,
    item.kind === 'episode' ? null : `added ${memoryDay(item.createdAt)}`,
    item.useCount > 0 ? used(item.useCount) : null,
  ].filter(Boolean);
  const lead = item.kind === 'episode' ? `**${memoryDay(item.createdAt)}** — ` : '';
  return `- ${lead}${d.text}${meta.length ? ` · _${meta.join(' · ')}_` : ''}`;
}

/** Workspace knowledge keeps the person's own headings, one level down. */
function knowledgeLines(list: MemoryItem[]): string[] {
  const out: string[] = [];
  for (const it of [...list].sort((a, b) => a.ord - b.ord)) {
    if (isStarterKnowledgeLine(memoryText(it.text).text)) continue;
    const heading = headingText(it.text);
    if (heading !== null) {
      out.push('', `### ${heading}`, '');
      continue;
    }
    if (isStructuralLine(it.text)) continue;
    out.push(bullet(it, { kind: false }));
  }
  return out;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The two export files from one set of items: a Markdown copy a person can
 * read top to bottom, and a .json backup that `memory.import` reads back.
 */
export function buildMemoryExport(input: MemoryExportInput): MemoryExport {
  const live = input.items.filter((i) => !i.forgottenAt && isListedMemory(i));
  const knowledge = input.items.filter((i) => !i.forgottenAt && i.scope === 'workspace');
  const ordered = [...live].sort(byPlace);
  const botName = (id: string): string => input.botName(id) ?? 'A deleted agent';

  const file: MemoryExportFile = {
    format: 'lobstack-memory',
    version: 1,
    exportedAt: input.exportedAt,
    workspace: input.workspaceName,
    items: ordered.map((i) => ({
      scope: i.scope,
      ...(i.scope === 'bot' && input.botName(i.scopeId) ? { bot: input.botName(i.scopeId)! } : {}),
      ...(i.scope === 'client' ? { client: i.scopeId } : {}),
      kind: i.kind,
      text: i.text,
      pinned: i.pinned,
      source: i.source,
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
      ...(i.useCount > 0 ? { useCount: i.useCount } : {}),
    })),
  };

  const of = (b: MemoryBucket): MemoryItem[] => live.filter((i) => memoryBucket(i) === b);
  const you = pinnedFirst(of('you'));
  const business = live.filter((i) => i.scope === 'workspace');
  const agents = new Map<string, { knows: MemoryItem[]; done: MemoryItem[] }>();
  for (const i of live.filter((x) => x.scope === 'bot')) {
    const a = agents.get(i.scopeId) ?? { knows: [], done: [] };
    (i.kind === 'episode' ? a.done : a.knows).push(i);
    agents.set(i.scopeId, a);
  }
  const agentList = [...agents].sort(([a], [b]) => botName(a).localeCompare(botName(b)) || a.localeCompare(b));
  const grouped = (b: MemoryBucket, name: (id: string) => string): Array<[string, MemoryItem[]]> => {
    const m = new Map<string, MemoryItem[]>();
    for (const i of of(b)) m.set(i.scopeId, [...(m.get(i.scopeId) ?? []), i]);
    return [...m].map(([id, list]) => [name(id), pinnedFirst(list)] as [string, MemoryItem[]]).sort(([a], [b]) => a.localeCompare(b));
  };
  const clients = grouped('client', (id) => id);
  const repos = grouped('repo', (id) => input.repoName?.(id) ?? 'A removed repository');
  const threads = pinnedFirst(of('thread'));

  const md: string[] = [];
  md.push(`# Memory: ${input.workspaceName}`, '');
  md.push(`Exported ${memoryDay(input.exportedAt)} · ${plural(live.length, 'item', 'items')}`, '');
  md.push(
    '> **How to read this.** Each section is one place memory lives: what every agent knows about your business, ' +
      'then what each agent knows and has done. _Pinned_ items are always given to the agent. ' +
      '_Not yet confirmed_ means it was picked up while reading outside content, such as a web page or an email, so check it before relying on it. ' +
      'To bring this memory into another workspace, import the .json file, not this one.',
    '',
  );

  if (live.length === 0) {
    md.push('Nothing remembered yet.', '');
    return { json: JSON.stringify(file, null, 2), markdown: md.join('\n'), count: 0, ids: [] };
  }

  const contents: string[] = [];
  if (you.length) contents.push(`- About you: ${plural(you.length, 'item', 'items')}`);
  if (business.length) contents.push(`- About your business: ${plural(business.length, 'item', 'items')}`);
  for (const [id, a] of agentList) {
    const parts = [a.knows.length ? `knows ${plural(a.knows.length, 'thing', 'things')}` : null, a.done.length ? plural(a.done.length, 'past job', 'past jobs') : null].filter(Boolean);
    contents.push(`- ${botName(id)}: ${parts.join(', ')}`);
  }
  if (clients.length) contents.push(`- For clients: ${plural(of('client').length, 'item', 'items')}`);
  if (repos.length) contents.push(`- For repositories: ${plural(of('repo').length, 'item', 'items')}`);
  if (threads.length) contents.push(`- For single conversations: ${plural(threads.length, 'item', 'items')}`);
  md.push('## Contents', '', ...contents, '');

  if (you.length) {
    md.push('## About you', '', '_Kept on this computer only. Every agent reads it, in every workspace._', '');
    md.push(...you.map((i) => bullet(i)), '');
  }
  if (business.length) {
    md.push('## About your business', '', '_Every agent reads this on every request._', '');
    md.push(...tidyBlankLines(knowledgeLines(knowledge).join('\n')).split('\n'), '');
  }
  for (const [id, a] of agentList) {
    md.push(`## ${botName(id)}`, '');
    if (a.knows.length) {
      md.push(`### What ${botName(id)} knows`, '', ...pinnedFirst(a.knows).map((i) => bullet(i)), '');
    }
    if (a.done.length) {
      md.push(
        `### What ${botName(id)} has done`,
        '',
        '_Short records of finished jobs, newest first. Each is kept for 90 days, longer while it keeps being useful._',
        '',
        ...newestFirst(a.done).map((i) => bullet(i, { kind: false })),
        '',
      );
    }
  }
  const named = (title: string, groups: Array<[string, MemoryItem[]]>): void => {
    if (!groups.length) return;
    md.push(`## ${title}`, '');
    for (const [name, list] of groups) md.push(`### ${name}`, '', ...list.map((i) => bullet(i)), '');
  };
  named('For clients', clients);
  named('For repositories', repos);
  if (threads.length) {
    md.push('## For single conversations', '', '_Notes that only apply inside one conversation._', '', ...threads.map((i) => bullet(i)), '');
  }

  return {
    json: JSON.stringify(file, null, 2),
    markdown: `${tidyBlankLines(md.join('\n'))}\n`,
    count: live.length,
    ids: ordered.map((i) => i.id),
  };
}
