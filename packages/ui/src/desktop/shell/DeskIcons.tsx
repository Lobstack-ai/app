import { useEffect, useRef, useState } from 'react';
import type { FileEntry } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { deskApp } from '../apps.js';
import { filesAt, useFilesChanged } from '../filesAt.js';
import { putInTrash, useTrash } from '../trash.js';
import { AppIcon, p } from '../p.js';
import type { AppId } from '../windows.js';

/**
 * On the wallpaper: this computer, Home, two apps, then what is in the
 * person's own Desktop folder, down each column from the left. Press and drag
 * on the wallpaper to pick several.
 */

const COL = 92;
const ROW = 100;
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

  useEffect(() => {
    let live = true;
    const load = async (): Promise<void> => {
      try {
        const { places } = await actions.transport.request('files.places', {});
        if (!live) return;
        setHome(places.find((x) => x.id === 'home')?.path ?? null);
        setRoot(places.find((x) => x.id === 'computer')?.path ?? null);
        const path = places.find((x) => x.id === 'desktop')?.path;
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
  }, [actions, changed]);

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
    app('computer', state.workspace?.name?.trim() || 'This Computer', '/desktop/computer.webp', () => (root ? onFolder(root) : onApp('files'))),
    ...(home ? [app('home', 'Home', '/desktop/home.webp', () => onFolder(home))] : []),
    ...(trash ? [app('trash', 'Trash', '/desktop/trash.webp', () => {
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
  const at = (i: number): { left: number; top: number } => ({ left: LEFT + Math.floor(i / perCol) * COL, top: TOP + (i % perCol) * ROW });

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
      setPicked(new Set(icons.filter((_, i) => at(i).left < r.x + r.w && at(i).left + 84 > r.x && at(i).top < r.y + r.h && at(i).top + 92 > r.y).map((x) => x.id)));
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

  return (
    <div id="dicons" className="os-dicons" ref={box} role="group" aria-label="On the desktop" onPointerDown={onBand} onKeyDown={onKeys}>
      {icons.map((x, i) => (
        <button
          key={x.id}
          type="button"
          className={p('di', picked.has(x.id) && 'on')}
          style={{ ...at(i), width: 84 }}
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
