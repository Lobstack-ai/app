import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileEntry } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { activeBotId } from '../../state/store.js';
import { agentFor } from '../ask.js';
import { gridOf, moveIcons, placesFor, spotOf, type Cell } from '../deskGrid.js';
import { filesAt, filesChanged, useFilesChanged } from '../filesAt.js';
import { iconId, useItems, usePlacing } from '../items.js';
import { iconMenu, rowsOf } from '../menus.js';
import { openFile } from '../openFile.js';
import { useHere } from '../spaces.js';
import type { ItemKey } from '../placed.js';
import { putInTrash, useTrash } from '../trash.js';
import { AppIcon, G, p } from '../p.js';
import { deskCells, deskPrefs } from '../prefs.js';
import { dropPaths } from '../lob/dropPaths.js';
import { askFolder } from '../os/files/Pick.js';
import { askWindow, factsNow } from '../windowAsk.js';
import { dragged, endDrag, holdsDrag } from '../fileDrag.js';
import { nameOf, opensLobstack, shortcutOf } from '../os/files/look.js';
import { addFiles, copyFile, moveFile } from '../os/files/work.js';
import { useCarry } from './carry.js';
import { command } from './command.js';
import { rightMenu, whereAsked } from './Right.js';
import { giveTo, useItemMenu } from './useItemMenu.js';

/**
 * On the wallpaper: this computer, Home and Trash, the apps and agents kept
 * here, then what is in the person's own Desktop folder. Each has its own
 * place. Drag to move, onto a folder to put it in, onto Trash to throw it
 * away; press and drag on the wallpaper to pick several.
 */

interface Icon {
  id: string;
  name: string;
  kind: 'fixed' | 'app' | 'folder' | 'file';
  look: JSX.Element;
  open: () => void;
  entry?: FileEntry;
  item?: ItemKey;
}
type Does = 'newFolder' | 'sort';
let does: ((what: Does, at?: { x: number; y: number }) => void) | null = null;
/** From the wallpaper's own menu. */
export const deskDo = (what: Does, at?: { x: number; y: number }): void => does?.(what, at);

/** Folders first, then by name, numbers in order. */
const byName = (a: Icon, b: Icon): number => Number(a.kind === 'folder' || a.kind === 'file') - Number(b.kind === 'folder' || b.kind === 'file') || a.name.localeCompare(b.name, undefined, { numeric: true });
const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function DeskIcons({ screen }: { /** The whole screen, bar and all. */ screen: { w: number; h: number } }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [home, setHome] = useState<string | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  const [called, setCalled] = useState<string | null>(null);
  const [desktop, setDesktop] = useState<{ path: string; entries: FileEntry[] } | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [last, setLast] = useState<string | null>(null);
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number; over: string | null } | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const changed = useFilesChanged();
  const trash = useTrash();
  /* A workspace with a folder has that on its desktop. */
  const { folder: own } = useHere();
  const look = deskPrefs.use();
  const { cells } = deskCells.use();
  const grid = gridOf(look.size, screen);
  const { item } = useItems();
  const place = usePlacing();
  const menu = useItemMenu();
  const carried = useCarry();

  const load = useCallback(async (): Promise<void> => {
    try {
      const { places, computer } = await actions.transport.request('files.places', {});
      setCalled(computer || null);
      setHome(places.find((x) => x.id === 'home')?.path ?? null);
      setRoot(places.find((x) => x.id === 'computer')?.path ?? null);
      const path = own ?? places.find((x) => x.id === 'desktop')?.path;
      if (!path) return;
      const got = await actions.transport.request('files.list', { path });
      setDesktop({ path, entries: got.entries.filter((e) => !e.hidden).slice(0, 200) });
    } catch {
      // A shared computer's files aren't ours to show; the apps are enough.
    }
  }, [actions, own]);
  useEffect(() => {
    void load();
    // A file saved to the Desktop by anything shows soon after, and at once when the person comes back to look.
    const again = (): void => {
      if (document.visibilityState === 'visible') void load();
    };
    const every = setInterval(again, 8_000);
    globalThis.addEventListener('focus', again);
    return () => {
      clearInterval(every);
      globalThis.removeEventListener('focus', again);
    };
  }, [load, changed]);

  const pictured = (src: string): JSX.Element => (
    <span className={p('di-app')}>
      <AppIcon src={src} size={48} />
    </span>
  );
  const files = (desktop?.entries ?? []).filter((e) => !opensLobstack(e.name));
  const icons: Icon[] = [
    ...(look.computer ? [{ id: 'computer', name: called || (state.inCloud ? 'Cloud Computer' : 'This Computer'), kind: 'fixed' as const, look: pictured('/desktop/computer.webp'), open: () => (root ? filesAt.folder(root) : command('open:files')) }] : []),
    ...(home && look.home ? [{ id: 'home', name: 'Home', kind: 'fixed' as const, look: pictured('/desktop/home.webp'), open: () => filesAt.folder(home) }] : []),
    ...(trash && look.trash ? [{ id: 'trash', name: 'Trash', kind: 'fixed' as const, look: pictured('/desktop/trash.webp'), open: () => command('files:trash') }] : []),
    ...place.now.desk.flatMap((key): Icon[] => {
      const it = item(key);
      return it ? [{ id: iconId(key), name: it.name, kind: 'app', item: key, look: <span className={p('di-app')}>{it.icon(48)}</span>, open: it.open }] : [];
    }),
    ...files.map((e): Icon => ({ id: e.path, name: (e.kind === 'file' && shortcutOf(e.name)?.name) || e.name, kind: e.kind, entry: e, look: <FileLook entry={e} />, open: () => openFile(e, { list: files }) })),
  ];
  const spots = placesFor(icons.map((x) => x.id), look.inOrder ? {} : cells, grid.rows, grid.cols);
  const at = (i: number): { left: number; top: number } => spotOf(grid, spots[i]!);
  const spotNow = (): Record<string, Cell> => Object.fromEntries(icons.map((x, i) => [x.id, spots[i]!]));
  const chosen = icons.filter((x) => picked.has(x.id));

  /* ---- what is done to them ---- */

  /** Files go to the Trash and apps only leave the desktop. This computer, Home and Trash stay. */
  const throwAway = async (list: readonly Icon[]): Promise<void> => {
    const gone = list.flatMap((x) => (x.entry ? [x.entry] : []));
    const off = list.flatMap((x) => (x.item ? [x.item] : []));
    setPicked(new Set());
    if (gone.length === 0 && off.length === 0) return actions.store.toast('info', 'This Computer, Home and Trash always stay on the desktop');
    for (const key of off) place.put('desk', key, false);
    if (gone.length > 0) await putInTrash(actions, gone);
  };
  const moveInto = async (list: readonly Icon[], to: string, name: string): Promise<void> => {
    const moving = list.flatMap((x) => (x.entry ? [x.entry] : []));
    const done: Array<{ from: string; to: string }> = [];
    try {
      for (const e of moving) done.push({ from: e.path, to: (await actions.transport.request('files.move', { path: e.path, to })).path });
    } catch (err) {
      actions.store.toast('warn', said(err));
    }
    filesChanged();
    setPicked(new Set());
    if (done.length === 0 || !desktop) return;
    const back = desktop.path;
    actions.store.toast('info', done.length === 1 ? `Moved to ${name}` : `Moved ${done.length} items to ${name}`, {
      label: 'Undo',
      run: () =>
        void Promise.all(done.map((d) => actions.transport.request('files.move', { path: d.to, to: back })))
          .catch((err: unknown) => actions.store.toast('warn', said(err)))
          .finally(filesChanged),
    });
  };
  /** Dropped on a window: into the folder Files shows, or for the agent whose conversation is open. Elsewhere nothing moves. */
  const toWindow = async (list: readonly Icon[], win: HTMLElement): Promise<void> => {
    const paths = list.flatMap((x) => (x.entry ? [x.entry.path] : []));
    if (paths.length === 0) return;
    if (win.dataset['window'] === 'files') {
      const to = factsNow('files')?.folder;
      if (to && to !== desktop?.path) await moveInto(list, to, nameOf(to));
      return;
    }
    const bot = win.dataset['window'] === 'lobstack' ? state.bots.find((b) => b.id === activeBotId(state)) : undefined;
    if (!bot) return;
    dropPaths(win, paths);
    actions.store.toast('info', `${list.length === 1 ? list[0]!.name : `${paths.length} files`} ready to send to ${bot.name}`);
  };
  const newFolder = async (point?: { x: number; y: number }): Promise<void> => {
    if (!desktop) return actions.store.toast('warn', 'There’s no Desktop folder here to put it in');
    const names = new Set(desktop.entries.map((e) => e.name.toLowerCase()));
    let name = 'New Folder';
    for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `New Folder ${n}`;
    try {
      const { path } = await actions.transport.request('files.newFolder', { path: desktop.path, name });
      if (point) {
        const now = spotNow();
        const step = moveIcons(grid, { ...now, [path]: [0, 0] }, new Set([path]), [Math.floor((point.x - 12) / grid.w), Math.floor((point.y - 40) / grid.h)]);
        deskCells.set({ cells: step });
      }
      deskPrefs.set({ icons: true });
      await load();
      filesChanged();
      setPicked(new Set([path]));
      setLast(path);
      setNaming(path);
    } catch (err) {
      actions.store.toast('warn', said(err));
    }
  };
  const rename = async (icon: Icon, value: string): Promise<void> => {
    setNaming(null);
    const name = value.trim();
    if (!icon.entry || !name || name === icon.name) return;
    try {
      const { path } = await actions.transport.request('files.rename', { path: icon.entry.path, name: name + (icon.name === icon.entry.name ? '' : (shortcutOf(icon.entry.name)?.end ?? '')) });
      const { [icon.id]: spot, ...rest } = deskCells.get().cells;
      if (spot) deskCells.set({ cells: { ...rest, [path]: spot } });
      await load();
      filesChanged();
      setPicked(new Set([path]));
    } catch (err) {
      actions.store.toast('warn', said(err));
    }
  };
  does = (what, point) => {
    if (what === 'newFolder') return void newFolder(point);
    const sorted = [...icons].sort(byName);
    deskPrefs.set({ inOrder: false });
    deskCells.set({ cells: Object.fromEntries(sorted.map((x, i) => [x.id, [Math.floor(i / grid.rows), i % grid.rows] as const])) });
  };
  useEffect(
    () => () => {
      does = null;
    },
    [],
  );

  /* ---- the pointer ---- */

  const pick = (icon: Icon, add: boolean): void => {
    setLast(icon.id);
    if (add) setPicked((now) => (now.has(icon.id) ? new Set([...now].filter((x) => x !== icon.id)) : new Set([...now, icon.id])));
    else if (!picked.has(icon.id)) setPicked(new Set([icon.id]));
  };
  const onIcon = (icon: Icon) => (e: React.PointerEvent): void => {
    if (e.button !== 0 || naming === icon.id) return;
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    pick(icon, add);
    const moving = new Set(picked.has(icon.id) && !add ? picked : add ? [...picked, icon.id] : [icon.id]);
    const from = { x: e.clientX, y: e.clientY };
    let step: { dx: number; dy: number; over: string | null } | null = null;
    let onWindow: HTMLElement | null = null;
    const hold = setTimeout(() => setHeld(icon.id), 450);
    /** The folder or the Trash under the pointer, when it isn't one of the things being moved. */
    const under = (x: number, y: number): string | null => {
      const b = box.current!.getBoundingClientRect();
      const i = icons.findIndex((q, k) => !moving.has(q.id) && (q.id === 'trash' || q.id === 'home' || q.kind === 'folder') && x - b.left > at(k).left && x - b.left < at(k).left + grid.w - 8 && y - b.top > at(k).top && y - b.top < at(k).top + grid.h - 8);
      return i < 0 ? null : icons[i]!.id;
    };
    const move = (ev: PointerEvent): void => {
      const [dx, dy] = [ev.clientX - from.x, ev.clientY - from.y];
      if (!step && Math.abs(dx) + Math.abs(dy) < 5) return;
      clearTimeout(hold);
      setHeld(null);
      step = { dx, dy, over: under(ev.clientX, ev.clientY) };
      setDrag(step);
    };
    const stop = (dropped: boolean): void => {
      clearTimeout(hold);
      globalThis.removeEventListener('pointermove', move);
      globalThis.removeEventListener('pointerup', up);
      globalThis.removeEventListener('pointercancel', lost);
      globalThis.removeEventListener('keydown', esc, true);
      setHeld(null);
      setDrag(null);
      if (!dropped) return;
      if (!step) {
        if (!add && picked.size > 1 && picked.has(icon.id)) setPicked(new Set([icon.id]));
        return;
      }
      const list = icons.filter((x) => moving.has(x.id));
      const over = icons.find((x) => x.id === step!.over);
      if (over?.id === 'trash') return void throwAway(list);
      if (over && list.some((x) => x.entry)) return void moveInto(list, over.id === 'home' ? home! : over.entry!.path, over.name);
      if (onWindow) return void toWindow(list, onWindow);
      deskPrefs.set({ inOrder: false });
      deskCells.set({ cells: moveIcons(grid, spotNow(), moving, [Math.round(step.dx / grid.w), Math.round(step.dy / grid.h)]) });
    };
    const up = (ev: PointerEvent): void => {
      if (step && !step.over) onWindow = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-window], #dicons, .p-stage') ?? null;
      if (!onWindow?.dataset['window']) onWindow = null;
      stop(true);
    };
    const lost = (): void => stop(false);
    const esc = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape' || !step) return;
      ev.stopImmediatePropagation();
      lost();
    };
    globalThis.addEventListener('pointermove', move);
    globalThis.addEventListener('pointerup', up);
    globalThis.addEventListener('pointercancel', lost);
    globalThis.addEventListener('keydown', esc, true);
  };

  /** Files from the Files window move here, or are copied with Ctrl. Ones from outside are copied in. */
  const onOwn = (e: React.DragEvent): void => {
    const it = holdsDrag(e) ? dragged(e) : null;
    const own = [...e.dataTransfer.files];
    if (!it && own.length === 0) return;
    e.preventDefault();
    if (!desktop) return actions.store.toast('warn', 'There’s no Desktop folder here to put it in');
    if (!it) return void addFiles(actions, own, desktop.path);
    endDrag();
    void (e.ctrlKey ? copyFile : moveFile)(actions, it, desktop.path);
  };

  /** Press on the wallpaper and drag: every icon the band touches is picked. */
  const onBand = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget || e.button !== 0) return;
    const before = e.ctrlKey || e.metaKey || e.shiftKey ? picked : new Set<string>();
    setPicked(before);
    const el = e.currentTarget;
    const s = el.getBoundingClientRect();
    const from = { x: e.clientX - s.left, y: e.clientY - s.top };
    el.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
    const move = (ev: PointerEvent): void => {
      const to = { x: ev.clientX - s.left, y: ev.clientY - s.top };
      const r = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
      if (r.w + r.h < 4) return;
      setBand(r);
      const hit = icons.filter((_, i) => at(i).left < r.x + r.w && at(i).left + grid.w - 8 > r.x && at(i).top < r.y + r.h && at(i).top + grid.h - 8 > r.y);
      setPicked(new Set([...before, ...hit.map((x) => x.id)]));
      if (hit.length > 0) setLast(hit[0]!.id);
    };
    const stop = (): void => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', stop);
      el.removeEventListener('pointercancel', stop);
      setBand(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  };

  /* ---- the menu and the keys ---- */

  const onMenu = (icon: Icon) => (e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (naming === icon.id) return;
    const list = picked.has(icon.id) ? chosen : [icon];
    if (!picked.has(icon.id)) setPicked(new Set([icon.id]));
    setLast(icon.id);
    const at = whereAsked(e);
    /* One app or agent has the same menu here as in Start and the dock. */
    if (list.length === 1 && icon.item) return menu.show(icon.item, at);
    const some = list.filter((x) => x.entry?.kind === 'file').map((x) => x.entry!);
    const count = (kind: Icon['kind']): number => list.filter((x) => x.kind === kind).length;
    rightMenu(
      at,
      rowsOf(iconMenu({ files: count('file'), folders: count('folder'), apps: count('app'), fixed: count('fixed') }), (cmd) => {
        switch (cmd) {
          case 'icon:open':
            return list.slice(0, 4).forEach((x) => x.open());
          case 'icon:newWindow':
            return openFile(some[0]!, { list: files, newWindow: true });
          case 'icon:give': {
            const bot = agentFor(some.map((f) => f.name).join(' '), state.bots.filter((b) => !b.archived));
            if (!bot) return command('newAgent');
            command('open:lobstack');
            return void giveTo(actions, bot.id, some.map((f) => f.path)).then(() => actions.store.toast('info', `${some.length === 1 ? `${some[0]!.name} is` : `${some.length} files are`} ready to send to ${bot.name}`));
          }
          case 'icon:access':
            return askWindow('files', 'access', list[0]!.entry!.path);
          case 'icon:move':
            return void askFolder({ title: `Move ${list.length === 1 ? list[0]!.name : `${list.length} items`}`, ok: 'Move Here', from: desktop!.path, ...(list.length === 1 ? { not: list[0]!.entry!.path } : {}) }).then((to) => (to ? moveInto(list, to, nameOf(to)) : undefined));
          case 'icon:trash':
            return void throwAway(list);
        }
      }),
    );
  };
  const onKeys = (e: React.KeyboardEvent): void => {
    if ((e.target as Element).tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      return setPicked(new Set(icons.map((x) => x.id)));
    }
    const step = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, Cell>)[e.key];
    if (step && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      const from = icons.findIndex((x) => x.id === last);
      const c = from < 0 ? null : spots[from]!;
      const i = c ? spots.findIndex((s) => s[0] === c[0] + step[0] && s[1] === c[1] + step[1]) : 0;
      const to = icons[i];
      if (!to) return;
      setPicked((now) => (e.shiftKey ? new Set([...now, to.id]) : new Set([to.id])));
      setLast(to.id);
      box.current?.querySelector<HTMLElement>(`[data-icon="${CSS.escape(to.id)}"]`)?.focus({ preventScroll: true });
    } else if (e.key === 'Enter' && chosen.length > 0) {
      e.preventDefault();
      chosen.slice(0, 4).forEach((x) => x.open());
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && chosen.length > 0) {
      e.preventDefault();
      void throwAway(chosen);
    } else if (e.key === 'F2' && chosen.length === 1 && chosen[0]!.entry) {
      e.preventDefault();
      setNaming(chosen[0]!.id);
    } else if (e.key === 'Escape') setPicked(new Set());
  };

  const [small, large] = [look.size === 's', look.size === 'l'];
  const spot = carried?.from === 'start' && carried.to.on === 'desk' ? spotOf(grid, carried.to.cell) : null;
  return (
    <>
      <div id="dicons" className={`os-dicons ${p(small && 'di-s', large && 'di-l', !look.names && 'nonames')}`} ref={box} role="listbox" aria-multiselectable="true" aria-label="Desktop" tabIndex={-1} onPointerDown={onBand} onKeyDown={onKeys} onDragOver={(e) => (holdsDrag(e) || e.dataTransfer.types.includes('Files')) && e.preventDefault()} onDrop={onOwn}>
        {(look.icons ? icons : []).map((x, i) => (
          <button
            key={x.id}
            type="button"
            data-icon={x.id}
            role="option"
            aria-selected={picked.has(x.id)}
            className={p('di', picked.has(x.id) && 'on', drag && picked.has(x.id) && 'drag', held === x.id && 'held', drag?.over === x.id && 'drop')}
            style={{ ...at(i), width: grid.w - 8, ...(drag && picked.has(x.id) ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : {}) }}
            tabIndex={x.id === last || (last === null && i === 0) ? 0 : -1}
            title={x.name}
            onPointerDown={onIcon(x)}
            onDragStart={(e) => e.preventDefault()}
            onFocus={(e) => {
              if (e.target === e.currentTarget && e.currentTarget.matches(':focus-visible') && !picked.has(x.id)) pick(x, false);
            }}
            onDoubleClick={() => naming !== x.id && x.open()}
            onContextMenu={onMenu(x)}
          >
            {x.look}
            {naming === x.id ? <Naming name={x.name} onDone={(v) => void rename(x, v)} /> : <span className={p('di-n')}>{x.name}</span>}
          </button>
        ))}
        {spot ? <i className={p('sd-cell')} style={{ ...spot, width: grid.w - 8, height: grid.h - 8 }} /> : null}
        {band ? <div className={p('di-band')} style={{ left: band.x, top: band.y, width: band.w, height: band.h }} /> : null}
      </div>
      {menu.sheets}
    </>
  );
}

function Naming({ name, onDone }: { name: string; onDone: (value: string) => void }): JSX.Element {
  const box = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  const done = (value: string): void => {
    if (over.current) return;
    over.current = true;
    onDone(value);
  };
  useEffect(() => {
    const t = setTimeout(() => {
      box.current?.focus();
      box.current?.setSelectionRange(0, /\.[^.]+$/.test(name) ? name.lastIndexOf('.') : name.length);
    }, 30);
    return () => clearTimeout(t);
  }, []);
  const still = (e: React.SyntheticEvent): void => e.stopPropagation();
  return (
    <input
      ref={box}
      className={p('di-in')}
      defaultValue={name}
      aria-label="Name"
      spellCheck={false}
      autoComplete="off"
      onPointerDown={still}
      onClick={still}
      onDoubleClick={still}
      onContextMenu={still}
      onBlur={(e) => done(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done(e.currentTarget.value);
        if (e.key === 'Escape') done(name);
      }}
    />
  );
}

const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

function FileLook({ entry }: { entry: FileEntry }): JSX.Element {
  const actions = useActions();
  const [src, setSrc] = useState<string | null>(null);
  const picture = entry.kind === 'file' && PICTURE.test(entry.name) && (entry.size ?? 0) < 3_000_000;
  useEffect(() => {
    if (!picture) return undefined;
    let live = true;
    actions.transport.request('files.read', { path: entry.path }).then(
      (v) => live && v.next === null && setSrc(`data:image/${(/\.([a-z]+)$/i.exec(entry.name)?.[1] ?? 'png').toLowerCase().replace('jpg', 'jpeg')};base64,${v.base64}`),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, entry.path, picture]);
  if (entry.kind === 'folder')
    return (
      <span className={p('di-app di-dir')}>
        <FolderIcon size={48} />
      </span>
    );
  if (src)
    return (
      <span className={p('di-th')}>
        <img src={src} alt="" draggable={false} onError={() => setSrc(null)} />
      </span>
    );
  return (
    <span className={p('di-doc')}>
      <i>{shortcutOf(entry.name) ? <G i="apps" s={20} /> : (/\.([a-z0-9]{1,4})$/i.exec(entry.name)?.[1] ?? 'file').toUpperCase()}</i>
    </span>
  );
}

export const FolderIcon = ({ size }: { size: number }): JSX.Element => (
  <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
    <path d="M5 12.5A3.5 3.5 0 0 1 8.5 9h9.6c1 0 1.9.4 2.5 1.1l2.6 2.9h16.3a3.5 3.5 0 0 1 3.5 3.5V20H5z" fill="#6F86D8" />
    <path d="M4.4 20.6A3 3 0 0 1 7.4 17h33.2a3 3 0 0 1 3 3.6l-2.6 15a4 4 0 0 1-4 3.4H11a4 4 0 0 1-4-3.4z" fill="#A9BAF7" />
  </svg>
);
