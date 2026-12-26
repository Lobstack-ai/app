import type { ReactNode } from 'react';
import { useAppState } from '../../state/app.js';
import { CONTENT_ID } from '../../lib/keyboardNav.js';
import { NavPanel } from '../../components/NavPanel.js';
import { SharedBanner } from '../../components/SharedBanner.js';
import { TopBar } from '../../components/TopBar.js';
import { CanvasHost } from '../../components/Canvas.js';
import { needsSignIn } from '../../views/NotSignedIn.js';
import { HomePage } from './HomePage.js';

/** Lobstack: talk to agents, answer them, and see what they did. */
export function LobstackApp({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  return (
    <>
      <NavPanel whole dest="home" />
      <main className="os-pane os-pane--lobstack">
        <div className="win__bar os-pane__bar">
          <TopBar />
        </div>
        <div className="os-pane__body centre__view" {...(front ? { id: CONTENT_ID } : {})} tabIndex={-1}>
          <SharedBanner />
          {state.view.kind === 'home' && !needsSignIn(state.auth) ? <HomePage /> : page}
        </div>
      </main>
      <CanvasHost />
    </>
  );
}
