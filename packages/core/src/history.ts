/**
 * Past conversations as something you can search (E2 in
 * docs/specs/agent-workspace.md).
 *
 * Every message and every conversation title is indexed on this computer
 * (SQLite FTS5, migration 30). A person searches from ⌘K; a bot searches with
 * `search_history` and cites what it found. Messages marked as decisions rank
 * first, because "what did we decide" is the question this exists for.
 */

import type { AuthorKind, Id, IsoDate } from './domain.js';

/** Wraps a matched word in a snippet. Control characters, so no message text can contain them. */
export const HIT_OPEN = '\u0002';
export const HIT_CLOSE = '\u0003';

export interface HistoryHit {
  threadId: Id;
  threadTitle: string;
  channelId: Id;
  /** The bot the conversation was opened with. */
  botId: Id;
  /** Null when the title matched rather than a message. */
  messageId: Id | null;
  authorKind: AuthorKind | null;
  authorId: string | null;
  /** A few words either side of the match, matches wrapped in HIT_OPEN/HIT_CLOSE. */
  snippet: string;
  at: IsoDate;
  decided: boolean;
  /** bm25: lower is better. Comparable within one search only. */
  rank: number;
}

export interface HistorySearch {
  /** Only conversations this bot was in (opened with it, or it wrote in them). */
  botId?: Id;
  channelId?: Id;
  since?: IsoDate;
  until?: IsoDate;
  limit?: number;
}

/** A snippet as plain text, matches in **bold** -- what a model reads. */
export function snippetMarkdown(snippet: string): string {
  return snippet.replaceAll(HIT_OPEN, '**').replaceAll(HIT_CLOSE, '**');
}

/** A snippet as runs of text, each marked as a match or not -- what a screen renders. */
export function snippetParts(snippet: string): Array<{ text: string; hit: boolean }> {
  const parts: Array<{ text: string; hit: boolean }> = [];
  let hit = false;
  let buf = '';
  for (const ch of snippet) {
    if (ch === HIT_OPEN || ch === HIT_CLOSE) {
      if (buf) parts.push({ text: buf, hit });
      buf = '';
      hit = ch === HIT_OPEN;
      continue;
    }
    buf += ch;
  }
  if (buf) parts.push({ text: buf, hit });
  return parts;
}

/** The retention choices Settings offers. Null is forever. */
export const HISTORY_RETENTION_CHOICES: ReadonlyArray<number | null> = [null, 365, 90, 30];

/** How long an Astac agent's past runs can be kept. 0 is not at all, null is until the person clears them. */
export const ASTAC_RUNS_CHOICES: ReadonlyArray<number | null> = [0, 30, 90, 365, null];
export const ASTAC_RUNS_DEFAULT = 30;

/** What the setting comes to: runs hold the same words conversations do, so they are never kept for longer. */
export function astacRunsDays(w: { astacRunsDays?: number | null; historyRetentionDays?: number | null }): number | null {
  const runs = w.astacRunsDays === undefined ? ASTAC_RUNS_DEFAULT : w.astacRunsDays;
  const words = w.historyRetentionDays ?? null;
  return runs === null ? words : words === null ? runs : Math.min(runs, words);
}

/** What a conversation cleared by retention says in place of its words. */
export const CLEARED_BODY = '_Cleared by your history setting. What this cost and any files it made are kept._';

/**
 * A link to a conversation, or to one message in it, that a bot can put in a
 * reply. A fragment, so the Markdown renderer's safe-link rule lets it through
 * and the window opens it in place (MessageRow) rather than in a browser.
 */
export function historyLink(threadId: Id, messageId: Id | null): string {
  return messageId ? `#thread/${threadId}/${messageId}` : `#thread/${threadId}`;
}

/** The thread and message a `historyLink` names, or null. */
export function parseHistoryLink(href: string): { threadId: Id; messageId: Id | null } | null {
  const m = /^#thread\/([A-Za-z0-9_]+)(?:\/([A-Za-z0-9_]+))?$/.exec(href.trim());
  return m ? { threadId: m[1]!, messageId: m[2] ?? null } : null;
}
