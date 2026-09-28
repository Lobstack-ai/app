import type { Artifact, Id, Run } from './domain.js';

/**
 * One document or file in the library, with its earlier versions.
 *
 * A routine that writes "weekly-report.md" every Monday produces a new
 * artifact each time. Listed flat, that is fifty rows of the same report; the
 * library shows one, with "12 versions" behind it. Same name from the same bot
 * is the whole rule -- two bots writing "notes.md" are two different things.
 */
export interface LibraryEntry {
  artifact: Artifact;
  botId: Id;
  threadId: Id;
  threadTitle: string;
  /** Older artifacts with the same name from the same bot, newest first. */
  versions: Artifact[];
  /**
   * The same document in another format, written by the same run: the Word
   * file `post_document` makes beside the page. One document, one row.
   */
  exports: Artifact[];
}

export interface LibraryRow {
  artifact: Artifact;
  botId: Id;
  threadId: Id;
  threadTitle: string;
}

const EXPORT = /\.(docx|pdf)$/i;
const PAGE = /\.md$/i;

/**
 * Rows arrive newest first; the first of each name is the entry, the rest its
 * versions. Then a Word or PDF file that the same run wrote beside a page of
 * the same name folds into that page as an export -- `post_document` always
 * writes both, and two rows for one document is the list lying about how much
 * is in it.
 */
export function groupVersions(rows: LibraryRow[]): LibraryEntry[] {
  const grouped: LibraryEntry[] = [];
  const byKey = new Map<string, LibraryEntry>();
  for (const row of rows) {
    const name = row.artifact.name.trim().toLowerCase();
    const key = name ? `${row.botId}\u0000${name}` : `id\u0000${row.artifact.id}`;
    const existing = byKey.get(key);
    if (existing) existing.versions.push(row.artifact);
    else {
      const entry: LibraryEntry = { ...row, versions: [], exports: [] };
      byKey.set(key, entry);
      grouped.push(entry);
    }
  }

  const pages = new Map<string, LibraryEntry>();
  for (const e of grouped) {
    if (PAGE.test(e.artifact.name)) pages.set(`${e.botId}\u0000${e.artifact.runId}\u0000${stem(e.artifact.name)}`, e);
  }
  return grouped.filter((e) => {
    if (!EXPORT.test(e.artifact.name)) return true;
    const page = pages.get(`${e.botId}\u0000${e.artifact.runId}\u0000${stem(e.artifact.name)}`);
    if (!page) return true;
    page.exports.push(e.artifact);
    return false;
  });
}

function stem(name: string): string {
  const n = name.trim().toLowerCase();
  const dot = n.lastIndexOf('.');
  return dot > 0 ? n.slice(0, dot) : n;
}

/** A run with the title of the conversation it happened in, for lists outside that conversation. */
export interface RunSummary {
  run: Run;
  threadTitle: string;
}

/**
 * What the Home screen shows, in one call.
 *
 * Approvals, routines and presence are already in the client's state and
 * update live; this carries what is not -- runs across every thread, recent
 * documents, today's spend -- and the counts the getting-started card reads.
 */
export interface HomeOverview {
  working: RunSummary[];
  /** Finished in the last 24 hours, newest first. */
  recent: RunSummary[];
  documents: LibraryEntry[];
  spendTodayUsd: number;
  firstRun: {
    /** Person-started runs that finished having used a tool or made a file. */
    realTasks: number;
    documents: number;
  };
}
