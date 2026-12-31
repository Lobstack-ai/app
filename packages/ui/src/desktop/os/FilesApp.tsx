import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileDrive, FileEntry, FilePlace } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { LIBRARY_KINDS, libraryFilter, useLibraryFilter } from '../../lib/libraryFilter.js';
import { dragged, endDrag, holdsDrag, holdsFiles, startDrag } from '../fileDrag.js';
import { filesChanged, useFilesAt, useFilesChanged } from '../filesAt.js';
import { openFile, type Openable } from '../openFile.js';
import { here, usePerSpace } from '../spaces.js';
import { openTool } from '../tools.js';
import { deleteForGood, putBack, putInTrash, useTrash } from '../trash.js';
import { useAsked, useTellBar } from '../windowAsk.js';
import { G, p } from '../p.js';
import { Body, Btn, Cap, Nav, Pick, Side, type MenuRow } from '../parts.js';
import { command } from '../shell/command.js';
import { goSettings } from '../shell/goSettings.js';
import { rightMenu, whereAsked } from '../shell/Right.js';
import { askFolder, PLACE_ICON } from './files/Pick.js';
import { Branch, type TreeDoes } from './files/Tree.js';
import { Details, Who } from './files/Details.js';
import { itemsWord, kindOfFile, nameOf, sizeWord, tilde, typed, type Sort } from './files/look.js';
import { AGENTS, agentAt, chainOf, driveOf, homeOf, isPath, labelOf, MADE, noteOf, pathOf, RECENTS, SEEN, stays, TOP, TRASH, upFrom, type Place, type World } from './files/places.js';
import { useGrants, useRows, type Row } from './files/rows.js';
import { saveKept } from './files/out.js';
import { away, downloadAndSay, OUT, TransferSheet, type Out } from './files/Transfer.js';
import { addFiles, compress, copyFile, copyPath, extract, moveFile, openOutside, problem } from './files/work.js';
import './files.css';

/**
 * Files: this computer's folders, what agents made, and what each agent may
 * see. The design's own window (lobstackos design/desktop fs2.js), over the
 * person's real files.
 */

const PINNED: ReadonlyArray<FilePlace['id']> = ['home', 'desktop', 'documents', 'downloads'];
const NARROW = 860;

/** What there is to be in: the person's places, their drives and their agents. */
function useWorld(): { world: World | null; problem: string | null } {
  const state = useAppState();
  const actions = useActions();
  const [got, setGot] = useState<{ name: string; places: FilePlace[]; drives: FileDrive[]; free: number | null } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const changed = useFilesChanged();
  useEffect(() => {
    let live = true;
    const load = (): void =>
      void actions.transport.request('files.places', {}).then(
        (r) => live && setGot({ name: r.computer || 'This Computer', places: r.places, drives: r.drives ?? [], free: r.free ?? null }),
        (err: unknown) => live && setBad(err instanceof Error ? err.message : String(err)),
      );
    load();
    /* A drive plugged in or taken out shows the next time you look. */
    globalThis.addEventListener('focus', load);
    return () => {
      live = false;
      globalThis.removeEventListener('focus', load);
    };
  }, [actions, changed]);
  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const world = useMemo(() => (got ? { ...got, bots } : null), [got, bots]);
  return { world, problem: bad };
}

/* Files opens on everything agents made; the older app's Library opened on documents. */
let looked = false;

interface Trail {
  list: Place[];
  at: number;
}

export function FilesApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const asked = useFilesAt();
  const { world: w, problem: shut } = useWorld();
  const grants = useGrants();
  const trashed = useTrash();
  const filter = useLibraryFilter();
  const root = useRef<HTMLDivElement>(null);
  const [trail, setTrail] = useState<Trail>({ list: [], at: -1 });
  const [open, setOpen] = useState<ReadonlySet<Place>>(new Set([TOP]));
  const [picked, setPicked] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('date');
  const [system, setSystem] = useState(false);
  const [grid, setGrid] = useState(false);
  const [about, setAbout] = useState(true);
  const [narrow, setNarrow] = useState(false);
  const [typing, setTyping] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ ids: string[] | null; words: string } | null>(null);
  const [over, setOver] = useState<Place | null>(null);
  const [taking, setTaking] = useState(false);
  const place = trail.at >= 0 ? trail.list[trail.at]! : null;
  const { shown, again } = useRows(w, place, { sort, q, hidden: system, kind: filter.kind, trash: trashed, front });

  const rows = shown?.rows ?? [];
  const row = rows.find((r) => r.id === picked) ?? rows[0] ?? null;
  const home = w ? homeOf(w) : null;
  const trash = place === TRASH;
  const locked = shown?.locked ?? false;
  /** New things can be made here. */
  const can = place !== null && isPath(place) && !locked && shown !== null && !shown.problem;
  const mayChange = (r: Row | null): boolean => r?.entry !== undefined && w !== null && !stays(w, r.entry.path) && (isPath(place ?? '') ? !locked : true);

  useEffect(() => {
    if (!looked && libraryFilter.get().kind === 'documents') libraryFilter.set({ kind: 'all' });
    looked = true;
  }, []);

  /* ---- going places ---- */
  const go = useCallback((to: Place): void => {
    setPicked(null);
    setQ('');
    setNaming(null);
    setAsking(null);
    setTyping(false);
    setTrail((t) => (t.list[t.at] === to ? t : { list: [...t.list.slice(0, t.at + 1), to], at: t.at + 1 }));
  }, []);
  const step = (by: 1 | -1): void => {
    if (!trail.list[trail.at + by]) return;
    setPicked(null);
    setQ('');
    setNaming(null);
    setTrail({ ...trail, at: trail.at + by });
  };
  useEffect(() => {
    if (w && place) setOpen((o) => new Set([...o, ...chainOf(w, place)]));
  }, [w, place]);
  useEffect(() => {
    if (home) setTrail((t) => (t.at >= 0 ? t : { list: [here().folder ?? home], at: 0 }));
    if (home) setOpen((o) => new Set([...o, home]));
  }, [home]);
  /* Each workspace finds Files where it left it, and at its own folder the first time. */
  usePerSpace(trail, (was, s) => {
    if (was || s.folder) setTrail(was ?? { list: [s.folder!], at: 0 });
    setPicked(null);
    setQ('');
  });
  /* Asked for from somewhere else: a folder, one file in its folder, the Trash, what agents made. */
  useEffect(() => {
    if (asked.seq === 0) return;
    if (asked.trash) go(TRASH);
    else if (asked.made) go(MADE);
    else if (asked.path) {
      go(asked.path);
      if (asked.pick) setPicked(asked.pick);
    }
  }, [asked, go]);
  const view = state.view;
  useEffect(() => {
    if (view.kind !== 'library' || view.tableId === undefined) return;
    libraryFilter.set({ kind: 'tables' });
    go(MADE);
    if (view.tableId) openFile({ tableId: view.tableId, name: 'Table' });
  }, [view, go]);
  useEffect(() => {
    const el = root.current?.parentElement;
    if (!el) return undefined;
    const seen = new ResizeObserver(() => setNarrow(el.offsetWidth > 0 && el.offsetWidth < NARROW));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  /* What can be taken out of here: files, folders of the person's own, and what agents made. */
  const outOf = (r: Row): Out | null =>
    r.entry ? { id: r.id, name: r.name, size: r.entry.kind === 'file' ? r.entry.size : null, folder: r.entry.kind === 'folder', file: r.entry } : r.kept ? { id: r.id, name: r.kept.artifact.name, size: null, folder: false, file: r.kept.artifact } : null;
  const outs = trash || shown?.problem ? [] : rows.flatMap((r) => outOf(r) ?? []);
  const takeOut = (r: Row): void => {
    const one = outOf(r);
    if (one && away()) void downloadAndSay(actions, [one]);
    else void saveCopy(r);
  };

  /* ---- doing things ---- */
  const list = (): Openable[] => rows.flatMap((r): Openable[] => (r.entry ? [r.entry] : r.kept ? [r.kept.artifact] : r.table ? [{ tableId: r.table.id, name: r.table.name }] : []));
  const openRow = (r: Row, newWindow = false): void => {
    if (r.trash) return;
    if (r.go) return go(r.go);
    if (r.app) return command(`open:${r.app}`);
    const what = r.entry ?? r.kept?.artifact ?? (r.table ? { tableId: r.table.id, name: r.table.name } : null);
    if (what) openFile(what, { list: list(), newWindow });
  };
  const nextTo = (r: Row): string | null => {
    const i = rows.indexOf(r);
    return (rows[i + 1] ?? rows[i - 1])?.id ?? null;
  };
  const bin = async (r: Row): Promise<void> => {
    if (!r.entry) return;
    const next = nextTo(r);
    if (await putInTrash(actions, [r.entry])) setPicked(next);
  };
  const back = async (r: Row): Promise<void> => {
    if (!r.trash) return;
    setPicked(null);
    await putBack(actions, [r.trash.id], `${r.trash.name} is back in ${w ? labelOf(w, r.trash.from.slice(0, Math.max(1, r.trash.from.length - r.trash.name.length - 1))) : 'its folder'}`);
  };
  const moveTo = async (r: Row): Promise<void> => {
    if (!r.entry || !w) return;
    const from = r.entry.path.slice(0, Math.max(1, r.entry.path.length - r.entry.name.length - 1));
    const to = await askFolder({ title: `Move ${r.entry.name}`, ok: 'Move Here', from, ...(r.entry.kind === 'folder' ? { not: r.entry.path } : {}) });
    if (to) await moveFile(actions, r.entry, to, labelOf(w, to));
  };
  const saveCopy = async (r: Row): Promise<void> => {
    if (!w) return;
    const to = await askFolder({ title: `Save a Copy of ${r.name}`, ok: 'Save Here' });
    if (!to) return;
    if (r.entry) await copyFile(actions, r.entry, to, labelOf(w, to));
    else if (r.kept) await saveKept(actions, r.kept.artifact, to, labelOf(w, to));
  };
  const newFolder = async (): Promise<void> => {
    if (!can || !place) return;
    const names = new Set(rows.map((r) => r.name.toLowerCase()));
    let name = 'Untitled folder';
    for (let i = 2; names.has(name.toLowerCase()); i += 1) name = `Untitled folder ${i}`;
    try {
      const { path } = await actions.transport.request('files.newFolder', { path: place, name });
      setGrid(false);
      setQ('');
      filesChanged();
      again();
      setPicked(path);
      setNaming(path);
    } catch (err) {
      problem(actions, err);
    }
  };
  const rename = async (r: Row, value: string): Promise<void> => {
    setNaming(null);
    const to = value.trim();
    if (!r.entry || !to || to === r.name) return;
    try {
      const { path } = await actions.transport.request('files.rename', { path: r.entry.path, name: to });
      filesChanged();
      setPicked(path);
      actions.store.toast('info', `Renamed to ${to}`);
    } catch (err) {
      problem(actions, err);
    }
  };
  const share = (): void => {
    setAbout(true);
    actions.store.toast('info', 'Pick an agent in the details pane');
  };
  const inShell = async (path: string): Promise<void> => {
    try {
      const t = await actions.transport.request('terminal.open', {});
      command('open:terminal');
      const quoted = path.replace(/'/g, /^[A-Za-z]:|^\\\\/.test(path) ? "''" : "'\\''");
      await actions.transport.request('terminal.input', { terminalId: t.terminalId, data: `cd '${quoted}'\r` });
    } catch (err) {
      problem(actions, err);
    }
  };
  const asWorkspace = (path: string): void => {
    const detail = { name: w ? labelOf(w, path) : nameOf(path), folder: path };
    if (globalThis.dispatchEvent(new CustomEvent('lobstack:new-workspace', { cancelable: true, detail }))) command(`newSpace:${detail.name}`);
  };
  /* Your own files, from anywhere on this computer or a drop. */
  const chooser = useRef<HTMLInputElement>(null);
  const into = useRef<string>('');
  const addHere = (to: string | null): void => {
    if (!to) return;
    into.current = to;
    chooser.current!.value = '';
    chooser.current!.click();
  };
  const desktop = w ? pathOf(w, 'desktop') : null;
  useAsked('files', {
    add: (to) => addHere(to === 'here' && can ? place : desktop),
    newFolder: () => void newFolder(),
    access: (path) => {
      if (typeof path !== 'string') return;
      go(path.slice(0, Math.max(1, path.length - nameOf(path).length - 1)));
      setPicked(path);
      setAbout(true);
    },
  });
  useTellBar('files', { picked: row?.entry?.kind === 'file' ? row.entry : null, folder: can ? place : null });
  useEffect(() => {
    const make = (): void => void newFolder();
    globalThis.addEventListener('lobstack:new-folder', make);
    return () => globalThis.removeEventListener('lobstack:new-folder', make);
  });

  /* ---- menus ---- */
  const rowMenu = (r: Row, e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    setPicked(r.id);
    const en = r.entry;
    const ok = mayChange(r);
    const file = en?.kind === 'file';
    const kind = kindOfFile(r.name);
    const out: MenuRow[] = r.trash
      ? [{ label: 'Put Back', run: () => void back(r) }, null, { label: 'Delete Forever…', run: () => setAsking({ ids: [r.trash!.id], words: r.name }) }]
      : [
          { label: 'Open', note: 'Enter', run: () => openRow(r) },
          ...(file && (kind === 'zip' ? ok : ok) ? [kind === 'zip' ? { label: 'Extract Here', run: () => void extract(actions, en!) } : { label: 'Compress to a .zip', run: () => void compress(actions, en!).then((path) => path && setPicked(path)) }] : []),
          ...(file || r.kept || r.table ? [{ label: 'Open in New Window', note: 'Ctrl Shift N', run: () => openRow(r, true) }] : []),
          ...(file ? [{ label: 'Open with Another Program', run: () => (kind === 'program' ? openRow(r) : void openOutside(actions, en!.path)) }] : []),
          ...(en?.kind === 'folder' && home && en.path.startsWith(home) && en.path !== home ? [{ label: 'Open as a Workspace', run: () => asWorkspace(en.path) }] : []),
          ...(en?.kind === 'folder' ? [{ label: 'Open in Lobstack Shell', run: () => void inShell(en.path) }] : []),
          ...(en
            ? [
                null,
                { label: 'Rename', note: 'F2', disabled: !ok, run: () => (setGrid(false), setNaming(r.id)) },
                ...(file ? [{ label: 'Print…', note: 'Ctrl P', run: () => print(r) }, { label: 'Save a Copy…', run: () => void saveCopy(r) }] : []),
                ...(away() ? [{ label: en.kind === 'folder' ? 'Download as a .zip' : 'Download', run: () => takeOut(r) }] : []),
                { label: 'Share with an Agent', disabled: locked && place !== TOP, run: share },
                { label: 'Copy Path', run: () => void copyPath(actions, en.path) },
                null,
                { label: 'Move To…', disabled: !ok, run: () => void moveTo(r) },
                { label: 'Move to Trash', note: 'Delete', disabled: !ok, run: () => void bin(r) },
              ]
            : r.kept
              ? [null, ...(away() ? [{ label: 'Download', run: () => takeOut(r) }] : []), { label: 'Save a Copy…', run: () => void saveCopy(r) }, { label: 'Go to the Conversation', run: () => void actions.openThread(r.kept!.threadId) }]
              : []),
        ];
    rightMenu(whereAsked(e), out);
  };
  const listMenu = (e: React.MouseEvent): void => {
    if ((e.target as Element).closest('input')) return;
    e.preventDefault();
    e.stopPropagation();
    rightMenu(whereAsked(e), [
      { label: 'New Folder', note: 'Ctrl Shift N', disabled: !can, run: () => void newFolder() },
      { label: 'Scan a Document…', run: () => openTool('scan', { folder: can ? place : desktop }) || actions.store.toast('warn', 'No scanner was found') },
      { label: away() ? 'Upload Files…' : 'Add Your Own Files…', disabled: !can && !desktop, run: () => addHere(can ? place : desktop) },
      { label: 'Look at This Folder in a Backup…', run: () => goSettings(actions, 'backup') },
      { label: 'Sort by Name', on: sort === 'name', run: () => setSort('name') },
      { label: 'Sort by Date Changed', on: sort === 'date', run: () => setSort('date') },
      { label: 'Sort by Size', on: sort === 'size', run: () => setSort('size') },
      null,
      { label: about ? 'Hide Details' : 'Show Details', run: toggleAbout },
      ...(can && place ? [{ label: 'Open This Folder in Lobstack Shell', run: () => void inShell(place) }] : []),
    ]);
  };
  const treeMenu = (to: Place, e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    rightMenu(whereAsked(e), [
      { label: 'Open', run: () => go(to) },
      ...(isPath(to) && home && to.startsWith(home) && to !== home ? [{ label: 'Open as a Workspace', run: () => asWorkspace(to) }] : []),
      ...(isPath(to) ? [{ label: 'Copy Path', run: () => void copyPath(actions, to) }, { label: 'Open in Lobstack Shell', run: () => void inShell(to) }] : []),
    ]);
  };
  const print = (r: Row): void => {
    const what = r.entry ? { path: r.entry.path, name: r.name } : r.kept ? { artifact: r.kept.artifact, name: r.name } : null;
    if (what && !openTool('print', { app: 'files', ...what })) actions.store.toast('warn', 'Printing isn’t in this version of LobstackOS yet');
  };

  /* ---- dragging ---- */
  const ghost = useRef<HTMLDivElement>(null);
  const [carried, setCarried] = useState<{ name: string; folder: boolean } | null>(null);
  const holds = (path: string, name: string, folder: boolean): object => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      ghost.current!.querySelector('span')!.textContent = name;
      startDrag(e, { path, name, kind: folder ? 'folder' : 'file' }, ghost.current);
      setTimeout(() => setCarried({ name, folder }));
    },
    onDragEnd: () => {
      endDrag();
      setCarried(null);
      setOver(null);
    },
  });
  /** Files let go over a folder go into it; with Ctrl they are copied. */
  const drops = (to: Place | null): object =>
    to === null || (!isPath(to) && to !== TRASH)
      ? {}
      : {
          onDragOver: (e: React.DragEvent) => {
            if (!holdsDrag(e) && !(holdsFiles(e) && to !== TRASH)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = holdsFiles(e) || (e.ctrlKey && to !== TRASH) ? 'copy' : 'move';
            if (over !== to) setOver(to);
          },
          onDragLeave: (e: React.DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === to ? null : o));
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setOver(null);
            if (holdsFiles(e)) return void addFiles(actions, [...e.dataTransfer.files], to, w ? labelOf(w, to) : undefined);
            const it = dragged(e);
            endDrag();
            if (!it || it.path === to) return;
            if (to === TRASH) return void putInTrash(actions, [it]);
            if (w && !e.ctrlKey && stays(w, it.path)) return actions.store.toast('warn', 'LobstackOS uses this folder, so it stays where it is');
            void (e.ctrlKey ? copyFile : moveFile)(actions, it, to, w ? labelOf(w, to) : undefined);
          },
        };

  /* ---- drawing ---- */
  const toggleAbout = (): void => setAbout(!about);
  const virtual = place === RECENTS || place === SEEN || place === MADE;
  const label = w && place ? labelOf(w, place) : '';
  const steps = w && place ? (virtual ? [] : chainOf(w, place)) : [];
  const note = w && place ? noteOf(w, place, locked) : null;
  const drive = w && place && isPath(place) ? driveOf(w, place) : null;
  const does: TreeDoes | null = w
    ? {
        world: w,
        at: place,
        open,
        system,
        toggle: (x) => setOpen((o) => (o.has(x) ? new Set([...o].filter((y) => y !== x)) : new Set([...o, x]))),
        go,
        menu: treeMenu,
        drop: (x) => ({ ...drops(x), ...(over === x ? { 'data-over': '' } : {}) }),
        hold: (x, name) => (isPath(x) && !stays(w, x) ? holds(x, name, true) : {}),
      }
    : null;

  const onKeys = (e: React.KeyboardEvent): void => {
    if ((e.target as Element).tagName === 'INPUT') return;
    const i = row ? rows.indexOf(row) : -1;
    const by = { ArrowDown: 1, ArrowUp: -1, ...(grid ? { ArrowRight: 1, ArrowLeft: -1 } : {}) }[e.key];
    if (by && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, i + by))];
      if (next) {
        setPicked(next.id);
        document.getElementById(`file-${rows.indexOf(next)}`)?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'Enter' && row && (e.target as Element).closest('[data-row], .p-fpad') && !(e.target as Element).closest('button:not([data-row])')) {
      e.preventDefault();
      openRow(row);
    } else if ((e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) && trail.at > 0) {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'F2' && mayChange(row)) {
      e.preventDefault();
      setGrid(false);
      setNaming(row!.id);
    } else if (e.key === 'Delete' && row) {
      e.preventDefault();
      if (row.trash) setAsking({ ids: [row.trash.id], words: row.name });
      else if (mayChange(row)) void bin(row);
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'p' && row && (row.entry?.kind === 'file' || row.kept)) {
      e.preventDefault();
      e.stopPropagation();
      print(row);
    }
  };

  const face = (r: Row, size: number, w2?: number): JSX.Element => (r.bot ? <BotSigil id={r.bot} name={r.name} size={size} /> : <G i={r.i} s={size} {...(w2 ? { w: w2 } : {})} {...(r.folder ? {} : { c: 'var(--t2)' })} />);
  const rowProps = (r: Row, i: number): object => ({
    id: `file-${i}`,
    'data-row': '',
    'aria-selected': r === row,
    tabIndex: r === row ? 0 : -1,
    onClick: () => setPicked(r.id),
    onDoubleClick: () => naming !== r.id && openRow(r),
    onContextMenu: (e: React.MouseEvent) => rowMenu(r, e),
    ...(r.go && isPath(r.go) ? drops(r.go) : {}),
    ...(r.entry && !trash && mayChange(r) && naming !== r.id ? holds(r.entry.path, r.name, r.go !== undefined) : {}),
  });
  const n = trashed?.length ?? 0;
  const gone = async (): Promise<void> => {
    const ids = asking?.ids ?? null;
    const many = ids ? ids.length : n;
    setAsking(null);
    if (await deleteForGood(actions, ids)) actions.store.toast('info', ids ? `${asking!.words} deleted forever` : `${many} ${many === 1 ? 'file' : 'files'} deleted forever`);
  };

  return (
    <>
      <Side label="Files" className="fside" style={{ width: 252 }}>
        <Cap>Pinned</Cap>
        {PINNED.map((id) => w?.places.find((x) => x.id === id)).map((x) =>
          x ? (
            <Nav key={x.id} i={PLACE_ICON[x.id]} on={place === x.path} onClick={() => go(x.path)} {...drops(x.path)} data-over={over === x.path || undefined}>
              {x.name}
            </Nav>
          ) : null,
        )}
        <Nav i="clock" on={place === RECENTS} onClick={() => go(RECENTS)}>
          Recents
        </Nav>
        <Nav i="share" on={place === SEEN} onClick={() => go(SEEN)}>
          Agents Can See
        </Nav>
        <Nav i="bolt" on={place === MADE} onClick={() => go(MADE)}>
          Made by Agents
        </Nav>
        <Cap>This Computer</Cap>
        {does ? <Branch place={TOP} depth={0} does={does} /> : null}
        {does && w!.drives.length > 0 ? (
          <>
            <Cap>Drives and Other Computers</Cap>
            {w!.drives.map((d) => (
              <Branch key={d.path} place={d.path} depth={0} does={does} />
            ))}
          </>
        ) : null}
        <div style={{ marginTop: 'auto' }}>
          <Nav i="trash" on={trash} end={n > 0 ? <b className={p('num')} style={{ marginLeft: 'auto', fontWeight: 400, color: 'var(--t3)' }}>{n}</b> : null} onClick={() => go(TRASH)} {...drops(TRASH)} data-over={over === TRASH || undefined}>
            <span>Trash</span>
          </Nav>
        </div>
      </Side>
      <div className={p('fmain')} ref={root} onKeyDown={onKeys}>
        <header className={p('mh fmh')}>
          <span className={p('row g4 fnavb')}>
            <button type="button" className={p('tbtn')} aria-label="Back" disabled={trail.at <= 0} onClick={() => step(-1)}>
              <G i="chev_l" s={18} />
            </button>
            <button type="button" className={p('tbtn')} aria-label="Forward" disabled={trail.at >= trail.list.length - 1} onClick={() => step(1)}>
              <G i="chev_r" s={18} />
            </button>
            <button type="button" className={p('tbtn')} aria-label="Up One Folder" disabled={!w || !place || !upFrom(w, place)} onClick={() => go(upFrom(w!, place!)!)}>
              <G i="up" s={16} />
            </button>
          </span>
          {typing ? (
            <Typing
              start={place && isPath(place) ? tilde(place, home) : '~'}
              onStop={() => setTyping(false)}
              onGo={async (v) => {
                setTyping(false);
                if (!v.trim()) return;
                const path = typed(v, home);
                if (w && (v.trim() === w.name || path === '/')) return go(path === '/' && pathOf(w, 'computer') === '/' ? '/' : TOP);
                const e = await actions.transport.request('files.stat', { paths: [path] }).then((r) => r.entries[0], () => null);
                if (!e) return actions.store.toast('warn', `There’s no folder at ${v.trim()}`);
                if (e.kind === 'folder') go(e.path);
                else openFile(e);
              }}
            />
          ) : (
            <div className={p('faddr')} title="Click to type a path" onClick={(e) => !(e.target as Element).closest('button') && setTyping(true)}>
              {virtual ? <span className={p('fcr on')}>{label}</span> : null}
              {steps.map((x, i, all) => (
                <span key={x} style={{ display: 'contents' }}>
                  {i > 0 ? <G i="chevr" s={11} c="var(--t3)" /> : null}
                  <button type="button" className={p('fcr', i === all.length - 1 && 'on')} {...(i === 0 ? { 'aria-label': w!.name, title: w!.name } : {})} aria-current={i === all.length - 1 ? 'page' : undefined} onClick={() => go(x)} {...drops(isPath(x) ? x : null)}>
                    {i === 0 ? <G i="desk" s={13} /> : null}
                    {i === 0 && all.length > 2 ? null : labelOf(w!, x)}
                  </button>
                </span>
              ))}
              <span className={p('grow')} />
            </div>
          )}
          <label className={p('search fsearch')}>
            <G i="search" s={14} />
            <input id="fs-q" value={q} placeholder={`Search ${label}`} aria-label="Search this folder" autoComplete="off" onChange={(e) => (setQ(e.target.value), setPicked(null))} onKeyDown={(e) => e.key === 'Escape' && q && (e.stopPropagation(), setQ(''))} />
          </label>
        </header>
        <div className={p('ftools')}>
          {trash ? (
            n > 0 ? <Btn onClick={() => setAsking({ ids: null, words: '' })}>Empty Trash</Btn> : null
          ) : (
            <>
              {can ? (
                <Btn onClick={() => void newFolder()}>
                  <G i="plus" s={14} />
                  <span>New Folder</span>
                </Btn>
              ) : null}
              {can ? (
                <Btn kind="ghost" title={away() ? 'Files from the device you’re on now. You can drop them here too' : 'Your own files, from anywhere. You can drop them here too'} onClick={() => addHere(place)}>
                  <G i="upload" s={14} />
                  <span>{away() ? 'Upload' : 'Bring In'}</span>
                </Btn>
              ) : null}
              {outs.length > 0 ? (
                <Btn kind="ghost" onClick={() => setTaking(true)}>
                  <G i="dl" s={14} />
                  <span>{OUT()}</span>
                </Btn>
              ) : null}
              {can && row?.entry?.kind === 'file' ? (
                <Btn kind="ghost" onClick={share}>
                  <G i="share" s={14} />
                  <span>Share with an Agent</span>
                </Btn>
              ) : null}
              {place === MADE ? <Pick label="Show" value={filter.kind} options={LIBRARY_KINDS.map(([k, name]) => [k, name.replace('files', 'Files')] as const)} onPick={(kind) => libraryFilter.set({ kind })} /> : null}
              {place === MADE && (filter.kind === 'tables' || filter.kind === 'all') ? (
                <Btn
                  onClick={() =>
                    void actions.ask('table.create', { name: 'New table', columns: [{ name: 'Name', type: 'text' }] }).then((t) => {
                      if (!t) return;
                      again();
                      openFile({ tableId: t.id, name: t.name });
                    })
                  }
                >
                  <G i="plus" s={14} />
                  <span>New Table</span>
                </Btn>
              ) : null}
              <Btn kind="ghost" onClick={() => setSort(sort === 'name' ? 'date' : 'name')}>
                <G i="list" s={14} />
                <span>Sort: {{ name: 'Name', date: 'Date Changed', size: 'Size' }[sort]}</span>
              </Btn>
              <span className={p('grow')} />
              <Btn
                kind={system ? 'ghost on' : 'ghost'}
                aria-pressed={system}
                onClick={() => {
                  if (system && w && place && place === pathOf(w, 'computer')) go(TOP);
                  setSystem(!system);
                  actions.store.toast('info', system ? 'System files hidden' : 'Showing System. Nobody can change it');
                }}
              >
                <G i="lock" s={13} />
                <span>System Files</span>
              </Btn>
              <span className={p('segi')}>
                <button type="button" className={p(!grid && 'on')} aria-label="List view" aria-pressed={!grid} onClick={() => setGrid(false)}>
                  <G i="list" s={14} />
                </button>
                <button type="button" className={p(grid && 'on')} aria-label="Grid view" aria-pressed={grid} onClick={() => setGrid(true)}>
                  <G i="grid" s={14} />
                </button>
              </span>
              <button type="button" className={p('tbtn', about && 'on')} aria-label="Details" aria-pressed={about} onClick={toggleAbout}>
                <G i="panel" s={16} />
              </button>
            </>
          )}
        </div>
        {note ? (
          <div className={p('fro', note.info && 'info')}>
            <G i={note.i} s={14} />
            <span>{note.text}</span>
          </div>
        ) : null}
        <div className={p('fsplit')}>
          <Body front={front} className="scroll fpad" tabIndex={0} aria-label={`Files in ${label}`} onContextMenu={trash ? undefined : listMenu} data-over={(over !== null && over === place) || undefined} {...(can ? drops(place) : {})}>
            {asking ? (
              <div className={p('card fconfirm')} role="alertdialog" aria-label="Delete forever">
                <b>{asking.ids ? `Delete ${asking.words} forever?` : `Delete ${n} ${n === 1 ? 'file' : 'files'} forever?`}</b>
                <div className={p('muted')} style={{ margin: '4px 0 12px' }}>
                  You can’t get {asking.ids || n === 1 ? 'it' : 'them'} back after this
                </div>
                <div className={p('row g8')}>
                  <Btn kind="white" autoFocus onClick={() => void gone()}>
                    Delete Forever
                  </Btn>
                  <Btn kind="ghost" onClick={() => setAsking(null)}>
                    Cancel
                  </Btn>
                </div>
              </div>
            ) : null}
            {shut || shown?.problem ? (
              <Away drive={w?.drives.some((d) => place?.startsWith(d.path)) || (place !== null && isPath(place) && !home?.startsWith(place.slice(0, 2)))} why={shut ?? shown!.problem!} onAgain={again} onHome={() => home && go(home)} />
            ) : shown && rows.length === 0 ? (
              <None q={q.trim()} place={place!} home={place === home} label={label} can={can} onFolder={() => void newFolder()} onClear={() => setQ('')} onAll={home ? () => (go(home), setTimeout(() => setQ(q))) : null} />
            ) : grid && !trash ? (
              <div className={p('fgrid')}>
                {rows.map((r, i) => (
                  <button key={r.id} type="button" className={p('ftile', r === row && 'on')} data-over={(r.go && over === r.go) || undefined} title={r.name} {...rowProps(r, i)}>
                    <span className={p('fti')}>{r.entry && kindOfFile(r.name) === 'img' ? <Tile entry={r.entry} /> : face(r, r.bot ? 44 : 40, 1.2)}</span>
                    <span className={p('clip')}>{r.name}</span>
                    <small className={p('muted')}>{r.go ? r.size : r.by === 'you' ? 'You' : r.by ? (w?.bots.find((b) => b.id === (r.by as { bot: string }).bot)?.name ?? 'An agent') : r.size}</small>
                  </button>
                ))}
              </div>
            ) : shown ? (
              <>
                <div className={p('fhead f5')}>
                  <span>Name</span>
                  <span>{trash ? 'From' : 'Changed By'}</span>
                  <span>Date</span>
                  <span className={p('r')}>Size</span>
                  <span>Agents Can See</span>
                </div>
                {rows.map((r, i) => {
                  const El = naming === r.id ? 'div' : 'button';
                  return (
                    <El key={r.id} {...(El === 'button' ? { type: 'button' as const } : {})} className={p('frow2 f5', r === row && 'on', carried?.name === r.name && r === row && 'dragging')} data-over={(r.go && over === r.go) || undefined} {...rowProps(r, i)}>
                      <span className={p('row g8 clip')}>
                        {face(r, 18)}
                        {naming === r.id ? <NameBox start={r.name} whole={r.go !== undefined} onDone={(v) => void rename(r, v)} onStop={() => setNaming(null)} /> : <span className={p('clip')}>{r.name}</span>}
                        {r.where && q && !trash ? <small className={p('muted clip')}>in {r.where}</small> : null}
                      </span>
                      <span className={p('row g8 muted clip')}>
                        {trash ? (
                          r.where
                        ) : r.by === 'you' ? (
                          'You'
                        ) : r.by ? (
                          <>
                            <Who bot={r.by.bot} size={18} />
                            {w?.bots.find((b) => b.id === (r.by as { bot: string }).bot)?.name ?? 'An agent'}
                          </>
                        ) : null}
                      </span>
                      <span className={p('muted num')}>{r.when}</span>
                      <span className={p('muted num r')}>{r.size}</span>
                      <span className={p('row g4')}>
                        {r.go || trash || r.app ? null : r.sees.length > 0 ? r.sees.slice(0, 4).map((b) => <Who key={b} bot={b} size={18} />) : <small className={p('muted')}>{locked && r.entry ? 'Nobody' : 'Only You'}</small>}
                      </span>
                    </El>
                  );
                })}
              </>
            ) : null}
            {shown?.partial ? <p className={p('muted sm pad20')}>There is more here than fits. Search for it by name</p> : null}
          </Body>
          {row && w && about && shown ? <Details row={row} place={place!} world={w} grants={grants} locked={locked} over={narrow} does={{ open: () => openRow(row), moveTo: () => void moveTo(row), trash: () => void bin(row), putBack: () => void back(row), saveCopy: () => takeOut(row) }} /> : null}
        </div>
        <div className={p('fstatus')}>
          <span>{shown ? `${itemsWord(rows.length)}${row ? ` · 1 selected${row.go || !row.size ? '' : ` · ${row.size}`}` : ''}` : ''}</span>
          <span className={p('grow')} />
          <span>{drive ? (drive.free === null ? '' : `${sizeWord(drive.free)} free${drive.size ? ` of ${sizeWord(drive.size)}` : ''}`) : w?.free ? `${sizeWord(w.free)} free on this computer` : ''}</span>
        </div>
      <div className={p('fd-g')} ref={ghost} aria-hidden="true">
        <G i="doc" s={18} />
        <span />
      </div>
      {taking ? <TransferSheet from={state.inCloud ? 'your Cloud Computer' : 'this computer'} list={outs} start={picked} onClose={() => setTaking(false)} /> : null}
      <input ref={chooser} type="file" multiple hidden onChange={(e) => void addFiles(actions, [...(e.target.files ?? [])], into.current, w ? labelOf(w, into.current) : undefined)} />
      </div>
    </>
  );
}

/** A path typed by hand. Enter goes there; anything else puts the steps back. */
function Typing({ start, onGo, onStop }: { start: string; onGo: (v: string) => void; onStop: () => void }): JSX.Element {
  const [v, setV] = useState(start);
  return (
    <form
      className={p('faddr typing')}
      onSubmit={(e) => {
        e.preventDefault();
        onGo(v);
      }}
    >
      <input id="faddr-in" autoFocus value={v} aria-label="Type a path" spellCheck={false} autoComplete="off" onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onBlur={onStop} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onStop())} />
    </form>
  );
}

function NameBox({ start, whole, onDone, onStop }: { start: string; /** A folder has no ending to leave out. */ whole: boolean; onDone: (name: string) => void; onStop: () => void }): JSX.Element {
  const stopped = useRef(false);
  return (
    <input
      autoFocus
      id="fren"
      className={p('fren')}
      defaultValue={start}
      aria-label="New name"
      spellCheck={false}
      onFocus={(e) => {
        // The name without its ending, which is the part people change.
        const dot = start.lastIndexOf('.');
        e.target.setSelectionRange(0, dot > 0 && !whole ? dot : start.length);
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

/** A picture's own picture, in the grid. */
function Tile({ entry }: { entry: FileEntry }): JSX.Element {
  const actions = useActions();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    void (async () => {
      const [{ readFile }, { readInside }] = await Promise.all([import('./files/bytes.js'), import('./files/read.js')]);
      const { bytes } = await readFile(actions, entry, { most: 12e6, live: () => live });
      const it = live ? await readInside('img', entry.name, bytes) : null;
      if (it?.t !== 'url') return;
      made = it.url;
      if (live) setUrl(it.url);
      else URL.revokeObjectURL(it.url);
    })().catch(() => undefined);
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [actions, entry.path, entry.modifiedAt]);
  return url ? <img src={url} alt="" draggable={false} /> : <G i="image" s={40} w={1.2} c="var(--t2)" />;
}

/** Nothing to show, and why, with what to do about it. */
function None({ q, place, home, label, can, onFolder, onClear, onAll }: { q: string; place: Place; home: boolean; label: string; can: boolean; onFolder: () => void; onClear: () => void; onAll: (() => void) | null }): JSX.Element {
  const say = (title: string, note: string, acts?: JSX.Element): JSX.Element => (
    <div className={p('sx-none')}>
      <b>{title}</b>
      <span className={p('muted')}>{note}</span>
      {acts ? <div className={p('sx-a')}>{acts}</div> : null}
    </div>
  );
  if (q)
    return say(
      `Nothing called “${q}” here`,
      home ? 'Looked in Home and every folder inside it' : isPath(place) ? 'Only this folder was searched' : `Only ${label} was searched`,
      home || !onAll ? (
        <Btn onClick={onClear}>Clear Search</Btn>
      ) : (
        <>
          <Btn kind="white" onClick={onAll}>
            Search All of Home
          </Btn>
          <Btn kind="ghost" onClick={onClear}>
            Clear Search
          </Btn>
        </>
      ),
    );
  if (place === TRASH) return say('Trash is empty', 'What you delete stays here until you empty it');
  if (place === RECENTS) return say('No recent files', 'Files you or your agents change show up here');
  if (place === SEEN) return say('Agents can’t see any files', 'Open a file’s details to choose who can');
  if (place === MADE || agentAt(place) || place === AGENTS) return say('Nothing here yet', 'Ask any agent for something “as a document”, and it lands here');
  if (/[\\/]Downloads$/.test(place)) return say('No downloads', 'What you download in the Browser lands here. Agents ask before they download anything', <Btn onClick={() => command('open:browser')}>Open Browser</Btn>);
  if (/[\\/]Desktop$/.test(place)) return say('Nothing on the desktop', 'Files you drop on the desktop show up here too');
  if (!can) return say('Nothing here yet', '');
  return (
    <div className={p('sx-drop')}>
      <b>Drop files here</b>
      <span className={p('muted')}>or have an agent save its work in this folder</span>
      <div className={p('sx-a')}>
        <Btn onClick={onFolder}>New Folder</Btn>
      </div>
    </div>
  );
}

/** A folder that can't be opened: a drive that was taken out, or one this computer keeps shut. */
function Away({ drive, why, onAgain, onHome }: { drive: boolean; why: string; onAgain: () => void; onHome: () => void }): JSX.Element {
  const out = drive && /not there/i.test(why);
  return (
    <div className={p('sx-pg')}>
      <div className={p('sx-in')}>
        <h2>{out ? 'This drive isn’t plugged in' : 'This folder can’t be opened'}</h2>
        <p>{out ? 'Plug it back in and this folder opens by itself.' : why}</p>
        <div className={p('sx-a')}>
          <Btn kind="white" onClick={onAgain}>
            Try Again
          </Btn>
          <Btn kind="ghost" onClick={onHome}>
            Open Home
          </Btn>
        </div>
        {out ? (
          <ul className={p('sx-safe')}>
            <li>
              <G i="check" s={14} />
              <span>Your files on this computer aren’t affected</span>
            </li>
          </ul>
        ) : null}
      </div>
    </div>
  );
}
