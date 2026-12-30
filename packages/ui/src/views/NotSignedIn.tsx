import { useState } from 'react';
import type { AuthStatus } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Refresh, Spinner } from '../components/Icon.js';
import { Collapsible } from '../components/Collapsible.js';
import { LobstackSignIn } from '../components/LobstackSignIn.js';
import { ProviderPanel } from '../components/ProviderPanel.js';
import { LobstackMark } from '../components/LobstackMark.js';
import { engineLabel } from '../lib/provider.js';
import { modelOf, useModels } from '../desktop/models.js';
import './views.css';

/**
 * Whether the sign-in gate stands in front of the workspace.
 *
 * Only on a definite "no": before the first answer (`auth` null) the app shows
 * the workspace rather than flashing the gate, and the mock engine reports
 * itself signed in, so a demo or a test never meets this screen. Never for a
 * model on this computer: there is nothing to sign in to, and a model still
 * loading is not a reason to hide the workspace.
 */
export function needsSignIn(auth: AuthStatus | null | undefined): boolean {
  return auth != null && auth.method !== 'local' && !auth.authenticated;
}

/** Nothing here can run an agent: no Lobstack login, and no plan, key or model of the person's own either. Only once that is known. */
export function useNoAccount(): boolean {
  const { auth } = useAppState();
  const v = useModels();
  return needsSignIn(auth) && v !== null && modelOf(v, v.default).pays === null;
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

  return (
    <div className="page page--reading">
      <header className="page__head">
        <span className="gate__lob">
          <LobstackMark size={48} />
        </span>
        <h1 className="page__title">Log In to start</h1>
        <p className="page__sub">
          Your agents need an AI account to think with. Log In with Lobstack and that is all the setup there is:
          every turn is metered on your Lobstack account, and you can see each one in the Console.
        </p>
      </header>

      <div className="page__body page__body--narrow">
        <LobstackSignIn variant="hero" onUseKey={() => setShowOther(true)} />

        {onOther ? (
          <p className="hint hint--strong">
            This install runs on {engineLabel(engine)}, and it isn’t logged in yet. Fix that below, or Log In with
            Lobstack to switch.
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
            For developers: start the app with <code>--engine=mock</code> to look around without an account or charges.
            It behaves like the real thing, but no AI model is called.
          </p>
        </Collapsible>
      </div>
    </div>
  );
}
