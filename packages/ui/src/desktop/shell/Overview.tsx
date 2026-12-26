import { useState } from 'react';
import { deskApp } from '../apps.js';
import { AppIcon, G, p } from '../p.js';
import { Btn, Pop } from '../parts.js';
import { addSpace, closeSpace, frameOf, goToSpace, MAX_SPACES, renameSpace, type AppId, type Area, type Desk, type Win } from '../windows.js';
import { Mini, windowsIn } from './Panels.js';

/** Every workspace on top, this one's windows below. */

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

export function Overview({ desk, area, tiles, setDesk, onDone }: { desk: Desk; area: Area; tiles: Map<AppId, Tile>; setDesk: (change: (d: Desk) => Desk) => void; onDone: () => void }): JSX.Element {
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const width = cardWidth(desk.spaces.length, area);
  const height = Math.round((width * (area.h + 32)) / area.w);
  const here = desk.spaces.find((s) => s.id === desk.active)!;
  const leaving = desk.spaces.find((s) => s.id === closing);
  return (
    <div id="ov" onPointerDown={(e) => e.target === e.currentTarget && onDone()}>
      <div className={p('ws-row')} role="group" aria-label="Workspaces">
        {desk.spaces.map((s) => {
          const on = s.id === desk.active;
          return (
            <div key={s.id} className={p('ws-c', on && 'on')} style={{ width }}>
              <button type="button" className={p('ws-g')} aria-label={`${s.name}, ${windowsIn(desk, s)}`} aria-current={on ? 'true' : undefined} onClick={() => (on ? onDone() : setDesk((d) => goToSpace(d, s.id)))}>
                <Mini desk={desk} space={s.id} area={area} width={width} height={height} />
              </button>
              <button
                type="button"
                className={p('ws-e')}
                aria-label={`Edit ${s.name}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({ id: s.id, x: r.left, y: r.bottom + 4 });
                }}
              >
                <G i="more" s={16} w={2.6} />
              </button>
              <div className={p('ws-t')}>
                {naming === s.id ? (
                  <input
                    autoFocus
                    className="os-rename"
                    defaultValue={s.name}
                    maxLength={40}
                    aria-label="Workspace name"
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => {
                      const name = e.target.value;
                      setDesk((d) => renameSpace(d, s.id, name));
                      setNaming(null);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Escape') e.currentTarget.value = s.name;
                      if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
                    }}
                  />
                ) : (
                  <b className={p('clip')}>{s.name}</b>
                )}
              </div>
              <small>{windowsIn(desk, s)}</small>
            </div>
          );
        })}
        {desk.spaces.length < MAX_SPACES ? (
          <div className={p('ws-c ws-add')} style={{ width }}>
            <button type="button" className={p('ws-g')} style={{ height }} aria-label="New Workspace" onClick={() => setDesk(addSpace)}>
              <G i="plus" s={22} />
            </button>
            <div className={p('ws-t')}>
              <b>New Workspace</b>
            </div>
          </div>
        ) : null}
      </div>
      {[...tiles].map(([app, t]) => (
        <div key={app} className={p('ov-l')} style={{ left: t.left, top: t.top, width: t.width }}>
          <AppIcon src={deskApp(app).icon} size={18} />
          <span className={p('clip')}>{deskApp(app).name}</span>
        </div>
      ))}
      {tiles.size === 0 ? (
        <div className={p('ov-none')} style={{ top: '52%' }}>
          <b>No windows open here</b>
          <small>Open an app from the dock. It stays in {here.name}</small>
        </div>
      ) : null}
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            { label: 'Rename', run: () => setNaming(menu.id) },
            {
              label: 'Close Workspace',
              disabled: desk.spaces.length < 2,
              run: () => (desk.wins.some((w) => w.space === menu.id) ? setClosing(menu.id) : setDesk((d) => closeSpace(d, menu.id))),
            },
          ]}
        />
      ) : null}
      {leaving ? (
        <div id="about" onPointerDown={(e) => e.target === e.currentTarget && setClosing(null)}>
          <div className={p('aboutbox')} role="alertdialog" aria-label={`Close ${leaving.name}`}>
            <b style={{ fontSize: 16 }}>Close {leaving.name}?</b>
            <span className={p('muted')} style={{ marginTop: 6, textAlign: 'center' }}>
              Its windows move to the workspace beside it. Nothing in them is lost
            </span>
            <div className={p('row g8')} style={{ marginTop: 16 }}>
              <Btn onClick={() => setClosing(null)}>Keep It</Btn>
              <Btn
                kind="white"
                autoFocus
                onClick={() => {
                  setDesk((d) => closeSpace(d, leaving.id));
                  setClosing(null);
                }}
              >
                Close Workspace
              </Btn>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
