import { useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { Refresh, Spinner } from '../components/Icon.js';
import { ProviderPanel } from '../components/ProviderPanel.js';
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
 *   2. Let you fix it from here. This is the change: the picker is on this
 *      screen, not behind it.
 *   3. Show what the engine actually said. `auth.detail` is the difference
 *      between "not signed in" and "your token expired" and "this host is
 *      unreachable", and hiding it behind a generic message helps nobody. The
 *      panel quotes it, so the quote and the control that answers it are one
 *      block rather than two.
 *
 * IT MUST NOT BE A DEAD END
 *
 * This screen gates the whole app — Settings included. So for as long as the
 * only way to choose an engine was a launch flag, everything it said was
 * advice about a terminal: install a CLI, export a variable, restart the
 * daemon. Someone running a packaged build has no terminal in the story and no
 * flag to pass; the honest reading of the old screen was "you cannot fix this
 * from here", and it was correct. `provider.set` is what made it wrong, and
 * the picker below is what makes it visibly wrong.
 *
 * IT MUST MATCH THE ENGINE THAT IS ACTUALLY RUNNING
 *
 * There are three now. This screen said "Your bots run on GitHub Copilot" and
 * gave the Copilot CLI's login regardless, so a daemon started with
 * `--engine=lobstack` and no key put up a page of instructions that could not
 * possibly fix it. A gate that sends you somewhere irrelevant is worse than no
 * gate, because you believe you followed it.
 *
 * `engine` comes from the same bootstrap payload as `auth`, so the copy below
 * is chosen by what the daemon is really running. An unknown engine falls back
 * to Copilot's wording, which is the default.
 *
 * It is deliberately not dismissable. Everything past this point needs a model.
 */
export function NotSignedIn(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [checking, setChecking] = useState(false);
  const engine = state.engine;

  return (
    <div className="page page--narrow">
      <header className="page__head">
        <h1 className="page__title">Pick an engine to continue</h1>
        <p className="page__sub">
          {engine === 'lobstack'
            ? 'Your bots run on the Lobstack Gateway, and this machine has no key for it yet. Nothing else here works until it does — but you can change that, or change engines, right here.'
            : engine === 'byok'
              ? 'Your bots run on your own vendor key, and this machine has no working one yet. Nothing else here works until it does — but you can fix that, or change engines, right here.'
              : 'Your bots run on GitHub Copilot, and this machine is not signed in to it yet. Nothing else here works until it is — but you can fix that, or choose a different engine, right here.'}
        </p>
      </header>

      <div className="page__body page__body--narrow">
        {/* The way out, first. Everything below it is context for the choice. */}
        <ProviderPanel title="Choose how your bots run" />

        <section className="block">
          <h2 className="sect-title block__title">
            {engine === 'copilot' || engine === '' || engine === 'mock'
              ? 'Signing in to Copilot'
              : 'If you are staying on this engine'}
          </h2>
          {engine === 'lobstack' ? (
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
                <strong>Paste it above and save.</strong> The key is encrypted into this
                install&rsquo;s vault, not written to the workspace database, and this window can
                never read it back — only the last four characters, so you can tell which key is in
                there.
              </li>
            </ol>
          ) : engine === 'byok' ? (
            <ol className="gate__steps">
              <li>
                <strong>An account with the vendor, with billing on.</strong> This is the part that
                costs money, and it is not ours: OpenAI or Anthropic bills you directly, and
                nothing about these turns reaches the Console.
              </li>
              <li>
                <strong>A key, and a base URL if you are not using the vendor&rsquo;s own host.</strong>{' '}
                Azure, OpenRouter, Together, Groq and a local Ollama or LM Studio all speak the
                OpenAI API — choose OpenAI above and give the endpoint.
              </li>
              <li>
                <strong>Paste it above and save.</strong> The key is encrypted into this
                install&rsquo;s vault and never comes back out of it.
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
                <strong>Come back here and check again.</strong> Or pick one of the other two
                engines above, which take a key in this window and need no CLI at all.
              </li>
            </ol>
          )}
        </section>

        <div className="gate__actions">
          <button
            type="button"
            className="btn btn--tall"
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
