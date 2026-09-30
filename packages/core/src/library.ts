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
   * The same deliverable in another format, written by the same run: the Word
   * file beside a page, the PDF and PNG beside a design, the PDF beside a
   * deck. One deliverable, one row.
   */
  exports: Artifact[];
}

export interface LibraryRow {
  artifact: Artifact;
  botId: Id;
  threadId: Id;
  threadTitle: string;
}

/**
 * One deliverable, several files: which of them is the row and which are its
 * other formats. Lower wins. A document's page is its Markdown; a design with
 * no Markdown is its web page; a deck is its PowerPoint file; a spreadsheet its
 * workbook; a diagram its source. Everything else from the same run with the
 * same name folds in behind whichever of those it sits beside.
 */
const RANK: Record<string, number> = {
  md: 0, html: 1, pptx: 2, xlsx: 3, mmd: 4,
  docx: 10, pdf: 10, png: 10, svg: 10, csv: 10,
};

function ext(name: string): string {
  return /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? '';
}

/**
 * Rows arrive newest first; the first of each name is the entry, the rest its
 * versions. Then the files one run wrote under one name -- `post_document`'s
 * page and Word copy, `post_design`'s page, PNG and PDF, `post_slides`' deck and
 * PDF -- fold into the one that best stands for them (see `RANK`), because two
 * or three rows for one deliverable is the list lying about how much is in it.
 * A design's PNGs are named `name-1.png`, `name-2.png`, and fold the same way.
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

  const family = (e: LibraryEntry): string | null => {
    const x = ext(e.artifact.name);
    if (!(x in RANK)) return null;
    const base = x === 'png' ? stem(e.artifact.name).replace(/-\d+$/, '') : stem(e.artifact.name);
    return `${e.botId}\u0000${e.artifact.runId}\u0000${base}`;
  };
  const lead = new Map<string, LibraryEntry>();
  for (const e of grouped) {
    const f = family(e);
    if (!f) continue;
    const current = lead.get(f);
    if (!current || RANK[ext(e.artifact.name)]! < RANK[ext(current.artifact.name)]!) lead.set(f, e);
  }
  return grouped.filter((e) => {
    const f = family(e);
    const head = f ? lead.get(f) : undefined;
    if (!head || head === e) return true;
    // Only a lesser format folds; two primaries (say a .pptx and an .xlsx that
    // happen to share a name) stay two rows.
    if (RANK[ext(e.artifact.name)]! < 10 && RANK[ext(head.artifact.name)]! < 10) return true;
    head.exports.push(e.artifact);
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
