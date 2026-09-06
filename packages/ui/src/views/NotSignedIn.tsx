import { useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { Refresh, Spinner } from '../components/Icon.js';
import './views.css';

/**
 * The first screen on a machine that has never signed in.
 *
 * Before this, a workspace with no credential looked completely normal. You
 * could open a bot, type a message, and watch the run fail with whatever the
 * engine said — which reads as "this app is broken", not as "you need to sign
 * in". The one place that knew the truth was a row in Settings, four clicks
 * away, that nobody would think to look at.
 *
 * So this stands in front of the workspace instead. Three things it has to do,
 * in order of how often they are got wrong:
 *
 *   1. Say what is actually needed, including the part that costs money. A
 *      Copilot subscription is a real precondition and finding that out after
 *      installing is a bad way to find out.
 *   2. Give the exact command, because the sign-in lives in the engine's own
 *      CLI and there is no way for this window to do it for you.
 *   3. Show what the engine actually said. `auth.detail` is the difference
 *      between "not signed in" and "your token expired" and "this host is
 *      unreachable", and hiding it behind a generic message helps nobody.
 *
 * It is deliberately not dismissable. Everything past this point needs a model.
 */
export function NotSignedIn(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [checking, setChecking] = useState(false);
  const detail = state.auth?.detail?.trim();

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Sign in to continue</h1>
        <p className="page__sub">
          Your bots run on GitHub Copilot, and this machine is not signed in to it yet. Nothing
          else here works until it is.
        </p>
      </header>

      <div className="page__body page__body--narrow">
        {detail ? (
          <div className="gate__said">
            {/* What the engine said, verbatim. Usually "Not signed in to GitHub
                Copilot", sometimes something far more useful. */}
            <span className="gate__said-label">The engine says</span>
            <code className="gate__said-text">{detail}</code>
          </div>
        ) : null}

        <section className="block">
          <h2 className="sect-title block__title">What you need</h2>
          <ol className="gate__steps">
            <li>
              <strong>A GitHub Copilot subscription.</strong> Individual, Business or Enterprise —
              any of them. This is the part that costs money, and it is not ours: you are billed by
              GitHub, and what you spend here comes out of that allowance.
            </li>
            <li>
              <strong>The Copilot CLI, signed in.</strong> Install it and run its login once:
              <code className="gate__cmd">npm install -g @github/copilot</code>
              <code className="gate__cmd">copilot</code>
              Sign in when it asks. The credential it stores is the one this app reads — there is no
              second login, and this window never sees your password or your token.
            </li>
            <li>
              <strong>Come back here and check again.</strong>
            </li>
          </ol>
        </section>

        <div className="gate__actions">
          <button
            type="button"
            className="btn btn--primary btn--tall"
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
          Want to look around first? Start the daemon with <code>--engine=mock</code> and everything
          works without a credential and without charges — the same product, with a local engine
          that behaves like the real one but does not call a model.
        </p>
      </div>
    </div>
  );
}
