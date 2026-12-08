import { useEffect, useState } from 'react';
import type { LibraryEntry } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { Search } from '../../components/Icon.js';
import { fileKind, KindGlyph, kindWord, plainName, type FileKind } from '../../views/libraryKinds.js';
import { TitleHeader } from '../parts.js';
import { href } from '../router.js';
import { shortAgo } from '../words.js';

/**
 * The Library: what the agents made, newest first, with a search and four
 * filters. The same `artifact.list` the desktop's Library calls. Opening a
 * file's contents needs blobs (W5, A5), so in v1 an entry opens the
 * conversation it came from.
 */

export const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'docs', label: 'Docs' },
  { id: 'decks', label: 'Decks' },
  { id: 'sheets', label: 'Sheets' },
] as const;
export type FilterId = (typeof FILTERS)[number]['id'];

const KINDS: Record<Exclude<FilterId, 'all'>, readonly FileKind[]> = {
  docs: ['document', 'pdf'],
  decks: ['slides'],
  sheets: ['spreadsheet'],
};

export function matchesFilter(entry: LibraryEntry, filter: FilterId): boolean {
  return filter === 'all' || KINDS[filter].includes(fileKind(entry.artifact));
}

export function LibraryScreen(): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  useEffect(() => {
    if (!state.ready) return undefined;
    let live = true;
    const t = setTimeout(() => {
      void actions.library({ kind: 'all', ...(query.trim() ? { query: query.trim() } : {}) }).then((r) => {
        if (live) setEntries(r ?? []);
      });
    }, query ? 200 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [actions, state.ready, query]);
  return <LibraryView entries={entries} query={query} onQuery={setQuery} />;
}

export function LibraryView({
  entries,
  query,
  onQuery,
  initialFilter = 'all',
}: {
  entries: LibraryEntry[] | null;
  query: string;
  onQuery: (q: string) => void;
  initialFilter?: FilterId;
}): JSX.Element {
  const state = useAppState();
  const [filter, setFilter] = useState<FilterId>(initialFilter);
  const shown = (entries ?? []).filter((e) => matchesFilter(e, filter));
  return (
    <>
      <TitleHeader title="Library" />
      <div className="ph-lib__tools">
        <label className="ph-search">
          <Search size={16} />
          <span className="ph-sr">Search the Library</span>
          <input type="search" placeholder="Search documents, decks, sheets" value={query} onChange={(e) => onQuery(e.target.value)} />
        </label>
        <div className="ph-chips" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" className="ph-chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {entries === null ? (
        <p className="ph-empty">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="ph-empty">{query ? `Nothing matches “${query}”.` : 'Nothing here yet.'}</p>
      ) : (
        <ul className="ph-lib" aria-label="Files">
          {shown.map((e) => {
            const kind = fileKind(e.artifact);
            const title = e.artifact.title || plainName(e.artifact.name);
            const bot = botById(state, e.botId);
            const versions = e.versions.length + 1;
            return (
              <li key={e.artifact.id}>
                <a className="ph-file-tile" href={href({ name: 'thread', id: e.threadId })}>
                  <span className={`ph-file-tile__paper is-${kind}`} aria-hidden="true">
                    <span className="ph-file-tile__glyph">
                      <KindGlyph kind={kind} size={18} />
                    </span>
                    <span className="ph-file-tile__heading">{title}</span>
                    <span className="ph-file-tile__lines">
                      <span />
                      <span />
                      <span />
                    </span>
                  </span>
                  <span className="ph-file-tile__name">{title}</span>
                  <span className="ph-file-tile__sub">
                    {[bot?.name ?? 'An agent', kindWord(kind), shortAgo(e.artifact.createdAt), versions > 1 ? `${versions} versions` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
