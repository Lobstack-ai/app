import { useEffect, useRef, useState } from 'react';
import type { LedgerRun } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { DESK_APPS, deskApp, DOCK_APPS, PINNED } from '../apps.js';
import { doing } from '../agentsNow.js';
import { AppIcon, G, Mark, p } from '../p.js';
import { Btn, Link, Pop } from '../parts.js';
import { frontOf, winOf, type AppId, type Desk } from '../windows.js';
import { powerRows } from './Bar.js';

const DOCK_AGENTS = 5;

export function Dock({ desk, start, overview, onStart, onOverview, onApp, onAgent }: { desk: Desk; start: boolean; overview: boolean; onStart: () => void; onOverview: () => void; onApp: (app: AppId) => void; onAgent: (id: string) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const agents = state.bots.filter((b) => !b.archived).slice(0, DOCK_AGENTS);
  const front = frontOf(desk)?.app;
  /* An app that isn't kept in the dock shows there while it is open. */
  const shown = [...DOCK_APPS, ...DESK_APPS.map((a) => a.id).filter((id) => !DOCK_APPS.includes(id) && winOf(desk, id))];
  return (
    <nav className={p('dock')} aria-label="Dock">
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
          <button key={id} type="button" className={p('dockbtn')} title={app.name} aria-label={win ? `${app.name}, open` : app.name} aria-current={front === id ? 'true' : undefined} onClick={() => onApp(id)}>
            <AppIcon src={app.icon} size={44} radius={11} />
            <span className={p('run')} style={{ opacity: win ? 1 : 0 }} />
          </button>
        );
      })}
      {agents.length > 0 ? (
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
  const [power, setPower] = useState<{ x: number; y: number } | null>(null);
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
      if (!box.current?.contains(t) && !t.closest('[data-start], #start-mini, #tbmenu')) onClose();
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
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setPower({ x: r.right - 240, y: r.top - 8 });
            }}
          >
            <G i="power" s={18} />
          </Btn>
        </span>
      </div>
      {power ? <Pop at={power} rows={powerRows(actions)} onClose={() => setPower(null)} /> : null}
    </div>
  );
}
