import { useCallback, useEffect, useRef, useState } from 'react';
import { relayProviderFor, type Connector, type ConnectorCatalogEntry, type Id } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { signsInDirectly, useSignInAvailable } from '../../../components/ConnectorSignIn.js';
import { readConnector } from '../../../lib/connector.js';
import { openUrl } from '../../../lib/openUrl.js';
import { G, p } from '../../p.js';
import { Btn, Link, Toggle } from '../../parts.js';

/*
 * Connecting an app: its own log-in page where it has one, and a key, a
 * folder or an address where it doesn't. The same calls whether it is new or
 * being changed.
 */

type Field = ConnectorCatalogEntry['fields'][number];
type Values = Record<string, string>;
const isOn = (v: string): boolean => /^(y|yes|true|1|on)$/i.test(v.trim());

/** What an app asks for. A saved key is never shown again: its box says it is kept. */
export function Fields({ fields, values, set, tried, kept = false }: { fields: readonly Field[]; values: Values; set: (key: string, v: string) => void; tried: boolean; kept?: boolean }): JSX.Element {
  return (
    <>
      {fields.map((f) => {
        const v = values[f.key] ?? '';
        if (f.input === 'toggle')
          return (
            <div key={f.key} className={p('row g12')}>
              <span className={p('two grow')}>
                <span>{f.label}</span>
                {f.help ? <small className={p('muted')}>{f.help}</small> : null}
              </span>
              <Toggle on={isOn(v)} label={f.label} onChange={(on) => set(f.key, on ? 'yes' : '')} />
            </div>
          );
        const missing = tried && f.required && !(kept && f.secret) && !v.trim();
        return (
          <label key={f.key} className={p('fld')}>
            <span>
              {f.label}
              {f.required ? null : <span className={p('muted')}> · if you want</span>}
            </span>
            <input type={f.secret ? 'password' : 'text'} value={v} placeholder={kept && f.secret ? 'Saved. Leave it empty to keep it' : (f.placeholder ?? '')} autoComplete={f.secret ? 'new-password' : 'off'} spellCheck={false} aria-invalid={missing} onChange={(e) => set(f.key, e.target.value)} />
            {missing ? <small className={p('errt')}>It can’t start without this</small> : f.help ? <small className={p('muted')}>{f.help}</small> : null}
            {f.link ? (
              <span>
                <Link onClick={() => void openUrl(f.link!.url)}>{f.link.label}</Link>
              </span>
            ) : null}
          </label>
        );
      })}
      {fields.some((f) => f.secret) ? <small className={p('muted')}>Keys are locked away on this computer. No agent ever sees one</small> : null}
    </>
  );
}

export interface LoggingIn {
  can: boolean;
  /** GitHub's own app on this computer may already be logged in. */
  gh: boolean;
  waiting: { url: string; code: string; relay: boolean } | null;
  problem: string | null;
  busy: boolean;
  start: (config?: Record<string, unknown>) => Promise<void>;
  cancel: () => void;
  useGh: () => Promise<void>;
}

/** Logging in at the app's own page, in the browser. `onDone` gets the connection it was saved to. */
export function useLogIn(entry: ConnectorCatalogEntry | undefined, connectorId: Id | undefined, onDone: (id: Id) => void): LoggingIn {
  const actions = useActions();
  const kind = entry?.kind ?? '';
  const offered = useSignInAvailable(kind);
  const [waiting, setWaiting] = useState<LoggingIn['waiting']>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const claim = useRef<string | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(
    () =>
      actions.onSignInResult((r) => {
        if (r.claimId !== claim.current) return;
        claim.current = null;
        setWaiting(null);
        if (r.status === 'done' && r.connectorId) done.current(r.connectorId);
        else setProblem(r.message ?? 'The log-in didn’t finish. Try it again');
      }),
    [actions],
  );
  useEffect(
    () => () => {
      if (claim.current) actions.signInCancel(claim.current);
    },
    [actions],
  );
  const start = useCallback(
    async (config?: Record<string, unknown>): Promise<void> => {
      setProblem(null);
      setBusy(true);
      const s = await actions.signInStart({ kind, ...(connectorId ? { connectorId } : config && Object.keys(config).length > 0 ? { config } : {}) });
      setBusy(false);
      if (!s) return;
      claim.current = s.claimId;
      setWaiting({ url: s.url, code: s.code, relay: s.mode === 'relay' });
      void openUrl(s.url).catch(() => undefined);
    },
    [actions, kind, connectorId],
  );
  return {
    can: offered === true && (relayProviderFor(kind) !== null || signsInDirectly(entry)),
    gh: kind === 'github',
    waiting,
    problem,
    busy,
    start,
    cancel: () => {
      if (claim.current) actions.signInCancel(claim.current);
      claim.current = null;
      setWaiting(null);
    },
    useGh: async () => {
      setProblem(null);
      setBusy(true);
      const c = await actions.connectorFromGhCli(connectorId);
      setBusy(false);
      if (c) done.current(c.id);
    },
  };
}

export const Waiting = ({ log, name }: { log: LoggingIn; name: string }): JSX.Element | null =>
  log.waiting ? (
    <div className={p('st-sg')} role="status">
      <b>Finish in your browser</b>
      <small className={p('muted')}>{log.waiting.relay && log.waiting.code ? 'Check that the page shows this code. If it shows another, close it: that log-in isn’t yours' : `Say yes on ${name}’s page. This changes by itself when you have`}</small>
      {log.waiting.relay && log.waiting.code ? <b className={`${p('num')} os-code`}>{log.waiting.code}</b> : null}
      <span className={p('row g12')}>
        <Link onClick={() => void openUrl(log.waiting!.url)}>Open the Page Again</Link>
        <Link onClick={log.cancel}>Stop</Link>
      </span>
    </div>
  ) : null;

/** A new connection, step by step, for the sheet that gets an app. Its buttons are the sheet's. */
export function useConnect(entry: ConnectorCatalogEntry, onDone: (id: Id) => void): { log: LoggingIn; body: JSX.Element; go: JSX.Element } {
  const actions = useActions();
  const [values, setValues] = useState<Values>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(false);
  const [problem, setProblem] = useState<{ text: string; id: Id } | null>(null);
  const log = useLogIn(entry, undefined, onDone);
  const direct = signsInDirectly(entry);
  const first = direct ? entry.fields.filter((f) => !f.secret) : [];
  const rest = direct ? entry.fields.filter((f) => f.secret) : entry.fields;
  const byKey = !log.can || key;
  const shown = log.can && !key ? first : [...first, ...rest];
  const missing = shown.some((f) => f.required && !(values[f.key] ?? '').trim());
  const set = (k: string, v: string): void => setValues((x) => ({ ...x, [k]: v }));
  const add = async (): Promise<void> => {
    if (missing) return setTried(true);
    const config: Record<string, unknown> = {};
    const secrets: Record<string, string> = {};
    for (const f of entry.fields) {
      const v = (values[f.key] ?? '').trim();
      if (v) (f.secret ? secrets : config)[f.key] = v;
    }
    if (!byKey) return log.start(Object.fromEntries(first.map((f) => [f.key, config[f.key]]).filter(([, v]) => v)));
    setBusy(true);
    setProblem(null);
    const c: Connector | null = await actions.addConnector(entry.kind, config, secrets, entry.label);
    setBusy(false);
    if (!c) return;
    // A typed key is gone from this window once it is sent.
    setValues((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !entry.fields.find((f) => f.key === k)?.secret)));
    if (c.status === 'error') {
      const r = readConnector(c, Date.now(), entry.auth);
      setProblem({ text: r.fix ?? r.detail, id: c.id });
    } else onDone(c.id);
  };
  return {
    log,
    body: (
      <>
        {log.waiting ? (
          <Waiting log={log} name={entry.label} />
        ) : (
          <>
            {shown.length > 0 ? (
              <form
                id="st-con"
                className="os-fields"
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                  void add();
                }}
              >
                <Fields fields={shown} values={values} set={set} tried={tried} />
              </form>
            ) : null}
            {log.can || log.gh ? (
              <span className={p('row g12')}>
                {log.can && rest.length > 0 ? <Link onClick={() => setKey(!key)}>{key ? `Log In at ${entry.label} Instead` : 'Use a Key Instead'}</Link> : null}
                {log.gh ? <Link disabled={log.busy} onClick={() => void log.useGh()}>Use GitHub’s Log-In on This Computer</Link> : null}
              </span>
            ) : null}
          </>
        )}
        {problem ? (
          <div className={p('st-fit slow')} role="alert">
            <G i="warn" s={16} />
            <span className={p('grow')}>{problem.text}</span>
            <Btn kind="sm" onClick={() => onDone(problem.id)}>
              See It
            </Btn>
          </div>
        ) : log.problem ? (
          <small className={p('errt')} role="alert">
            {log.problem}
          </small>
        ) : null}
      </>
    ),
    go: log.waiting ? (
      <Btn kind="white" disabled>
        Waiting for {entry.label}…
      </Btn>
    ) : (
      <Btn kind="white" disabled={busy || log.busy} onClick={() => void add()}>
        {busy || log.busy ? 'Connecting…' : byKey ? 'Connect' : `Continue to ${entry.label}`}
      </Btn>
    ),
  };
}

