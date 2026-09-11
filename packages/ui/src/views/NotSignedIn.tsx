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
 *   2. Give the exact command, because the sign-in lives outside this window --
 *      in the engine's own CLI, or in the Console -- and there is no way for
 *      this window to do it for you.
 *   3. Show what the engine actually said. `auth.detail` is the difference
 *      between "not signed in" and "your token expired" and "this host is
 *      unreachable", and hiding it behind a generic message helps nobody.
 *
 * IT MUST MATCH THE ENGINE THAT IS ACTUALLY RUNNING
 *
 * There are two now. This screen said "Your bots run on GitHub Copilot" and
 * gave the Copilot CLI's login regardless, so a daemon started with
 * `--engine=lobstack` and no key put up a page of instructions that could not
 * possibly fix it: install a CLI, sign in to a service, come back, still
 * blocked. A gate that sends you somewhere irrelevant is worse than no gate,
 * because you believe you followed it.
 *
 * `engine` comes from the same bootstrap payload as `auth`, so the copy below is
 * chosen by what the daemon is really running rather than by what it shipped
 * with. An unknown engine falls back to Copilot's wording, which is the default.
 *
 * It is deliberately not dismissable. Everything past this point needs a model.
 */
export function NotSignedIn(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [checking, setChecking] = useState(false);
  const detail = state.auth?.detail?.trim();
  const gateway = state.engine === 'lobstack';

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Sign in to continue</h1>
        <p className="page__sub">
          {gateway
            ? 'Your bots run on the Lobstack Gateway, and this machine has no key for it yet. Nothing else here works until it does.'
            : 'Your bots run on GitHub Copilot, and this machine is not signed in to it yet. Nothing else here works until it is.'}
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
          {gateway ? (
            <ol className="gate__steps">
              <li>
                <strong>A Lobstack account with a payment method.</strong> This is the part that
                costs money, and unlike the Copilot engine it is ours: every turn your bots take is
                an ordinary Gateway call, priced and metered on your org and itemised in the
                Console.
              </li>
              <li>
                <strong>An API key.</strong> Mint one in the Console under API keys. Inference is
                the only scope it needs; add <code>usage:read</code> if you also want this app to
                read your usage.
              </li>
              <li>
                <strong>Give the daemon the key and restart it.</strong> There is no field in this
                window for it yet — the key is read at startup, from the environment or a flag:
                <code className="gate__cmd">LOBSTACK_API_KEY=lsk_live_… pnpm daemon --engine=lobstack</code>
                Nothing is stored by this app; the daemon holds it in memory for as long as it runs.
              </li>
              <li>
                <strong>Come back here and check again.</strong>
              </li>
            </ol>
          ) : (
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
          )}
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
