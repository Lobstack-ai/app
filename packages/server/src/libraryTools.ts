/**
 * A bot finding and reading files: the Library, from the bot's side.
 *
 * A bot could post a file and never read it again. Asked to "update last
 * week's status report" or "use the brief you wrote for Acme", it had to ask
 * the person to paste it back. These two tools close that:
 *
 *   list_files   the files you made, and the files in this conversation, newest
 *                version of each, with how many versions it has
 *   read_file    one file's text (Markdown, text, code, CSV, JSON, HTML, SVG,
 *                Mermaid); for anything else, what it is
 *
 * Both are read-only and never ask. Changing a file is posting it again under
 * the same name (post_document, post_file, ...): that becomes its next
 * version, shown in the canvas with the earlier ones. Nothing here can change
 * or delete a file.
 *
 * WHAT A BOT MAY SEE: files it made, anywhere, and files in the conversation
 * it is in. Not the whole Library: a bot in a public channel reads whatever
 * the channel says to it, and the whole Library would be a path to files from
 * private conversations it was never part of.
 */

import { historyLink, type Artifact, type Id, type LocalToolSpec } from '@harness/core';
import type { Store } from '@harness/store';

export interface LibraryToolContext {
  store: Store;
  botId: Id;
  threadId: Id;
  /** A file's words, or null when it is not text or its bytes are gone. */
  readText: (artifact: Artifact) => string | null;
}

export const LIBRARY_TOOLS = ['list_files', 'read_file'] as const;

/** More than this is cut, with the cut said, so one file cannot fill a context window. */
const READ_MAX_CHARS = 60_000;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

class LibraryToolError extends Error {}

export function buildLibraryTools(ctx: LibraryToolContext): LocalToolSpec[] {
  const { store, botId, threadId } = ctx;

  /** Every file this bot may see: newest version of each series first. */
  function visible(query?: string): Array<{ artifact: Artifact; threadId: Id; versions: number }> {
    const rows = [
      ...store.artifacts.listAll({ kind: 'all', botId, ...(query ? { query } : {}), limit: 500 }),
      ...store.artifacts.listAll({ kind: 'all', threadId, ...(query ? { query } : {}), limit: 500 }),
    ];
    const bySeries = new Map<string, { artifact: Artifact; threadId: Id; ids: Set<string> }>();
    for (const r of rows) {
      if (r.artifact.kind === 'link' || r.artifact.kind === 'diff') continue;
      const key = r.artifact.seriesId ?? r.artifact.id;
      const seen = bySeries.get(key);
      if (!seen) bySeries.set(key, { artifact: r.artifact, threadId: r.threadId, ids: new Set([r.artifact.id]) });
      else {
        seen.ids.add(r.artifact.id);
        // The two lists are each newest first, not together: keep the newest.
        if ((r.artifact.version ?? 1) > (seen.artifact.version ?? 1)) Object.assign(seen, { artifact: r.artifact, threadId: r.threadId });
      }
    }
    return [...bySeries.values()]
      .map(({ artifact, threadId: t, ids }) => ({ artifact, threadId: t, versions: ids.size }))
      .sort((a, b) => b.artifact.createdAt.localeCompare(a.artifact.createdAt));
  }

  /**
   * Where the file sits in its conversation, as the link a reply can carry.
   * The person clicks it, lands on the message with the file's card, and opens
   * it in the canvas from there -- the one way a bot can put a file in front of
   * somebody again without posting a copy.
   */
  function linkTo(a: Artifact, t: Id | undefined): string | undefined {
    const thread = t ?? store.runs.get(a.runId)?.threadId;
    return thread ? historyLink(thread, a.messageId ?? null) : undefined;
  }

  function find(key: unknown, version: unknown): Artifact {
    const k = str(key).trim();
    if (!k) throw new LibraryToolError('Say which file, by its name or id from list_files.');
    const all = visible();
    const hit =
      all.find((f) => f.artifact.id === k || f.artifact.seriesId === k) ??
      all.find((f) => f.artifact.name.toLowerCase() === k.toLowerCase()) ??
      all.find((f) => f.artifact.title.toLowerCase() === k.toLowerCase());
    if (!hit) throw new LibraryToolError(`There is no file called "${k}" that you made or that is in this conversation. list_files shows them.`);
    const n = typeof version === 'number' ? Math.floor(version) : 0;
    if (!n) return hit.artifact;
    const v = store.artifacts.versions(hit.artifact.id).find((a) => a.version === n);
    if (!v) throw new LibraryToolError(`"${hit.artifact.name}" has no version ${n}.`);
    return v;
  }

  return [
    {
      name: 'list_files',
      description:
        'List the files you have made and the files in this conversation -- documents, decks, spreadsheets, designs, apps -- ' +
        'newest version of each, with how many versions it has, and a link to where it was posted. read_file reads one. To ' +
        'show the person a file, put its link in your reply as [name](link): they open it from there. To change a file, ' +
        'post it again under the same name: that becomes its next version.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: { search: { type: 'string', description: 'Words in the file name or title.' } },
      },
      handler: async (args) => {
        const files = visible(str(obj(args).search).trim() || undefined).slice(0, 100);
        if (files.length === 0) return { files: [], note: 'No files yet.' };
        return {
          files: files.map(({ artifact: a, threadId: t, versions }) => ({
            id: a.id,
            name: a.name,
            title: a.title,
            kind: a.kind,
            version: a.version ?? 1,
            versions,
            bytes: a.bytes,
            made: a.createdAt,
            conversation: t === threadId ? 'this one' : store.threads.get(t)?.title ?? '',
            link: linkTo(a, t),
          })),
        };
      },
    },

    {
      name: 'read_file',
      description:
        "Read a file's text: Markdown, text, code, CSV, JSON, HTML, SVG or Mermaid. The newest version unless you name one. " +
        'For a PDF, Word, PowerPoint, Excel file or an image, says what it is but cannot show its contents.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'The file, by name or id from list_files.' },
          version: { type: 'number', description: 'Optional; the newest when left out.' },
        },
        required: ['file'],
      },
      handler: async (args) => {
        const a = obj(args);
        const art = find(a.file, a.version);
        const text = ctx.readText(art);
        const link = linkTo(art, undefined);
        const about = {
          id: art.id,
          name: art.name,
          title: art.title,
          version: art.version ?? 1,
          mediaType: art.mediaType,
          bytes: art.bytes,
          ...(link ? { link } : {}),
        };
        if (text === null) {
          return { ...about, note: 'This file is not text, so its contents cannot be read here. Its name, title and size are above.' };
        }
        if (text.length > READ_MAX_CHARS) {
          return { ...about, text: text.slice(0, READ_MAX_CHARS), cut: `Only the first ${READ_MAX_CHARS.toLocaleString('en-US')} of ${text.length.toLocaleString('en-US')} characters.` };
        }
        return { ...about, text };
      },
    },
  ];
}
