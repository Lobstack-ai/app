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

/** One artifact as the canvas opens it: the version asked for and its whole series. */
export interface ArtifactDetail {
  artifact: Artifact;
  botId: Id;
  threadId: Id;
  threadTitle: string;
  /** Every version in the series, newest first, including `artifact`. */
  versions: Artifact[];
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
    /*
     * The series when the daemon recorded one (migration 33): a person's edit
     * and a requested revision join it explicitly. Otherwise the old rule,
     * same bot and same name, which is also how the migration assigned them.
     */
    const name = row.artifact.name.trim().toLowerCase();
    const key = row.artifact.seriesId
      ? `series\u0000${row.artifact.seriesId}`
      : name
        ? `${row.botId}\u0000${name}`
        : `id\u0000${row.artifact.id}`;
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

/**
 * Of the files one post made, the one to open: the page over its Word copy,
 * the web page over a design's PNG and PDF, the deck over its PDF. Used to
 * open the canvas once per post rather than once per file.
 */
export function leadArtifact<T extends Pick<Artifact, 'name' | 'kind'>>(files: readonly T[]): T | null {
  let best: T | null = null;
  let bestRank = Infinity;
  for (const f of files) {
    const rank = f.kind === 'app' ? -1 : (RANK[ext(f.name)] ?? 20);
    if (rank < bestRank) {
      best = f;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * What a bot is told when a person asks for a change to something it made.
 *
 * The current text goes with it (capped), because "make the second paragraph
 * shorter" means nothing without it, and the model's own session may no longer
 * hold the version the person is looking at -- they may have edited it.
 * The file name is spelled out: posting under the same name is what makes the
 * revision the next version rather than a new document.
 */
export function revisionPrompt(input: {
  name: string;
  title: string;
  instruction: string;
  selection?: string;
  text: string | null;
  version: number;
}): string {
  const cap = 60_000;
  const text = input.text === null ? null : input.text.length > cap ? `${input.text.slice(0, cap)}\n[…cut at ${cap.toLocaleString('en-US')} characters]` : input.text;
  const quote = (t: string): string => t.trim().split('\n').map((l) => `> ${l}`).join('\n');
  const parts = [
    `The person asked for a change to **${input.title || input.name}** (\`${input.name}\`, version ${input.version}).`,
    '',
    input.selection?.trim() ? `They selected this passage:\n${quote(input.selection.slice(0, 4000))}\n` : 'They did not select a passage; the request is about the whole thing.\n',
    `What they want:\n${quote(input.instruction)}`,
  ];
  if (text !== null) parts.push('', `The current version, in full:\n\n\`\`\`\n${text}\n\`\`\``);
  parts.push(
    '',
    `Make the change and post the whole revised file under exactly the same name, \`${input.name}\`, so it becomes the next ` +
      'version. Use the same tool that made it (post_document, post_design, post_app, post_diagram...) with the same title, ' +
      'or post_file with that filename. Change only what was asked; keep the rest as it is. Then say in a sentence what you changed.',
  );
  return parts.join('\n');
}

/**
 * Whether the canvas can edit this as text and diff its versions: Markdown,
 * plain text, code, CSV, JSON, HTML, SVG, Mermaid. Not Word, PDF, decks,
 * workbooks or pictures -- those are shown, and changed by asking the bot.
 */
export function isEditableText(mediaType: string, name: string): boolean {
  const m = mediaType.toLowerCase().split(';')[0]!.trim();
  if (m.startsWith('text/')) return true;
  if (/^application\/(json|xml|javascript|x-yaml|yaml|toml|sql|x-sh)$/.test(m) || m === 'image/svg+xml') return true;
  return /\.(md|markdown|txt|csv|tsv|json|html?|svg|mmd|mermaid|ya?ml|toml|xml|js|ts|tsx|jsx|css|py|rb|go|rs|sh|sql)$/i.test(name.trim());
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
