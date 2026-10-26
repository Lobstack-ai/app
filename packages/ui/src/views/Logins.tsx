import { useCallback, useEffect, useState } from 'react';
import { LOGINS_PROMISE, type SavedLogin } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative } from '../lib/format.js';
import { copyText } from '../lib/clipboard.js';
import { CopyIcon, Eye, Pencil, Plus, Trash } from '../components/Icon.js';
import { LoginForm } from '../components/SecureForm.js';
import '../components/logins.css';

/*
 * Settings › Logins: the website logins the person's agents can sign in with.
 *
 * The list says the site and the user name, never the password. Reveal and
 * Copy are behind a press, ask the daemon only while this window has focus,
 * and the password is shown for thirty seconds and then forgotten. No card
 * numbers here, deliberately: paying is a hard stop in this product, and card
 * autofill is a separate decision.
 */

const REVEAL_MS = 30_000;

/** The words under the list's heading. Exported for the test. */
export const LOGINS_COPY = LOGINS_PROMISE;

export function LoginsTab(): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [logins, setLogins] = useState<SavedLogin[] | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<SavedLogin | 'new' | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback((): void => {
    void actions.listLogins().then((list) => setLogins(list ?? []));
  }, [actions]);
  useEffect(() => {
    load();
    return actions.listen('logins.changed', load);
  }, [actions, load]);

  const q = query.trim().toLowerCase();
  const shown = (logins ?? []).filter((l) => !q || l.site.toLowerCase().includes(q) || l.username.toLowerCase().includes(q));

  return (
    <section className="sect">
      <p className="hint hint--strong">{LOGINS_COPY}</p>
      <p className="hint">
        When an agent needs to sign in somewhere, it asks you in the conversation with a secure form. You can also add one
        here. A login is typed in only on the site it was saved for.
      </p>

      <div className="lgs__bar">
        <label className="sr-only" htmlFor="lgs-search">
          Search logins
        </label>
 <input id="lgs-search" className="field" type="search" placeholder="Search by site or user name" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
          <Plus size={13} />
          New login
        </button>
      </div>

      {logins === null ? null : logins.length === 0 ? (
        <p className="lgs__empty">No logins saved yet.</p>
      ) : shown.length === 0 ? (
        <p className="lgs__empty">No login matches “{query}”.</p>
      ) : (
        <ul className="lgs__list">
          {shown.map((l) => (
            <li className="lgs__row" key={l.id}>
              <span className="lgs__initial" aria-hidden="true">
                {(l.site.replace(/^https?:\/\//, '').replace(/^www\./, '')[0] ?? '?').toUpperCase()}
              </span>
              <span className="lgs__who">
                <span className="lgs__site">{l.site}</span>
                <span className="lgs__user">{l.username}</span>
                {l.includeSubdomains || l.allowUnattended || l.agents.length > 0 || l.lastUsedAt ? (
                  <span className="lgs__chips">
                    {l.includeSubdomains ? <span className="chip">and its subdomains</span> : null}
                    {l.allowUnattended ? <span className="chip">scheduled runs</span> : null}
                    {l.agents.length > 0 ? (
                      <span className="chip" title={l.agents.map((a) => botById(state, a)?.name ?? 'an agent').join(', ')}>
                        always for {l.agents.length === 1 ? (botById(state, l.agents[0]!)?.name ?? '1 agent') : `${l.agents.length} agents`}
                      </span>
                    ) : null}
                    {l.lastUsedAt ? <span className="chip">used {formatRelative(l.lastUsedAt)}</span> : null}
                  </span>
                ) : null}
              </span>
              {confirming === l.id ? (
                <span className="lgs__confirm" role="group" aria-label={`Delete the login for ${l.site}`}>
                  Delete it? Agents can no longer sign in with it.
                  <button
                    type="button"
                    className="btn btn--danger-solid btn--sm"
                    onClick={() => {
                      setConfirming(null);
                      void actions.removeLogin(l.id).then((ok) => ok && load());
                    }}
                  >
                    Delete
                  </button>
                  <button type="button" className="btn btn--quiet btn--sm" onClick={() => setConfirming(null)}>
                    Keep
                  </button>
                </span>
              ) : (
                <span className="lgs__actions">
                  <button type="button" className="btn btn--quiet btn--sm" aria-label={`Edit the login for ${l.site}`} onClick={() => setEditing(l)}>
                    <Pencil size={13} />
                    Edit
                  </button>
                  <button type="button" className="btn btn--quiet btn--sm" aria-label={`Delete the login for ${l.site}`} onClick={() => setConfirming(l.id)}>
                    <Trash size={13} />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <LoginForm
          key={editing === 'new' ? 'new' : editing.id}
          title={editing === 'new' ? 'New login' : `Edit ${editing.site}`}
          lede={editing === 'new' ? 'Your agents never see the password. It is kept encrypted on this computer.' : undefined}
          editing={editing !== 'new'}
          initial={editing === 'new' ? {} : editing}
          onClose={() => setEditing(null)}
          extra={editing === 'new' ? null : <SavedExtras login={editing} onChanged={load} />}
          onSave={async (form) => {
            const base = editing === 'new' ? {} : { id: editing.id };
            const result = await actions.saveLogin({ ...base, ...form, ...(form.password ? {} : { password: undefined }) });
            if (!result.ok) return result;
            setEditing(null);
            load();
            return { ok: true };
          }}
        />
      ) : null}
    </section>
  );
}

/** Reveal and Copy, and the agents that never ask: only on a login that exists. */
function SavedExtras({ login, onChanged }: { login: SavedLogin; onChanged: () => void }): JSX.Element {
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
