import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FileEntry, LedgerRun } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { DESK_APPS } from '../apps.js';
import { agentKey, useItems, usePlacing, type Item } from '../items.js';
import { dockMenu, rowsOf, startMenu } from '../menus.js';
import { mayKeep, placed, type ItemKey } from '../placed.js';
import { deskPrefs } from '../prefs.js';
import { agentFor } from '../ask.js';
import { filesAt } from '../filesAt.js';
import { openFile } from '../openFile.js';
import { useHere, worksHere } from '../spaces.js';
import { doing } from '../agentsNow.js';
import { AppIcon, G, Mark, p } from '../p.js';
import { Btn, Link, stage } from '../parts.js';
import { openSearch } from '../search/searchAt.js';
import { frontOf, winOf, type AppId, type Desk } from '../windows.js';
import { carry, justCarried, useCarry, type Where } from './carry.js';
import { command } from './command.js';
import { VIEWERS } from '../openFile.js';
import { DockPreview, useDockPreview } from './DockPreview.js';
import { PowerMenu } from './Power.js';
import { rightMenu, whereAsked } from './Right.js';
import { giveTo, useItemMenu } from './useItemMenu.js';

const DOCK_AGENTS = 5;

/** What letting go does, wherever it was picked up. */
function useDrop(shut: () => void): (key: ItemKey, from: 'dock' | 'start') => (to: Where) => void {
  const place = usePlacing();
  return (key, from) => (to) => {
    if (to.on === 'desk') {
      if (from === 'start') {
        shut();
        place.onDesk(key, to.cell);
      } else if (place.has('dock', key)) place.put('dock', key, false);
    } else if (to.on === 'dock') {
      if (from === 'start' && !place.has('dock', key)) shut();
      place.put('dock', key, true, to.at);
    } else if (to.at !== undefined) place.put('pins', key, true, to.at);
  };
}

export function Dock({ desk, start, overview, onStart, onOverview, onApp, onSpace, onAgent }: { onSpace: (id: string) => void; desk: Desk; start: boolean; overview: boolean; onStart: () => void; onOverview: () => void; onApp: (app: AppId) => void; onAgent: (id: string) => void }): JSX.Element {
  const state = useAppState();
  const here = useHere();
  const agents = state.bots.filter((b) => !b.archived && worksHere(here, b.id)).slice(0, DOCK_AGENTS);
  const front = frontOf(desk)?.app;
  const { dockSize, dockHide, dockAgents } = deskPrefs.use();
  const { item } = useItems();
  const { now } = usePlacing();
  const drop = useDrop(() => undefined);
  const menu = useItemMenu();
  const held = useCarry();
  const look = useDockPreview();
  const kept = now.dock.map(item).filter((x): x is Item => x !== null);
  /* An app that isn't kept in the dock shows there while it is open. */
  const guests = DESK_APPS.filter((a) => winOf(desk, a.id) && !now.dock.includes(a.id)).map((a) => item(a.id)!).concat(winOf(desk, 'ext') ? [item('ext')!] : [], VIEWERS.filter((v) => winOf(desk, v)?.min).map((v) => item(v)!));
  const beside = held?.to.on === 'dock' ? held.to : null;

  const button = (it: Item, keep: boolean): JSX.Element => {
    const win = it.kind === 'app' ? winOf(desk, it.key as AppId) : undefined;
    return (
      <button
        key={it.key}
        type="button"
        data-item={it.key}
        {...(keep ? { 'data-kept': '' } : {})}
        className={p('dockbtn', held?.key === it.key && 'lifted', beside?.beside === it.key && 'sd-at', beside?.beside === it.key && beside.end && 'end')}
        {...(it.kind === 'app' ? {} : { title: it.name })}
        aria-label={win ? `${it.name}, open` : it.name}
        aria-current={front === it.key ? 'true' : undefined}
        onPointerDown={(e) => mayKeep(it.key) && carry(e, it.key, 'dock', { drop: drop(it.key, 'dock') })}
        onPointerEnter={(e) => it.kind === 'app' && look.over(it.key as AppId, e.currentTarget)}
        onPointerLeave={look.out}
        onDragStart={(e) => e.preventDefault()}
        onClick={() => {
          if (justCarried()) return;
          if (it.kind === 'app') onApp(it.key as AppId);
          else it.open();
        }}
      >
        {it.icon(44, 11)}
        <span className={p('run')} style={{ opacity: win ? (win.min ? 0.45 : 1) : 0 }} />
      </button>
    );
  };
  return (
    <>
      <nav
        className={p('dock', dockSize === 's' && 'dk-s', dockSize === 'l' && 'dk-l')}
        aria-label="Dock"
        onPointerDownCapture={look.off}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          look.off();
          const key = (e.target as Element).closest<HTMLElement>('[data-item]')?.dataset['item'] as ItemKey | undefined;
          if (key) return menu.show(key, whereAsked(e), true);
          const at = whereAsked(e);
          rightMenu({ x: at.x, y: at.y - 120 }, rowsOf(dockMenu({ hides: dockHide, agents: dockAgents }), command));
        }}
      >
        <button type="button" id="start-btn" className={p('dockbtn startb', start && 'on')} title="Start" aria-label="Start" aria-expanded={start} data-start onClick={onStart}>
          <Mark size={21} />
        </button>
        <button type="button" id="ov-btn" className={p('dockbtn ovb', overview && 'on')} title="Overview" aria-label="Overview" aria-expanded={overview} onClick={onOverview}>
          <G i="apps" s={20} />
        </button>
        <button type="button" id="tb-search" className={p('dsearch')} onClick={() => command('search')}>
          <G i="search" s={16} />
          <span>Ask or Search</span>
          <kbd className={p('key')}>Ctrl Space</kbd>
        </button>
        <span className={p('dsep')} />
        {kept.map((it) => button(it, true))}
        {guests.map((it) => button(it, false))}
        {dockAgents && agents.length > 0 ? (
          <>
            <span className={p('dsep')} />
            <span id="dock-agents" className={p('row g12')}>
              {agents.map((b) => {
                const is = doing(state, b);
                return (
                  <button key={b.id} type="button" data-item={agentKey(b.id)} className={p('dockbtn')} title={`${b.name}: ${is.words}`} aria-label={`${b.name}: ${is.words}`} onClick={() => onAgent(b.id)}>
                    <BotSigil id={b.id} name={b.name} size={40} state={is.dot} />
                  </button>
                );
              })}
            </span>
          </>
        ) : null}
      </nav>
      <DockPreview onSpace={onSpace} desk={desk} look={look} onApp={onApp} />
      {menu.sheets}
      <Ghost />
    </>
  );
}

/** What is being carried, under the pointer. */
function Ghost(): JSX.Element | null {
  const held = useCarry();
  const { item } = useItems();
  const it = held ? item(held.key) : null;
  useEffect(() => {
    const s = stage();
    s.classList.toggle('p-sd-drag', held !== null);
    return () => s.classList.remove('p-sd-drag');
  }, [held !== null]);
  if (!held || !it) return null;
  return createPortal(
    <div id="sd-ghost" aria-hidden="true" style={{ left: held.x - 26, top: held.y - 26 }}>
      {it.icon(52)}
    </div>,
    stage(),
  );
}

const zip = <A, B>(a: readonly A[], b: readonly B[]): Array<A | B> => Array.from({ length: Math.max(a.length, b.length) }).flatMap((_, i) => [...(i < a.length ? [a[i]!] : []), ...(i < b.length ? [b[i]!] : [])]);
const folderOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, '') || path;
const since = (iso: string): string => {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export const lettersOf = (name: string): string =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || 'You'.slice(0, 1);

export function Start({ all, onAll, onApp, onClose }: { all: boolean; onAll: (all: boolean) => void; onApp: (app: AppId) => void; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [recent, setRecent] = useState<LedgerRun[]>([]);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [power, setPower] = useState<DOMRect | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const { item, all: every } = useItems();
  const { now } = usePlacing();
  const drop = useDrop(onClose);
  const menu = useItemMenu(onClose);
  const held = useCarry();
  const agents = state.bots.filter((b) => !b.archived);
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const me = account?.name || account?.email || state.workspace?.name || 'You';
  const company = state.activeWorkspaceId ?? '';

  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { status: 'done', limit: 40 }).then((l) => live && l && setRecent(l.runs));
    actions.transport.request('files.recent', {}).then((r) => live && setFiles(r.entries), () => undefined);
    box.current?.focus({ preventScroll: true });
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest('[data-start], #start-mini, #tbmenu, #ctxmenu, #pw-menu, #toast, .p-dock')) onClose();
    };
    /* Just type: what you type goes to the search box. */
    const type = (e: KeyboardEvent): void => {
      if (e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).closest?.('input, textarea, #ctxmenu, #pw-menu')) return;
      e.preventDefault();
      onClose();
      openSearch(actions, e.key);
    };
    globalThis.addEventListener('pointerdown', away, true);
    globalThis.addEventListener('keydown', type);
    return () => {
      live = false;
      globalThis.removeEventListener('pointerdown', away, true);
      globalThis.removeEventListener('keydown', type);
    };
  }, [actions, onClose]);

  const then = (run: () => void) => (): void => {
    onClose();
    run();
  };
  const press = (it: Item): (() => void) =>
    then(() => {
      if (it.kind === 'app') onApp(it.key as AppId);
      else it.open();
    });
  const holds = (key: ItemKey, mayOrder: boolean): Pick<React.HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onDragStart'> => ({
    onPointerDown: (e) => carry(e, key, 'start', { mayOrder, drop: drop(key, 'start') }),
    onDragStart: (e) => e.preventDefault(),
  });
  const leaving = held?.from === 'start' && held.to.on === 'desk';
  const over = held?.to.on === 'start' ? held.to.beside : undefined;
  const pins = now.pins.map(item).filter((x): x is Item => x !== null);
  /* Two jobs and two files, side by side as the design has them; more of one when there is none of the other. */
  /* One row for each conversation, its newest: four rows of the same one say nothing. */
  const jobs = recent.filter((r, i) => !now.hid.includes(r.runId) && (!r.threadId || recent.findIndex((x) => x.threadId === r.threadId) === i));
  const docs = files.filter((f) => !now.hid.includes(f.path));
  const nJobs = Math.min(jobs.length, Math.max(2, 4 - docs.length));
  const latest = zip(jobs.slice(0, nJobs), docs.slice(0, 4 - nJobs));
  const approved = new Set(state.recentDecisions.filter((a) => a.state === 'granted' && a.decidedBy === 'person').map((a) => a.runId));

  const onMenu = (e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    const at = whereAsked(e);
    const el = (e.target as Element).closest<HTMLElement>('[data-item], [data-recent]');
    const id = el?.dataset['recent'];
    const file = files.find((f) => f.path === id);
    if (id) {
      const bot = file ? agentFor(file.name, agents) : undefined;
      return rightMenu(at, [
        { label: 'Open', note: 'Enter', run: then(() => (file ? openFile(file) : actions.setView({ kind: 'run', runId: id }))) },
        ...(file ? [{ label: 'Show in Files', run: then(() => filesAt.folder(folderOf(file.path))) }] : []),
        ...(file && bot ? [{ label: 'Give to an Agent', run: then(() => (command('open:lobstack'), void giveTo(actions, bot.id, [file.path]))) }] : []),
        null,
        {
          label: 'Remove from Recent',
          run: () => {
            const was = placed.get(company).hid;
            placed.set(company, { hid: [...was, id].slice(-200) });
            actions.store.toast('info', 'Off your recent list', { label: 'Undo', run: () => placed.set(company, { hid: was }) });
          },
        },
      ]);
    }
    if (el?.dataset['item']) return menu.show(el.dataset['item'] as ItemKey, at);
    rightMenu(at, rowsOf(startMenu(all), (cmd) => (cmd === 'start:all' ? onAll(!all) : then(() => command(cmd))())));
  };

  return (
    <>
      <div id="start" ref={box} role="dialog" aria-label="Start" tabIndex={-1} className={p(all && 'allapps', leaving && 'away')} onContextMenu={onMenu} onClickCapture={(e) => justCarried() && (e.stopPropagation(), e.preventDefault())}>
        <div className={p('ssh')}>
          <b>{all ? 'All Apps' : 'Pinned'}</b>
          <Link
            onClick={() => {
              onAll(!all);
              box.current?.focus({ preventScroll: true });
            }}
          >
            {all ? 'Back to Pinned' : 'All Apps'}
          </Link>
        </div>
        <div className={p('sgrid g5c')} id="start-pins">
          {pins.map((it) => (
            <button key={it.key} type="button" data-item={it.key} className={p('sapp', held?.key === it.key && 'lifted', over === it.key && 'sd-at')} onClick={press(it)} {...holds(it.key, true)}>
              {it.icon(52, 14)}
              <span className={p('clip')}>{it.name}</span>
            </button>
          ))}
          {pins.length === 0 ? <p className={p('muted sd-none')}>Nothing pinned. Right-click any app to pin it</p> : null}
        </div>
        <div id="start-all">
          {all
            ? every.map((it) => (
                <button key={it.key} type="button" data-item={it.key} className={p('sd-row', held?.key === it.key && 'lifted')} onClick={press(it)} {...holds(it.key, false)}>
                  {it.icon(32)}
                  <span className={p('grow')}>{it.name}</span>
                  {now.pins.includes(it.key) ? <small className={p('muted')}>Pinned</small> : null}
                </button>
              ))
            : null}
        </div>
        <div className={p('ssh')}>
          <b>Agents</b>
          <Link onClick={then(() => command('agents'))}>Manage</Link>
        </div>
        <div className={p('sgrid g5c')}>
          {agents.slice(0, 5).map((b) => (
            <button key={b.id} type="button" data-item={agentKey(b.id)} className={p('sapp', held?.key === agentKey(b.id) && 'lifted')} onClick={then(() => void actions.openBot(b.id))} {...holds(agentKey(b.id), false)}>
              <BotSigil id={b.id} name={b.name} size={52} />
              <span className={p('clip')}>{b.name}</span>
            </button>
          ))}
          <button type="button" className={p('sapp')} onClick={then(() => command('newAgent'))}>
            <span className={p('newav')}>
              <G i="plus" s={22} />
            </span>
            <span>New Agent</span>
          </button>
        </div>
        <div className={p('ssh')}>
          <b>Recent</b>
          <Link onClick={then(() => command('receipts'))}>All Receipts</Link>
        </div>
        <div className={p('srecent')}>
          {latest.length === 0 ? <span className={p('muted sm')}>What your agents finish shows here</span> : null}
          {latest.map((r) => {
            const file = 'path' in r ? r : null;
            const run = 'runId' in r ? r : null;
            const by = file?.byBot ? state.bots.find((b) => b.id === file.byBot)?.name : undefined;
            const yes = run !== null && approved.has(run.runId);
            return (
              <button key={file?.path ?? run!.runId} type="button" data-recent={file?.path ?? run!.runId} className={p('srec')} onClick={then(() => (file ? openFile(file) : actions.setView({ kind: 'run', runId: run!.runId })))}>
                <span className={p('sico')}>
                  <G i={file ? 'doc' : 'receipt'} s={18} />
                </span>
                <span className={p('two')}>
                  <span className={p('clip')}>{file ? file.name : run!.threadTitle?.trim() || run!.prompt || 'A job'}</span>
                  <small style={{ color: yes ? 'var(--goldtext)' : 'var(--t3)' }}>{file ? `Changed${by ? ` by ${by}` : ''} · ${file.modifiedAt ? since(file.modifiedAt) : ''}` : `${yes ? 'You approved' : run!.botName} · ${since(run!.endedAt ?? run!.startedAt)}`}</small>
                </span>
              </button>
            );
          })}
        </div>
        <div className={p('sfoot')}>
          <span className={p('me-av')} aria-hidden="true">
            {lettersOf(me)}
          </span>
          <span className={p('clip')}>{me}</span>
          <span style={{ marginLeft: 'auto' }} className={p('row g4')}>
            <Btn kind="ghost" id="pause-all" onClick={() => command('pauseAll')}>
              {state.agentsPaused ? 'Resume Agents' : 'Pause All Agents'}
            </Btn>
            <Btn kind="ghost icon" aria-label="Power" aria-haspopup="menu" onClick={(e) => setPower(power ? null : e.currentTarget.getBoundingClientRect())}>
              <G i="power" s={18} />
            </Btn>
          </span>
        </div>
        {power ? <PowerMenu at={power} onClose={() => setPower(null)} /> : null}
      </div>
      {menu.sheets}
    </>
  );
}
