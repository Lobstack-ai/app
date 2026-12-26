import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { FileEntry, FilePlace, FilePreview, FolderListing } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { ArrowUp, ChevronLeft, ChevronRight, Download, Eye, EyeOff, Folder, Home, ImageGlyph, Monitor, Page, Pencil, Plus, Search, Spark } from '../../components/Icon.js';
import { formatBytes } from '../../lib/format.js';
import { filesChanged, useFilesAt } from '../filesAt.js';
import { Nothing, Pane, Side, SideGroup, SideRow } from '../frame.js';

/**
 * Files: this computer's own folders, and what agents have made.
 *
 * It lists, shows, makes folders, renames and moves. It has no Delete until
 * there is a Trash to put things in: nothing here can lose a file.
 */

const PLACE_ICON: Record<FilePlace['id'], ReactNode> = {
  home: <Home size={15} />,
  desktop: <Monitor size={15} />,
  documents: <Page size={15} />,
  downloads: <Download size={15} />,
  pictures: <ImageGlyph size={15} />,
  computer: <Monitor size={15} />,
};

const DRAG = 'application/x-lobstack-file';
const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

export const kindOf = (e: Pick<FileEntry, 'name' | 'kind'>): string => {
  if (e.kind === 'folder') return 'Folder';
  const ext = /\.([a-z0-9]{1,8})$/i.exec(e.name)?.[1];
  return ext ? `${ext.toUpperCase()} file` : 'File';
};

/** "8:31 AM" today, "Nov 20" this year, "Nov 20, 2025" before that. */
export function whenChanged(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

type Sort = 'name' | 'date' | 'size';
/** Folders first, always; then by what was asked for. */
export function sorted(entries: readonly FileEntry[], by: Sort): FileEntry[] {
  return [...entries].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    if (by === 'date') return (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '');
    if (by === 'size') return (b.size ?? -1) - (a.size ?? -1);
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
}

export function FilesApp({ front, page }: { front: boolean; /** What agents made: the library. */ page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const asked = useFilesAt();
  const [places, setPlaces] = useState<FilePlace[] | null>(null);
  const [made, setMade] = useState(false);
  const [trail, setTrail] = useState<{ list: string[]; at: number }>({ list: [], at: -1 });
  const [folder, setFolder] = useState<FolderListing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [hidden, setHidden] = useState(false);
  const [naming, setNaming] = useState<{ path: string | null } | null>(null);
  const path = trail.at >= 0 ? trail.list[trail.at]! : null;

  const go = useCallback((to: string): void => {
    setMade(false);
    setPicked(null);
    setQuery('');
    setNaming(null);
    setTrail((t) => (t.list[t.at] === to ? t : { list: [...t.list.slice(0, t.at + 1), to], at: t.at + 1 }));
  }, []);

  useEffect(() => {
    let live = true;
    actions.transport.request('files.places', {}).then(
      (r) => {
        if (!live) return;
        setPlaces(r.places);
        setTrail((t) => (t.at >= 0 || !r.places[0] ? t : { list: [r.places[0].path], at: 0 }));
      },
      (err: unknown) => live && setProblem(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [actions]);

  /* Asked from the desktop, or by a link to something an agent made. */
  useEffect(() => {
    if (asked.seq === 0) return;
    if (asked.made) setMade(true);
    else if (asked.path) go(asked.path);
  }, [asked, go]);
  const view = state.view;
  useEffect(() => {
    if (view.kind === 'library' && view.tableId !== undefined) setMade(true);
  }, [view]);

  const seq = useRef(0);
  const load = useCallback(async (): Promise<void> => {
    if (!path) return;
    const mine = ++seq.current;
    try {
      const got = await actions.transport.request('files.list', { path });
      if (mine !== seq.current) return;
      setFolder(got);
      setProblem(null);
    } catch (err) {
      if (mine !== seq.current) return;
      setFolder(null);
      setProblem(err instanceof Error ? err.message : String(err));
    }
  }, [actions, path]);
  useEffect(() => void load(), [load]);

  /** Do one thing, then show the folder as it now is. */
  const act = async (work: () => Promise<{ path: string }>): Promise<void> => {
    try {
      const { path: to } = await work();
      filesChanged();
      await load();
      setPicked(to);
    } catch (err) {
      actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    }
  };
  const move = (from: string, to: string): void => {
    if (from !== to) void act(() => actions.transport.request('files.move', { path: from, to }));
  };
  const dropInto = (to: string): Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDrop'> => ({
    onDragOver: (e) => {
      if (e.dataTransfer.types.includes(DRAG)) e.preventDefault();
    },
    onDrop: (e) => {
      const from = e.dataTransfer.getData(DRAG);
      if (!from) return;
      e.preventDefault();
      move(from, to);
    },
  });

  const q = query.trim().toLowerCase();
  const shown = sorted((folder?.entries ?? []).filter((e) => (hidden || !e.hidden) && (!q || e.name.toLowerCase().includes(q))), sort);
  const one = shown.find((e) => e.path === picked);
  const open = (e: FileEntry): void => (e.kind === 'folder' ? go(e.path) : setPicked(e.path));

  const name = (value: string): void => {
    const target = naming;
    setNaming(null);
    const to = value.trim();
    if (!target || !to || !path) return;
    if (target.path === null) void act(() => actions.transport.request('files.newFolder', { path, name: to }));
    else void act(() => actions.transport.request('files.rename', { path: target.path!, name: to }));
  };

  const onKeys = (e: React.KeyboardEvent): void => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const i = shown.findIndex((x) => x.path === picked);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) {
        setPicked(next.path);
        document.getElementById(`file-${shown.indexOf(next)}`)?.focus();
      }
    } else if (e.key === 'F2' && one) {
      e.preventDefault();
      setNaming({ path: one.path });
    } else if (e.key === 'Backspace' && folder?.parent) {
      e.preventDefault();
      go(folder.parent);
    }
  };

  const side = (
    <Side label="Files">
      {(places ?? []).map((p) => (
        <div key={p.id} {...dropInto(p.path)}>
          <SideRow icon={PLACE_ICON[p.id]} label={p.name} on={!made && path === p.path} onClick={() => go(p.path)} />
        </div>
      ))}
      <SideGroup title="From Agents">
        <SideRow icon={<Spark size={15} />} label="Made by Agents" on={made} onClick={() => setMade(true)} />
      </SideGroup>
    </Side>
  );

  if (made) {
    return (
      <>
        {side}
        <Pane front={front} title="Made by Agents">
          {page}
        </Pane>
      </>
    );
  }

  return (
    <>
      {side}
      <Pane
        front={front}
        lead={
          <>
            <button type="button" className="os-icon" aria-label="Back" disabled={trail.at <= 0} onClick={() => setTrail({ ...trail, at: trail.at - 1 })}>
              <ChevronLeft size={15} />
            </button>
            <button type="button" className="os-icon" aria-label="Forward" disabled={trail.at >= trail.list.length - 1} onClick={() => setTrail({ ...trail, at: trail.at + 1 })}>
              <ChevronRight size={15} />
            </button>
            <button type="button" className="os-icon" aria-label="Up one folder" disabled={!folder?.parent} onClick={() => folder?.parent && go(folder.parent)}>
              <ArrowUp size={15} />
            </button>
            <nav className="os-path" aria-label="Where you are">
              {(folder?.trail ?? []).slice(-4).map((s, i, all) => (
                <span key={s.path}>
                  {i > 0 ? <ChevronRight size={11} /> : null}
                  <button type="button" aria-current={i === all.length - 1 ? 'page' : undefined} onClick={() => go(s.path)} {...dropInto(s.path)}>
                    {s.name}
                  </button>
                </span>
              ))}
            </nav>
          </>
        }
        actions={
          <label className="os-find">
            <Search size={14} />
            <input type="search" value={query} placeholder="Find in this folder" aria-label="Find in this folder" onChange={(e) => setQuery(e.target.value)} />
          </label>
        }
      >
        <div className="os-files" onKeyDown={onKeys}>
          <div className="os-files__main">
            <div className="os-files__tools">
              <button type="button" className="btn btn--sm" disabled={!folder} onClick={() => setNaming({ path: null })}>
                <Plus size={13} /> New Folder
              </button>
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => setHidden(!hidden)} aria-pressed={hidden}>
                {hidden ? <EyeOff size={13} /> : <Eye size={13} />} {hidden ? 'Hide System Files' : 'Show System Files'}
              </button>
            </div>
            <div className="os-files__list" role="grid" aria-label={folder?.trail.at(-1)?.name ?? 'Files'} aria-rowcount={shown.length}>
              <div className="os-files__head" role="row">
                {(
                  [
                    ['name', 'Name'],
                    ['date', 'Changed'],
                    ['size', 'Size'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} type="button" role="columnheader" aria-sort={sort === id ? (id === 'name' ? 'ascending' : 'descending') : 'none'} className={sort === id ? 'is-on' : ''} onClick={() => setSort(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {naming?.path === null ? (
                <div className="os-file is-on" role="row">
                  <span className="os-file__name">
                    <Folder size={17} />
                    <NameBox start="New Folder" onDone={name} onStop={() => setNaming(null)} />
                  </span>
                </div>
              ) : null}
              {shown.map((e, i) => (
                <div
                  key={e.path}
                  id={`file-${i}`}
                  role="row"
                  tabIndex={picked === e.path || (picked === null && i === 0) ? 0 : -1}
                  aria-selected={picked === e.path}
                  className={`os-file${picked === e.path ? ' is-on' : ''}${e.hidden ? ' is-hidden' : ''}`}
                  draggable={naming?.path !== e.path}
                  onDragStart={(ev) => {
                    ev.dataTransfer.setData(DRAG, e.path);
                    ev.dataTransfer.effectAllowed = 'move';
                  }}
                  {...(e.kind === 'folder' ? dropInto(e.path) : {})}
                  onClick={() => setPicked(e.path)}
                  onDoubleClick={() => open(e)}
                  onKeyDown={(ev) => ev.key === 'Enter' && ev.target === ev.currentTarget && open(e)}
                >
                  <span className="os-file__name" role="gridcell">
                    {e.kind === 'folder' ? <Folder size={17} /> : PICTURE.test(e.name) ? <ImageGlyph size={17} /> : <Page size={17} />}
                    {naming?.path === e.path ? <NameBox start={e.name} onDone={name} onStop={() => setNaming(null)} /> : <span>{e.name}</span>}
                  </span>
                  <span role="gridcell">{whenChanged(e.modifiedAt)}</span>
                  <span role="gridcell">{e.size === null ? '' : formatBytes(e.size)}</span>
                </div>
              ))}
              {problem ? (
                <Nothing title="Can’t Open This Folder" action={<button type="button" className="btn btn--sm" onClick={() => void load()}>Try Again</button>}>
                  {problem}
                </Nothing>
              ) : folder && shown.length === 0 && !naming ? (
                <Nothing title={q ? 'No Match Here' : 'This Folder Is Empty'}>{q ? `Nothing in this folder is called “${query.trim()}”.` : undefined}</Nothing>
              ) : null}
            </div>
            <footer className="os-files__foot">
              {folder ? `${shown.length} ${shown.length === 1 ? 'item' : 'items'}${folder.truncated ? ', and more than can be listed' : ''}` : ''}
            </footer>
          </div>
          {one ? <Details entry={one} onOpen={() => open(one)} onRename={() => setNaming({ path: one.path })} /> : null}
        </div>
      </Pane>
    </>
  );
}

function NameBox({ start, onDone, onStop }: { start: string; onDone: (name: string) => void; onStop: () => void }): JSX.Element {
  const stopped = useRef(false);
  return (
    <input
      autoFocus
      className="os-file__edit"
      defaultValue={start}
      aria-label="Name"
      onFocus={(e) => {
        // The name without its ending, which is the part people change.
        const dot = start.lastIndexOf('.');
        e.target.setSelectionRange(0, dot > 0 ? dot : start.length);
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (!stopped.current) onDone(e.target.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          stopped.current = true;
          onStop();
        }
      }}
    />
  );
}

function Details({ entry, onOpen, onRename }: { entry: FileEntry; onOpen: () => void; onRename: () => void }): JSX.Element {
  const actions = useActions();
  const [preview, setPreview] = useState<FilePreview | null>(null);
  useEffect(() => {
    setPreview(null);
    if (entry.kind === 'folder') return undefined;
    let live = true;
    actions.transport.request('files.preview', { path: entry.path }).then(
      (p) => live && setPreview(p),
      (err: unknown) => live && setPreview({ kind: 'none', why: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [actions, entry.path, entry.kind, entry.modifiedAt]);

  return (
    <aside className="os-files__about" aria-label={entry.name}>
      <div className="os-files__look">
        {entry.kind === 'folder' ? (
          <Folder size={44} />
        ) : preview?.kind === 'image' ? (
          <img src={`data:${preview.mime};base64,${preview.base64}`} alt="" />
        ) : preview?.kind === 'text' ? (
          <pre>{preview.text.slice(0, 4000)}</pre>
        ) : (
          <p>{preview?.kind === 'none' ? preview.why : ''}</p>
        )}
      </div>
      <h2>{entry.name}</h2>
      <p>
        {kindOf(entry)}
        {entry.size === null ? '' : ` · ${formatBytes(entry.size)}`}
      </p>
      <div className="os-files__acts">
        {entry.kind === 'folder' ? (
          <button type="button" className="btn btn--primary btn--sm" onClick={onOpen}>
            Open
          </button>
        ) : null}
        <button type="button" className="btn btn--sm" onClick={onRename}>
          <Pencil size={12} /> Rename
        </button>
      </div>
      <dl>
        <dt>Changed</dt>
        <dd>{entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not known'}</dd>
        <dt>Where</dt>
        <dd className="os-mono">{entry.path}</dd>
      </dl>
    </aside>
  );
}
