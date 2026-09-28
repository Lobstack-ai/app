import { useEffect, useState } from 'react';
import { useActions, useAppState } from './state/app.js';
import { totalPending } from './state/store.js';
import { Rail } from './components/Rail.js';
import { ThreadView } from './components/Thread.js';
import { Drawer } from './components/Drawer.js';
import { Toasts } from './components/Toasts.js';
import { UpdateBanner } from './components/UpdateBanner.js';
import { MissedRoutines } from './components/MissedRoutines.js';
import { CommandPalette } from './components/CommandPalette.js';
import { Menu } from './components/Icon.js';
import { ApprovalInbox } from './views/ApprovalInbox.js';
import { Home } from './views/Home.js';
import { Library } from './views/Library.js';
import { Connectors } from './views/Connectors.js';
import { Skills } from './views/Skills.js';
import { Routines } from './views/Routines.js';
import { Triggers } from './views/Triggers.js';
import { Spend } from './views/Spend.js';
import { Settings } from './views/Settings.js';
import { FirstBot } from './views/FirstBot.js';
import { NewChannel } from './views/NewChannel.js';
import { NewWorkspace } from './views/NewWorkspace.js';
import { ChannelPage } from './views/ChannelPage.js';
import { NotSignedIn } from './views/NotSignedIn.js';
import { DaemonWhy, useInShell } from './components/DaemonWhy.js';
import { displayChannelName } from './lib/channel.js';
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
function Booting({
  failed,
  bootError,
  url,
  onRetry,
}: {
  failed: boolean;
  /** The daemon answered, and said it could not do it. */
  bootError: string | null;
  url: string;
  onRetry: () => void;
}): JSX.Element {
  const [slow, setSlow] = useState(false);
  const inShell = useInShell();

  useEffect(() => {
    if (failed || bootError) return undefined;
    const handle = globalThis.setTimeout(() => setSlow(true), 4000);
    return () => globalThis.clearTimeout(handle);
  }, [failed, bootError]);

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
        <div className="boot">
          <span className="boot__mark" />
          <p className="boot__text">The daemon is running, but it could not open your workspace.</p>
          <pre className="boot__output">{bootError}</pre>
          <p className="boot__detail">
            Nothing has been deleted. Settings &rarr; Data in an earlier version, or the log file
            below, names the files involved.
          </p>
          <DaemonWhy />
          <button type="button" className="btn" onClick={onRetry}>
            Retry
          </button>
        </div>
        <Toasts />
      </div>
    );
  }

  return (
    <div className="app app--booting">
      <div className="boot">
        <span className="boot__mark" />
        {failed ? (
          <>
            <p className="boot__text">
              {inShell
                ? 'The workspace did not start.'
                : 'Can’t reach the workspace. Start the daemon, then retry.'}
            </p>
            {/*
              * The error, not a path to the error.
              *
              * Every version of this screen before this one named a file and
              * stopped. That is a dead end for anyone who is not going to open
              * a terminal -- which is most people, including the person who
              * most needs to send us this text. The shell has already read the
              * daemon's output by the time this renders, so show it.
              */}
            <DaemonWhy />
            <button type="button" className="btn" onClick={onRetry}>
              Retry
            </button>
          </>
        ) : (
          /*
           * Name the address, once it is clearly not going to answer.
           *
           * A spinner that says "Connecting…" and nothing else is
           * indistinguishable from a client dialling an address that does not
           * exist -- which is exactly the bug that put this here. Four seconds
           * of silence is long enough to be worth explaining and short enough
           * that a slow but healthy start still never shows it.
           */
          <>
            <p className="boot__text">Connecting…</p>
            {slow ? <code className="boot__path">{url}</code> : null}
          </>
        )}
      </div>
      <Toasts />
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
  if (state.auth && !state.auth.authenticated) return <NotSignedIn />;

  switch (state.view.kind) {
    case 'home':
      return <Home />;
    case 'library':
      return <Library />;
    case 'approvals':
      return <ApprovalInbox />;
    case 'connectors':
      return <Connectors />;
    case 'skills':
      return <Skills />;
    case 'routines':
      return <Routines />;
    case 'triggers':
      return <Triggers />;
    case 'spend':
      return <Spend />;
    case 'settings':
      return <Settings />;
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

const VIEW_LABEL: Record<string, string> = {
  home: 'Home',
  library: 'Library',
  thread: 'Thread',
  approvals: 'Approvals',
  routines: 'Routines',
  connectors: 'Connectors',
  spend: 'Spend',
  settings: 'Settings',
  first_bot: 'New bot',
  new_channel: 'New channel',
  new_workspace: 'New workspace',
};

/**
 * The phone header.
 *
 * Below 760px the rail is a slide-over rather than a column, so something has
 * to open it and say where you are. It is display:none on a desktop width.
 */
function MobileBar({ onMenu }: { onMenu: () => void }): JSX.Element {
  const state = useAppState();
  const pending = totalPending(state);
  // A channel's label is its name, which no static table can hold. The view is
  // read into a local first: TypeScript drops the narrowing inside the
  // callback otherwise, because `state.view` is a mutable property.
  const view = state.view;
  const channel =
    view.kind === 'channel' ? state.channels.find((c) => c.id === view.channelId) : undefined;
  const label =
    state.view.kind === 'thread'
      ? (state.thread?.title.trim() || 'Thread')
      : channel
        ? displayChannelName(channel.name)
        : (VIEW_LABEL[state.view.kind] ?? 'Workspace');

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

export function App(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [navOpen, setNavOpen] = useState(false);

  // Global keys. Escape is handled by whichever layer is open, outermost last.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        actions.store.setPalette(!actions.store.getSnapshot().paletteOpen);
        return;
      }
      if (e.key === 'Escape') {
        const s = actions.store.getSnapshot();
        if (s.paletteOpen) actions.store.setPalette(false);
        else if (s.drawer) actions.setDrawer(null);
        else setNavOpen(false);
      }
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [actions]);

  if (!state.ready) {
    return (
      <Booting
        failed={state.status === 'failed'}
        bootError={state.bootError}
        url={actions.transport.url}
        onRetry={() => {
          actions.transport.retry();
          void actions.boot();
        }}
      />
    );
  }

  return (
    <div className={`app${navOpen ? ' is-nav-open' : ''}`}>
      <MobileBar onMenu={() => setNavOpen(true)} />
      <div
        className="app__scrim"
        onClick={() => setNavOpen(false)}
        aria-hidden="true"
      />
      <Rail onNavigate={() => setNavOpen(false)} />
      <main className="centre" aria-label="Workspace content">
        <Centre />
        <Drawer />
        <Toasts />
        <UpdateBanner />
        <MissedRoutines />
        <CommandPalette />
      </main>
    </div>
  );
}
