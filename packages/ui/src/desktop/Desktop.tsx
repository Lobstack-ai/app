import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { View } from '../state/store.js';
import { PlaceScope, useActions, useAppState, type Place } from '../state/app.js';
import { terminalState, useTerminalState } from '../lib/terminalState.js';
import { ComputerBar } from '../components/ComputerBar.js';
import { LobstackMark } from '../components/LobstackMark.js';
import { TopBarProvider } from '../components/TopBar.js';
import { useBench } from './bench.js';
import { useGoApp } from './goApp.js';
import { AgentsApp } from './os/AgentsApp.js';
import { BrowserApp } from './os/BrowserApp.js';
import { CalendarApp } from './os/CalendarApp.js';
import { CodeApp } from './os/CodeApp.js';
import { FilesApp } from './os/FilesApp.js';
import { LobstackApp } from './os/LobstackApp.js';
import { MailApp } from './os/MailApp.js';
import { MeetingNotesHost } from './os/MeetingNotes.js';
import { MarketsApp } from './os/MarketsApp.js';
import { ViewerApp } from './os/ViewerApp.js';
import { FileSheets } from './os/files/Sheets.js';
import { useWindowNames } from './openFile.js';
import { NewAgent } from './os/agents/NewAgent.js';
import { openNewAgent, useNewAgent } from './os/agents/newAgentAt.js';
import { SettingsApp } from './os/SettingsApp.js';
import { StoreApp } from './os/StoreApp.js';
import { TerminalApp } from './os/TerminalApp.js';
import { WalletApp } from './os/WalletApp.js';
import { WebAppWindow } from './os/WebAppWindow.js';
import { WorkApp } from './os/WorkApp.js';
import { useWebApp } from './web/webApp.js';
import { AgentWants } from './web/AgentWants.js';
import { Bar } from './shell/Bar.js';
import { DeskIcons } from './shell/DeskIcons.js';
import { Dock, Start } from './shell/Launch.js';
import { Overview, tilesFor, type Tile } from './shell/Overview.js';
import { openSpaceAgain, shutSpace, SpaceSheet, WorkspacesMenu, type SheetAsk } from './shell/Workspaces.js';
import { Deploy } from './shell/Deploy.js';
import { DeletePlace, type PlaceAsk } from './shell/DeletePlace.js';
import { PowerAsk } from './shell/Power.js';
import { readLock } from './machine.js';
import { Notifications, QuickSettings } from './shell/Panels.js';
import { DeskScope } from './items.js';
import { deskMenu, rowsOf, windowMenu } from './menus.js';
import { readPause } from './pause.js';
import { useRunner } from './shell/command.js';
import { Keys } from './shell/Keys.js';
import { RightMenu, rightMenu, whereAsked } from './shell/Right.js';
import { Switcher } from './shell/Switcher.js';
import { useCommands } from './shell/useCommands.js';
import { useDeskKeys } from './shell/useDeskKeys.js';
import { BringThings } from './shell/BringThings.js';
import { SetupAgain } from './setup/Setup.js';
import { SearchPanel } from './shell/SearchPanel.js';
import { RingingHost } from './shell/Ringing.js';
import { TellHost } from './shell/Tell.js';
import { deskApp, FIRST_PLACES, movePlace, ownerOf, PLACED, WIN_ID, type Places } from './apps.js';
import { p } from './p.js';
import { Btn, Pop, WindowScope, type WindowDoes } from './parts.js';
import { filesAt, useFilesAt } from './filesAt.js';
import { calendarAt, useAgenda, useCalendarAt, useReminders } from './agenda.js';
import { loadSpaces, spacesNow } from './spaces.js';
import { MAIN_SPACE } from '@harness/core';
import { sayQuietly } from './tell.js';
import { useDeskSpaces } from './useDeskSpaces.js';
import { Collecting } from './custom/shelf.js';
import { useWall, wallInfo } from './wallpaper.js';
import { Wallpaper } from './Wall.js';
import { appPrefs, deskPrefs } from './prefs.js';
import { Cursors } from './shell/Cursors.js';
import { Ease } from './shell/Ease.js';
import { Saver } from './shell/Saver.js';
import { Widgets } from './shell/Widgets.js';
import { ClipPop } from './shell/Clips.js';
import { Tools } from './shell/tools/Tools.js';
import {
  closeApp, frameOf, frontOf, goToSpace, minimizeApp, nudgeApp, openApp, placeApp, pressDock,
  putBack, readDesk, resizeRect, sendToSpace, snapApp, snapAt, toggleFill, winOf, withSpaces,
  type AppId, type Area, type Desk, type Edge, type Rect, type Snap, type Win,
} from './windows.js';
import { AskAbout } from './lob/AskAbout.js';
import { PinPad } from './lob/PinPad.js';
import { RecipeHost } from './lob/Recipe.js';
import { review } from './lob/review.js';
import { VoicePill } from './lob/Voice.js';
import { ReviewApp } from './os/ReviewApp.js';
import './prototype.css';
import './os.css';
import './inside.css';
import './os/lobstack.css';
import './os/mail.css';
import './os/calendar.css';
import './os/agents.css';
import './os/store/store.css';
import './shell/shell.css';
import './shell/tools.css';

/**
 * LobstackOS: the app, as a desktop.
 *
 * The app used to be one window with a rail of places. Each job now has a
 * window of its own (apps.ts, os/), over a wallpaper, with a dock, Start, your
 * own Desktop folder on it, and as many desktops as you like.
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
  const wall = useWall();
  const [desk, setDesk] = useState<Desk>(savedDesk);
  /* Each workspace has its windows on their own pages. */
  const [byspace, setBySpace] = useState<Record<string, Places>>({});
  const places = byspace[desk.active] ?? FIRST_PLACES;
  const activeRef = useRef(desk.active);
  activeRef.current = desk.active;
  const setPlaces = useCallback((change: (p: Places) => Places) => {
    setBySpace((all) => {
      const was = all[activeRef.current] ?? FIRST_PLACES;
      const next = change(was);
      return next === was ? all : { ...all, [activeRef.current]: next };
    });
  }, []);
  const [sheet, setSheet] = useState<SheetAsk | null>(null);
  const [deploy, setDeploy] = useState(false);
  const [gone, setGone] = useState<PlaceAsk | null>(null);
  const [lift, setLift] = useState<{ app: AppId; x: number; y: number; over: string | null } | null>(null);
  const [area, setArea] = useState<Area | null>(null);
  const [start, setStart] = useState(false);
  /** Start shows every app, not only the pinned ones. */
  const [allApps, setAllApps] = useState(false);
  const [overview, setOverview] = useState(false);
  const [panel, setPanel] = useState<'env' | 'cc' | 'nc' | null>(null);
  const [about, setAbout] = useState(false);
  const [ghost, setGhost] = useState<Snap | null>(null);
  const screen = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = screen.current!;
    const measure = (): void => setArea({ w: el.clientWidth, h: el.clientHeight - BAR });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const open = useCallback((app: AppId): void => {
    if (area) setDesk((d) => openApp(d, app, area));
  }, [area]);

  /* New Agent is a dialog over wherever you are, not a place to go. */
  const making = useNewAgent();
  const been = useRef<View>({ kind: 'home' });
  useLayoutEffect(() => {
    const { view } = state;
    if (view.kind !== 'first_bot') been.current = view;
    else {
      if (!view.landing) openNewAgent({ ...(view.job ? { job: view.job } : {}), ...(view.browse ? { template: '' } : {}) });
      actions.store.set({ view: been.current });
    }
  }, [state.view, actions]);

  /* Going somewhere opens the window that owns it. The first time, only what opens by itself does. */
  const began = useRef(false);
  const storeApps = state.view.kind === 'apps' ? state.apps : null;
  const ready = area !== null;
  useEffect(() => {
    if (!ready) return;
    const s = actions.store.getSnapshot();
    if (s.view.kind === 'first_bot') return;
    setPlaces((p) => movePlace(p, s));
    if (began.current || s.view.kind !== 'home' || appPrefs.get().start.includes('lobstack')) open(ownerOf(s.view));
    // `open` changes with the screen's size, which is not somewhere to go.
  }, [ready, state.view, storeApps]);

  /* A window asked for by name: Wallet from an agent's page, Lobstack Code for one that writes code. */
  const wanted = useGoApp();
  useEffect(() => {
    if (ready && wanted.seq > 0 && wanted.app) open(wanted.app);
  }, [ready, wanted, open]);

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

  useBench(ready, open);

  /* A folder asked for from anywhere (the desktop, an attachment saved from Mail) opens Files on it. */
  const folder = useFilesAt();
  useEffect(() => {
    if (ready && folder.seq > 0 && folder.path) open('files');
  }, [ready, folder, open]);
  const day = useCalendarAt();
  useEffect(() => {
    if (ready && day.seq > 0) open('calendar');
  }, [ready, day, open]);

  /* An agent's changes, opened from its conversation. */
  useEffect(() => {
    if (!ready) return undefined;
    const look = (): void => {
      if (review.now()) open('review');
    };
    return review.hear(look);
  }, [ready, open]);
  useWindowNames();
  const site = useWebApp();
  useEffect(() => {
    if (ready && site) open('ext');
  }, [ready, site, open]);

  /* Every way of asking for the terminal opens its window. */
  const terminal = useTerminalState();
  useEffect(() => {
    if (!ready || !terminal.open) return;
    terminalState.hide();
    open('terminal');
  }, [ready, terminal.open, open]);

  /* An agent's details are its page in Agents, not a panel over whatever is in front. */
  useEffect(() => {
    const d = state.drawer;
    if (!ready || d?.kind !== 'bot') return;
    actions.setDrawer(null);
    actions.setView({ kind: 'agent', botId: d.botId, ...(d.focus ? { focus: d.focus } : {}) });
  }, [ready, state.drawer, actions]);

  /* Bringing a window forward puts its place back in the store. */
  const front = frontOf(desk)?.app ?? null;
  useEffect(() => {
    if (!front || !PLACED.has(front)) return;
    const place = places[front];
    const s = actions.store.getSnapshot();
    if (place.view !== s.view) actions.store.set(front === 'store' ? { view: place.view, apps: place.apps ?? null } : { view: place.view });
    // Only a change of window or workspace moves the store; a change of place came from it.
  }, [front, desk.active]);

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(SAVED, JSON.stringify(desk));
    } catch {
      // Private windows and full disks: the desktop works, it just isn't remembered.
    }
  }, [desk]);

  useEffect(() => void readLock(actions), [actions]);
  const { dockHide } = deskPrefs.use();
  const [dockUp, setDockUp] = useState(false);
  useEffect(() => {
    if (!dockHide) return undefined;
    const move = (e: PointerEvent): void => {
      const at = screen.current!.getBoundingClientRect();
      if (e.clientY > at.bottom - 6) setDockUp(true);
      else if (e.clientY < at.bottom - 100 && !document.getElementById('start')) setDockUp(false);
    };
    globalThis.addEventListener('pointermove', move);
    return () => globalThis.removeEventListener('pointermove', move);
  }, [dockHide]);

  /* What the person has open by itself: once, the first time the desktop is up. */
  useEffect(() => {
    if (!ready || began.current) return;
    began.current = true;
    const { start: apps } = appPrefs.get();
    for (const app of apps) if (app !== 'lobstack') open(app);
    if (apps.length > 1 && apps.includes('lobstack')) open('lobstack');
  }, [ready, open]);

  useEffect(() => void readPause(actions), [actions, state.status]);

  const pressApp = (app: AppId): void => {
    setStart(false);
    if (overview) pickApp(app);
    else if (area) setDesk((d) => pressDock(d, app, area));
  };
  const run = useCommands({
    desk,
    front,
    setDesk,
    open,
    stepSpace: (by) => {
      const list = spacesNow().spaces;
      const to = list[list.findIndex((x) => x.id === activeRef.current) + by];
      if (to) goSpace(to.id);
    },
    moveTo: (id) => front && sendWindow(front, id),
    press: pressApp,
    overview: () => toggleOverview(),
    startAll: () => {
      setOverview(false);
      setPanel(null);
      setAllApps(true);
      setStart(true);
    },
    about: () => setAbout(true),
  });
  useRunner(run);
  useDeskKeys({
    front,
    nudge: (side) => front && setDesk((d) => nudgeApp(d, front, side)),
    space: (n) => {
      const to = spacesNow().spaces[n];
      if (to) goSpace(to.id);
    },
    shutAll: () => {
      setStart(false);
      setOverview(false);
      setPanel(null);
      setAbout(false);
    },
  });

  const here = desk.wins.filter((w) => w.space === desk.active && !w.min);
  const order = [...desk.wins].sort((a, b) => a.z - b.z).map((w) => w.app);
  /* An app is one window that each workspace puts in its own place, so what is in it stays as it was. */
  const frames = [...new Map([...desk.wins].sort((a, b) => Number(a.space === desk.active) - Number(b.space === desk.active)).map((w) => [w.app, w])).values()].sort((a, b) => a.app.localeCompare(b.app));
  const tiles = overview && area ? tilesFor(here, area, desk.spaces.length) : null;
  useDeskSpaces(desk, setDesk);
  const goSpace = useCallback((to: string): void => {
    setOverview(false);
    setPanel(null);
    const it = spacesNow().spaces.find((s) => s.id === to);
    if (!it || to === activeRef.current) return;
    setDesk((d) => goToSpace(d, to));
    sayQuietly(`${it.name} workspace`);
  }, []);
  const newSpace = useCallback((fresh: { name?: string; folder?: string } = {}): void => {
    setOverview(false);
    setPanel(null);
    setSheet({ fresh });
  }, []);
  const editSpace = (id: string): void => {
    setOverview(false);
    setSheet({ edit: id });
  };
  const reopen = async (id: string): Promise<void> => {
    if (await openSpaceAgain(actions, id)) setDesk((d) => goToSpace(withSpaces(d, spacesNow().spaces), id));
  };
  const shut = async (id: string): Promise<void> => {
    const list = spacesNow().spaces;
    const at = list.findIndex((s) => s.id === id);
    if (id === activeRef.current && at > 0) goSpace(list[at - 1]!.id);
    await shutSpace(actions, id);
  };
  /* Out of it before the list says it isn't there. */
  const spaceGone = (id: string): void => {
    if (id === activeRef.current) goSpace(MAIN_SPACE);
    void loadSpaces(actions.transport);
  };
  /* Anything can ask for these without knowing who draws them: a folder in Files, the search box, a card. */
  useEffect(() => {
    const asked = (e: Event): void => {
      const { go, edit, fresh } = (e as CustomEvent<{ go?: string; edit?: string; fresh?: { name?: string; folder?: string } }>).detail;
      if (go) goSpace(go);
      else if (edit) setSheet({ edit });
      else if (fresh) {
        const has = fresh.folder ? spacesNow().spaces.find((s) => s.folder === fresh.folder) : undefined;
        if (has) goSpace(has.id);
        else newSpace(fresh);
      }
    };
    const made = (e: Event): void => {
      e.preventDefault();
      const { name = '', folder } = (e as CustomEvent<{ name?: string; folder?: string }>).detail;
      const has = folder ? spacesNow().spaces.find((s) => s.folder === folder) : undefined;
      if (has) goSpace(has.id);
      else newSpace({ name, ...(folder ? { folder } : {}) });
    };
    globalThis.addEventListener('lobstack:space', asked);
    globalThis.addEventListener('lobstack:new-workspace', made);
    return () => {
      globalThis.removeEventListener('lobstack:space', asked);
      globalThis.removeEventListener('lobstack:new-workspace', made);
    };
  }, [goSpace, newSpace]);
  const sendWindow = (app: AppId, to: string): void => {
    const from = desk.active;
    const it = spacesNow().spaces.find((s) => s.id === to);
    if (!it || to === from) return;
    const was = desk;
    const wasPlaces = byspace;
    setDesk((d) => sendToSpace(d, app, to));
    setBySpace((all) => ({ ...all, [to]: { ...(all[to] ?? FIRST_PLACES), [app]: places[app] } }));
    actions.store.toast('info', `${deskApp(app).name} moved to ${it.name}`, {
      label: 'Undo',
      run: () => {
        setDesk((d) => putBack(d, app, was, [from, to]));
        setBySpace((all) => ({ ...all, [to]: { ...(all[to] ?? FIRST_PLACES), [app]: (wasPlaces[to] ?? FIRST_PLACES)[app] } }));
      },
    });
  };
  /* In Overview: click a window to go to it, or drag it onto another workspace. */
  const onLift = (app: AppId) => (e: React.PointerEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    const stage = screen.current!.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    let over: string | null = null;
    let moved = false;
    const move = (ev: PointerEvent): void => {
      if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 6) return;
      moved = true;
      const card = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-ws]')?.dataset['ws'] ?? null;
      over = card === activeRef.current ? null : card;
      setLift({ app, x: ev.clientX - stage.left, y: ev.clientY - stage.top, over });
    };
    const end = (done: boolean) => (): void => {
      globalThis.removeEventListener('pointermove', move);
      globalThis.removeEventListener('pointerup', up);
      globalThis.removeEventListener('pointercancel', lost);
      setLift(null);
      if (!done) return;
      if (!moved) pickApp(app);
      else if (over) sendWindow(app, over);
    };
    const up = end(true);
    const lost = end(false);
    globalThis.addEventListener('pointermove', move);
    globalThis.addEventListener('pointerup', up);
    globalThis.addEventListener('pointercancel', lost);
  };

  const pickApp = (app: AppId): void => {
    setStart(false);
    setOverview(false);
    open(app);
  };
  const toggleStart = (): void => {
    setOverview(false);
    setPanel(null);
    setAllApps(false);
    setStart((v) => !v);
  };
  const toggleOverview = (): void => {
    setStart(false);
    setPanel(null);
    setOverview((v) => !v);
  };
  const closePanel = useCallback(() => setPanel(null), []);
  const closeStart = useCallback(() => setStart(false), []);

  /** Right-click on the wallpaper, and in a window where nothing else has a menu of its own. */
  const onMenu = (e: React.MouseEvent): void => {
    const t = e.target as Element;
    if (e.defaultPrevented || t.closest('input, textarea, [contenteditable="true"], .xterm, .monaco-editor, [data-own-menu]')) return;
    e.preventDefault();
    const at = whereAsked(e);
    const el = t.closest<HTMLElement>('[data-window]');
    const app = el?.dataset['window'] as AppId | undefined;
    if (app) {
      const win = winOf(desk, app);
      return rightMenu(at, rowsOf(windowMenu({ selected: String(getSelection() ?? '') !== '', filled: win?.snap === 'max', others: desk.spaces.filter((s) => s.id !== desk.active) }), run));
    }
    if (t.closest('.p-topbar, .p-dock, #start, #cc, #nc, #envmenu, #tbmenu, #ctxmenu, #srch, #keys, .os-layer')) return;
    rightMenu(at, rowsOf(deskMenu(document.documentElement.dataset['theme'] !== 'light'), (cmd) => run(cmd === 'desk:newFolder' ? `${cmd}:${at.x},${at.y}` : cmd)));
  };

  return (
    <DeskScope.Provider value={desk}>
    <div className="lobos">
      <div onContextMenu={onMenu} className={p('stage', overview && 'ovmode', dockHide && 'dkhide', dockUp && 'dkshow')} ref={screen} data-wall={wall} data-ink={wallInfo(wall)?.ink}>
        <Wallpaper />
        {area ? <DeskIcons screen={{ w: area.w, h: area.h + BAR }} /> : null}
        {area ? <Widgets screen={{ w: area.w, h: area.h + BAR }} onLobstack={() => open('lobstack')} /> : null}
        <Bar
          front={front}
          workspace={desk.spaces.find((s) => s.id === desk.active)!.name}
          windows={[...desk.wins].filter((w) => w.space === desk.active).sort((a, b) => b.z - a.z).map((w) => ({ app: w.app, front: w.app === front }))}
          others={desk.spaces.filter((s) => s.id !== desk.active)}
          panel={panel}
          onPanel={(to) => {
            setStart(false);
            setPanel(to);
          }}
        />
        <ComputerBar />
        {area
          ? frames.map((win) => (
              <WindowFrame
                key={win.app}
                win={win}
                area={area}
                shown={win.space === desk.active && !win.min}
                front={win.app === front}
                level={order.indexOf(win.app)}
                tile={tiles?.get(win.app) ?? null}
                lift={lift?.app === win.app ? lift : null}
                desk={desk}
                setDesk={setDesk}
                onGhost={setGhost}
                onLift={onLift(win.app)}
                onPick={() => pickApp(win.app)}
              >
                <WindowContent app={win.app} front={win.app === front} place={places[win.app]} page={page} />
              </WindowFrame>
            ))
          : null}
        {ghost && area ? <div className="os-ghost" aria-hidden="true" style={boxStyle(frameOf({ rect: { x: 0, y: 0, w: 0, h: 0 }, snap: ghost }, area))} /> : null}
        {tiles && area ? <Overview desk={desk} area={area} tiles={tiles} lifted={lift?.app ?? null} over={lift?.over ?? null} onGo={goSpace} onEdit={editSpace} onNew={() => newSpace()} onDone={() => setOverview(false)} /> : null}
        {start ? <Start all={allApps} onAll={setAllApps} onApp={pickApp} onClose={closeStart} /> : null}
        {panel === 'env' && area ? <WorkspacesMenu desk={desk} area={area} onClose={closePanel} onGo={goSpace} onEdit={editSpace} onShut={(id) => void shut(id)} onDelete={setGone} onNew={() => newSpace()} onOverview={() => setOverview(true)} onDeploy={() => setDeploy(true)} onJoin={() => actions.store.toast('info', 'Ask the owner for a code. Joining asks you to Log In')} /> : null}
        {sheet && area ? <SpaceSheet key={'edit' in sheet ? sheet.edit : 'new'} ask={sheet} desk={desk} area={area} onClose={() => setSheet(null)} onGo={goSpace} onShut={(id) => void shut(id)} onReopen={(id) => void reopen(id)} onDelete={setGone} /> : null}
        {gone ? <DeletePlace ask={gone} onClose={() => setGone(null)} onSpaceGone={spaceGone} /> : null}
        {deploy ? <Deploy onClose={() => setDeploy(false)} /> : null}
        {panel === 'cc' ? <QuickSettings onClose={closePanel} /> : null}
        <Reminders />
        {panel === 'nc' ? <Notifications onClose={closePanel} onCalendar={calendarAt.open} /> : null}
        <Dock
          desk={desk}
          start={start}
          overview={overview}
          onOverview={toggleOverview}
          onStart={toggleStart}
          onApp={pressApp}
          onSpace={goSpace}
          onAgent={(id) => {
            setStart(false);
            setOverview(false);
            open('lobstack');
            void actions.openBot(id);
          }}
        />
        <FileSheets />
        <PowerAsk />
        <VoicePill onOpen={() => open('lobstack')} />
        <PinPad />
        <RecipeHost />
        <AskAbout onLobstack={() => open('lobstack')} onAside={(away) => (away ? setDesk((d) => minimizeApp(d, 'lobstack')) : open('lobstack'))} />
        <MeetingNotesHost />
        {making ? <NewAgent key={making.seq} from={making} /> : null}
        <BringThings />
        <SetupAgain />
        <Ease />
        <Cursors />
        <Collecting />
        <Saver actions={actions} />
        <ClipPop />
        <Tools front={front} />
        <AgentWants onBrowser={() => pickApp('browser')} />
        <RingingHost />
        <TellHost showsApproval={(threadId) => front === 'lobstack' && (state.thread?.id === threadId || state.view.kind === 'approvals' || state.view.kind === 'home')} />
        <SearchPanel />
        <Switcher desk={desk} onPick={pickApp} />
        <Keys />
        <RightMenu />
        {about ? <About onClose={() => setAbout(false)} /> : null}
        <div className="os-layer os-old">{children}</div>
      </div>
    </div>
    </DeskScope.Provider>
  );
}

const isMarkets = (app: AppId): boolean => app === 'markets';
/** The bar's height. A window's own numbers start under it. */
const BAR = 32;
const boxStyle = (r: Rect): CSSProperties => ({ left: r.x, top: r.y + BAR, width: r.w, height: r.h });

function About({ onClose }: { onClose: () => void }): JSX.Element {
  const state = useAppState();
  const rows = [
    ['Running on', state.workspace?.name?.trim() || 'This computer'],
    ['Lobstack Core', state.daemonVersion ?? 'Not connected'],
  ] as const;
  return (
    <div id="about" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={p('aboutbox')} role="dialog" aria-label="About LobstackOS">
        <LobstackMark size={68} />
        <b style={{ fontSize: 20, marginTop: 14 }}>LobstackOS</b>
        <span className={p('muted')}>{state.daemonVersion ? `Version ${state.daemonVersion}` : ''}</span>
        {rows.map(([name, value], i) => (
          <div key={name} className={p('frow wide')} style={i === 0 ? { marginTop: 14 } : undefined}>
            <span className={p('muted')}>{name}</span>
            <span>{value}</span>
          </div>
        ))}
        <small className={p('muted')} style={{ marginTop: 12, textAlign: 'center', lineHeight: '17px' }}>
          Brand marks belong to their owners and name the products agents work with
        </small>
        <Btn style={{ marginTop: 14 }} autoFocus onClick={onClose}>
          OK
        </Btn>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* A window                                                          */
/* ---------------------------------------------------------------- */

const EDGES: readonly Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
/** What a press on the bar must not drag: anything that does something itself. */
const CONTROL = 'button, a, input, select, textarea, label, [role="menu"], [role="menuitem"], [role="tab"]';
/** The parts of a window that hold it: the row with its buttons, and the bar over its page. */
const HOLDS = ['dragstrip', 'wcrow', 'mh', 'mlh', 'ttabs', 'btabs', 'cx-head', 'mf-top', 'ahead'].map((c) => `.p-${c}`).join(', ');

/** The whole bar holds the window, except what on it does something itself. */
const onItsBar = (target: EventTarget): boolean => {
  const el = target as HTMLElement;
  return el.closest(HOLDS) !== null && el.closest(CONTROL) === null;
};

function WindowFrame({
  win,
  area,
  shown,
  front,
  level,
  tile,
  lift,
  desk,
  setDesk,
  onGhost,
  onLift,
  onPick,
  children,
}: {
  win: Win;
  area: Area;
  shown: boolean;
  front: boolean;
  level: number;
  tile: Tile | null;
  /** Held by the pointer in Overview, in the stage's own pixels. */
  lift: { x: number; y: number } | null;
  desk: Desk;
  setDesk: (change: (d: Desk) => Desk) => void;
  onGhost: (snap: Snap | null) => void;
  onLift: (e: React.PointerEvent) => void;
  onPick: () => void;
  children: ReactNode;
}): JSX.Element {
  const app = deskApp(win.app);
  const frame = frameOf(win, area);
  const box = useRef<HTMLElement>(null);
  const [moving, setMoving] = useState(false);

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
    const stage = box.current!.parentElement!.getBoundingClientRect();
    const origin = { left: stage.left, top: stage.top + BAR };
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

  const does = useMemo<WindowDoes>(
    () => ({
      name: app.name,
      front,
      filled: win.snap === 'max',
      close: () => setDesk((d) => closeApp(d, win.app)),
      minimize: () => setDesk((d) => minimizeApp(d, win.app)),
      fill: () => setDesk((d) => toggleFill(d, win.app)),
      snap: (to) => setDesk((d) => snapApp(d, win.app, to)),
    }),
    [app.name, front, win.snap, win.app, setDesk],
  );
  const style: CSSProperties = {
    ...boxStyle(frame),
    zIndex: 10 + level,
    ...(lift
      ? { transformOrigin: '0 0', transform: `translate(${lift.x - frame.x - 75}px, ${lift.y - frame.y - BAR - 24}px) scale(${150 / frame.w})`, pointerEvents: 'none' as const }
      : tile
        ? { transformOrigin: '0 0', transform: `translate(${tile.x}px, ${tile.y}px) scale(${tile.scale})` }
        : {}),
  };
  const at = win.snap === 'max' ? 'max' : win.snap === 'left' ? 'l' : win.snap === 'right' ? 'r' : undefined;

  return (
    <section
      ref={box}
      id={WIN_ID[win.app]}
      className={p('win', front && 'focus', win.snap === 'max' && 'max', isMarkets(win.app) && 'mk-w', lift && 'ov-drag')}
      style={style}
      hidden={!shown}
      data-at={at}
      data-moving={moving ? '' : undefined}
      tabIndex={-1}
      aria-label={app.name}
      onPointerDownCapture={() => {
        if (!tile) setDesk((d) => openApp(d, win.app, area));
      }}
      onPointerDown={onBar}
      onDoubleClick={(e) => {
        if (onItsBar(e.target)) setDesk((d) => toggleFill(d, win.app));
      }}
      data-window={win.app}
    >
      <div className={p('edge')} />
      <WindowScope.Provider value={does}>
        <div className={p('inner')}>{children}</div>
      </WindowScope.Provider>
      {win.snap === 'max' ? null : EDGES.map((edge) => <div key={edge} className={p(`rz rz-${edge}`)} aria-hidden="true" onPointerDown={onEdge(edge)} />)}
      {tile ? <button type="button" className="os-cover" onPointerDown={onLift} onClick={(e) => e.detail === 0 && onPick()} aria-label={`Go to ${app.name}`} /> : null}
    </section>
  );
}

/** Says when an event is about to start, whichever window is in front. */
function Reminders(): null {
  useReminders(useAgenda(3));
  return null;
}

/** What is in a window. Memoized: dragging one redraws none of the pages. */
const WindowContent = memo(function WindowContent({ app, place, front, page }: { app: AppId; place: Place; front: boolean; page: ReactNode }): JSX.Element {
  return (
    <PlaceScope.Provider value={place}>
      <TopBarProvider>{contentOf(app, front, page)}</TopBarProvider>
    </PlaceScope.Provider>
  );
});

function contentOf(app: AppId, front: boolean, page: ReactNode): JSX.Element {
  switch (app) {
    case 'lobstack':
      return <LobstackApp front={front} />;
    case 'agents':
      return <AgentsApp front={front} page={page} />;
    case 'files':
      return <FilesApp front={front} />;
    case 'work':
      return <WorkApp front={front} />;
    case 'store':
      return <StoreApp front={front} page={page} />;
    case 'browser':
      return <BrowserApp front={front} />;
    case 'mail':
      return <MailApp front={front} />;
    case 'calendar':
      return <CalendarApp front={front} />;
    case 'code':
      return <CodeApp front={front} />;
    case 'ext':
      return <WebAppWindow front={front} />;
    case 'wallet':
      return <WalletApp front={front} />;
    case 'markets':
      return <MarketsApp front={front} />;
    case 'settings':
      return <SettingsApp front={front} />;
    case 'viewer':
    case 'viewer2':
    case 'viewer3':
    case 'viewer4':
      return <ViewerApp win={app} front={front} />;
    case 'terminal':
      return <TerminalApp front={front} />;
    case 'review':
      return <ReviewApp front={front} />;
  }
}
