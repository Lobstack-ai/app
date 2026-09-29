import { useEffect, useRef, useState } from 'react';
import { relayProviderFor, type Bot, type Connector, type ConnectorCatalogEntry, type Id } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { openUrl } from '../lib/openUrl.js';
import { ArrowOut, GitHubMark, Spinner } from './Icon.js';
import { Select } from './Select.js';
import './signin.css';

/*
 * SIGNING IN, INSTEAD OF PASTING A TOKEN.
 *
 * The largest drop-off in connectors was the step that sends someone to a
 * settings page three menus deep to mint a token with the right scopes. Here
 * that is a button: the browser opens on the service's own consent page,
 * the person says yes, and the connector is saved. The token fields are
 * still there, folded, for anyone who would rather paste one.
 */

/**
 * Standard MCP sign-in: a hosted server the daemon signs in to directly.
 * Available in every build -- there is no relay to ask -- once the vendor has
 * nothing outstanding.
 */
export function signsInDirectly(entry: ConnectorCatalogEntry | undefined): boolean {
  return Boolean(
    entry &&
      entry.auth === 'signin' &&
      entry.transport === 'http' &&
      entry.url &&
      entry.status !== 'requested' &&
      !relayProviderFor(entry.kind),
  );
}

/**
 * The sign-in options for one kind: whether the relay offers it, or whether
 * it is a hosted server with standard MCP sign-in. Null while asking.
 */
export function useSignInAvailable(kind: string): boolean | null {
  const actions = useActions();
  const state = useAppState();
  const entry = state.catalog.find((c) => c.kind === kind);
  const direct = signsInDirectly(entry);
  const provider = relayProviderFor(kind);
  const [available, setAvailable] = useState<boolean | null>(provider ? null : false);
  useEffect(() => {
    if (!provider) return;
    let live = true;
    void actions.signInOptions().then((o) => {
      if (live) setAvailable(o.providers.includes(provider));
    });
    return () => {
      live = false;
    };
  }, [actions, provider]);
  return direct ? true : available;
}

type Waiting = { claimId: string; url: string; code: string; mode: 'relay' | 'mcp' };

/**
 * "Sign in with X", and for GitHub "Use my GitHub CLI login".
 *
 * Renders nothing when neither is on offer. `onDone` gets the connector the
 * token was saved to -- new, or the one passed in.
 */
export function ConnectorSignIn({
  kind,
  connectorId,
  again = false,
  config,
  blocked,
  onDone,
}: {
  kind: string;
  connectorId?: Id;
  /** On an existing connector: "Sign in again", quieter. */
  again?: boolean;
  /** Settings a NEW connector is saved with once signed in (a Supabase project ref, say). */
  config?: Record<string, unknown>;
  /** Why the button cannot be pressed yet: a required setting is empty. */
  blocked?: string | null;
  onDone: (connectorId: Id) => void;
}): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const entry = state.catalog.find((c) => c.kind === kind);
  const available = useSignInAvailable(kind);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [gh, setGh] = useState(false);
  const claim = useRef<string | null>(null);

  // A result for this drawer's claim, and only this one.
  useEffect(
    () =>
      actions.onSignInResult((r) => {
        if (r.claimId !== claim.current) return;
        claim.current = null;
        setWaiting(null);
        if (r.status === 'done' && r.connectorId) {
          actions.store.toast('info', `Signed in to ${entry?.label ?? kind}.`);
          onDone(r.connectorId);
        } else {
          setProblem(r.message ?? 'The sign-in did not finish.');
        }
      }),
    [actions, kind, entry?.label, onDone],
  );

  // Leaving the drawer mid-sign-in stops the daemon polling for it.
  useEffect(
    () => () => {
      if (claim.current) actions.signInCancel(claim.current);
    },
    [actions],
  );

  if (!relayProviderFor(kind) && !signsInDirectly(entry)) return null;
  const name = entry?.label ?? kind;
  const showRelay = available === true;
  const showGh = kind === 'github';
  if (!showRelay && !showGh) return null;

  const start = async (): Promise<void> => {
    setProblem(null);
    const started = await actions.signInStart({
      kind,
      ...(connectorId ? { connectorId } : {}),
      ...(!connectorId && config ? { config } : {}),
    });
    if (!started) return;
    claim.current = started.claimId;
    setWaiting(started);
    void openUrl(started.url).catch(() => undefined);
  };

  const cancel = (): void => {
    if (claim.current) actions.signInCancel(claim.current);
    claim.current = null;
    setWaiting(null);
  };

  const fromGh = async (): Promise<void> => {
    setProblem(null);
    setGh(true);
    const connector: Connector | null = await actions.connectorFromGhCli(connectorId);
    setGh(false);
    if (connector) {
      actions.store.toast('info', 'Using your GitHub CLI login.');
      onDone(connector.id);
    }
  };

  if (waiting) {
    return (
      <div className="signin signin--waiting" role="status">
        <Spinner />
        <div className="signin__wait">
          <p className="signin__lead">Finish in your browser</p>
          {waiting.mode === 'relay' && waiting.code ? (
            <p className="signin__note">
              Check the page shows <strong className="signin__code">{waiting.code}</strong>. If it shows a different
              code, close it: that sign-in is not yours.
            </p>
          ) : (
            <p className="signin__note">
              Approve access on {name}’s page. It sends you straight back to this computer, and this updates by
              itself.
            </p>
          )}
          <div className="signin__row">
            <button type="button" className="btn btn--sm" onClick={() => void openUrl(waiting.url)}>
              Open the page again
              <ArrowOut size={11} />
            </button>
            <button type="button" className="btn btn--sm btn--quiet" onClick={cancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="signin">
      <div className="signin__row">
        {showRelay ? (
          <button
            type="button"
            className={`btn ${again ? '' : 'btn--primary btn--tall'} signin__main`}
            disabled={Boolean(blocked)}
            onClick={() => void start()}
          >
            {kind === 'github' ? <GitHubMark /> : null}
            {again ? `Sign in to ${name} again` : `Sign in with ${name}`}
          </button>
        ) : null}
        {showGh ? (
          <button type="button" className={`btn ${again ? 'btn--quiet' : ''}`} disabled={gh} onClick={() => void fromGh()}>
            {gh ? <Spinner /> : null}
            Use my GitHub CLI login
          </button>
        ) : null}
      </div>
      {problem ? (
        <p className="err">{problem}</p>
      ) : blocked && !again ? (
        <p className="hint">{blocked}</p>
      ) : again ? null : (
        <p className="hint">
          {showRelay
            ? `Opens ${name} in your browser to approve access. The token is saved on this computer, in its credential store.`
            : 'Takes the token the GitHub CLI (gh) is signed in with on this computer.'}
        </p>
      )}
    </div>
  );
}

/**
 * The browser connector's sign-in: a real window, on one bot's own profile.
 *
 * Per bot because each bot has its own cookies (see the browser recipe in
 * the daemon's connector manager): signing Research in does not sign Triage
 * in, and the person picks which one they are signing in.
 */
export function BrowserSignIn({ connectorId, bots }: { connectorId: Id; bots: Bot[] }): JSX.Element {
  const actions = useActions();
  const [botId, setBotId] = useState<Id>(bots[0]?.id ?? '');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = bots.find((b) => b.id === botId) ?? bots[0];

  if (bots.length === 0) {
    return <p className="hint">Give this connector to a bot first. Each bot has its own browser, and signs in on its own.</p>;
  }

  const open = async (): Promise<void> => {
    if (!chosen) return;
    setBusy(true);
    const ok = await actions.browserSignIn(connectorId, chosen.id, url.trim());
    setBusy(false);
    if (ok) actions.store.toast('info', `A browser window is open for ${chosen.name}. Sign in, then close it.`);
  };

  return (
    <div className="signin">
      <div className="signin__browser">
        {bots.length > 1 ? (
          <Select
            className="signin__bot"
            ariaLabel="Which bot’s browser"
            value={chosen?.id ?? ''}
            onChange={setBotId}
            options={bots.map((b) => ({ value: b.id, label: b.name }))}
          />
        ) : null}
        <input
          className="field signin__url"
          aria-label="Sign-in page"
          placeholder="app.example.com/login"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && url.trim()) void open();
          }}
        />
        <button type="button" className="btn btn--primary" disabled={busy || !url.trim()} onClick={() => void open()}>
          {busy ? <Spinner /> : null}
          Sign in
        </button>
      </div>
      <p className="hint">
        Opens a real browser window as {chosen?.name ?? 'the bot'}. Sign in the way you always do, then close the
        window; {chosen?.name ?? 'it'} stays signed in from its next run. Nothing you type is seen by any bot.
      </p>
    </div>
  );
}
