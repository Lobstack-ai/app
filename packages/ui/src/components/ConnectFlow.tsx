import { useState } from 'react';
import type { Connector, ConnectorCatalogEntry, Id } from '@harness/core';
import { useActions } from '../state/app.js';
import { readConnector } from '../lib/connector.js';
import { ConnectorSignIn, signsInDirectly, useSignInAvailable } from './ConnectorSignIn.js';
import { ConnectorFields } from './ConnectorFields.js';
import { Collapsible } from './Collapsible.js';
import { Spinner } from './Icon.js';
import './setupcard.css';

/**
 * Connecting one app, from its catalogue entry: "Sign in with <App>" where it
 * signs in, the entry's own fields where it takes a key, a folder or an
 * address, and a pasted key folded under the sign-in as the fallback.
 *
 * One flow for the two places an app is added -- the in-chat setup card
 * (SetupCard.tsx) and the Apps & skills window's add sheet -- so they can
 * never drift apart. It calls `connector.signIn` / `connector.add`, the calls
 * the old add drawer made; `onConnected` gets the connector it saved.
 */
export function ConnectFlow({
  entry,
  simple,
  note,
  onConnected,
  onOpenProblem,
}: {
  entry: ConnectorCatalogEntry;
  simple: boolean;
  /** The line under a key form: who never sees the key. */
  note?: string | null;
  onConnected: (connectorId: Id) => void;
  /** "Open its settings", when it was saved but did not start. */
  onOpenProblem: (connectorId: Id) => void;
}): JSX.Element {
  const actions = useActions();
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<{ text: string; connectorId: Id } | null>(null);

  const relay = useSignInAvailable(entry.kind);
  const canSignIn = relay === true || entry.kind === 'github';
  const direct = signsInDirectly(entry);
  const settingsFields = direct ? entry.fields.filter((f) => !f.secret) : [];
  const tokenFields = direct ? entry.fields.filter((f) => f.secret) : entry.fields;
  const settingsMissing = settingsFields.find((f) => f.required && !(values[f.key] ?? '').trim());
  const signInConfig = Object.fromEntries(settingsFields.map((f) => [f.key, (values[f.key] ?? '').trim()]).filter(([, v]) => v));
  const incomplete = tokenFields.some((f) => f.required && !(values[f.key] ?? '').trim()) || Boolean(settingsMissing);
  const set = (key: string, value: string): void => setValues((v) => ({ ...v, [key]: value }));
  const touch = (key: string): void => setTouched((t) => ({ ...t, [key]: true }));

  const add = async (): Promise<void> => {
    if (working) return;
    if (incomplete) {
      setTouched(Object.fromEntries(entry.fields.map((f) => [f.key, true])));
      return;
    }
    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};
    for (const field of entry.fields) {
      const value = (values[field.key] ?? '').trim();
      if (!value) continue;
      if (field.secret) secrets[field.key] = value;
      else config[field.key] = value;
    }
    setWorking(true);
    setProblem(null);
    const connector: Connector | null = await actions.addConnector(entry.kind, config, secrets, entry.label);
    setWorking(false);
    if (!connector) return;
    /* Typed keys leave this window's memory once they are sent. */
    setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !entry.fields.find((f) => f.key === k)?.secret)));
    if (connector.status === 'error') {
      const reading = readConnector(connector);
      setProblem({ text: reading.fix ?? reading.detail, connectorId: connector.id });
      return;
    }
    onConnected(connector.id);
  };

  const fields = tokenFields.length > 0 && entry.status !== 'requested' ? (
    <form
      className="stc__form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <ConnectorFields entry={{ ...entry, fields: tokenFields }} values={values} setValue={set} touched={touched} touch={touch} />
      <div className="stc__row">
        <button type="submit" className={`btn btn--sm${canSignIn ? '' : ' btn--primary'}`} disabled={working}>
          {working ? <Spinner /> : null}
          {working ? 'Connecting…' : canSignIn ? 'Connect with this key' : `Connect ${entry.label}`}
        </button>
      </div>
    </form>
  ) : null;

  return (
    <>
      {settingsFields.length > 0 ? (
        <ConnectorFields entry={{ ...entry, fields: settingsFields }} values={values} setValue={set} touched={touched} touch={touch} />
      ) : null}
      {canSignIn ? (
        <ConnectorSignIn
          kind={entry.kind}
          onDone={(connectorId) => onConnected(connectorId)}
          {...(direct ? { config: signInConfig } : {})}
          blocked={settingsMissing ? `Fill in ${settingsMissing.label} first.` : null}
        />
      ) : null}
      {fields ? (
        canSignIn ? (
          <Collapsible label={simple ? 'Use a key instead' : 'Paste a token instead'} className="collapse--sub signin__fallback">
            {fields}
          </Collapsible>
        ) : (
          fields
        )
      ) : null}
      {problem ? (
        <p className="hint stc__problem" role="status">
          {problem.text}{' '}
          <button type="button" className="linkish" onClick={() => onOpenProblem(problem.connectorId)}>
            Open its settings
          </button>
        </p>
      ) : canSignIn || !note || tokenFields.every((f) => !f.secret) ? null : (
        <p className="hint stc__note">{note}</p>
      )}
    </>
  );
}
