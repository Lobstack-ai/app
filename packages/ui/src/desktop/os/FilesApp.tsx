import { useTellBar } from '../windowAsk.js';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FileEntry, FilePlace, FilePreview, FolderGrant, FolderListing } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { copyText } from '../../lib/clipboard.js';
import { formatBytes } from '../../lib/format.js';
import { filesChanged, useFilesAt } from '../filesAt.js';
import { here, usePerSpace } from '../spaces.js';
import { putInTrash, useTrash } from '../trash.js';
import { TrashView } from './TrashView.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Head, Nav, Nothing, Older, Pop, Side } from '../parts.js';

/**
 * Files: this computer's own folders, and what agents have made.
 *
 * It lists, shows, makes folders, renames, moves, and puts things in the
 * Trash. Only emptying the Trash is for good, and that asks.
 */

const PLACE_ICON: Record<FilePlace['id'], Glyph> = { home: 'home', desktop: 'desk', documents: 'doc', downloads: 'dl', pictures: 'image', computer: 'desk' };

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
  const [trash, setTrash] = useState(false);
  const trashed = useTrash();
  const [trail, setTrail] = useState<{ list: string[]; at: number }>({ list: [], at: -1 });
  const [folder, setFolder] = useState<FolderListing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const [hidden, setHidden] = useState(false);
  const [about, setAbout] = useState(true);
  const [grid, setGrid] = useState(false);
  const [sortMenu, setSortMenu] = useState<{ x: number; y: number } | null>(null);
  const [naming, setNaming] = useState<{ path: string | null } | null>(null);
  const path = trail.at >= 0 ? trail.list[trail.at]! : null;

  const go = useCallback((to: string): void => {
    setMade(false);
    setTrash(false);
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
        const first = here().folder ?? r.places[0]?.path;
        setTrail((t) => (t.at >= 0 || !first ? t : { list: [first], at: 0 }));
      },
      (err: unknown) => live && setProblem(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [actions]);

  /* Each workspace finds Files where it left it, and at its own folder the first time. */
  usePerSpace({ trail, made, trash }, (was, s) => {
    if (was || s.folder) setTrail(was?.trail ?? { list: [s.folder!], at: 0 });
    setMade(was?.made ?? false);
    setTrash(was?.trash ?? false);
    setPicked(null);
  });

  /* Asked from the desktop, or by a link to something an agent made. */
  useEffect(() => {
    if (asked.seq === 0) return;
    if (asked.trash) setTrash(true);
    else if (asked.made) {
      setTrash(false);
      setMade(true);
    }
    else if (asked.path) go(asked.path);
  }, [asked, go]);
  const view = state.view;
  useEffect(() => {
    if (view.kind === 'library' && view.tableId !== undefined) setMade(true);
  }, [view]);

  /* File › New Folder, from the bar. */
  useEffect(() => {
    const make = (): void => setNaming({ path: null });
    globalThis.addEventListener('lobstack:new-folder', make);
    return () => globalThis.removeEventListener('lobstack:new-folder', make);
  }, []);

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
  const bin = async (e: Pick<FileEntry, 'path' | 'name'>): Promise<void> => {
    if (await putInTrash(actions, [e])) {
      setPicked(null);
      await load();
    }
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

  useTellBar('files', { picked: folder?.entries.find((e) => e.path === picked) ?? null, folder: made || trash ? null : path });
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
    } else if (e.key === 'Delete' && one) {
      e.preventDefault();
      void bin(one);
    } else if (e.key === 'Backspace' && folder?.parent) {
      e.preventDefault();
      go(folder.parent);
    }
  };

  const grants = useGrants();
  const root = places?.find((x) => x.id === 'computer') ?? places?.[0];
  const side = (
    <Side label="Files" className="fside" style={{ width: 252 }}>
      <Cap>Pinned</Cap>
      {(places ?? [])
        .filter((x) => x.id !== 'computer')
        .map((x) => (
          <Nav key={x.id} i={PLACE_ICON[x.id]} on={!made && !trash && path === x.path} onClick={() => go(x.path)} {...dropInto(x.path)}>
            {x.name}
          </Nav>
        ))}
      <Nav d="M12 3l2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6z" on={made && !trash} onClick={() => {
        setTrash(false);
        setMade(true);
      }}>
        Made by Agents
      </Nav>
      <Cap>This Computer</Cap>
      {root ? <Branch path={root.path} name={state.workspace?.name?.trim() || root.name} icon="desk" depth={0} at={made || trash ? null : path} trail={(folder?.trail ?? []).map((t) => t.path)} onGo={go} drop={dropInto} first /> : null}
      <div style={{ marginTop: 'auto' }}>
        <Nav
          i="trash"
          on={trash}
          end={trashed && trashed.length > 0 ? <small className={p('muted num')}>{trashed.length}</small> : null}
          onClick={() => setTrash(true)}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(DRAG)) e.preventDefault();
          }}
          onDrop={(e) => {
            const from = e.dataTransfer.getData(DRAG);
            if (!from) return;
            e.preventDefault();
            void bin({ path: from, name: from.split(/[\\/]/).pop() ?? from });
          }}
        >
          <span className={p('grow')}>Trash</span>
        </Nav>
      </div>
    </Side>
  );

  if (trash) {
    return (
      <>
        {side}
        <TrashView front={front} items={trashed} />
      </>
    );
  }
  if (made) {
    return (
      <>
        {side}
        <div className={p('fmain')}>
          <Head title="Made by Agents" sub="Documents, pictures, tables and files" />
          <Body front={front}>
            <Older className="centre__view">{page}</Older>
          </Body>
        </div>
      </>
    );
  }

  const canSee = (at: string): FolderGrant[] => grants.filter((g) => at === g.path || at.startsWith(g.path.endsWith('/') || g.path.endsWith('\\') ? g.path : `${g.path}/`) || at.startsWith(`${g.path}\\`));
  const cols = { gridTemplateColumns: 'minmax(0,1.9fr) 130px 90px 120px' };
  return (
    <>
      {side}
      <div className={p('fmain')}>
        <header className={p('mh fmh')}>
          <span className={p('row g4 fnavb')}>
            <button type="button" className={p('tbtn')} aria-label="Back" disabled={trail.at <= 0} onClick={() => setTrail({ ...trail, at: trail.at - 1 })}>
              <G i="chev_l" s={18} />
            </button>
            <button type="button" className={p('tbtn')} aria-label="Forward" disabled={trail.at >= trail.list.length - 1} onClick={() => setTrail({ ...trail, at: trail.at + 1 })}>
              <G i="chev_r" s={18} />
            </button>
            <button type="button" className={p('tbtn')} aria-label="Up one folder" disabled={!folder?.parent} onClick={() => folder?.parent && go(folder.parent)}>
              <G i="up" s={16} />
            </button>
          </span>
          <nav className={p('faddr')} aria-label="Where you are">
            {(folder?.trail ?? []).slice(-5).map((s, i, all) => (
              <span key={s.path} style={{ display: 'contents' }}>
                {i > 0 ? <G i="chevr" s={11} /> : null}
                <button type="button" className={p('fcr', i === all.length - 1 && 'on')} title={s.path} aria-current={i === all.length - 1 ? 'page' : undefined} onClick={() => go(s.path)} {...dropInto(s.path)}>
                  {s.name}
                </button>
              </span>
            ))}
            <span className={p('grow')} />
          </nav>
          <label className={p('search fsearch')}>
            <G i="search" s={14} />
            <input id="fs-q" value={query} placeholder={`Search ${folder?.trail.at(-1)?.name ?? 'this folder'}`} aria-label="Search this folder" onChange={(e) => setQuery(e.target.value)} />
          </label>
        </header>
        <div className={p('ftools')}>
          <Btn disabled={!folder} onClick={() => setNaming({ path: null })}>
            <G i="plus" s={14} />
            <span>New Folder</span>
          </Btn>
          <Btn
            kind="ghost"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setSortMenu({ x: r.left, y: r.bottom + 6 });
            }}
          >
            <G i="list" s={14} />
            <span>Sort: {SORTS[sort]}</span>
          </Btn>
          <span className={p('grow')} />
          <Btn kind="ghost" aria-pressed={hidden} onClick={() => setHidden(!hidden)}>
            <G i="lock" s={13} />
            <span>{hidden ? 'Hide System Files' : 'System Files'}</span>
          </Btn>
          <span className={p('segi')} role="group" aria-label="Show as">
            <button type="button" className={p(!grid && 'on')} aria-label="A list" aria-pressed={!grid} onClick={() => setGrid(false)}>
              <G i="list" s={14} />
            </button>
            <button type="button" className={p(grid && 'on')} aria-label="Icons" aria-pressed={grid} onClick={() => setGrid(true)}>
              <G i="apps" s={14} />
            </button>
          </span>
          <button type="button" className={p('tbtn', about && 'on')} aria-label="Details" aria-pressed={about} onClick={() => setAbout(!about)}>
            <G i="panel" s={16} />
          </button>
        </div>
        <div className={p('fsplit')} onKeyDown={onKeys}>
          <Body front={front} className="scroll fpad" role="grid" aria-label={folder?.trail.at(-1)?.name ?? 'Files'} aria-rowcount={shown.length}>
            {grid ? null : <div className={p('fhead')} style={cols} role="row">
              <span role="columnheader">Name</span>
              <span role="columnheader">Date</span>
              <span role="columnheader" className={p('r')}>
                Size
              </span>
              <span role="columnheader">Agents can see</span>
            </div>}
            {naming?.path === null ? (
              <div className={p('frow2 on')} style={cols} role="row">
                <span className={p('row g8 clip')}>
                  <G i="folder" s={18} />
                  <NameBox start="New Folder" onDone={name} onStop={() => setNaming(null)} />
                </span>
              </div>
            ) : null}
            {grid ? (
              <div className={p('fgrid')}>
                {shown.map((e) => (
                  <button key={e.path} type="button" className={p('ftile', picked === e.path && 'on')} title={e.name} onClick={() => setPicked(e.path)} onDoubleClick={() => open(e)}>
                    <span className={p('fti')}>
                      <G i={e.kind === 'folder' ? 'folder' : PICTURE.test(e.name) ? 'image' : 'doc'} s={40} w={1.2} />
                    </span>
                    <span className={p('clip')}>{e.name}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {(grid ? [] : shown).map((e, i) => (
              <div
                key={e.path}
                id={`file-${i}`}
                role="row"
                tabIndex={picked === e.path || (picked === null && i === 0) ? 0 : -1}
                aria-selected={picked === e.path}
                className={p('frow2', picked === e.path && 'on')}
                style={e.hidden ? { ...cols, opacity: 0.6 } : cols}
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
                <span className={p('row g8 clip')} role="gridcell">
                  <G i={e.kind === 'folder' ? 'folder' : PICTURE.test(e.name) ? 'image' : 'doc'} s={18} />
                  {naming?.path === e.path ? <NameBox start={e.name} onDone={name} onStop={() => setNaming(null)} /> : <span className={p('clip')}>{e.name}</span>}
                </span>
                <span className={p('muted num')} role="gridcell">
                  {whenChanged(e.modifiedAt)}
                </span>
                <span className={p('muted num r')} role="gridcell">
                  {e.size === null ? '' : formatBytes(e.size)}
                </span>
                <span className={p('row g4')} role="gridcell">
                  {canSee(e.path)
                    .slice(0, 4)
                    .map((g) => (
                      <BotSigil key={g.id} id={g.botId} name={botById(state, g.botId)?.name} size={18} />
                    ))}
                </span>
              </div>
            ))}
            {problem ? (
              <Nothing i="folder" title="Can’t Open This Folder" action={<Btn onClick={() => void load()}>Try Again</Btn>}>
                {problem}
              </Nothing>
            ) : folder && shown.length === 0 && !naming ? (
              <Nothing i="folder" title={q ? 'No Match Here' : 'This Folder Is Empty'}>
                {q ? `Nothing in this folder is called “${query.trim()}”` : undefined}
              </Nothing>
            ) : null}
            {folder?.truncated ? <p className={p('muted sm pad20')}>This folder has more than can be listed here</p> : null}
          </Body>
          {one && about ? <Details entry={one} trail={folder?.trail.map((t) => t.name) ?? []} agents={canSee(one.path)} onOpen={() => open(one)} onRename={() => setNaming({ path: one.path })} onTrash={() => void bin(one)} /> : null}
        </div>
        <div className={p('fstatus')}>
          <span>
            {folder ? `${shown.length} ${shown.length === 1 ? 'item' : 'items'}${one ? ' · 1 selected' : ''}` : ''}
          </span>
        </div>
      </div>
      {sortMenu ? <Pop at={sortMenu} onClose={() => setSortMenu(null)} rows={(['name', 'date', 'size'] as const).map((id) => ({ label: SORTS[id], on: sort === id, run: () => setSort(id) }))} /> : null}
    </>
  );
}

const SORTS: Record<Sort, string> = { name: 'Name', date: 'Date Changed', size: 'Size' };

/** Folders agents may read without asking. */
function useGrants(): FolderGrant[] {
  const actions = useActions();
  const [grants, setGrants] = useState<FolderGrant[]>([]);
  useEffect(() => {
    let live = true;
    const load = (): void =>
      void actions.transport.request('folders.list', {}).then(
        (l) => live && setGrants(l),
        () => undefined,
      );
    load();
    const off = actions.listen('folders.updated', load);
    return () => {
      live = false;
      off();
    };
  }, [actions]);
  return grants;
}

/** One folder in the tree, and the folders in it once it is opened. */
function Branch({ path, name, icon = 'folder', depth, at, trail, onGo, drop, first = false }: { path: string; name: string; icon?: Glyph; depth: number; /** Where the window is. */ at: string | null; trail: readonly string[]; onGo: (path: string) => void; drop: (to: string) => object; first?: boolean }): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(first);
  const [inside, setInside] = useState<FileEntry[] | null>(null);
  const onWay = useMemo(() => trail.includes(path) && at !== path, [trail, path, at]);
  useEffect(() => {
    if (onWay) setOpen(true);
  }, [onWay]);
  useEffect(() => {
    if (!open || inside) return undefined;
    let live = true;
    actions.transport.request('files.list', { path }).then(
      (l) => live && setInside(l.entries.filter((e) => e.kind === 'folder' && !e.hidden).slice(0, 80)),
      () => live && setInside([]),
    );
    return () => {
      live = false;
    };
  }, [open, inside, actions, path]);
  const none = inside !== null && inside.length === 0;
  return (
    <>
      <div className={p('ftr', at === path && 'on')} style={{ paddingLeft: 4 + depth * 14 }}>
        <button type="button" className={p('ftw')} aria-label={open ? `Close ${name}` : `Open ${name}`} aria-expanded={open} disabled={none} onClick={() => setOpen(!open)}>
          {none ? null : <G i={open ? 'chevd2' : 'chevr'} s={12} />}
        </button>
        <button type="button" className={p('ftn')} title={path} onClick={() => onGo(path)} {...drop(path)}>
          <G i={icon} s={16} />
          <span className={p('clip grow')}>{name}</span>
        </button>
      </div>
      {open && depth < 12 ? sorted(inside ?? [], 'name').map((e) => <Branch key={e.path} path={e.path} name={e.name} depth={depth + 1} at={at} trail={trail} onGo={onGo} drop={drop} />) : null}
    </>
  );
}

function NameBox({ start, onDone, onStop }: { start: string; onDone: (name: string) => void; onStop: () => void }): JSX.Element {
  const stopped = useRef(false);
  return (
    <input
      autoFocus
      className="os-rename"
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

function Details({ entry, trail, agents, onOpen, onRename, onTrash }: { entry: FileEntry; trail: readonly string[]; agents: readonly FolderGrant[]; onOpen: () => void; onRename: () => void; onTrash: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [preview, setPreview] = useState<FilePreview | null>(null);
  useEffect(() => {
    setPreview(null);
    if (entry.kind === 'folder') return undefined;
    let live = true;
    actions.transport.request('files.preview', { path: entry.path }).then(
      (v) => live && setPreview(v),
      (err: unknown) => live && setPreview({ kind: 'none', why: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [actions, entry.path, entry.kind, entry.modifiedAt]);

  return (
    <aside className={p('fprev')} aria-label={entry.name}>
      <div className={p('fthumb')}>
        {preview?.kind === 'image' ? (
          <img className="os-look" src={`data:${preview.mime};base64,${preview.base64}`} alt="" />
        ) : preview?.kind === 'text' ? (
          <pre className="os-look">{preview.text.slice(0, 4000)}</pre>
        ) : (
          <G i={entry.kind === 'folder' ? 'folder' : 'doc'} s={64} w={1.2} />
        )}
      </div>
      <div>
        <b style={{ fontSize: 15 }}>{entry.name}</b>
        <div className={p('muted sm')} style={{ marginTop: 2 }}>
          {kindOf(entry)}
          {entry.size === null ? '' : ` · ${formatBytes(entry.size)}`}
        </div>
      </div>
      <div className={p('row g8')}>
        {entry.kind === 'folder' ? (
          <Btn kind="white" onClick={onOpen}>
            Open
          </Btn>
        ) : null}
        <Btn onClick={onRename}>Rename</Btn>
        <Btn kind="icon" aria-label="Move to Trash" title="Move to Trash" onClick={onTrash}>
          <G i="trash" s={15} />
        </Btn>
      </div>
      <div className={p('fmeta')}>
        <div className={p('frow')}>
          <span className={p('muted')}>Where</span>
          <span>{trail.join(' › ')}</span>
        </div>
        <div className={p('frow')}>
          <span className={p('muted')}>Path</span>
          <span>
            <button type="button" className={p('fpath')} title="Copy" onClick={() => void copyText(entry.path).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? 'Path copied' : 'Couldn’t copy the path'))}>
              {entry.path}
            </button>
          </span>
        </div>
        <div className={p('frow')}>
          <span className={p('muted')}>Changed</span>
          <span>{entry.modifiedAt ? new Date(entry.modifiedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not known'}</span>
        </div>
        {preview?.kind === 'none' && preview.why ? (
          <div className={p('frow')}>
            <span className={p('muted')}>Preview</span>
            <span>{preview.why}</span>
          </div>
        ) : null}
      </div>
      <div>
        <div className={p('sm muted')} style={{ marginBottom: 4 }}>
          {agents.length === 0 ? 'Every agent asks before it opens this' : 'These agents can read it without asking'}
        </div>
        {agents.map((g) => (
          <button key={g.id} type="button" className={p('facc')} onClick={() => actions.store.openSettings('permissions')}>
            <BotSigil id={g.botId} name={botById(state, g.botId)?.name} size={22} />
            <span className={p('grow')} style={{ textAlign: 'left' }}>
              {botById(state, g.botId)?.name ?? 'An agent'}
            </span>
            <span className={p('sm')} style={{ color: 'var(--t2)' }}>
              Read
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
