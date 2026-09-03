import { useEffect } from 'react';
import { useActions, useAppState } from './state/app.js';
import { Rail } from './components/Rail.js';
import { ThreadView } from './components/Thread.js';
import { Drawer } from './components/Drawer.js';
import { Toasts } from './components/Toasts.js';
import { CommandPalette } from './components/CommandPalette.js';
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

export function App(): JSX.Element {
  const state = useAppState();
  const actions = useActions();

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
          <p className="boot__text">
            {state.status === 'failed'
              ? 'The daemon is not running. Start it, then press retry.'
              : 'Connecting…'}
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
    <div className="app">
      <Rail />
      <main className="centre" aria-label="Workspace content">
        <Centre />
        <Drawer />
        <Toasts />
        <CommandPalette />
      </main>
    </div>
  );
}
