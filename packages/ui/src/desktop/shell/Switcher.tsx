import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { deskApp } from '../apps.js';
import { AppIcon, p } from '../p.js';
import { stage } from '../parts.js';
import { tell } from '../tell.js';
import { WIN_ID } from '../apps.js';
import type { AppId, Desk, Win } from '../windows.js';

/** A calm stand-in for a window: its app, what it shows, and its shape. */
export function MiniWindow({ win, w, h }: { win: Win; w: number; h: number }): JSX.Element {
  const el = document.getElementById(WIN_ID[win.app]);
  const [ww, hh] = [el?.offsetWidth || win.rect.w, el?.offsetHeight || win.rect.h];
  const k = Math.min(w / ww, h / hh);
  const shows = el?.querySelector('.p-mh b, .p-ttab.p-on, .p-btab.p-on .p-clip, .p-h2')?.textContent?.trim();
  return (
    <span className={p('mini-box mini-card')} style={{ width: Math.round(ww * k), height: Math.round(hh * k) }}>
      <span className={p('mc-bar')}>
        <i />
        <i />
        <i />
      </span>
      <span className={p('mc-ic')}>
        <AppIcon src={deskApp(win.app).icon} size={28} />
      </span>
      <span className={p('mc-t clip')}>{shows || deskApp(win.app).name}</span>
    </span>
  );
}

let step: ((by: 1 | -1) => void) | null = null;
/** Show it, or go to the next one. */
export const switchWindows = (by: 1 | -1 = 1): void => step?.(by);

/** Alt and the key above Tab: every open window, front first. Let Alt go, or press Enter, to go there. */
export function Switcher({ desk, onPick }: { desk: Desk; onPick: (app: AppId) => void }): JSX.Element | null {
  const [at, setAt] = useState<{ list: Win[]; i: number } | null>(null);
  const now = useRef({ at, desk, onPick });
  now.current = { at, desk, onPick };
  const pick = (i?: number): void => {
    const s = now.current.at;
    setAt(null);
    const win = s?.list[i ?? s.i];
    if (win) now.current.onPick(win.app);
  };
  useEffect(() => {
    const go = (by: 1 | -1): void => {
      const { at: s, desk: d } = now.current;
      if (s) return setAt({ ...s, i: (s.i + by + s.list.length) % s.list.length });
      /* One just minimized is still the newest, but you are not in it. */
      const list = d.wins.filter((w) => w.space === d.active).sort((a, b) => Number(a.min) - Number(b.min) || b.z - a.z);
      if (list.length === 0) return tell('No windows open');
      setAt({ list, i: list.length > 1 ? 1 : 0 });
    };
    step = go;
    const key = (e: KeyboardEvent): void => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return go(e.shiftKey ? -1 : 1);
      }
      if (!now.current.at) return;
      const does: Record<string, () => void> = { Escape: () => setAt(null), ArrowRight: () => go(1), ArrowLeft: () => go(-1), Tab: () => go(e.shiftKey ? -1 : 1), Enter: () => pick() };
      if (!does[e.key]) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      does[e.key]!();
    };
    const up = (e: KeyboardEvent): void => {
      if (e.key === 'Alt' && now.current.at) pick();
    };
    globalThis.addEventListener('keydown', key, true);
    globalThis.addEventListener('keyup', up, true);
    return () => {
      step = null;
      globalThis.removeEventListener('keydown', key, true);
      globalThis.removeEventListener('keyup', up, true);
    };
  }, []);
  if (!at) return null;
  return createPortal(
    <div id="switcher" role="listbox" aria-label="Open windows" onPointerDown={(e) => e.target === e.currentTarget && setAt(null)}>
      <div className={p('sw-row')}>
        {at.list.map((w, i) => (
          <button key={w.app} type="button" className={p('sw-it', i === at.i && 'on')} role="option" aria-selected={i === at.i} tabIndex={-1} onClick={() => pick(i)}>
            <MiniWindow win={w} w={208} h={132} />
            <span className={p('sw-l')}>
              <AppIcon src={deskApp(w.app).icon} size={18} radius={5} />
              <span className={p('clip')}>{deskApp(w.app).name}</span>
            </span>
          </button>
        ))}
      </div>
    </div>,
    stage(),
  );
}
