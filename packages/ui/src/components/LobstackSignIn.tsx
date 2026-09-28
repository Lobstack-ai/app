import { useEffect, useRef, useState } from 'react';
import { useActions } from '../state/app.js';
import { openUrl } from '../lib/openUrl.js';
import {
  IDLE,
  WELCOME_LINE,
  afterResult,
  connectedLine,
  waitingFor,
  type SignInPhase,
} from '../lib/lobstackSignIn.js';
import { ArrowOut, Spinner } from './Icon.js';
import './signin.css';

/*
 * "SIGN IN WITH LOBSTACK" -- THE ENGINE, IN ONE CLICK.
 *
 * The Gateway is the default engine, and the old way to reach it was to find
 * the Console, mint a key with the right scope and paste it into a field. This
 * is the connector sign-in's shape (ConnectorSignIn.tsx) pointed at the
 * engine: the browser opens on lobstack.ai, the person signs in or signs up,
 * checks the code matches, and presses Connect. The daemon collects the key,
 * stores it and switches engines; this window never sees the key.
 *
 * Shared by the sign-in gate (large, with the welcome line), Settings › AI engine
 * and the Home checklist.
 */

type Variant = 'hero' | 'inline';

export function LobstackSignIn({ variant = 'inline' }: { variant?: Variant }): JSX.Element {
  const actions = useActions();
  const [phase, setPhase] = useState<SignInPhase>(IDLE);
  const claim = useRef<string | null>(null);

  // A result for this button's claim, and only this one.
  useEffect(
    () =>
      actions.onEngineSignInResult((r) => {
        setPhase((p) => {
          const next = afterResult(p, r);
          if (next !== p) claim.current = null;
          return next;
        });
      }),
    [actions],
  );

  // Leaving mid-sign-in stops the daemon polling for it. A claim that already
  // finished is gone from the daemon, so this is a no-op after success.
  useEffect(
    () => () => {
      if (claim.current) actions.engineSignInCancel(claim.current);
    },
    [actions],
  );

  const start = async (): Promise<void> => {
    setPhase({ kind: 'starting' });
    const res = await actions.engineSignInStart();
    if (!res.ok) {
      setPhase({ kind: 'failed', message: res.message });
      return;
    }
    claim.current = res.started.claimId;
    setPhase(waitingFor(res.started));
    void openUrl(res.started.url).catch(() => undefined);
  };

  const cancel = (): void => {
    if (claim.current) actions.engineSignInCancel(claim.current);
    claim.current = null;
    setPhase(IDLE);
  };

  return (
    <LobstackSignInView
      phase={phase}
      variant={variant}
      onStart={() => void start()}
      onReopen={(url) => void openUrl(url).catch(() => undefined)}
      onCancel={cancel}
    />
  );
}

/** The same button, with its state handed in. Rendered on its own by the tests. */
export function LobstackSignInView({
  phase,
  variant = 'inline',
  onStart,
  onReopen,
  onCancel,
}: {
  phase: SignInPhase;
  variant?: Variant;
  onStart: () => void;
  onReopen: (url: string) => void;
  onCancel: () => void;
}): JSX.Element {
  if (phase.kind === 'waiting') {
    return (
      <div className="signin signin--waiting lsi lsi--waiting" role="status">
        <Spinner />
        <div className="signin__wait">
          <p className="signin__lead">Finish in your browser</p>
          <p className="lsi__code" aria-label={`Code ${phase.code}`}>
            {phase.code}
          </p>
          <p className="signin__note">
            Check it matches the code on the page. If the page shows a different code, close it: that sign-in is not
            yours.
          </p>
          <div className="signin__row">
            <button type="button" className="btn btn--sm" onClick={() => onReopen(phase.url)}>
              Open the page again
              <ArrowOut size={11} />
            </button>
            <button type="button" className="btn btn--sm btn--quiet" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase.kind === 'connected') {
    return (
      <div className="signin lsi" role="status">
        <p className="signin__lead">{connectedLine(phase.orgName, phase.credit)}</p>
        {phase.note ? <p className="hint err">{phase.note}</p> : null}
      </div>
    );
  }

  const starting = phase.kind === 'starting';
  return (
    <div className={`signin lsi lsi--${variant}`}>
      <div className="signin__row">
        <button
          type="button"
          className={variant === 'hero' ? 'btn btn--primary btn--tall lsi__main' : 'btn btn--primary'}
          disabled={starting}
          onClick={onStart}
        >
          {starting ? <Spinner /> : null}
          Sign in with Lobstack
        </button>
      </div>
      {phase.kind === 'failed' ? (
        <p className="err" role="alert">
          {phase.message}
        </p>
      ) : (
        <p className="hint">
          {variant === 'hero'
            ? WELCOME_LINE
            : 'Opens lobstack.ai in your browser. The key it makes is saved on this computer; no pasting.'}
        </p>
      )}
    </div>
  );
}
