import { useEffect, useState, type ReactNode } from 'react';
import { useActions, useAppState } from './state/app.js';
import { activeBotId, botById, channelById, totalPending, waitingCount, type AppState } from './state/store.js';
import { Rail } from './components/Rail.js';
import { ThreadView } from './components/Thread.js';
import { Drawer } from './components/Drawer.js';
import { CanvasHost } from './components/Canvas.js';
import { HelpRequests } from './components/canvas/HelpRequests.js';
import { LoginRequestsListener } from './components/SecureForm.js';
import { SecureRequestsListener } from './components/CredentialForms.js';
import { ComputerBar } from './components/ComputerBar.js';
import { Toasts } from './components/Toasts.js';
import { UpdateBanner } from './components/UpdateBanner.js';
import { MissedRoutines } from './components/MissedRoutines.js';
import { SharedBanner } from './components/SharedBanner.js';
import { ShareDialogHost } from './components/ShareDialog.js';
import { SharedHistoryHost } from './components/SharedLine.js';
import { CommandPalette } from './components/CommandPalette.js';
import { TopBar, TopBarProvider, TopBarSlot, goToPlace } from './components/TopBar.js';
import { runMenuCommand } from './lib/menuCommands.js';
import { Menu } from './components/Icon.js';
import { ApprovalInbox } from './views/ApprovalInbox.js';
import { Home } from './views/Home.js';
import { Library } from './views/Library.js';
import { AppsHost, AppsPage } from './views/apps/AppsWindow.js';
import { Automations } from './views/Triggers.js';
import { Spend } from './views/Spend.js';
import { RunView } from './views/RunView.js';
import { AgentsPage } from './views/Agents.js';
import { TeamsPage } from './views/Teams.js';
import { SettingsWindow } from './views/Settings.js';
import { FirstBot, startJobAgent } from './views/FirstBot.js';
import { starterJob } from './lib/starterJobs.js';
import { NewChannel } from './views/NewChannel.js';
import { NewWorkspace } from './views/NewWorkspace.js';
import { ChannelPage } from './views/ChannelPage.js';
import { NotSignedIn, needsSignIn } from './views/NotSignedIn.js';
import { BootFailure } from './components/BootFailure.js';
import type { ConnectionStatus } from './client/transport.js';
import { ReportDialog, ReportHost } from './components/ReportDialog.js';
import type { ReportContext } from '@harness/core';
import { displayChannelName } from './lib/channel.js';
import { VIEW_LABEL, pageLabel } from './lib/breadcrumb.js';
import { isMacPlatform, isTypingTarget, matchShortcut } from './lib/shortcuts.js';
import { CornerButtons, TitleBar } from './components/TitleBar.js';
import { ShortcutsSheet } from './components/ShortcutsSheet.js';
import { shortcutsSheet } from './lib/shortcutsSheet.js';
import { isDesktopShell } from './lib/platform.js';
import { restoreZoom, zoomIn, zoomOut, zoomReset } from './lib/zoom.js';
import { railState } from './lib/railState.js';
import { isTerminalToggle, terminalState } from './lib/terminalState.js';
import { toggleCanvas } from './lib/codeContext.js';
import { TerminalPanel } from './components/TerminalPanel.js';
import { Desktop } from './desktop/Desktop.js';
import { LockScreen } from './desktop/shell/LockScreen.js';
import './desktop/prototype.css';
import './desktop/os.css';
import { Setup } from './desktop/Setup.js';
import { setupAgain, useSetupAgain } from './desktop/setupAgain.js';
import { ReceiptsPage } from './desktop/os/ReceiptsPage.js';
import { WorkApp } from './desktop/os/WorkApp.js';
import { useLayout } from './desktop/useDesktop.js';
import { FirstRun } from './mobile/FirstRun.js';
import { Narrow } from './mobile/Narrow.js';
import { Welcome } from './components/Welcome.js';
import { navHistory, placeKey, type Place } from './lib/navHistory.js';
import { CONTENT_ID, cycleRegion, navKeyOf, nextNeedingAgent, regionKeysBlocked, skipToContent, stepAgent } from './lib/keyboardNav.js';
import { LobstackMark } from './components/LobstackMark.js';
import './App.css';

/**
 * Before the workspace exists.
 *
 * The failure copy used to be "Can't reach the daemon. Start it, then retry."
 * -- an instruction only somebody with this repository checked out can follow.
 * In a packaged app the daemon is started by the app itself, so if it is not
 * running the user has nothing to start; what they need is the log file, which
 * the shell can name even though nothing else came up.
 */
/**
 * What the boot screen says while it waits, in the order a start goes
 * through: the window is up and dialling the background service (Starting),
 * it has been a moment and is still dialling (Connecting), or the service
 * answered and the workspace is loading (Opening your workspace). Exported
 * for its test.
 */
export function bootStage(status: ConnectionStatus, elapsedMs: number): string {
  if (status === 'open') return 'Opening your workspace';
  if (status === 'reconnecting') return 'Connecting';
  return elapsedMs < 1500 ? 'Starting' : 'Connecting';
}

/** How long a start may take before the screen stops waiting and says so. */
export const BOOT_GIVE_UP_MS = 15_000;

/** The mark, quiet while it waits. The line under it says what is happening. */
function BootMark({ resting }: { resting: boolean }): JSX.Element {
  return <LobstackMark size={64} className={`boot__mark${resting ? ' is-resting' : ''}`} />;
}

function Booting({
  failed,
  bootError,
  status,
  url,
  onRetry,
}: {
  failed: boolean;
  /** The connection to the background service, for the stage line. */
  status: ConnectionStatus;
  /** The daemon answered, and said it could not do it. */
  bootError: string | null;
  url: string;
  onRetry: () => void;
}): JSX.Element {
  const [slow, setSlow] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  /*
   * Fifteen seconds with no answer is not "still connecting": stop waiting,
   * say so plainly and offer Try again. It used to say "Connecting…"
   * forever, with a raw ws:// address under it.
   */
  const [gaveUp, setGaveUp] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [report, setReport] = useState<ReportContext | null>(null);
  const reportDialog = report ? <ReportDialog context={report} onClose={() => setReport(null)} /> : null;

  useEffect(() => {
    if (failed || bootError) return undefined;
    const started = Date.now();
    const handle = globalThis.setTimeout(() => setSlow(true), 4000);
    const late = globalThis.setTimeout(() => setGaveUp(true), BOOT_GIVE_UP_MS);
    // Once, to move the stage line from Starting to Connecting; nothing else ticks.
    const stage = globalThis.setTimeout(() => setElapsed(Date.now() - started), 1600);
    return () => {
      globalThis.clearTimeout(handle);
      globalThis.clearTimeout(late);
      globalThis.clearTimeout(stage);
    };
  }, [failed, bootError, attempt]);
  const down = failed || gaveUp;

  /*
   * Two different failures, and only one of them is "nothing is listening".
   *
   * `bootError` means the daemon IS there and told us why it cannot serve a
   * workspace -- which is now a reachable state, because a workspace that
   * will not open no longer takes the daemon down with it. Showing "can't
   * reach the workspace" over the top of a perfectly good socket would be the
   * same lie this whole change is about, one layer up.
   */
  if (bootError && !failed) {
    return (
      <div className="app app--booting">
        <CornerButtons />
        <BootFailure kind="workspace" message={bootError} url={url} onRetry={onRetry} onReport={setReport} />
        <Toasts />
        {reportDialog}
      </div>
    );
  }

  if (down) {
    return (
      <div className="app app--booting">
        <CornerButtons />
        <BootFailure
          kind="unreachable"
          url={url}
          onReport={setReport}
          onRetry={() => {
            setGaveUp(false);
            setSlow(false);
            setElapsed(0);
            setAttempt((n) => n + 1);
            onRetry();
          }}
        />
        <Toasts />
        {reportDialog}
      </div>
    );
  }

  return (
    <div className="app app--booting">
        <CornerButtons />
      <div className="boot boot--wait">
        <BootMark resting={false} />
        {/*
          * A calm line that moves through the real stages, not a spinner.
          * Four seconds in, the address it is dialling is one press away:
          * a spinner that says only "Connecting…" can't be told apart from
          * a client dialling an address that doesn't exist.
          */}
        <p className="boot__stage" role="status" aria-live="polite">
          {bootStage(status, elapsed)}
        </p>
        {slow ? (
          <details className="boot__details">
            <summary>Taking longer than usual</summary>
            <code className="boot__path">{url}</code>
          </details>
        ) : null}
      </div>
      <Toasts />
      {reportDialog}
    </div>
  );
}

function Centre(): JSX.Element {
  const state = useAppState();

  /*
   * No credential, no workspace.
   *
   * This sits in front of every view rather than beside them, because there is
   * nothing useful to do here without a model: a bot you can open and message
   * and watch fail is a worse first impression than a screen that says what is
   * missing. The mock engine reports itself authenticated, so this never
   * appears in a demo or a test.
   */
  if (needsSignIn(state.auth)) return <NotSignedIn />;

  // Connectors and Skills are the Store now (views/apps). The
  // old Runs, Performance, Background tasks, Events and Tables kinds land on
  // their merged pages in the store (landingFor), so they never get here.
  return page(state);
}

function page(state: AppState): JSX.Element {
  switch (state.view.kind) {
    case 'home':
      return <Home />;
    case 'library':
      return <Library />;
    case 'approvals':
      return <ApprovalInbox />;
    case 'routines':
    /* Fallbacks only: the store lands these on Automations, Spend and Library (landingFor). */
    case 'triggers':
      return <Automations />;
    case 'spend':
    case 'performance':
    case 'jobs':
    case 'runs':
      return <Spend />;
    case 'run':
      return <RunView runId={state.view.runId} />;
    case 'tables':
      return <Library />;
    case 'agents':
    case 'agent':
      return <AgentsPage />;
    case 'receipts':
      return <InPage><ReceiptsPage front={false} /></InPage>;
    case 'work':
      return <InPage><WorkApp front={false} page={null} /></InPage>;
    case 'teams':
      return <TeamsPage />;
    /* Settings is a dialog over the view (SettingsWindow below); the store
       never makes it the view, so this is only a fallback. */
    case 'settings':
    /* The old Connectors and Skills kinds become `apps` in the store; only a fallback. */
    case 'connectors':
    case 'skills':
      return <Home />;
    case 'apps':
      return <AppsPage />;
    case 'first_bot':
      return <FirstBot />;
    case 'new_channel':
      return <NewChannel />;
    case 'new_workspace':
      return <NewWorkspace />;
    case 'channel':
      return <ChannelPage channelId={state.view.channelId} />;
    case 'thread':
    default:
      return <ThreadView />;
  }
}

/** One element for every window: the page each shows comes from its own place, not from here. */
const PAGE = <Centre />;

/** One of LobstackOS's own pages, on a screen too narrow for windows. */
function InPage({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="lobos os-inpage">
      <div className="p-stage">{children}</div>
    </div>
  );
}

/**
 * What the history and the palette's Recent group call where you are.
 *
 * A thread's label is its title, which arrives after the first reply; the
 * history refreshes the label of the entry it is already on, so a thread
 * opened as "New conversation" is listed under its real name a moment later.
 */
function placeFor(state: AppState): Place {
  const view = state.view;
  const key = placeKey(view);
  if (view.kind === 'thread') {
    const thread = state.thread;
    const channel = channelById(state, thread?.channelId);
    const bot = botById(state, thread?.botId);
    return {
      key,
      view,
      label: thread?.title.trim() || 'New conversation',
      ...(channel && channel.kind === 'channel'
        ? { hint: displayChannelName(channel.name) }
        : bot
          ? { hint: bot.name, botId: bot.id }
          : {}),
    };
  }
  if (view.kind === 'channel') {
    const channel = channelById(state, view.channelId);
    return { key, view, label: channel ? displayChannelName(channel.name) : 'Team', hint: 'Team' };
  }
  return { key, view, label: VIEW_LABEL[view.kind] };
}

/**
 * The phone header.
 *
 * Below 760px the side navigation is a slide-over rather than two columns, so something has
 * to open it and say where you are. It is display:none on a desktop width.
 */
function MobileBar({ onMenu }: { onMenu: () => void }): JSX.Element {
  const state = useAppState();
  const pending = totalPending(state);
  // The last crumb of the top bar's trail: a thread's title, a channel's
  // name, or the view's own name from the one table that lists them all.
  const label = pageLabel(state);

  return (
    <header className="mbar">
      <button type="button" className="mbar__menu" onClick={onMenu} aria-label="Open navigation">
        <Menu size={16} />
      </button>
      <span className="mbar__title">{label}</span>
      {pending > 0 ? (
        <span className="badge" title={`${pending} waiting on you`}>
          {pending}
        </span>
      ) : null}
    </header>
  );
}

/**
 * The app, and the lock screen over it. The app stays as it was behind it, so
 * a draft is still there afterwards; it can't be reached, and the service
 * answers it nothing until the lock is open (server lock.ts).
 */
export function App(): JSX.Element {
  const { locked } = useAppState();
  const actions = useActions();
  useEffect(
    () =>
      actions.listen('lock.changed', ({ locked: now }) => {
        // Opened in another window: catch up on what was missed.
        if (!now && actions.store.getSnapshot().locked) void actions.boot();
      }),
    [actions],
  );
  return (
    <>
      <div className="os-behind" {...(locked ? { inert: '', 'aria-hidden': true } : {})}>
        <Unlocked />
      </div>
      {locked ? (
        <div className="lobos os-locked">
          <div className="p-stage">
            <LockScreen />
          </div>
        </div>
      ) : null}
    </>
  );
}

function Unlocked(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [navOpen, setNavOpen] = useState(false);
  const layout = useLayout();
  const desktop = layout === 'windows';
  const again = useSetupAgain() && desktop;

  // Global keys. Escape is handled by whichever layer is open, outermost last.
  // Everything but ⌘K and Escape is in lib/shortcuts.ts, which also decides
  // that none of them fires while you are typing.
  useEffect(() => {
    const mac = isMacPlatform();
    const onKey = (e: KeyboardEvent): void => {
      // Ctrl+` toggles the terminal on every platform, even from inside one,
      // the way VS Code and Cursor do; checked before "is this a typing target".
      if (isTerminalToggle(e)) {
        e.preventDefault();
        terminalState.toggle();
        return;
      }
      /*
       * UX 22: F6 round the sidebar, the page and the message box; Alt+↑/↓
       * (⌥ on a Mac) the agent above or below; Alt+Shift+↓ the next one
       * waiting on you. lib/keyboardNav.ts leaves Alt+arrows alone in a text
       * box, a list or a dialog, where they already mean something.
       */
      const nav = navKeyOf(e);
      if (nav === 'nextRegion' || nav === 'prevRegion') {
        // Nothing while a modal is open: F6 must not take focus out from under it.
        const s = actions.store.getSnapshot();
        const over = {
          palette: s.paletteOpen,
          settings: s.settings !== null,
          appsOver: s.apps !== null && s.view.kind !== 'apps',
          shortcutsSheet: shortcutsSheet.isOpen(),
        };
        if (regionKeysBlocked(over)) {
          e.preventDefault();
          return;
        }
        if (cycleRegion(nav === 'nextRegion' ? 1 : -1)) e.preventDefault();
        return;
      }
      if (nav) {
        const s = actions.store.getSnapshot();
        if (s.paletteOpen || s.settings || shortcutsSheet.isOpen()) return;
        e.preventDefault();
        const ids = s.bots.filter((b) => !b.archived).map((b) => b.id);
        // The agent whose own conversation is open; in a team's, nobody's.
        const inTeam = s.thread ? channelById(s, s.thread.channelId)?.kind === 'channel' : false;
        const current = inTeam ? null : activeBotId(s);
        const to =
          nav === 'nextNeedsYou'
            ? nextNeedingAgent(ids, current, (id) => waitingCount(s, id))
            : stepAgent(ids, current, nav === 'nextAgent' ? 1 : -1);
        if (to && to !== current) void actions.openBot(to);
        else if (nav === 'nextNeedsYou' && !to) actions.store.toast('info', 'No agent is waiting on you.');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        actions.store.setPalette(!actions.store.getSnapshot().paletteOpen);
        return;
      }
      // The menu's own keys that are not in the shortcut table: zoom (the
      // shell's, so only in the desktop app; a tab has the browser's) and the
      // shortcuts sheet. Shift is allowed so ⌘+ works where + needs it.
      const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (mod && !e.altKey && !isTypingTarget(e.target)) {
        if (isDesktopShell() && (e.key === '=' || e.key === '+')) {
          e.preventDefault();
          void zoomIn();
          return;
        }
        if (isDesktopShell() && e.key === '-') {
          e.preventDefault();
          void zoomOut();
          return;
        }
        if (isDesktopShell() && e.key === '0') {
          e.preventDefault();
          void zoomReset();
          return;
        }
        if (e.key === '/') {
          e.preventDefault();
          shortcutsSheet.open();
          return;
        }
      }
      const hit = matchShortcut(e, mac);
      if (hit) {
        e.preventDefault();
        switch (hit) {
          case 'home':
            actions.setView({ kind: 'home' });
            break;
          case 'library':
            actions.setView({ kind: 'library' });
            break;
          case 'approvals':
            actions.setView({ kind: 'approvals' });
            break;
          case 'rail':
            railState.toggle();
            break;
          case 'settings':
            if (actions.store.getSnapshot().settings) actions.store.closeSettings();
            else actions.setView({ kind: 'settings' });
            break;
          case 'drawer':
            actions.setDrawer(null);
            break;
          case 'canvas':
            toggleCanvas(actions.store.getSnapshot());
            break;
          /* The File menu's keys (UX 11), through the same command the menu runs. */
          case 'newConversation':
            void runMenuCommand('file.newThread', { actions });
            break;
          case 'newAgent':
            void runMenuCommand('file.newBot', { actions });
            break;
          case 'back': {
            const place = navHistory.back();
            if (place) goToPlace(actions, place);
            break;
          }
          case 'forward': {
            const place = navHistory.forward();
            if (place) goToPlace(actions, place);
            break;
          }
          default:
        }
        return;
      }
      if (e.key === 'Escape') {
        const s = actions.store.getSnapshot();
        if (s.paletteOpen) actions.store.setPalette(false);
        else if (s.settings) actions.store.closeSettings();
        /* Focus can be outside the window (a pressed button that went away): the sheet first, then the window. */
        else if (s.apps?.sheet) actions.store.setAppsSheet(null);
        else if (s.apps && s.view.kind === 'apps' && s.apps.page) actions.store.setAppsPage(null);
        else if (s.apps && s.view.kind !== 'apps') actions.store.closeApps();
        else if (s.drawer) actions.setDrawer(null);
        else if (railState.getSnapshot().peek) railState.peekAt(null);
        else setNavOpen(false);
      }
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [actions]);

  /*
   * A sign-in Lobstack started in the terminal panel (Settings › Runtime's
   * Sign in, or the card in a conversation) brings the panel up on it. The
   * panel listens only while it is open, so without this the login ran in a
   * shut panel and the press looked like nothing (0.11.32 on Windows).
   */
  useEffect(
    () =>
      actions.listen('terminal.opened', ({ terminal }) => {
        if (terminal.signIn) terminalState.show(terminal.terminalId);
      }),
    [actions],
  );

  // The zoom the person last chose, put back once the shell is there.
  useEffect(() => {
    if (isDesktopShell()) void restoreZoom();
  }, []);

  // Every arrival goes into the history ⌘[ and ⌘] walk. A workspace switch
  // starts it again: nothing in the old one can be opened from the new.
  useEffect(() => {
    navHistory.clear();
  }, [state.activeWorkspaceId]);
  const place = state.ready ? placeFor(state) : null;
  useEffect(() => {
    if (place) navHistory.visit(place);
    // The place's own fields are the dependency; `place` is a new object on
    // every render.
  }, [place?.key, place?.label, place?.hint]);

  if (!state.ready) {
    return (
      <Booting
        failed={state.status === 'failed'}
        bootError={state.bootError}
        status={state.status}
        url={actions.transport.url}
        onRetry={() => {
          actions.transport.retry();
          void actions.boot();
        }}
      />
    );
  }

  /*
   * The welcome, once, on a workspace that has never had an agent
   * (lib/uiMode.ts). The whole window, under the title bar: one question,
   * six jobs, and the way to a whole team. Before the Log In gate too -- it is about
   * what the app is, and asks for nothing.
   */
  if (again || (state.welcomeDue && state.bots.length === 0)) {
    const first = {
      onDone: () => {
        setupAgain(false);
        actions.finishWelcome();
        actions.setView({ kind: 'home' });
      },
      onStartJob: async (jobId: string) => {
        // Its conversation opens with the first task typed in the box (startJobAgent).
        const job = starterJob(jobId);
        if (!job) return { ok: false as const, message: 'That background task is not on the list any more.' };
        const made = await startJobAgent(actions, job);
        if (made.ok) actions.finishWelcome();
        return made;
      },
      onTeams: () => {
        // "Or set up a whole team": the team setup that already exists (views/NewChannel.tsx).
        actions.finishWelcome();
        actions.setView({ kind: 'new_channel' });
      },
      onLostError: (message: string) => actions.store.toast('error', message),
    };
    return (
      <div className="shell">
        {desktop ? null : <TitleBar />}
        {desktop ? <Setup {...first} /> : layout === 'phone' ? <FirstRun {...first} /> : <Welcome {...first} />}
        <Toasts />
      </div>
    );
  }

  /* What sits over the page, whichever way it is laid out. */
  const layers = (
    <>
      <Drawer />
      {layout === 'phone' || desktop ? null : <Toasts />}
      <ReportHost />
      <UpdateBanner />
      <MissedRoutines />
      <ShareDialogHost />
      <SharedHistoryHost />
      {desktop ? null : <CommandPalette />}
      {desktop ? null : <ShortcutsSheet />}
    </>
  );
  const listeners = (
    <>
      <HelpRequests watch={!desktop} />
      <LoginRequestsListener />
      <SecureRequestsListener />
    </>
  );

  return (
    <div className="shell">
    {/* UX 22: the window's first Tab stop, seen only when it has focus. */}
    <a
      className="skip-link"
      href={`#${CONTENT_ID}`}
      onClick={(e) => {
        e.preventDefault();
        skipToContent();
      }}
    >
      Skip to content
    </a>
    {desktop ? (
      <Desktop page={PAGE}>
        {layers}
        {listeners}
      </Desktop>
    ) : layout === 'phone' ? (
      <>
        <TitleBar />
        <ComputerBar />
        <TopBarProvider>
          <Narrow page={PAGE} controls={<TopBarSlot className="os-slot os-old" />}>
            {layers}
            {listeners}
            <CanvasHost />
          </Narrow>
        </TopBarProvider>
        <SettingsWindow />
        <AppsHost />
      </>
    ) : (
      <>
    <TitleBar />
    <ComputerBar />
    <div className={`app${navOpen ? ' is-nav-open' : ''}`}>
      <MobileBar onMenu={() => setNavOpen(true)} />
      <div
        className="app__scrim"
        onClick={() => setNavOpen(false)}
        aria-hidden="true"
      />
      <Rail onNavigate={() => setNavOpen(false)} />
      <main className="centre" aria-label="Workspace content">
        <TopBarProvider>
          <TopBar />
          {/* Where Skip to content and F6 land: the page, so the next Tab is its first control. */}
          <div className="centre__view" id={CONTENT_ID} tabIndex={-1}>
            <SharedBanner />
            {PAGE}
          </div>
          <TerminalPanel />
        </TopBarProvider>
        {layers}
      </main>
      <CanvasHost />
      {listeners}
    </div>
    <SettingsWindow />
    <AppsHost />
      </>
    )}
    </div>
  );
}
