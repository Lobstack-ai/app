import { useState } from 'react';
import type { AuthStatus } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Refresh, Spinner } from '../components/Icon.js';
import { Collapsible } from '../components/Collapsible.js';
import { LobstackSignIn } from '../components/LobstackSignIn.js';
import { ProviderPanel } from '../components/ProviderPanel.js';
import { Orb } from '../components/Orb.js';
import { engineLabel } from '../lib/provider.js';
import './views.css';

/**
 * Whether the sign-in gate stands in front of the workspace.
 *
 * Only on a definite "no": before the first answer (`auth` null) the app shows
 * the workspace rather than flashing the gate, and the mock engine reports
 * itself signed in, so a demo or a test never meets this screen.
 */
export function needsSignIn(auth: AuthStatus | null | undefined): boolean {
  return auth != null && !auth.authenticated;
}

/**
 * The first screen on a machine that has never signed in.
 *
 * Before this, a workspace with no credential looked completely normal. You
 * could open a bot, type a message, and watch the run fail with whatever the
 * engine said — which reads as "this app is broken", not as "you need to sign
 * in". So this stands in front of the workspace instead.
 *
 * ONE BUTTON FIRST
 *
 * The Lobstack Gateway is the default engine, and "Log In with Lobstack" is
 * the whole of setting it up: the browser opens, the person signs in or signs
 * up, compares a code, and presses Connect. Nothing to install, no key to
 * mint. So that button leads, alone, with the one line about what it costs.
 *
 * THE OTHER WAYS ARE STILL HERE
 *
 * GitHub Copilot and your own vendor key remain real choices, and the gate
 * gates Settings too — so the full picker is on this screen, folded under
 * "Other ways to run your bots". It opens by itself when this install is
 * already on one of those engines (an install from before 0.7 stays on
 * Copilot), because then the panel is where the engine's own words about what
 * went wrong are quoted, and folding them away would hide the answer.
 *
 * It is deliberately not dismissable. Everything past this point needs a model.
 */
export function NotSignedIn(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [checking, setChecking] = useState(false);
  // "Use an API key instead", from a sign-in that failed: open the other ways.
  const [showOther, setShowOther] = useState(false);
  const engine = state.engine;
  const onOther = engine === 'copilot' || engine === 'byok';
  // The mark rests until the browser is open, then works while the account
  // does -- the same orb the website shows on /login.
  const opening = state.engineSignIn.kind === 'starting' || state.engineSignIn.kind === 'waiting';

  return (
    <div className="page page--narrow">
      <header className="page__head">
        <Orb size={64} state={opening ? 'working' : 'idle'} className="gate__orb" />
        <h1 className="page__title">Log In to start</h1>
        <p className="page__sub">
          Your agents need an AI engine to think with. Log In with Lobstack and they run on the Lobstack Gateway, with
          every turn metered on your account and itemised in the Console.
        </p>
      </header>

      <div className="page__body page__body--narrow">
        <LobstackSignIn variant="hero" onUseKey={() => setShowOther(true)} />

        {onOther ? (
          <p className="hint hint--strong">
            This install runs on {engineLabel(engine)}, and it isn’t signed in yet. Fix that below, or sign in with
            Lobstack to switch to the Gateway.
          </p>
        ) : null}

        <Collapsible
          // Remounted open when asked for: the disclosure keeps its own state.
          key={showOther ? 'asked' : 'default'}
          label="Other ways to run your agents"
          summary="GitHub Copilot, your own key"
          defaultOpen={onOther || showOther}
        >
          <ProviderPanel title="" signIn={false} />
          <div className="gate__actions">
            <button
              type="button"
              className="btn"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                void actions.refreshAuth().finally(() => setChecking(false));
              }}
            >
              {checking ? <Spinner /> : <Refresh />}
              {checking ? 'Checking…' : 'Check again'}
            </button>
          </div>
          <p className="hint">
            Want to look around first? Start the daemon with <code>--engine=mock</code> and everything works without a
            credential and without charges — the same product, with a local engine that behaves like the real one but
            does not call a model.
          </p>
        </Collapsible>
      </div>
    </div>
  );
}
