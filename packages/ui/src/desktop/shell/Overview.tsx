import { MAX_SPACES, type Id } from '@harness/core';
import { deskApp } from '../apps.js';
import { AppIcon, G, p } from '../p.js';
import { useHere, useSpaces } from '../spaces.js';
import { frameOf, type AppId, type Area, type Desk, type Win } from '../windows.js';
import { Amber, Mini, useWaiting, windowsIn } from './Workspaces.js';

/** Every workspace on top, this one's windows below. Click a window to go to it, or drag it onto another workspace. */

export interface Tile {
  x: number;
  y: number;
  scale: number;
  left: number;
  top: number;
  width: number;
}

const cardWidth = (n: number, area: Area): number => Math.round(Math.max(96, Math.min(216, (area.w - 64 - (n + 1) * 16) / (n + 1))));

/** Where each window sits: the grid that shows them biggest, none bigger than life. */
export function tilesFor(wins: readonly Win[], area: Area, spaces: number): Map<AppId, Tile> {
  const out = new Map<AppId, Tile>();
  const n = wins.length;
  if (n === 0) return out;
  const H = area.h + 32;
  const card = Math.round((cardWidth(spaces, area) * H) / area.w);
  const top = 48 + 20 + card + 62;
  const high = H - top - 150;
  const wide = area.w - 96;
  const frames = wins.map((w) => frameOf(w, area));
  let best: { c: number; cw: number; ch: number; scales: number[]; sum: number } | null = null;
  for (let c = 1; c <= n; c += 1) {
    const cw = wide / c;
    const ch = high / Math.ceil(n / c);
    const scales = frames.map((f) => Math.max(0.05, Math.min((cw - 40) / f.w, (ch - 52) / f.h, 1)));
    const sum = scales.reduce((a, s, i) => a + s * s * frames[i]!.w * frames[i]!.h, 0);
    if (!best || sum > best.sum) best = { c, cw, ch, scales, sum };
  }
  const b = best!;
  wins.forEach((win, i) => {
    const f = frames[i]!;
    const r = Math.floor(i / b.c);
    const inRow = Math.min(b.c, n - r * b.c);
    const scale = b.scales[i]!;
    const width = f.w * scale;
    const height = f.h * scale;
    const left = 48 + ((b.c - inRow) * b.cw) / 2 + (i % b.c) * b.cw + (b.cw - width) / 2;
    const y = top + r * b.ch + (b.ch - 36 - height) / 2;
    out.set(win.app, { x: Math.round(left - f.x), y: Math.round(y - f.y - 32), scale, left: Math.round(left), top: Math.round(y + height + 8 - 32), width: Math.round(width) });
  });
  return out;
}

export function Overview({
  desk,
  area,
  tiles,
  lifted,
  over,
  onGo,
  onEdit,
  onNew,
  onDone,
}: {
  desk: Desk;
  area: Area;
  tiles: Map<AppId, Tile>;
  /** The window being dragged, and the workspace it is over. */
  lifted: AppId | null;
  over: Id | null;
  onGo: (id: Id) => void;
  onEdit: (id: Id) => void;
  onNew: () => void;
  onDone: () => void;
}): JSX.Element {
  const { spaces } = useSpaces();
  const here = useHere();
  const waits = useWaiting();
  const width = cardWidth(spaces.length, area);
  const height = Math.round((width * (area.h + 32)) / area.w);
  const top = 48 + 20 + height + 62;
  const high = area.h + 32 - top - 150;
  return (
    <div id="ov" onClick={(e) => !(e.target as Element).closest(`.${p('ws-row')}`) && onDone()}>
      <div className={p('ws-row')} role="group" aria-label="Workspaces">
        {spaces.map((s) => {
          const on = s.id === here.id;
          const n = waits(s);
          return (
            <div key={s.id} className={p('ws-c', on && 'on', over === s.id && 'drop')} data-ws={s.id} style={{ width }}>
              <button type="button" className={p('ws-g')} aria-label={`${s.name}, ${windowsIn(desk, s)}${n ? `, ${n} waiting` : ''}`} aria-current={on ? 'true' : undefined} onClick={() => (on ? onDone() : onGo(s.id))}>
                <Mini desk={desk} space={s} area={area} width={width} />
              </button>
              <button type="button" className={p('ws-e')} aria-label={`Edit ${s.name}`} onClick={() => onEdit(s.id)}>
                <G i="more" s={16} w={2.6} />
              </button>
              <div className={p('ws-t')}>
                <b className={p('clip')}>{s.name}</b>
                <Amber n={n} />
              </div>
              <small>{windowsIn(desk, s)}</small>
            </div>
          );
        })}
        {spaces.length < MAX_SPACES ? (
          <div className={p('ws-c ws-add')} style={{ width }}>
            <button type="button" className={p('ws-g')} style={{ height }} aria-label="New Workspace" onClick={onNew}>
              <G i="plus" s={22} />
            </button>
            <div className={p('ws-t')}>
              <b>New Workspace</b>
            </div>
          </div>
        ) : null}
      </div>
      {[...tiles].map(([app, t]) => (
        <div key={app} className={p('ov-l')} style={{ left: t.left, top: t.top, width: t.width, ...(lifted === app ? { visibility: 'hidden' } : {}) }}>
          <AppIcon src={deskApp(app).icon} size={18} />
          <span className={p('clip')}>{deskApp(app).name}</span>
        </div>
      ))}
      {tiles.size === 0 ? (
        <div className={p('ov-none')} style={{ top: top - 32 + high / 2 - 40 }}>
          <b>No windows open here</b>
          <small>Open an app from the dock. It stays in {here.name}</small>
        </div>
      ) : null}
    </div>
  );
}
