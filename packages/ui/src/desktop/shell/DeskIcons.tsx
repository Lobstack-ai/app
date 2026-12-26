import { useEffect, useRef, useState } from 'react';
import type { FileEntry } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { deskApp } from '../apps.js';
import { filesAt, useFilesChanged } from '../filesAt.js';
import { useHere } from '../spaces.js';
import { putInTrash, useTrash } from '../trash.js';
import { AppIcon, p } from '../p.js';
import { deskCells, deskPrefs } from '../prefs.js';
import type { AppId } from '../windows.js';

/**
 * On the wallpaper: this computer, Home, two apps, then what is in the
 * person's own Desktop folder, down each column from the left. Press and drag
 * on the wallpaper to pick several.
 */

const SIZES = { s: [76, 84], m: [92, 100], l: [112, 124] } as const;
const LEFT = 12;
const TOP = 40;

interface Icon {
  id: string;
  name: string;
  look: JSX.Element;
  open: () => void;
}

export function DeskIcons({ height, onApp, onFolder }: { /** The screen's own height. */ height: number; onApp: (app: AppId) => void; onFolder: (path: string) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [home, setHome] = useState<string | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  const [desktop, setDesktop] = useState<{ path: string; entries: FileEntry[] } | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const changed = useFilesChanged();
  const trash = useTrash();
  /* A workspace with a folder has that on its desktop. */
  const { folder: own } = useHere();
  const look = deskPrefs.use();
  const { cells } = deskCells.use();
  const [COL, ROW] = SIZES[look.size];
  const [held, setHeld] = useState<{ id: string; dx: number; dy: number } | null>(null);

  useEffect(() => {
    let live = true;
    const load = async (): Promise<void> => {
      try {
        const { places } = await actions.transport.request('files.places', {});
        if (!live) return;
        setHome(places.find((x) => x.id === 'home')?.path ?? null);
        setRoot(places.find((x) => x.id === 'computer')?.path ?? null);
        const path = own ?? places.find((x) => x.id === 'desktop')?.path;
        if (!path) return;
        const got = await actions.transport.request('files.list', { path });
        if (live) setDesktop({ path, entries: got.entries.filter((e) => !e.hidden).slice(0, 60) });
      } catch {
        // A shared computer's files aren't ours to show; the apps are enough.
      }
    };
    void load();
    // A file saved to the Desktop shows when the person comes back to look.
    const again = (): void => void load();
    globalThis.addEventListener('focus', again);
    return () => {
      live = false;
      globalThis.removeEventListener('focus', again);
    };
  }, [actions, changed, own]);

  const app = (id: string, name: string, picture: string, open: () => void): Icon => ({
    id,
    name,
    open,
    look: (
      <span className={p('di-app')}>
        <AppIcon src={picture} size={48} />
      </span>
    ),
  });
  const icons: Icon[] = [
    ...(look.computer ? [app('computer', state.workspace?.name?.trim() || 'This Computer', '/desktop/computer.webp', () => (root ? onFolder(root) : onApp('files')))] : []),
    ...(home && look.home ? [app('home', 'Home', '/desktop/home.webp', () => onFolder(home))] : []),
    ...(trash && look.trash ? [app('trash', 'Trash', '/desktop/trash.webp', () => {
      filesAt.trash();
      onApp('files');
    })] : []),
    ...(['code', 'store'] as const).map((id) => app(id, deskApp(id).name, deskApp(id).icon, () => onApp(id))),
    ...(desktop?.entries ?? []).map((e) => ({
      id: e.path,
      name: e.name,
      look: <FileLook entry={e} />,
      // A folder opens in Files; a file shows there, beside its neighbours.
      open: () => onFolder(e.kind === 'folder' ? e.path : desktop!.path),
    })),
  ];
  const perCol = Math.max(1, Math.floor((height - TOP - 100) / ROW));
  /* Each icon keeps the place it was dragged to. The rest take the free ones, down each column. */
  const spots = placesFor(icons.map((x) => x.id), look.inOrder ? {} : cells, perCol);
  const at = (i: number): { left: number; top: number } => ({ left: LEFT + spots[i]![0] * COL, top: TOP + spots[i]![1] * ROW });

  /** Drag an icon to another place on the desktop. */
  const onHold = (id: string, i: number) => (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    const from = { x: e.clientX, y: e.clientY };
    let to: { dx: number; dy: number } | null = null;
    const move = (ev: PointerEvent): void => {
      const [dx, dy] = [ev.clientX - from.x, ev.clientY - from.y];
      if (!to && Math.abs(dx) + Math.abs(dy) < 7) return;
      to = { dx, dy };
      setHeld({ id, dx, dy });
    };
    const stop = (): void => {
      globalThis.removeEventListener('pointermove', move);
      globalThis.removeEventListener('pointerup', up);
      globalThis.removeEventListener('pointercancel', stop);
      setHeld(null);
    };
    const up = (): void => {
      stop();
      if (!to) return;
      const cell: Cell = [Math.max(0, Math.min(Math.floor((box.current!.clientWidth - LEFT) / COL) - 1, Math.round((at(i).left + to.dx - LEFT) / COL))), Math.max(0, Math.min(perCol - 1, Math.round((at(i).top + to.dy - TOP) / ROW)))];
      const now = Object.fromEntries(icons.map((x, k) => [x.id, spots[k]!]));
      const there = icons.find((_, k) => spots[k]![0] === cell[0] && spots[k]![1] === cell[1]);
      if (there && there.id !== id) return;
      deskPrefs.set({ inOrder: false });
      deskCells.set({ cells: { ...now, [id]: cell } });
    };
    globalThis.addEventListener('pointermove', move);
    globalThis.addEventListener('pointerup', up);
    globalThis.addEventListener('pointercancel', stop);
  };

  /** Press on the wallpaper and drag: every icon the band touches is picked. */
  const onBand = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget || e.button !== 0) return;
    setPicked(new Set());
    const el = e.currentTarget;
    const from = { x: e.clientX, y: e.clientY };
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent): void => {
      const r = { x: Math.min(from.x, ev.clientX), y: Math.min(from.y, ev.clientY), w: Math.abs(ev.clientX - from.x), h: Math.abs(ev.clientY - from.y) };
      if (r.w + r.h < 6) return;
      setBand(r);
      setPicked(new Set(icons.filter((_, i) => at(i).left < r.x + r.w && at(i).left + COL - 8 > r.x && at(i).top < r.y + r.h && at(i).top + ROW - 8 > r.y).map((x) => x.id)));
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

  const onKeys = (e: React.KeyboardEvent): void => {
    const i = icons.findIndex((x) => picked.has(x.id));
    const step = ({ ArrowDown: 1, ArrowUp: -1, ArrowRight: perCol, ArrowLeft: -perCol } as Record<string, number>)[e.key];
    if (step !== undefined) {
      e.preventDefault();
      const to = icons[Math.max(0, Math.min(icons.length - 1, i + step))];
      if (to) {
        setPicked(new Set([to.id]));
        box.current?.querySelectorAll<HTMLButtonElement>('button')[icons.indexOf(to)]?.focus();
      }
    } else if (e.key === 'Delete') {
      /* Only files. This computer, Home, Trash and the apps stay. */
      const files = (desktop?.entries ?? []).filter((x) => picked.has(x.path));
      if (files.length > 0) void putInTrash(actions, files);
    } else if (e.key === 'Escape') setPicked(new Set());
  };

  if (!look.icons) return <div id="dicons" className="os-dicons" />;
  return (
    <div id="dicons" className={`os-dicons ${p(look.size === 's' && 'di-s', look.size === 'l' && 'di-l', !look.names && 'nonames')}`} ref={box} role="group" aria-label="On the desktop" onPointerDown={onBand} onKeyDown={onKeys}>
      {icons.map((x, i) => (
        <button
          key={x.id}
          type="button"
          className={p('di', picked.has(x.id) && 'on', held?.id === x.id && 'drag')}
          style={{ ...at(i), width: COL - 8, ...(held?.id === x.id ? { transform: `translate(${held.dx}px, ${held.dy}px)` } : {}) }}
          onPointerDown={onHold(x.id, i)}
          onDragStart={(e) => e.preventDefault()}
          title={x.name}
          onClick={(e) => setPicked((now) => (e.ctrlKey || e.metaKey ? new Set([...now, x.id]) : new Set([x.id])))}
          onDoubleClick={x.open}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            x.open();
          }}
        >
          {x.look}
          <span className={p('di-n')}>{x.name}</span>
        </button>
      ))}
      {band ? <div className={p('di-band')} style={{ left: band.x, top: band.y, width: band.w, height: band.h }} /> : null}
    </div>
  );
}

type Cell = readonly [col: number, row: number];
export function placesFor(ids: readonly string[], cells: Readonly<Record<string, Cell>>, perCol: number): Cell[] {
  const taken = new Set<string>();
  const mine = ids.map((id) => {
    const c = cells[id];
    if (!c || c[1] >= perCol || taken.has(String(c))) return null;
    taken.add(String(c));
    return c;
  });
  let next = 0;
  return mine.map((c) => {
    if (c) return c;
    for (;;) {
      const free: Cell = [Math.floor(next / perCol), next % perCol];
      next += 1;
      if (!taken.has(String(free))) return free;
    }
  });
}

const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

function FileLook({ entry }: { entry: FileEntry }): JSX.Element {
  const actions = useActions();
  const [src, setSrc] = useState<string | null>(null);
  const picture = entry.kind === 'file' && PICTURE.test(entry.name) && (entry.size ?? 0) < 3_000_000;
  useEffect(() => {
    if (!picture) return undefined;
    let live = true;
    actions.transport.request('files.preview', { path: entry.path }).then(
      (v) => live && v.kind === 'image' && setSrc(`data:${v.mime};base64,${v.base64}`),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, entry.path, picture]);
  if (entry.kind === 'folder')
    return (
      <span className={p('di-app')}>
        <AppIcon src="/desktop/files.webp" size={48} />
      </span>
    );
  if (src)
    return (
      <span className={p('di-th')}>
        <img src={src} alt="" draggable={false} />
      </span>
    );
  return (
    <span className={p('di-doc')}>
      <i>{(/\.([a-z0-9]{1,4})$/i.exec(entry.name)?.[1] ?? 'file').toUpperCase()}</i>
    </span>
  );
}
