import { useEffect, useState } from 'react';
import { useActions, useAppState } from './state/app.js';
import { totalPending } from './state/store.js';
import { Rail } from './components/Rail.js';
import { ThreadView } from './components/Thread.js';
import { Drawer } from './components/Drawer.js';
import { Toasts } from './components/Toasts.js';
import { CommandPalette } from './components/CommandPalette.js';
import { Menu } from './components/Icon.js';
import { ApprovalInbox } from './views/ApprovalInbox.js';
import { Connectors } from './views/Connectors.js';
import { Routines } from './views/Routines.js';
import { Spend } from './views/Spend.js';
import { Settings } from './views/Settings.js';
import { FirstBot } from './views/FirstBot.js';
import './App.css';

function Centre(): JSX.Element {
  const state = useAppState();
  switch (state.view.kind) {
    case 'approvals':
      return <ApprovalInbox />;
    case 'connectors':
      return <Connectors />;
    case 'routines':
      return <Routines />;
    case 'spend':
      return <Spend />;
    case 'settings':
      return <Settings />;
    case 'first_bot':
      return <FirstBot />;
    case 'thread':
    default:
      return <ThreadView />;
  }
}

const VIEW_LABEL: Record<string, string> = {
  thread: 'Thread',
  approvals: 'Approvals',
  routines: 'Routines',
  connectors: 'Connectors',
  spend: 'Spend',
  settings: 'Settings',
  first_bot: 'New bot',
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
  const label =
    state.view.kind === 'thread'
      ? (state.thread?.title.trim() || 'Thread')
      : (VIEW_LABEL[state.view.kind] ?? 'Workspace');

  return (
    <header className="mbar">
      <button type="button" className="mbar__menu" onClick={onMenu} aria-label="Open navigation">
        <Menu size={16} />
      </button>
      <span className="mbar__title">{label}</span>
      {pending > 0 ? (
        <span className="badge badge--loud" title={`${pending} waiting on you`}>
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
      <div className="app app--booting">
        <div className="boot">
          <span className="boot__mark" />
          <p className="boot__text mono">
            {state.status === 'failed'
              ? 'daemon unreachable — start it, then retry'
              : 'connecting…'}
          </p>
          {state.status === 'failed' ? (
            <button type="button" className="btn" onClick={() => actions.transport.retry()}>
              Retry
            </button>
          ) : null}
        </div>
        <Toasts />
      </div>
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
        <CommandPalette />
      </main>
    </div>
  );
}
