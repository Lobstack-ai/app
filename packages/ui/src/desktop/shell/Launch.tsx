import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LedgerRun } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { DESK_APPS, deskApp, PINNED } from '../apps.js';
import { deskPrefs } from '../prefs.js';
import { useHere, worksHere } from '../spaces.js';
import { goSettings } from './goSettings.js';
import { doing } from '../agentsNow.js';
import { AppIcon, G, Mark, p } from '../p.js';
import { Btn, Link, Pop, stage } from '../parts.js';
import { frontOf, winOf, type AppId, type Desk } from '../windows.js';
import { PowerMenu } from './Power.js';

const DOCK_AGENTS = 5;

export function Dock({ desk, start, overview, onStart, onOverview, onApp, onAgent }: { desk: Desk; start: boolean; overview: boolean; onStart: () => void; onOverview: () => void; onApp: (app: AppId) => void; onAgent: (id: string) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = useHere();
  const agents = state.bots.filter((b) => !b.archived && worksHere(now, b.id)).slice(0, DOCK_AGENTS);
  const front = frontOf(desk)?.app;
  /* An app that isn't kept in the dock shows there while it is open. */
  const { dock, dockSize, dockHide, dockAgents } = deskPrefs.use();
  const shown = [...dock, ...DESK_APPS.map((a) => a.id).filter((id) => !dock.includes(id) && winOf(desk, id))];
  const [menu, setMenu] = useState<{ x: number; y: number; app: AppId | null } | null>(null);
  const [drag, setDrag] = useState<{ id: AppId; x: number; y: number; at: number | null } | null>(null);
  const bar = useRef<HTMLElement>(null);
  const moved = useRef(false);
  const keep = (next: AppId[], id: AppId, on: boolean): void => {
    const was = deskPrefs.get().dock;
    deskPrefs.set({ dock: next });
    if (was.includes(id) !== on) actions.store.toast('info', on ? `${deskApp(id).name} stays in the dock` : `${deskApp(id).name} is out of the dock`, { label: 'Undo', run: () => deskPrefs.set({ dock: was }) });
  };
  /* Drag an app along the dock to move it, or out of it to take it off. */
  const onDrag = (id: AppId) => (e: React.PointerEvent): void => {
    moved.current = false;
    if (e.button !== 0) return;
    const from = { x: e.clientX, y: e.clientY };
    let to: { at: number | null } | null = null;
    const move = (ev: PointerEvent): void => {
      if (!to && Math.abs(ev.clientX - from.x) + Math.abs(ev.clientY - from.y) < 7) return;
      moved.current = true;
      const r = bar.current!.getBoundingClientRect();
      const over = ev.clientX > r.left && ev.clientX < r.right && ev.clientY > r.top - 12;
      const others = [...bar.current!.querySelectorAll<HTMLElement>('[data-app]')].filter((b) => b.dataset['app'] !== id && deskPrefs.get().dock.includes(b.dataset['app'] as AppId));
      const i = others.findIndex((b) => ev.clientX < b.getBoundingClientRect().left + b.offsetWidth / 2);
      to = { at: over ? (i < 0 ? others.length : i) : null };
      setDrag({ id, x: ev.clientX, y: ev.clientY, at: to.at });
    };
    const stop = (done: boolean) => (): void => {
      globalThis.removeEventListener('pointermove', move);
      globalThis.removeEventListener('pointerup', up);
      globalThis.removeEventListener('pointercancel', lost);
      globalThis.removeEventListener('keydown', key, true);
      setDrag(null);
      if (!done || !to) return;
      const rest = deskPrefs.get().dock.filter((x) => x !== id);
      if (to.at === null) keep(rest, id, false);
      else keep([...rest.slice(0, to.at), id, ...rest.slice(to.at)], id, true);
    };
    const up = stop(true);
    const lost = stop(false);
    const key = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return;
      ev.stopImmediatePropagation();
      lost();
    };
    globalThis.addEventListener('pointermove', move);
    globalThis.addEventListener('pointerup', up);
    globalThis.addEventListener('pointercancel', lost);
    globalThis.addEventListener('keydown', key, true);
  };
  return (
    <nav
      className={p('dock', dockSize === 's' && 'dk-s', dockSize === 'l' && 'dk-l')}
      aria-label="Dock"
      ref={bar}
      onContextMenu={(e) => {
        e.preventDefault();
        const app = (e.target as Element).closest<HTMLElement>('[data-app]')?.dataset['app'] as AppId | undefined;
        setMenu({ x: e.clientX, y: e.clientY, app: app ?? null });
      }}
    >
      <button type="button" id="start-btn" className={p('dockbtn startb', start && 'on')} title="Start" aria-label="Start" aria-expanded={start} data-start onClick={onStart}>
        <Mark size={21} />
      </button>
      <button type="button" id="ov-btn" className={p('dockbtn ovb', overview && 'on')} title="Overview" aria-label="Overview" aria-expanded={overview} onClick={onOverview}>
        <G i="apps" s={20} />
      </button>
      <button type="button" id="tb-search" className={p('dsearch')} onClick={() => actions.store.setPalette(true)}>
        <G i="search" s={16} />
        <span>Ask or Search</span>
        <kbd className={p('key')}>Ctrl Space</kbd>
      </button>
      <span className={p('dsep')} />
      {shown.map((id) => {
        const app = deskApp(id);
        const win = winOf(desk, id);
        return (
          <button key={id} type="button" data-app={id} className={p('dockbtn', drag?.id === id && 'lifted')} title={app.name} aria-label={win ? `${app.name}, open` : app.name} aria-current={front === id ? 'true' : undefined} onPointerDown={onDrag(id)} onDragStart={(e) => e.preventDefault()} onClick={() => !moved.current && onApp(id)}>
            <AppIcon src={app.icon} size={44} radius={11} />
            <span className={p('run')} style={{ opacity: win ? 1 : 0 }} />
          </button>
        );
      })}
      {dockAgents && agents.length > 0 ? (
        <>
          <span className={p('dsep')} />
          <span id="dock-agents" className={p('row g12')}>
            {agents.map((b) => {
              const now = doing(state, b);
              return (
                <button key={b.id} type="button" className={p('dockbtn')} title={`${b.name}: ${now.words}`} aria-label={`${b.name}: ${now.words}`} onClick={() => onAgent(b.id)}>
                  <BotSigil id={b.id} name={b.name} size={40} state={now.dot} />
                </button>
              );
            })}
          </span>
        </>
      ) : null}
      {drag
        ? createPortal(
            <div id="sd-ghost" aria-hidden="true" style={{ left: drag.x - 26, top: drag.y - 26 }}>
              <AppIcon src={deskApp(drag.id).icon} size={52} />
            </div>,
            stage(),
          )
        : null}
      {menu ? (
        <Pop
          at={{ x: menu.x, y: menu.y - 120 }}
          onClose={() => setMenu(null)}
          rows={
            menu.app
              ? [
                  { label: winOf(desk, menu.app) ? 'Show' : 'Open', note: 'Enter', run: () => onApp(menu.app!) },
                  null,
                  dock.includes(menu.app) ? { label: 'Remove from Dock', run: () => keep(dock.filter((x) => x !== menu.app), menu.app!, false) } : { label: 'Keep in Dock', run: () => keep([...dock, menu.app!], menu.app!, true) },
                ]
              : [
                  { label: 'Desktop and Dock Settings', run: () => goSettings(actions, 'desktop') },
                  { label: dockHide ? 'Always Show the Dock' : 'Hide the Dock Until I Need It', run: () => deskPrefs.set({ dockHide: !dockHide }) },
                  { label: dockAgents ? 'Hide Agents Here' : 'Show Agents Here', run: () => deskPrefs.set({ dockAgents: !dockAgents }) },
                ]
          }
        />
      ) : null}
    </nav>
  );
}

export const lettersOf = (name: string): string =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || 'You'.slice(0, 1);

export function Start({ onApp, onClose }: { onApp: (app: AppId) => void; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [all, setAll] = useState(false);
  const [recent, setRecent] = useState<LedgerRun[]>([]);
  const [power, setPower] = useState<DOMRect | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const agents = state.bots.filter((b) => !b.archived);
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const me = account?.name || account?.email || state.workspace?.name || 'You';

  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { status: 'done', limit: 4 }).then((l) => live && l && setRecent(l.runs));
    box.current?.focus();
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest('[data-start], #start-mini, #tbmenu, #pw-menu')) onClose();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => {
      live = false;
      globalThis.removeEventListener('pointerdown', away, true);
    };
  }, [actions, onClose]);

  const then = (run: () => void) => (): void => {
    onClose();
    run();
  };
  const apps = all ? [...DESK_APPS].sort((a, b) => a.name.localeCompare(b.name)) : PINNED.map(deskApp);
  return (
    <div id="start" ref={box} role="dialog" aria-label="Start" tabIndex={-1}>
      <div className={p('ssh')}>
        <b>{all ? 'All Apps' : 'Pinned'}</b>
        <Link onClick={() => setAll(!all)}>{all ? 'Back' : 'All Apps'}</Link>
      </div>
      <div className={p('sgrid g5c')} id="start-pins">
        {apps.map((a) => (
          <button key={a.id} type="button" className={p('sapp')} title={a.note} onClick={() => onApp(a.id)}>
            <AppIcon src={a.icon} size={52} radius={14} />
            <span>{a.name}</span>
          </button>
        ))}
      </div>
      <div className={p('ssh')}>
        <b>Agents</b>
        <Link onClick={then(() => actions.setView({ kind: 'agents' }))}>Manage</Link>
      </div>
      <div className={p('sgrid g5c')}>
        {agents.slice(0, 5).map((b) => (
          <button key={b.id} type="button" className={p('sapp')} onClick={then(() => void actions.openBot(b.id))}>
            <BotSigil id={b.id} name={b.name} size={52} />
            <span className={p('clip')}>{b.name}</span>
          </button>
        ))}
        <button type="button" className={p('sapp')} onClick={then(() => actions.setView({ kind: 'first_bot' }))}>
          <span className={p('newav')}>
            <G i="plus" s={22} />
          </span>
          <span>New Agent</span>
        </button>
      </div>
      <div className={p('ssh')}>
        <b>Recent</b>
        <Link onClick={then(() => actions.setView({ kind: 'receipts' }))}>All Receipts</Link>
      </div>
      <div className={p('srecent')}>
        {recent.length === 0 ? <span className={p('muted sm')}>What your agents finish shows here</span> : null}
        {recent.map((r) => (
          <button key={r.runId} type="button" className={p('srec')} onClick={then(() => actions.setView({ kind: 'run', runId: r.runId }))}>
            <span className={p('sico')}>
              <G i="receipt" s={18} />
            </span>
            <span className={p('two')}>
              <span className={p('clip')}>{r.threadTitle?.trim() || r.prompt || 'A job'}</span>
              <small style={{ color: 'var(--t3)' }}>
                {r.botName} · {new Date(r.endedAt ?? r.startedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
              </small>
            </span>
          </button>
        ))}
      </div>
      <div className={p('sfoot')}>
        <span className={p('me-av')} aria-hidden="true">
          {lettersOf(me)}
        </span>
        <span className={p('clip')}>{me}</span>
        <span style={{ marginLeft: 'auto' }} className={p('row g4')}>
          <Btn kind="ghost" onClick={then(() => actions.setView({ kind: 'work' }))}>
            See What Is Running
          </Btn>
          <Btn
            kind="ghost icon"
            aria-label="Power"
            aria-haspopup="menu"
            onClick={(e) => setPower(power ? null : e.currentTarget.getBoundingClientRect())}
          >
            <G i="power" s={18} />
          </Btn>
        </span>
      </div>
      {power ? <PowerMenu at={power} onClose={() => setPower(null)} /> : null}
    </div>
  );
}
