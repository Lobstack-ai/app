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
}

export interface LibraryRow {
  artifact: Artifact;
  botId: Id;
  threadId: Id;
  threadTitle: string;
}

/** Rows arrive newest first; the first of each name is the entry, the rest its versions. */
export function groupVersions(rows: LibraryRow[]): LibraryEntry[] {
  const out: LibraryEntry[] = [];
  const byKey = new Map<string, LibraryEntry>();
  for (const row of rows) {
    const name = row.artifact.name.trim().toLowerCase();
    const key = name ? `${row.botId}\u0000${name}` : `id\u0000${row.artifact.id}`;
    const existing = byKey.get(key);
    if (existing) existing.versions.push(row.artifact);
    else {
      const entry: LibraryEntry = { ...row, versions: [] };
      byKey.set(key, entry);
      out.push(entry);
    }
  }
  return out;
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
