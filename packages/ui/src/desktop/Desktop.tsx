import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PlaceScope, useActions, useAppState, type Place } from '../state/app.js';
import { presenceFor, totalPending, waitingCount } from '../state/store.js';
import { useCanvas } from '../lib/canvasState.js';
import { CONTENT_ID } from '../lib/keyboardNav.js';
import { lobForPresence } from '../lib/liveRuns.js';
import { useRail } from '../lib/railState.js';
import { useDelegatedWaiting } from '../lib/delegatedWaiting.js';
import { CanvasHost } from '../components/Canvas.js';
import { ComputerBar } from '../components/ComputerBar.js';
import { ChevronDown, Cross, Pencil, Plus, Search } from '../components/Icon.js';
import { Kbd } from '../components/Kbd.js';
import { LobstackMark } from '../components/LobstackMark.js';
import { ContextMenu } from '../components/Menu.js';
import { NavPanel } from '../components/NavPanel.js';
import { SharedBanner } from '../components/SharedBanner.js';
import { BotSigil } from '../components/Sigil.js';
import { TerminalPanel } from '../components/TerminalPanel.js';
import { TitleBar } from '../components/TitleBar.js';
import { Tooltip } from '../components/Tooltip.js';
import { TopBar, TopBarProvider, TopBarSlot } from '../components/TopBar.js';
import { SettingsDialog } from '../views/settings/SettingsDialog.js';
import { SettingsSectionView } from '../views/Settings.js';
import { DESK_APPS, deskApp, FIRST_PLACES, movePlace, ownerOf, type Places } from './apps.js';
import {
  addSpace, closeApp, closeSpace, DOCK_ROOM, frameOf, frontOf, goToSpace, MAX_SPACES, minimizeApp, nudgeApp, openApp, placeApp, pressDock,
  readDesk, renameSpace, resizeRect, sendToSpace, snapApp, snapAt, stepSpace, toggleFill, winOf,
  type AppId, type Area, type Desk, type Edge, type Rect, type Side, type Snap, type Win,
} from './windows.js';
import './desktop.css';

/**
 * LobstackOS: the app, as a desktop.
 *
 * The app used to be one window with a rail of places. Each job now has a
 * window of its own (apps.ts), over a wallpaper, with a dock, Start and as
 * many desktops as you like. The pages inside are the app's own pages on the
 * app's own data.
 *
 * The store still has one `view`: where the window in front is. This keeps
 * every window's own place beside it (PlaceScope), so:
 *   - going somewhere, from anywhere, opens the window that owns that place;
 *   - bringing a window forward puts its place back in the store.
 */

const SAVED = 'harness.desk';

function savedDesk(): Desk {
  try {
    return readDesk(globalThis.localStorage?.getItem(SAVED) ?? null);
  } catch {
    return readDesk(null);
  }
}

export function Desktop({ page, children }: { page: ReactNode; /** What sits over every window: search, notices, dialogs. */ children: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const canvas = useCanvas();
  const [desk, setDesk] = useState<Desk>(savedDesk);
  const [places, setPlaces] = useState<Places>(FIRST_PLACES);
  const [area, setArea] = useState<Area | null>(null);
  const [start, setStart] = useState(false);
  const [overview, setOverview] = useState(false);
  const [ghost, setGhost] = useState<Snap | null>(null);
  const screen = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = screen.current!;
    const measure = (): void => setArea({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const open = useCallback((app: AppId): void => {
    if (area) setDesk((d) => openApp(d, app, area));
  }, [area]);

  /* Going somewhere opens the window that owns it. */
  const storeApps = state.view.kind === 'apps' ? state.apps : null;
  const ready = area !== null;
  useEffect(() => {
    if (!ready) return;
    const s = actions.store.getSnapshot();
    setPlaces((p) => movePlace(p, s));
    open(ownerOf(s.view));
    // `open` changes with the screen's size, which is not somewhere to go.
  }, [ready, state.view, storeApps]);

  /* The Store opened over a page is the Store's window here. */
  useEffect(() => {
    const { view, apps } = actions.store.getSnapshot();
    if (ready && apps && view.kind !== 'apps') actions.store.set({ view: { kind: 'apps' }, apps });
  }, [ready, state.apps]);

  /* Settings is asked for through `state.settings`. Take the request, and leave the store saying nothing is over the app. */
  useEffect(() => {
    const asked = state.settings;
    if (!ready || !asked) return;
    setPlaces((p) => ({ ...p, settings: { view: p.settings.view, settings: asked } }));
    open('settings');
    actions.store.closeSettings();
  }, [ready, state.settings]);

  /* The workbench lives beside the conversation, so something opened in it brings Lobstack forward. */
  const bench = canvas.hidden ? null : canvas.active;
  const lastBench = useRef(bench);
  useEffect(() => {
    if (bench && bench !== lastBench.current) open('lobstack');
    lastBench.current = bench;
  }, [bench, open]);

  /* Bringing a window forward puts its place back in the store. */
  const front = frontOf(desk)?.app ?? null;
  useEffect(() => {
    if (!front || front === 'settings') return;
    const place = places[front];
    const s = actions.store.getSnapshot();
    if (place.view !== s.view) actions.store.set(front === 'store' ? { view: place.view, apps: place.apps ?? null } : { view: place.view });
    // Only a change of window moves the store; a change of place came from it.
  }, [front]);

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(SAVED, JSON.stringify(desk));
    } catch {
      // Private windows and full disks: the desktop works, it just isn't remembered.
    }
  }, [desk]);

  const frontRef = useRef(front);
  frontRef.current = front;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Space' && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        actions.store.setPalette(!actions.store.getSnapshot().paletteOpen);
      } else if (e.key === 'F3') {
        e.preventDefault();
        setStart(false);
        setOverview((v) => !v);
      } else if (e.key === 'Escape') {
        setStart(false);
        setOverview(false);
      } else if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey) {
        const side = ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as Record<string, Side>)[e.key];
        if (side && frontRef.current) {
          e.preventDefault();
          const app = frontRef.current;
          setDesk((d) => nudgeApp(d, app, side));
        } else if (e.key === 'PageUp' || e.key === 'PageDown') {
          e.preventDefault();
          setDesk((d) => stepSpace(d, e.key === 'PageDown' ? 1 : -1));
        }
      }
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [actions]);

  const here = desk.wins.filter((w) => w.space === desk.active);
  const order = [...desk.wins].sort((a, b) => a.z - b.z).map((w) => w.app);
  const tiles = overview && area ? tilesFor(here, area) : null;
  const pickApp = (app: AppId): void => {
    setStart(false);
    setOverview(false);
    open(app);
  };

  return (
    <>
      <TitleBar
        end={
          <BarEnd
            desktop={desk.spaces.find((s) => s.id === desk.active)!.name}
            overview={overview}
            onOverview={() => {
              setStart(false);
              setOverview((v) => !v);
            }}
          />
        }
      />
      <ComputerBar />
      <div
        className={`desk${overview ? ' is-overview' : ''}`}
        ref={screen}
        onPointerDown={(e) => {
          // A press on the wallpaper puts Start and the overview away.
          if (e.target === e.currentTarget) {
            setStart(false);
            setOverview(false);
          }
        }}
      >
        {area
          ? desk.wins.map((win) => (
              <WindowFrame
                key={win.app}
                win={win}
                area={area}
                shown={win.space === desk.active && (!win.min || overview)}
                front={win.app === front && !overview}
                level={order.indexOf(win.app)}
                tile={tiles?.get(win.app) ?? null}
                desk={desk}
                setDesk={setDesk}
                onGhost={setGhost}
                onPick={() => pickApp(win.app)}
              >
                <WindowContent app={win.app} front={win.app === front} place={places[win.app]} page={page} />
              </WindowFrame>
            ))
          : null}
        {ghost && area ? <div className="desk__ghost" aria-hidden="true" style={boxStyle(frameOf({ rect: { x: 0, y: 0, w: 0, h: 0 }, snap: ghost }, area))} /> : null}
        {overview ? <Desktops desk={desk} setDesk={setDesk} empty={here.length === 0} onDone={() => setOverview(false)} /> : null}
        {start ? <Start onApp={pickApp} onClose={() => setStart(false)} /> : null}
        <Dock
          desk={desk}
          start={start}
          onStart={() => {
            setOverview(false);
            setStart((v) => !v);
          }}
          onApp={(app) => {
            setStart(false);
            if (overview) pickApp(app);
            else if (area) setDesk((d) => pressDock(d, app, area));
          }}
          onAgent={(id) => {
            setStart(false);
            setOverview(false);
            open('lobstack');
            void actions.openBot(id);
          }}
        />
        <div className="desk__layer">{children}</div>
      </div>
    </>
  );
}

const boxStyle = (r: Rect): CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h });

/** Where each window sits in the overview: a grid, each scaled to fit, none made bigger. */
function tilesFor(wins: Win[], area: Area): Map<AppId, { x: number; y: number; scale: number }> {
  const top = 136;
  const pad = 28;
  const cols = Math.max(1, Math.ceil(Math.sqrt(wins.length)));
  const rows = Math.max(1, Math.ceil(wins.length / cols));
  const w = (area.w - pad * (cols + 1)) / cols;
  const h = (area.h - top - DOCK_ROOM - pad * rows) / rows;
  return new Map(
    wins.map((win, i) => {
      const f = frameOf(win, area);
      const scale = Math.min(w / f.w, h / f.h, 0.8);
      const x = pad + (i % cols) * (w + pad) + (w - f.w * scale) / 2;
      const y = top + Math.floor(i / cols) * (h + pad) + (h - f.h * scale) / 2;
      return [win.app, { x: x - f.x, y: y - f.y, scale }];
    }),
  );
}

/* ---------------------------------------------------------------- */
/* A window                                                          */
/* ---------------------------------------------------------------- */

/** Under this, Lobstack's sidebar gives the conversation more of the window. */
const NARROW = 860;
const EDGES: readonly Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
/** What a press on the bar must not drag: anything that does something itself. */
const CONTROL = 'button, a, input, select, textarea, [role="menu"], [role="menuitem"], [role="tab"]';

/** The whole bar holds the window, except what on it does something itself. */
const onItsBar = (target: EventTarget): boolean => {
  const el = target as HTMLElement;
  return el.closest('.win__bar, .win__grab') !== null && el.closest(CONTROL) === null;
};

function WindowFrame({
  win,
  area,
  shown,
  front,
  level,
  tile,
  desk,
  setDesk,
  onGhost,
  onPick,
  children,
}: {
  win: Win;
  area: Area;
  shown: boolean;
  front: boolean;
  level: number;
  tile: { x: number; y: number; scale: number } | null;
  desk: Desk;
  setDesk: (change: (d: Desk) => Desk) => void;
  onGhost: (snap: Snap | null) => void;
  onPick: () => void;
  children: ReactNode;
}): JSX.Element {
  const app = deskApp(win.app);
  const frame = frameOf(win, area);
  const box = useRef<HTMLElement>(null);
  const [moving, setMoving] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  /* The keyboard follows the window that comes forward, unless it is already inside it. */
  useEffect(() => {
    if (front && shown && !box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
  }, [front, shown]);

  /** Follow the pointer until it is let go. `end(true)` when it was let go, false when the system took it. */
  const follow = (e: React.PointerEvent, move: (e: PointerEvent) => void, end: (e: PointerEvent, done: boolean) => void): void => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const up = (ev: PointerEvent): void => stop(ev, true);
    const lost = (ev: PointerEvent): void => stop(ev, false);
    const stop = (ev: PointerEvent, done: boolean): void => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', lost);
      setMoving(false);
      end(ev, done);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', lost);
  };

  const onBar = (e: React.PointerEvent): void => {
    if (e.button !== 0 || !onItsBar(e.target)) return;
    const origin = box.current!.parentElement!.getBoundingClientRect();
    const at = { x: e.clientX, y: e.clientY };
    let from = frame;
    let snap: Snap | null = null;
    let started = false;
    follow(
      e,
      (ev) => {
        if (!started) {
          // A click is not a drag until it has gone somewhere.
          if (Math.hypot(ev.clientX - at.x, ev.clientY - at.y) < 5) return;
          started = true;
          setMoving(true);
          if (win.snap) {
            // Pulled out of its snap, it goes back to its size with the pointer at the same place along its bar.
            const share = (at.x - origin.left - frame.x) / frame.w;
            from = { ...win.rect, x: at.x - origin.left - win.rect.w * share, y: frame.y };
          }
        }
        setDesk((d) => placeApp(d, win.app, { ...from, x: from.x + ev.clientX - at.x, y: from.y + ev.clientY - at.y }, area));
        snap = snapAt(ev.clientX - origin.left, ev.clientY - origin.top, area);
        onGhost(snap);
      },
      (_ev, done) => {
        onGhost(null);
        const to = snap;
        if (done && started && to) setDesk((d) => snapApp({ ...d, wins: d.wins.map((w) => (w.app === win.app ? { ...w, rect: win.rect } : w)) }, win.app, to));
      },
    );
  };

  const onEdge = (edge: Edge) => (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    setMoving(true);
    follow(
      e,
      (ev) => setDesk((d) => placeApp(d, win.app, resizeRect(frame, edge, ev.clientX - at.x, ev.clientY - at.y, area), area)),
      () => undefined,
    );
  };

  const act = (change: (d: Desk) => Desk) => (): void => setDesk(change);
  const others = desk.spaces.filter((s) => s.id !== win.space);
  const style: CSSProperties = {
    ...boxStyle(frame),
    zIndex: 10 + level,
    ...(tile ? { transform: `translate(${tile.x}px, ${tile.y}px) scale(${tile.scale})` } : {}),
  };

  return (
    <section
      ref={box}
      className={`win${front ? ' is-front' : ''}${win.snap ? ` is-${win.snap}` : ''}${moving ? ' is-moving' : ''}${frame.w < NARROW ? ' is-narrow' : ''}`}
      style={style}
      hidden={!shown}
      tabIndex={-1}
      aria-label={app.name}
      onPointerDownCapture={() => {
        if (!tile) setDesk((d) => openApp(d, win.app, area));
      }}
      onPointerDown={onBar}
      onDoubleClick={(e) => {
        if (onItsBar(e.target)) setDesk((d) => toggleFill(d, win.app));
      }}
      onContextMenu={(e) => {
        if (!onItsBar(e.target)) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="win__grab">
        <WindowKeys
          name={app.name}
          filled={win.snap === 'max'}
          onClose={act((d) => closeApp(d, win.app))}
          onMinimize={act((d) => minimizeApp(d, win.app))}
          onFill={act((d) => toggleFill(d, win.app))}
        />
      </div>
      {children}
      {win.snap === 'max' ? null : EDGES.map((edge) => <span key={edge} className={`win__edge win__edge--${edge}`} aria-hidden="true" onPointerDown={onEdge(edge)} />)}
      {tile ? (
        <button type="button" className="win__cover" onClick={onPick} aria-label={`Go to ${app.name}`}>
          <span className="win__name">{app.name}</span>
        </button>
      ) : null}
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: win.snap === 'max' ? 'Restore' : 'Fill the Screen', onSelect: act((d) => toggleFill(d, win.app)) },
            { label: 'Left Half', onSelect: act((d) => snapApp(d, win.app, 'left')) },
            { label: 'Right Half', onSelect: act((d) => snapApp(d, win.app, 'right')) },
            { label: 'Minimize', onSelect: act((d) => minimizeApp(d, win.app)) },
            ...others.map((s) => ({ label: `Move to ${s.name}`, onSelect: act((d) => sendToSpace(d, win.app, s.id)) })),
            { label: 'Close', onSelect: act((d) => closeApp(d, win.app)) },
          ]}
        />
      ) : null}
    </section>
  );
}

/** Close, minimize and fill, drawn with the logo's own curves. */
function WindowKeys({
  name,
  filled,
  onClose,
  onMinimize,
  onFill,
}: {
  name: string;
  filled: boolean;
  onClose: () => void;
  onMinimize: () => void;
  onFill: () => void;
}): JSX.Element {
  const icon = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true } as const;
  return (
    <span className="win__keys" role="group" aria-label={`${name} window`}>
      <button type="button" aria-label={`Close ${name}`} title="Close" onClick={onClose}>
        <svg {...icon}><path d="M3.6 3.4C6 4.6 10 11.4 12.4 12.6M12.4 3.4C10 4.6 6 11.4 3.6 12.6" /></svg>
      </button>
      <button type="button" aria-label={`Minimize ${name}`} title="Minimize" onClick={onMinimize}>
        <svg {...icon}><path d="M3 11C6.1 12.1 9.9 12.1 13 11" /></svg>
      </button>
      <button type="button" aria-label={filled ? `Restore ${name}` : `Fill the screen with ${name}`} title={filled ? 'Restore' : 'Fill the Screen'} onClick={onFill}>
        {filled ? (
          <svg {...icon}><path d="M2.9 6.5C4.9 6 7.3 6 9.3 6.5C9.8 8.4 9.8 10.8 9.3 12.7C7.3 13.2 4.9 13.2 2.9 12.7C2.4 10.8 2.4 8.4 2.9 6.5Z" /><path d="M6.3 3.4C8.5 2.9 10.9 2.9 13.1 3.4C13.6 5.5 13.6 7.8 13.1 9.9" /></svg>
        ) : (
          <svg {...icon}><path d="M3.7 3.9C6.3 3.2 9.7 3.2 12.3 3.9C12.9 6.4 12.9 9.6 12.3 12.1C9.7 12.8 6.3 12.8 3.7 12.1C3.1 9.6 3.1 6.4 3.7 3.9Z" /></svg>
        )}
      </button>
    </span>
  );
}

/** What is in a window. Memoized: dragging one redraws none of the pages. */
const WindowContent = memo(function WindowContent({ app, place, front, page }: { app: AppId; place: Place; front: boolean; page: ReactNode }): JSX.Element {
  return (
    <PlaceScope.Provider value={place}>
      <TopBarProvider>{app === 'lobstack' ? <LobstackWindow page={page} front={front} /> : app === 'settings' ? <SettingsWindow front={front} /> : <PageWindow app={app} page={page} front={front} />}</TopBarProvider>
    </PlaceScope.Provider>
  );
});

/** Skip to content and F6 land in the window in front. */
const content = (front: boolean): { id?: string; tabIndex: number } => (front ? { id: CONTENT_ID, tabIndex: -1 } : { tabIndex: -1 });

function LobstackWindow({ page, front }: { page: ReactNode; front: boolean }): JSX.Element {
  const rail = useRail();
  return (
    <>
      <div className="win__bar win__bar--trail">
        <TopBar />
      </div>
      <div className="win__body win__body--row">
        {rail.collapsed ? null : <NavPanel whole dest="home" />}
        <main className="centre" aria-label="Lobstack">
          <div className="centre__view" {...content(front)}>
            <SharedBanner />
            {page}
          </div>
          <TerminalPanel />
        </main>
        <CanvasHost />
      </div>
    </>
  );
}

const AGENT_TABS = [
  ['agents', 'Agents'],
  ['teams', 'Teams'],
  ['routines', 'Automations'],
] as const;

function PageWindow({ app, page, front }: { app: AppId; page: ReactNode; front: boolean }): JSX.Element {
  const { view } = useAppState();
  const actions = useActions();
  return (
    <>
      <div className="win__bar">
        {app === 'agents' ? (
          <nav className="win__tabs" aria-label="Agents">
            {AGENT_TABS.map(([kind, label]) => (
              <button key={kind} type="button" className={view.kind === kind ? 'is-on' : ''} aria-current={view.kind === kind ? 'page' : undefined} onClick={() => actions.setView({ kind })}>
                {label}
              </button>
            ))}
          </nav>
        ) : (
          <h2 className="win__title">{deskApp(app).name}</h2>
        )}
        <TopBarSlot className="win__slot" />
      </div>
      <div className="win__body centre__view" {...content(front)}>
        {page}
      </div>
    </>
  );
}

function SettingsWindow({ front }: { front: boolean }): JSX.Element {
  const { settings } = useAppState();
  const actions = useActions();
  const open = settings ?? { section: 'general' as const };
  return (
    <>
      <div className="win__bar">
        <h2 className="win__title">Settings</h2>
      </div>
      <div className="win__body" {...content(front)}>
        <SettingsDialog windowed open={open} onPick={(section) => actions.store.openSettings(section)} onClose={() => undefined}>
          <SettingsSectionView section={open.section} />
        </SettingsDialog>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- */
/* The bar's right end                                               */
/* ---------------------------------------------------------------- */

function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const next = (): void => {
      timer = setTimeout(() => {
        setNow(new Date());
        next();
      }, 60_000 - (Date.now() % 60_000) + 20);
    };
    next();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

function BarEnd({ desktop, overview, onOverview }: { desktop: string; overview: boolean; onOverview: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = useMinute();
  const pending = totalPending(state) + useDelegatedWaiting().length;
  const down = state.status !== 'open';
  return (
    <div className="deskbar">
      {down ? (
        <button type="button" className="deskbar__btn deskbar__btn--warn" onClick={() => actions.transport.retry()}>
          {state.status === 'failed' ? 'Can’t Connect. Retry' : 'Reconnecting…'}
        </button>
      ) : null}
      {pending > 0 ? (
        <button type="button" className="deskbar__btn deskbar__btn--waiting" onClick={() => actions.setView({ kind: 'approvals' })}>
          <span className="deskbar__dot" aria-hidden="true" />
          {pending === 1 ? '1 Approval' : `${pending} Approvals`}
        </button>
      ) : null}
      <button type="button" className={`deskbar__btn${overview ? ' is-on' : ''}`} aria-expanded={overview} aria-label={`Desktop: ${desktop}. Show every window and desktop`} title="Every window and desktop (F3)" onClick={onOverview}>
        <span className="deskbar__name">{desktop}</span>
        <ChevronDown size={11} />
      </button>
      <time className="deskbar__clock tnum" dateTime={now.toISOString()}>
        {now.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
      </time>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* The dock                                                          */
/* ---------------------------------------------------------------- */

const DOCK_AGENTS = 5;

function Dock({
  desk,
  start,
  onStart,
  onApp,
  onAgent,
}: {
  desk: Desk;
  start: boolean;
  onStart: () => void;
  onApp: (app: AppId) => void;
  onAgent: (id: string) => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const agents = state.bots.filter((b) => !b.archived).slice(0, DOCK_AGENTS);
  const front = frontOf(desk)?.app;
  return (
    <nav className="dock" aria-label="Dock">
      <Tooltip tip="Start" side="top">
        <button type="button" className={`dock__btn dock__start${start ? ' is-on' : ''}`} aria-label="Start" aria-expanded={start} onClick={onStart}>
          <LobstackMark size={24} />
        </button>
      </Tooltip>
      <button type="button" className="dock__search" onClick={() => actions.store.setPalette(true)} aria-label="Search and go to">
        <Search size={15} />
        <span>Search</span>
        <Kbd shortcut="palette" />
      </button>
      <span className="dock__line" aria-hidden="true" />
      {DESK_APPS.map((app) => {
        const win = winOf(desk, app.id);
        return (
          <Tooltip key={app.id} tip={app.name} side="top">
            <button
              type="button"
              className={`dock__btn${win ? ' is-open' : ''}${front === app.id ? ' is-front' : ''}`}
              aria-label={win ? `${app.name}, open` : app.name}
              onClick={() => onApp(app.id)}
            >
              <img src={app.icon} alt="" width={44} height={44} draggable={false} />
            </button>
          </Tooltip>
        );
      })}
      {agents.length > 0 ? <span className="dock__line" aria-hidden="true" /> : null}
      {agents.map((bot) => {
        const p = presenceFor(state, bot.id);
        const live = lobForPresence(p.budgetPaused ? { ...p, pendingApprovals: Math.max(p.pendingApprovals, waitingCount(state, bot.id)) } : p);
        return (
          <Tooltip key={bot.id} tip={bot.name} side="top">
            <button type="button" className="dock__btn dock__agent" aria-label={`Talk to ${bot.name}`} onClick={() => onAgent(bot.id)}>
              <BotSigil id={bot.id} name={bot.name} size={36} state={live} />
            </button>
          </Tooltip>
        );
      })}
    </nav>
  );
}

/* ---------------------------------------------------------------- */
/* Start                                                             */
/* ---------------------------------------------------------------- */

function Start({ onApp, onClose }: { onApp: (app: AppId) => void; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const apps = DESK_APPS.filter((a) => !q || `${a.name} ${a.note}`.toLowerCase().includes(q));
  const agents = state.bots.filter((b) => !b.archived && (!q || `${b.name} ${b.role}`.toLowerCase().includes(q)));
  const talk = (id: string): void => {
    onClose();
    void actions.openBot(id);
  };
  const account = state.account?.status === 'ready' ? state.account.account : null;
  return (
    <div className="start" role="dialog" aria-label="Start">
      <label className="start__find">
        <Search size={15} />
        <input
          autoFocus
          type="search"
          value={query}
          placeholder="Find an app or an agent"
          aria-label="Find an app or an agent"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            if (apps[0]) onApp(apps[0].id);
            else if (agents[0]) talk(agents[0].id);
          }}
        />
      </label>
      <div className="start__scroll">
        {apps.length > 0 ? (
          <section aria-label="Apps">
            <h3 className="start__head">Apps</h3>
            <ul className="start__apps">
              {apps.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => onApp(a.id)} title={a.note}>
                    <img src={a.icon} alt="" width={48} height={48} draggable={false} />
                    <span>{a.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {agents.length > 0 ? (
          <section aria-label="Agents">
            <h3 className="start__head">Agents</h3>
            <ul className="start__agents">
              {agents.map((b) => (
                <li key={b.id}>
                  <button type="button" onClick={() => talk(b.id)}>
                    <BotSigil id={b.id} name={b.name} size={28} />
                    <span className="start__who">
                      <span>{b.name}</span>
                      {b.role.trim() ? <small>{b.role}</small> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {apps.length + agents.length === 0 ? <p className="start__none">Nothing called “{query.trim()}”.</p> : null}
      </div>
      <footer className="start__foot">
        <span className="start__me">{account ? account.name || account.email : 'This computer'}</span>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            onClose();
            actions.setView({ kind: 'first_bot' });
          }}
        >
          <Plus size={13} /> New Agent
        </button>
      </footer>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Desktops                                                          */
/* ---------------------------------------------------------------- */

function Desktops({ desk, setDesk, empty, onDone }: { desk: Desk; setDesk: (change: (d: Desk) => Desk) => void; empty: boolean; onDone: () => void }): JSX.Element {
  const [naming, setNaming] = useState<string | null>(null);
  return (
    <div className="spaces" role="group" aria-label="Desktops">
      <ul className="spaces__row">
        {desk.spaces.map((s) => {
          const on = s.id === desk.active;
          const n = desk.wins.filter((w) => w.space === s.id).length;
          return (
            <li key={s.id} className={`spaces__one${on ? ' is-on' : ''}`}>
              {naming === s.id ? (
                <input
                  autoFocus
                  defaultValue={s.name}
                  maxLength={40}
                  aria-label="Desktop name"
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => {
                    const name = e.target.value;
                    setDesk((d) => renameSpace(d, s.id, name));
                    setNaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      e.currentTarget.value = s.name;
                      e.currentTarget.blur();
                    }
                  }}
                />
              ) : (
                <button type="button" className="spaces__go" aria-current={on ? 'true' : undefined} onClick={() => (on ? onDone() : setDesk((d) => goToSpace(d, s.id)))}>
                  <span>{s.name}</span>
                  <small>{n === 0 ? 'Empty' : n === 1 ? '1 window' : `${n} windows`}</small>
                </button>
              )}
              {naming === s.id ? null : (
                <span className="spaces__acts">
                  <button type="button" aria-label={`Rename ${s.name}`} title="Rename" onClick={() => setNaming(s.id)}>
                    <Pencil size={12} />
                  </button>
                  {desk.spaces.length > 1 ? (
                    <button type="button" aria-label={`Close ${s.name}`} title="Close. Its windows move to the next desktop" onClick={() => setDesk((d) => closeSpace(d, s.id))}>
                      <Cross size={11} />
                    </button>
                  ) : null}
                </span>
              )}
            </li>
          );
        })}
        {desk.spaces.length < MAX_SPACES ? (
          <li>
            <button type="button" className="spaces__new" onClick={() => setDesk(addSpace)}>
              <Plus size={13} /> New Desktop
            </button>
          </li>
        ) : null}
      </ul>
      {empty ? <p className="spaces__empty">Nothing is open on this desktop.</p> : null}
    </div>
  );
}
