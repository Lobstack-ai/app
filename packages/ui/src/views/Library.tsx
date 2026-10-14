import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artifact, LibraryEntry, MethodParams } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatBytes, formatRelative } from '../lib/format.js';
import { artifactTarget, type ViewerTarget } from '../components/ArtifactViewer.js';
import { openInCanvas } from '../components/Canvas.js';
import { BotSigil } from '../components/Sigil.js';
import { Select } from '../components/Select.js';
import { Page, Search } from '../components/Icon.js';
import { SkeletonTable } from '../components/Skeleton.js';
import { EmptyState } from '../components/EmptyState.js';
import { useSlidingIndicator } from '../lib/indicator.js';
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

const KINDS: Array<[Kind, string]> = [
  ['documents', 'Documents'],
  ['apps', 'Apps'],
  ['files', 'Other files'],
  ['all', 'Everything'],
];

export function entryTarget(e: LibraryEntry): ViewerTarget {
  return { ...artifactTarget(e.artifact), versions: e.versions.map(artifactTarget) };
}

/** What kind of file, in a word, for the icon's caption. */
function typeWord(a: Artifact): string {
  const n = a.name.toLowerCase();
  if (/markdown/.test(a.mediaType) || n.endsWith('.md')) return 'Page';
  if (/wordprocessingml/.test(a.mediaType) || n.endsWith('.docx')) return 'Word';
  if (/pdf/.test(a.mediaType) || n.endsWith('.pdf')) return 'PDF';
  if (/csv/.test(a.mediaType) || n.endsWith('.csv')) return 'CSV';
  if (a.mediaType.startsWith('image/')) return 'Image';
  const ext = n.includes('.') ? n.slice(n.lastIndexOf('.') + 1) : '';
  return ext ? ext.toUpperCase().slice(0, 4) : 'File';
}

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
  return (
    <div className="lib" role="table" aria-label="Library">
      <div className="lib__row lib__row--head" role="row">
        <span role="columnheader" className="lib__h-name">Name</span>
        <span role="columnheader" className="lib__bot">Agent</span>
        <span role="columnheader" className="lib__thread">Conversation</span>
        <span role="columnheader" className="lib__num lib__when">Updated</span>
        <span role="columnheader" className="lib__num lib__size">Size</span>
      </div>
      {entries.map((e) => {
        const a = e.artifact;
        const bot = botById(state, e.botId);
        return (
          <div key={a.id} className="lib__row" role="row">
            <button type="button" className="lib__name" role="cell" onClick={() => onOpen(e)}>
              <span className="lib__icon" aria-hidden="true">
                <Page size={15} />
                <span className="lib__type">{typeWord(a)}</span>
              </span>
              <span className="lib__names">
                <span className="lib__title">{a.title || a.name}</span>
                <span className="lib__file">
                  {a.title ? a.name : `${typeWord(a)} file`}
                  {e.versions.length > 0 ? (
                    <span className="lib__versions">{e.versions.length + 1} versions</span>
                  ) : null}
                </span>
              </span>
            </button>
            {e.exports.length > 0 ? (
              <span className="lib__exports">
                {e.exports.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className="lib__export"
                    title={`Open ${x.name}`}
                    onClick={() => onOpenFile?.(artifactTarget(x))}
                  >
                    {typeWord(x)}
                  </button>
                ))}
              </span>
            ) : null}
            <span className="lib__bot" role="cell" style={botHueStyle(e.botId)} title={bot?.name}>
              <BotSigil id={e.botId} name={bot?.name} size={18} />
              <span>{bot?.name ?? 'An agent'}</span>
            </span>
            <span role="cell" className="lib__thread">
              <button
                type="button"
                className="lib__link"
                title={e.threadTitle}
                onClick={() => void actions.openThread(e.threadId)}
              >
                {e.threadTitle || 'Untitled conversation'}
              </button>
            </span>
            <span role="cell" className="lib__num lib__when">
              {formatRelative(a.createdAt)}
            </span>
            <span role="cell" className="lib__num lib__size">
              {formatBytes(a.bytes)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function Library(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [kind, setKind] = useState<Kind>('documents');
  const kindSeg = useSlidingIndicator<HTMLDivElement>(kind);
  const [query, setQuery] = useState('');
  const [botId, setBotId] = useState('');
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [threadId, setThreadId] = useState('');
  /* Conversations seen in any listing so far, for the filter: the list of
     them is what Library already knows, not a second fetch. */
  const seen = useRef(new Map<string, string>());
  const seq = useRef(0);

  useEffect(() => {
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
  }, [actions, kind, query, botId, threadId, state.presence, state.workspace?.id]);

  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const filtered = query.trim() !== '' || botId !== '' || threadId !== '';
  const conversations = [...seen.current.entries()].sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Library</h1>
        <p className="page__sub">
          Every document and file your agents have made, newest first. A report an agent rewrites keeps its earlier
          versions behind it.
        </p>
      </header>

      <div className="page__body">
        <div className="lib-tools">
          <div className="segmented" role="radiogroup" aria-label="Show" ref={kindSeg}>
            {KINDS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                className={`segmented__btn${kind === k ? ' is-on' : ''}`}
                onClick={() => setKind(k)}
              >
                {label}
              </button>
            ))}
          </div>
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
          <Select
            className="lib-tools__bot"
            ariaLabel="Agent"
            value={botId}
            onChange={setBotId}
            options={[{ value: '', label: 'All agents' }, ...bots.map((b) => ({ value: b.id, label: b.name }))]}
          />
          {conversations.length > 1 || threadId ? (
            <Select
              className="lib-tools__bot"
              ariaLabel="Conversation"
              value={threadId}
              onChange={setThreadId}
              options={[{ value: '', label: 'All conversations' }, ...conversations.map(([value, label]) => ({ value, label }))]}
            />
          ) : null}
        </div>

        {entries === null ? (
          <SkeletonTable label="Loading the library" />
        ) : entries.length === 0 ? (
          filtered ? (
            <EmptyState tight glyph={<Search />} title="Nothing matches." />
          ) : (
            <EmptyState
              tight
              glyph={<Page />}
              title={kind === 'files' ? 'No other files yet.' : kind === 'apps' ? 'No apps yet.' : 'No documents yet.'}
              note={
                kind === 'apps'
                  ? 'Ask an agent to build a small tool — a calculator, a checklist, a chart with controls — and it opens beside the conversation, running sandboxed with no network.'
                  : 'Ask any agent for something “as a document” — a brief, a report, meeting notes — and it lands here as a page you can export to Word or PDF. Routines that write a report on a schedule keep every version.'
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
