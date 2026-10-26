import { useEffect, useId, useState } from 'react';
import type { LoginRequest, SavedLogin, ToolCall } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { finishedLoginRequest, loginRequests, useLoginRequests, type FinishedLoginRequest } from '../lib/loginRequests.js';
import { Check, Eye, EyeOff, Lock, Spinner } from './Icon.js';
import { SharedModal } from './SharedModal.js';
import './logins.css';

/*
 * THE SECURE FORM (server/src/logins.ts, loginTools.ts `request_login`).
 *
 * An agent that needs to sign in somewhere asks, and its run waits. In the
 * conversation, under that run, a card: "Sign in to <site> — Opens a secure
 * form — Open". The form is a small dialog in this window; Save sends the
 * user name and password to the daemon (`login.submit`), which puts the
 * password in the encrypted vault. It is never a message in the thread, never
 * part of the run, and it is cleared from this window the moment it is sent.
 * The agent hears back the site and the user name, and signs in with them.
 *
 * Neutral all the way through: this is the person giving the agent something,
 * not approving an act, so none of the gold that approvals use.
 */

/** Mounted once beside the app: keeps the waiting requests, for every window and workspace switch. */
export function LoginRequestsListener(): null {
  const actions = useActions();
  const state = useAppState();
  const workspace = state.activeWorkspaceId;
  useEffect(() => {
    let live = true;
    void actions.loginRequests().then((list) => {
      if (live) loginRequests.set(list);
    });
    const off = actions.listen('login.requests', ({ requests }) => loginRequests.set(requests));
    return () => {
      live = false;
      off();
    };
  }, [actions, workspace]);
  return null;
}

/** The cards for one run: the requests still waiting, then the ones that ended. */
export function SecureFormCards({ runId, toolCalls }: { runId: string; toolCalls: readonly ToolCall[] }): JSX.Element | null {
  const waiting = useLoginRequests().filter((r) => r.runId === runId);
  const ended = toolCalls
    .filter((c) => c.tool === 'request_login' || c.tool.endsWith('/request_login') || c.tool.endsWith('.request_login'))
    .map((c) => ({ id: c.id, done: finishedLoginRequest(c.argsJson, c.resultJson) }))
    .filter((c): c is { id: string; done: FinishedLoginRequest } => c.done !== null);
  if (waiting.length === 0 && ended.length === 0) return null;
  return (
    <div className="sfc-list">
      {ended.map((c) => (
        <EndedCard key={c.id} done={c.done} />
      ))}
      {waiting.map((r) => (
        <WaitingCard key={r.id} request={r} />
      ))}
    </div>
  );
}

function Tile(): JSX.Element {
  return (
    <span className="sfc__tile" aria-hidden="true">
      <Lock size={15} />
    </span>
  );
}

function WaitingCard({ request }: { request: LoginRequest }): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [skipping, setSkipping] = useState(false);
  return (
    <section className="sfc" aria-label={`Sign in to ${request.site}`}>
      <Tile />
      <div className="sfc__text">
        <h3 className="sfc__title">Sign in to {request.site}</h3>
        <p className="sfc__sub">Opens a secure form</p>
        {request.reason ? <p className="sfc__reason">{request.reason}</p> : null}
      </div>
      <div className="sfc__actions">
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          disabled={skipping}
          onClick={() => {
            setSkipping(true);
            void actions.skipLogin(request.id).finally(() => setSkipping(false));
          }}
        >
          Not now
        </button>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => setOpen(true)}>
          Open
        </button>
      </div>
      {open ? (
        <LoginForm
          title={`Sign in to ${request.site}`}
          lede={
            <>
              Your agent never sees the password. It is kept encrypted on this computer, and the agent’s browser types it
              in on {request.site} only, after asking you first.
            </>
          }
          initial={{ site: request.site }}
          onClose={() => setOpen(false)}
          onSave={async (form) => {
            const sent = await actions.submitLogin({ requestId: request.id, ...form });
            if (sent.ok) {
              loginRequests.drop(request.id);
              setOpen(false);
            }
            return sent;
          }}
        />
      ) : null}
    </section>
  );
}

function EndedCard({ done }: { done: FinishedLoginRequest }): JSX.Element {
  const line =
    done.state === 'saved'
      ? `Saved${done.username ? ` · ${done.username}` : ''}`
      : done.state === 'skipped'
        ? 'Not saved'
        : done.state === 'expired'
          ? 'Not filled in'
          : 'Stopped';
  return (
    <section className={`sfc sfc--done${done.state === 'saved' ? ' sfc--saved' : ''}`} aria-label={`Sign in to ${done.site}`}>
      <Tile />
      <div className="sfc__text">
        <h3 className="sfc__title">Sign in to {done.site}</h3>
        <p className="sfc__sub">
          {done.state === 'saved' ? <Check size={12} /> : null}
          {line}
        </p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* The form itself: the secure form, and Settings' New and Edit        */
/* ------------------------------------------------------------------ */

export interface LoginFormValues {
  site: string;
  username: string;
  password: string;
  includeSubdomains: boolean;
  allowUnattended: boolean;
}

export function LoginForm({
  title,
  lede,
  initial,
  editing,
  onSave,
  onClose,
  extra,
}: {
  title: string;
  lede?: JSX.Element | string;
  initial: Partial<Pick<SavedLogin, 'site' | 'username' | 'includeSubdomains' | 'allowUnattended'>>;
  /** An edit: the password may be left empty to keep the saved one. */
  editing?: boolean;
  onSave: (values: LoginFormValues) => Promise<{ ok: true } | { ok: false; message: string }>;
  onClose: () => void;
  /** Below the switches: Settings puts Reveal and the agents allowed here. */
  extra?: JSX.Element | null;
}): JSX.Element {
  const id = useId();
  const [site, setSite] = useState(initial.site ?? '');
  const [username, setUsername] = useState(initial.username ?? '');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [subdomains, setSubdomains] = useState(initial.includeSubdomains === true);
  const [unattended, setUnattended] = useState(initial.allowUnattended === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* The password lives in this component's state while the dialog is open, and is cleared once it is sent. */
  const ready = site.trim() !== '' && username.trim() !== '' && (editing || password !== '');
  const save = async (): Promise<void> => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const result = await onSave({ site: site.trim(), username: username.trim(), password, includeSubdomains: subdomains, allowUnattended: unattended });
    setBusy(false);
    if (result.ok) setPassword('');
    else setError(result.message);
  };

  return (
    <SharedModal
      title={title}
      lede={lede}
      labelId={`${id}-title`}
      width="narrow"
      onClose={onClose}
      footer={
        <>
          {error ? <p className="shm__status shm__status--bad">{error}</p> : null}
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" disabled={!ready || busy} onClick={() => void save()}>
            {busy ? <Spinner /> : <Lock size={13} />}
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <form
        className="lgf"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="stack">
          <span className="label">Site</span>
          <input className="field" value={site} spellCheck={false} autoCapitalize="off" placeholder="trader.tradovate.com" onChange={(e) => setSite(e.target.value)} />
        </label>
        <label className="stack">
          <span className="label">User name or email</span>
          <input
            className="field"
            value={username}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            data-autofocus={initial.site && !initial.username ? '' : undefined}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="stack">
          <span className="label">Password</span>
          <span className="lgf__pw">
            <input
              className="field"
              type={shown ? 'text' : 'password'}
              value={password}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="new-password"
              placeholder={editing ? 'Unchanged' : ''}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="btn btn--quiet btn--sm lgf__eye"
              aria-label={shown ? 'Hide the password' : 'Show the password'}
              aria-pressed={shown}
              onClick={() => setShown((v) => !v)}
            >
              {shown ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </label>
        <label className="check check--wide">
          <input type="checkbox" checked={subdomains} onChange={(e) => setSubdomains(e.target.checked)} />
          <span className="check__label">Also its subdomains</span>
        </label>
        <label className="check check--wide">
          <input type="checkbox" checked={unattended} onChange={(e) => setUnattended(e.target.checked)} />
          <span className="check__label">Allow in scheduled runs</span>
        </label>
        <p className="hint lgf__hint">
          {unattended
            ? 'A routine or a trigger may sign in with this while nobody is watching.'
            : 'Off: an agent signs in with this only while you are here to say yes.'}
        </p>
        {extra}
        {/* Enter in a field submits. */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </SharedModal>
  );
}
