import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artifact, LibraryEntry, MethodParams } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { previewKindFor } from '../lib/preview/formats.js';
import { useMediaUrl, useSeen } from '../components/preview/hooks.js';
import { formatBytes, formatRelative } from '../lib/format.js';
import { artifactTarget, type ViewerTarget } from '../components/ArtifactViewer.js';
import { openInCanvas } from '../components/Canvas.js';
import { BotSigil } from '../components/Sigil.js';
import { Select } from '../components/Select.js';
import { Search } from '../components/Icon.js';
import { Skeleton } from '../components/Skeleton.js';
import { EmptyState } from '../components/EmptyState.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import { KindGlyph, exportLabels, fileKind, kindWord, plainName, type FileKind } from './libraryKinds.js';
import { LIBRARY_KINDS, libraryFilter, useLibraryFilter, type LibraryKind } from '../lib/libraryFilter.js';
import { Tables } from './Tables.js';
import './views.css';
import './library.css';

/*
 * THE LIBRARY.
 *
 * Every file any bot has made, in one place, newest first. Before this, a
 * report lived only under the message that produced it -- so finding last
 * Monday's digest meant remembering which conversation it was in and
 * scrolling to it.
 *
 * Versions are the one idea here: the same name from the same bot is one row
 * with its history behind it, so a routine that rewrites a report every
 * morning is one line, not thirty.
 */

type Kind = NonNullable<MethodParams['artifact.list']['kind']>;

/* Documents, Apps, Other files, Tables, Everything (lib/libraryFilter.ts). Tables is drawn here, not listed by the daemon. */
const KINDS: ReadonlyArray<[LibraryKind, string]> = LIBRARY_KINDS;

export function entryTarget(e: LibraryEntry): ViewerTarget {
  return { ...artifactTarget(e.artifact), versions: e.versions.map(artifactTarget) };
}

/**
 * The row's picture: the image itself for a raster image, fetched once the row
 * is near the screen, and otherwise the glyph for its kind.
 */
function Thumb({ a, kind }: { a: Artifact; kind: FileKind }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  const raster = previewKindFor(a.mediaType, a.name) === 'image';
  const seen = useSeen(ref);
  const { value: url } = useMediaUrl(a.sha256, a.mediaType, a.name, raster && seen);
  return (
    <span ref={ref} className={`lib__thumb lib__thumb--${kind}${url ? ' has-image' : ''}`} aria-hidden="true">
      {url ? <img src={url} alt="" draggable={false} /> : <KindGlyph kind={kind} />}
    </span>
  );
}

function fullDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/*
 * One list, not a table with chips on top of it. Each row is: a thumbnail,
 * the title on its own line (nothing ever drawn over it), and under it the
 * kind in a word, its versions and its other formats -- all in the flow, so a
 * long title ellipsises and never runs under a chip. The size and the raw
 * file name are for Advanced; Simple shows what a person asked for.
 */
export function LibraryRows({
  entries,
  onOpen,
  onOpenFile,
}: {
  entries: LibraryEntry[];
  onOpen: (e: LibraryEntry) => void;
  onOpenFile?: (t: ViewerTarget) => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const advanced = !state.simple;
  return (
    <div className={`lib${advanced ? ' lib--advanced' : ''}`} role="table" aria-label="Library">
      <div className="lib__row lib__row--head" role="row">
        <span role="columnheader" className="lib__main">Name</span>
        <span role="columnheader" className="lib__bot">Agent</span>
        <span role="columnheader" className="lib__thread">Conversation</span>
        <span role="columnheader" className="lib__when">Updated</span>
        {advanced ? <span role="columnheader" className="lib__size">Size</span> : null}
      </div>
      {entries.map((e) => {
        const a = e.artifact;
        const bot = botById(state, e.botId);
        const kind = fileKind(a);
        const title = a.title || plainName(a.name);
        const labels = exportLabels(e.exports);
        return (
          <div key={a.id} className="lib__row" role="row">
            <div className="lib__main" role="cell">
              <Thumb a={a} kind={kind} />
              <button type="button" className="lib__open" onClick={() => onOpen(e)} title={title}>
                {title}
              </button>
              <span className="lib__meta">
                <span className="lib__kind">{kindWord(kind)}</span>
                {e.versions.length > 0 ? <span>{e.versions.length + 1} versions</span> : null}
                {e.exports.length > 0 ? (
                  <span className="lib__also">
                    <span>Also as</span>
                    {e.exports.map((x, i) => (
                      <button
                        key={x.id}
                        type="button"
                        className="lib__export"
                        title={`Open ${x.name}`}
                        onClick={() => onOpenFile?.(artifactTarget(x))}
                      >
                        {labels[i]}
                      </button>
                    ))}
                  </span>
                ) : null}
                {advanced ? <span className="lib__file">{a.name}</span> : null}
              </span>
            </div>
            <span className="lib__bot" role="cell" title={bot?.name}>
              <BotSigil id={e.botId} name={bot?.name} size={20} />
              <span className="lib__bot-name">{bot?.name ?? 'An agent'}</span>
            </span>
            <span role="cell" className="lib__thread">
              <button
                type="button"
                className="lib__link"
                title={e.threadTitle || 'Untitled conversation'}
                onClick={() => void actions.openThread(e.threadId)}
              >
                {e.threadTitle || 'Untitled conversation'}
              </button>
            </span>
            <span role="cell" className="lib__when" title={fullDate(a.createdAt)}>
              {formatRelative(a.createdAt)}
            </span>
            {advanced ? (
              <span role="cell" className="lib__size">
                {formatBytes(a.bytes)}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** The list's own shape while it loads, so nothing moves when it lands. */
function LibrarySkeleton(): JSX.Element {
  return (
    <div className="lib lib--loading" role="status" aria-busy="true">
      <span className="sr-only">Loading the library</span>
      {[62, 48, 70, 40, 56, 44].map((w, i) => (
        <div key={i} className="lib__row" aria-hidden="true">
          <div className="lib__main">
            <Skeleton className="lib__thumb" w={40} h={40} />
            <Skeleton className="lib__open" w={`${w}%`} h={11} />
            <Skeleton className="lib__meta" w={`${w / 2}%`} h={9} />
          </div>
          <span className="lib__bot">
            <Skeleton w={20} h={20} />
            <Skeleton w="50%" h={9} />
          </span>
          <span className="lib__thread">
            <Skeleton w="60%" h={9} />
          </span>
          <span className="lib__when">
            <Skeleton w="70%" h={9} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function Library(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { kind: shown, botId } = useLibraryFilter();
  const tables = shown === 'tables';
  // The files listing never sees 'tables'; while Tables is open it keeps the last file kind.
  const kind: Kind = tables ? 'all' : shown;
  const setKind = (k: LibraryKind): void => libraryFilter.set({ kind: k });
  /* An old Tables link, or an agent's "open the Leads table": the Tables collection, at that table. */
  const askedTable = state.view.kind === 'library' ? state.view.tableId : undefined;
  useEffect(() => {
    if (askedTable !== undefined) libraryFilter.set({ kind: 'tables' });
  }, [askedTable]);
  const setBotId = (id: string): void => libraryFilter.set({ botId: id });
  const kindSeg = useSlidingIndicator<HTMLDivElement>(shown);
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [threadId, setThreadId] = useState('');
  /* Conversations seen in any listing so far, for the filter: the list of
     them is what Library already knows, not a second fetch. */
  const seen = useRef(new Map<string, string>());
  const seq = useRef(0);

  useEffect(() => {
    if (tables) return undefined;
    const mine = ++seq.current;
    // Typing is debounced; a filter click is not worth waiting for.
    const t = setTimeout(
      () => {
        void actions
          .library({
            kind,
            limit: 300,
            ...(query.trim() ? { query: query.trim() } : {}),
            ...(botId ? { botId } : {}),
            ...(threadId ? { threadId } : {}),
          })
          .then((list) => {
            if (!list || mine !== seq.current) return;
            for (const e of list) seen.current.set(e.threadId, e.threadTitle || 'Untitled conversation');
            setEntries(list);
          });
      },
      query ? 220 : 0,
    );
    return () => clearTimeout(t);
    // Presence moves when a run ends, which is when a new file can exist.
  }, [actions, tables, kind, query, botId, threadId, state.presence, state.workspace?.id]);

  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const filtered = query.trim() !== '' || botId !== '' || threadId !== '';
  const conversations = [...seen.current.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Library</h1>
        <p className="page__sub">
          Every document, file and table your agents have made, newest first. A report an agent rewrites keeps its
          earlier versions behind it.
        </p>
      </header>

      <div className="page__body lib-page">
        <div className="lib-tools">
          <div className="segmented lib-tools__tabs" role="radiogroup" aria-label="Show" ref={kindSeg}>
            {KINDS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={shown === k}
                className={`segmented__btn${shown === k ? ' is-on' : ''}`}
                onClick={() => setKind(k)}
              >
                {label}
              </button>
            ))}
          </div>
          {tables ? null : (
          <>
          <label className="lib-search">
            <Search size={14} />
            <input
              className="lib-search__input"
              type="search"
              placeholder="Search by name"
              aria-label="Search the library"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="lib-tools__filters">
            <Select
              className="lib-tools__filter"
              ariaLabel="Agent"
              value={botId}
              onChange={setBotId}
              options={[{ value: '', label: 'All agents' }, ...bots.map((b) => ({ value: b.id, label: b.name }))]}
            />
            {conversations.length > 1 || threadId ? (
              <Select
                className="lib-tools__filter"
                ariaLabel="Conversation"
                value={threadId}
                onChange={setThreadId}
                options={[
                  { value: '', label: 'All conversations' },
                  ...conversations.map(([value, label]) => ({ value, label })),
                ]}
              />
            ) : null}
          </div>
          </>
          )}
        </div>

        {tables ? (
          <Tables asked={askedTable || undefined} />
        ) : entries === null ? (
          <LibrarySkeleton />
        ) : entries.length === 0 ? (
          filtered ? (
            <EmptyState
              tight
              lob="default"
              title="Nothing matches."
              note="Try another name, or show everything again."
              action={
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setQuery('');
                    setBotId('');
                    setThreadId('');
                  }}
                >
                  Clear filters
                </button>
              }
            />
          ) : (
            <EmptyState
              tight
              lob="default"
              title={kind === 'files' ? 'No other files yet.' : kind === 'apps' ? 'No apps yet.' : 'No documents yet.'}
              note={
                kind === 'apps'
                  ? 'Ask an agent to build a small tool, and it opens here and beside the conversation.'
                  : 'Ask any agent for something “as a document”, and it lands here.'
              }
            />
          )
        ) : (
          <LibraryRows entries={entries} onOpen={(e) => openInCanvas(entryTarget(e))} onOpenFile={openInCanvas} />
        )}
      </div>
    </div>
  );
}
