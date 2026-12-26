import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppState } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { useNext } from '../agenda.js';
import { deskApp } from '../apps.js';
import { p } from '../p.js';
import { Link, stage } from '../parts.js';
import { winOf, type AppId, type Desk } from '../windows.js';
import { MiniWindow } from './Switcher.js';

/** Pointing at an app in the dock: its window, small, or what it is for when it is closed. */
export interface Look {
  at: { app: AppId; el: HTMLElement } | null;
  over: (app: AppId, el: HTMLElement) => void;
  out: () => void;
  off: () => void;
  stay: () => void;
}
export function useDockPreview(): Look {
  const [at, setAt] = useState<Look['at']>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  /* After a press the pointer has to leave the dock before one shows again. */
  const pressed = useRef(false);
  const off = useCallback((): void => {
    clearTimeout(timer.current);
    pressed.current = true;
    setAt(null);
  }, []);
  useEffect(() => {
    const key = (): void => {
      clearTimeout(timer.current);
      setAt(null);
    };
    const move = (e: PointerEvent): void => {
      if (pressed.current && !(e.target as Element).closest?.('.p-dock')) pressed.current = false;
    };
    globalThis.addEventListener('keydown', key, true);
    globalThis.addEventListener('pointermove', move);
    return () => {
      clearTimeout(timer.current);
      globalThis.removeEventListener('keydown', key, true);
      globalThis.removeEventListener('pointermove', move);
    };
  }, []);
  return useMemo(
    () => ({
      at,
      off,
      over: (app, el) => {
        if (pressed.current) return;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setAt({ app, el }), 280);
      },
      out: () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setAt(null), 120);
      },
      stay: () => clearTimeout(timer.current),
    }),
    [at, off],
  );
}

const FOR: Partial<Record<AppId, string>> = {
  lobstack: 'Ask, approve and see receipts',
  agents: 'Find, add and manage agents',
  files: 'Everything on this computer',
  browser: 'Browse, or watch an agent browse',
  terminal: 'Lobstack Shell',
  settings: 'Wi-Fi, Bluetooth, display and more',
  work: 'What agents and apps are using',
  code: 'Write agents in Astac',
  store: 'Agents, apps, models and more',
};

export function DockPreview({ desk, look, onApp }: { desk: Desk; look: Look; onApp: (app: AppId) => void }): JSX.Element | null {
  const state = useAppState();
  const next = useNext(1)[0];
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const { at } = look;
  useLayoutEffect(() => {
    if (!at || !box.current) return;
    const s = stage().getBoundingClientRect();
    const r = at.el.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = box.current;
    setPlace({ left: Math.max(8, Math.min(s.width - w - 8, (r.left + r.right) / 2 - s.left - w / 2)), top: r.top - s.top - h - 12 });
  }, [at]);
  if (!at) return null;
  const { app } = at;
  const win = winOf(desk, app);
  const waiting = totalPending(state);
  const line = app === 'lobstack' && waiting > 0 ? (waiting === 1 ? '1 approval waiting for your yes' : `${waiting} approvals waiting for your yes`) : app === 'calendar' && next ? `Next: ${next.event.title || 'No title'}, ${next.words}` : (FOR[app] ?? deskApp(app).note);
  const also = desk.spaces.filter((s) => s.id !== desk.active && desk.wins.some((w) => w.app === app && w.space === s.id));
  const press = (): void => {
    look.off();
    onApp(app);
  };
  return createPortal(
    <div id="dockprev" ref={box} style={place} onPointerEnter={look.stay} onPointerLeave={look.out}>
      {win ? (
        <button type="button" className={p('dp-it')} tabIndex={-1} onClick={press}>
          <MiniWindow win={win} w={200} h={128} />
          <span className={p('sw-l')}>
            <span className={p('clip dp-name')}>{deskApp(app).name}</span>
            <small className={p('muted')}>{win.min ? 'Minimized · click to show' : 'Open · click to switch'}</small>
          </span>
        </button>
      ) : (
        <button type="button" className={p('dp-it dp-closed')} tabIndex={-1} onClick={press}>
          <span className={p('dp-name')}>{deskApp(app).name}</span>
          <small className={p('muted')}>{line}</small>
        </button>
      )}
      {also.length > 0 ? (
        <div className={p('ws-also')}>
          <small className={p('muted')}>Also open in</small>
          {also.slice(0, 3).map((s) => (
            <Link
              key={s.id}
              onClick={() => {
                look.off();
                globalThis.dispatchEvent(new CustomEvent('lobstack:space', { detail: { go: s.id } }));
              }}
            >
              {s.name}
            </Link>
          ))}
        </div>
      ) : null}
    </div>,
    stage(),
  );
}
