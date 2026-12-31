import { useEffect, useRef, useState } from 'react';
import type { ConnectorCatalogEntry, Id } from '@harness/core';
import { useActions } from '../../state/app.js';
import { ConnectorTile } from '../../components/ConnectorIcon.js';
import { signsInDirectly, useSignInAvailable } from '../../components/ConnectorSignIn.js';
import { readConnector } from '../../lib/connector.js';
import { openUrl } from '../../lib/openUrl.js';
import { BrandTile, hasBrand } from '../Brand.js';
import { p } from '../p.js';
import { Btn, Link, Toggle } from '../parts.js';

/** An app's own mark on its tile. */
export function AppTile({ kind, size = 32 }: { kind: string; size?: number }): JSX.Element {
  const k = kind.replace(/-(hosted|mcp|oauth)$/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  return hasBrand(k) ? <BrandTile k={k} size={size} /> : <ConnectorTile kind={kind} size={size} />;
}

/** Log in to an app, or paste its key, right where an agent asked for it. */
export function ConnectApp({ entry, who, onConnected, onSkip, skipping = false }: { entry: ConnectorCatalogEntry; who: string; onConnected: (id: Id) => void; onSkip?: () => void; skipping?: boolean }): JSX.Element {
  const actions = useActions();
  const relay = useSignInAvailable(entry.kind);
  const direct = signsInDirectly(entry);
  const canLogIn = relay === true;
  const settings = direct ? entry.fields.filter((f) => !f.secret) : [];
  const keys = direct ? entry.fields.filter((f) => f.secret) : entry.fields;
  const [values, setValues] = useState<Record<string, string>>({});
  const [byKey, setByKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; id?: Id } | null>(null);
  const [waiting, setWaiting] = useState<{ claimId: string; url: string; code: string; mode: 'relay' | 'mcp' } | null>(null);
  const claim = useRef<string | null>(null);
  const done = useRef(onConnected);
  done.current = onConnected;

  useEffect(
    () =>
      actions.onSignInResult((r) => {
        if (r.claimId !== claim.current) return;
        claim.current = null;
        setWaiting(null);
        if (r.status === 'done' && r.connectorId) done.current(r.connectorId);
        else setSaid({ text: (r.message ?? 'The login didn’t finish').replace(/\.$/, '') });
      }),
    [actions],
  );
  useEffect(
    () => () => {
      if (claim.current) actions.signInCancel(claim.current);
    },
    [actions],
  );

  const missing = (list: typeof entry.fields): string | null => list.find((f) => f.required && !(values[f.key] ?? '').trim())?.label ?? null;
  const logIn = async (): Promise<void> => {
    setSaid(null);
    const config = Object.fromEntries(settings.map((f) => [f.key, (values[f.key] ?? '').trim()]).filter(([, v]) => v));
    const started = await actions.signInStart({ kind: entry.kind, ...(settings.length ? { config } : {}) });
    if (!started) return;
    claim.current = started.claimId;
    setWaiting(started);
    void openUrl(started.url).catch(() => undefined);
  };
  const add = async (): Promise<void> => {
    if (busy) return;
    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};
    for (const f of entry.fields) {
      const v = (values[f.key] ?? '').trim();
      if (v) f.secret ? (secrets[f.key] = v) : (config[f.key] = v);
    }
    setBusy(true);
    setSaid(null);
    const made = await actions.addConnector(entry.kind, config, secrets, entry.label);
    setBusy(false);
    if (!made) return;
    /* A typed key leaves this window's memory once it is sent. */
    setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !entry.fields.find((f) => f.key === k)?.secret)));
    if (made.status === 'error') {
      const why = readConnector(made);
      return setSaid({ text: (why.fix ?? why.detail).replace(/\.$/, ''), id: made.id });
    }
    onConnected(made.id);
  };
  const fromGh = async (): Promise<void> => {
    setBusy(true);
    const made = await actions.connectorFromGhCli();
    setBusy(false);
    if (made) onConnected(made.id);
  };

  const skip = onSkip ? (
    <Btn kind="ghost" disabled={skipping} onClick={onSkip}>
      Not Now
    </Btn>
  ) : null;

  /* It has no log-in of its own here yet, and another app in the Store reaches it. */
  if (entry.through)
    return (
      <>
        <div className={p('apr-x')}>{entry.label} works through Zapier. Connect Zapier, then switch {entry.label} on there</div>
        <div className={p('row g8 apr-f')} style={{ marginTop: 14 }}>
          <Btn kind="white" onClick={() => actions.setDrawer({ kind: 'connector_add', connectorKind: entry.through! })}>
            Connect Zapier
          </Btn>
          {skip}
        </div>
      </>
    );

  if (waiting)
    return (
      <>
        <div className={p('apr-x')} role="status">
          {waiting.mode === 'relay' && waiting.code ? (
            <>
              Finish in your browser. Check that the page shows <b className={p('num')}>{waiting.code}</b>. If it shows another code, close it
            </>
          ) : (
            `Finish on ${entry.label}’s page. This updates by itself when you’re done`
          )}
        </div>
        <div className={p('row g8 apr-f')} style={{ marginTop: 14 }}>
          <Btn onClick={() => void openUrl(waiting.url)}>Open the Page Again</Btn>
          <Btn
            kind="ghost"
            onClick={() => {
              if (claim.current) actions.signInCancel(claim.current);
              claim.current = null;
              setWaiting(null);
            }}
          >
            Cancel
          </Btn>
        </div>
      </>
    );

  const typing = !canLogIn || byKey;
  const need = typing ? missing(entry.fields) : missing(settings);
  const shown = [...settings, ...(typing ? keys : [])];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (need) return setSaid({ text: `Add ${need} first` });
        void (typing ? add() : logIn());
      }}
    >
      {shown.length > 0 ? (
        <div className="lob-form">
          {shown.map((f) =>
            f.input === 'toggle' ? (
              <div key={f.key} className={p('ws-tg')}>
                <span className={p('two grow')}>
                  <span>{f.label}</span>
                  {f.help ? <small className={p('muted')}>{f.help}</small> : null}
                </span>
                <Toggle label={f.label} on={values[f.key] === 'yes'} onChange={(on) => setValues({ ...values, [f.key]: on ? 'yes' : '' })} />
              </div>
            ) : (
              <label key={f.key} className={p('fld')}>
                <span>
                  {f.label}
                  {f.required ? '' : ', if it has one'}
                </span>
                <input value={values[f.key] ?? ''} type={f.secret ? 'password' : 'text'} placeholder={f.placeholder} spellCheck={false} autoComplete="off" onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
                {f.help || f.link ? (
                  <small className={p('muted')}>
                    {f.help} {f.link ? <Link onClick={() => void openUrl(f.link!.url)}>{f.link.label}</Link> : null}
                  </small>
                ) : null}
              </label>
            ),
          )}
        </div>
      ) : null}
      {said ? (
        <div className={p('apr-n')} role="alert">
          <span>{said.text}</span>
          {said.id ? <Link onClick={() => actions.setDrawer({ kind: 'connector', connectorId: said.id! })}>Open Its Settings</Link> : null}
        </div>
      ) : null}
      <div className={p('row g8 apr-f')} style={{ marginTop: 14 }}>
        <button type="submit" className={p('btn white')} disabled={busy || entry.status === 'requested'}>
          {busy ? 'Connecting…' : typing ? `Connect ${entry.label}` : `Log In to ${entry.label}`}
        </button>
        {entry.kind === 'github' ? (
          <Btn disabled={busy} onClick={() => void fromGh()}>
            Use My GitHub Login on This Computer
          </Btn>
        ) : null}
        {canLogIn && keys.length > 0 ? (
          <Btn kind="ghost" onClick={() => setByKey(!byKey)}>
            {byKey ? 'Log In Instead' : 'Use a Key'}
          </Btn>
        ) : null}
        {skip}
      </div>
      <div className={p('sm muted')} style={{ marginTop: 10 }}>
        {entry.status === 'requested' ? `${entry.label} isn’t ready to connect yet` : `${who} never sees the login. It stays encrypted on this computer`}
      </div>
    </form>
  );
}
