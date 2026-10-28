import { useEffect, useState } from 'react';
import { LOGINS_PROMISE, type SavedLogin } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { copyText } from '../lib/clipboard.js';
import { CopyIcon, Eye } from '../components/Icon.js';
import '../components/logins.css';

/*
 * A saved website login's extras in its edit form (Settings › Vault).
 *
 * The Vault's list says the site and the user name, never the password. Reveal and
 * Copy are behind a press, ask the daemon only while this window has focus,
 * and the password is shown for thirty seconds and then forgotten. No card
 * numbers here, deliberately: paying is a hard stop in this product, and card
 * autofill is a separate decision.
 */

const REVEAL_MS = 30_000;

/** The words under the list's heading. Exported for the test. */
export const LOGINS_COPY = LOGINS_PROMISE;

/** Reveal and Copy, and the agents that never ask: only on a login that exists. */
export function SavedExtras({ login, onChanged }: { login: SavedLogin; onChanged: () => void }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [revealed, setRevealed] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [agents, setAgents] = useState(login.agents);

  useEffect(() => {
    if (revealed === null) return undefined;
    const t = setTimeout(() => setRevealed(null), REVEAL_MS);
    /* Leaving the window hides it at once. */
    const hide = (): void => setRevealed(null);
    globalThis.addEventListener?.('blur', hide);
    return () => {
      clearTimeout(t);
      globalThis.removeEventListener?.('blur', hide);
    };
  }, [revealed]);

  /** The password, asked for now -- and only while this window is the one in front. */
  const fetchSecret = async (): Promise<string | null> => {
    if (typeof document !== 'undefined' && !document.hasFocus()) {
      setNote('Click into this window first.');
      return null;
    }
    setNote(null);
    return actions.revealLogin(login.id);
  };

  return (
    <div className="lgf__extra">
      <span className="label">Saved password</span>
      <div className="lgf__secret">
        <span className="lgf__revealed" aria-live="polite">
          {revealed ?? '••••••••••••'}
        </span>
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          onClick={() => {
            if (revealed !== null) return setRevealed(null);
            void fetchSecret().then((p) => p !== null && setRevealed(p));
          }}
        >
          <Eye size={13} />
          {revealed !== null ? 'Hide' : 'Reveal'}
        </button>
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          onClick={() => {
            void fetchSecret().then(async (p) => {
              if (p === null) return;
              const ok = await copyText(p);
              setNote(ok ? 'Copied.' : 'Could not copy.');
            });
          }}
        >
          <CopyIcon size={13} />
          Copy
        </button>
      </div>
      {note ? <p className="hint">{note}</p> : null}

      {agents.length > 0 ? (
        <>
          <span className="label lgf__agents-label">Signs in without asking</span>
          <ul className="lgf__agents">
            {agents.map((a) => (
              <li key={a}>
                {botById(state, a)?.name ?? 'An agent no longer here'}
                <button
                  type="button"
                  className="btn btn--quiet btn--sm"
                  onClick={() => {
                    const keep = agents.filter((x) => x !== a);
                    void actions
                      .saveLogin({ id: login.id, site: login.site, username: login.username, includeSubdomains: login.includeSubdomains, allowUnattended: login.allowUnattended, agents: keep })
                      .then((r) => {
                        if (r.ok) {
                          setAgents(keep);
                          onChanged();
                        }
                      });
                  }}
                >
                  Ask again
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
