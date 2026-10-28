import { useEffect, useState } from 'react';
import type { Approval, Connector, ConnectorCatalogEntry, Id } from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { botById } from '../state/store.js';
import { readConnector } from '../lib/connector.js';
import { ConnectorTile } from './ConnectorIcon.js';
import { ConnectorSignIn, signsInDirectly, useSignInAvailable } from './ConnectorSignIn.js';
import { ConnectorFields } from './ConnectorFields.js';
import { Collapsible } from './Collapsible.js';
import { Check, Page, Spinner } from './Icon.js';
import './logins.css';
import './setupcard.css';

/*
 * IN-CHAT SETUP (server/src/setupTools.ts `request_connector`, skillTools.ts
 * `attach_skill`, 2026-10-27).
 *
 * An agent that needs an app or a skill says so in one line and this card
 * appears under its run. The person finishes it here -- signs in, pastes a
 * key, or gives the agent an app the workspace already has -- and the run
 * carries on by itself. Nobody is sent to another screen.
 *
 * Each card IS the setup approval. Its yes is `approval.decide`, the same
 * call every approval makes; connecting goes through `connector.signIn` and
 * `connector.add`, the same calls the Apps screen makes. So there is no new
 * door to the daemon, and the agent only ever asked: the click is the
 * person's. A key typed here goes from the field to the vault; the agent is
 * told the app's name and nothing else.
 *
 * Looks like the secure-form card (logins.css): a quiet bordered row, no
 * lift, neutral buttons. Gold only once the person said yes.
 */

export type SetupAsk = { type: 'grant' | 'connect'; kind: string } | { type: 'skill'; slug: string };

/** What a setup approval's card asks for, from its target. Null for every other approval. */
export function setupAskOf(a: Pick<Approval, 'kind' | 'target'>): SetupAsk | null {
  if (a.kind !== 'setup') return null;
  const app = /^request_connector:(grant|connect):(.+)$/.exec(a.target);
  if (app) return { type: app[1] as 'grant' | 'connect', kind: app[2]! };
  const skill = /^attach_skill:(.+)$/.exec(a.target);
  if (skill) return { type: 'skill', slug: skill[1]! };
  return null;
}

export const isInChatSetup = (a: Pick<Approval, 'kind' | 'target'>): boolean => setupAskOf(a) !== null;

/** The agent's one line: the card's first paragraph (setupTools.ts writes it there). */
export function reasonOf(detail: string): string {
  return (detail.split(/\n{2,}/)[0] ?? '').trim();
}

/** attach_skill's card text: "<title>[ (from the library)]\n<description>". */
export function skillOf(detail: string, slug: string): { title: string; description: string; fromLibrary: boolean } {
  const [first = '', ...rest] = detail.split('\n');
  const fromLibrary = / \(from the library\)$/.test(first);
  return { title: first.replace(/ \(from the library\)$/, '').trim() || slug, description: rest.join(' ').trim(), fromLibrary };
}

/** The kinds that are one app: an older entry with the same name counts (server: `kindsOf`). */
function kindsOf(catalog: readonly ConnectorCatalogEntry[], kind: string): Set<string> {
  const entry = catalog.find((e) => e.kind === kind);
  const name = entry?.label.toLowerCase();
  return new Set([kind, ...(name ? catalog.filter((e) => !e.custom && e.label.toLowerCase() === name).map((e) => e.kind) : [])]);
}

export function SetupCard({ approval }: { approval: Approval }): JSX.Element | null {
  const ask = setupAskOf(approval);
  if (!ask) return null;
  return ask.type === 'skill' ? <SkillCard approval={approval} slug={ask.slug} /> : <AppCard approval={approval} kind={ask.kind} asked={ask.type} />;
}

/** The cards for one run, in the order they were asked. */
export function SetupCards({ approvals }: { approvals: readonly Approval[] }): JSX.Element | null {
  if (approvals.length === 0) return null;
  return (
    <div className="sfc-list">
      {approvals.map((a) => (
        <SetupCard key={a.id} approval={a} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The shell all three share                                           */
/* ------------------------------------------------------------------ */

function Shell({
  label,
  tile,
  title,
  sub,
  reason,
  actions,
  done,
  yes,
  children,
}: {
  label: string;
  tile: JSX.Element;
  title: string;
  sub: JSX.Element | string | null;
  reason?: string | null;
  actions?: JSX.Element | null;
  done: boolean;
  yes?: boolean;
  children?: JSX.Element | null;
}): JSX.Element {
  return (
    <section className={`sfc stc${done ? ' sfc--done' : ''}${yes ? ' stc--yes' : ''}`} aria-label={label}>
      <div className="stc__head">
        {tile}
        <div className="sfc__text">
          <h3 className="sfc__title">{title}</h3>
          {sub ? <p className="sfc__sub">{sub}</p> : null}
          {reason ? <p className="sfc__reason">{reason}</p> : null}
        </div>
        {actions ? <div className="sfc__actions">{actions}</div> : null}
      </div>
      {children ? <div className="stc__body">{children}</div> : null}
    </section>
  );
}

/** How it ended, in a few words, with the yes in gold. */
function Ended({ approval, yes }: { approval: Approval; yes: string }): JSX.Element {
  if (approval.state === 'granted') {
    return (
      <span className="stc__yes">
        <Check size={12} />
        {yes}
      </span>
    );
  }
  return <>{approval.state === 'denied' ? 'Not now' : approval.state === 'expired' ? 'Not answered' : 'Stopped'}</>;
}

function useDecide(approval: Approval): { busy: boolean; yes: () => void; no: () => void } {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const go = (decision: 'approve_once' | 'deny'): void => {
    if (busy || approval.state !== 'pending') return;
    setBusy(true);
    /* "Not now" is what the agent is told, word for word. */
    void actions.decide(approval.id, decision, decision === 'deny' ? 'Not now.' : undefined).finally(() => setBusy(false));
  };
  return { busy, yes: () => go('approve_once'), no: () => go('deny') };
}

/* ------------------------------------------------------------------ */
/* An app: give access, or connect it here                              */
/* ------------------------------------------------------------------ */

function AppCard({ approval, kind, asked }: { approval: Approval; kind: string; asked: 'grant' | 'connect' }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const decide = useDecide(approval);
  const agent = botById(state, approval.botId)?.name ?? 'Your agent';
  const entry = state.catalog.find((e) => e.kind === kind);
  const name = entry?.label ?? kind;
  const pending = approval.state === 'pending';
  const kinds = kindsOf(state.catalog, kind);
  const existing = state.connectors.filter((c) => kinds.has(c.kind));
  /*
   * Which card, fixed when it first shows: a connect card that flipped to
   * "give" the moment its own sign-in saved the connector would unmount the
   * sign-in before it heard back. Connected elsewhere meanwhile (the Apps
   * screen), the connect card also offers Give access.
   */
  const [givingAtFirst] = useState(() => existing.length > 0);
  const giving = pending ? givingAtFirst : asked === 'grant';
  const reason = reasonOf(approval.detail);

  useEffect(() => {
    if (pending && state.catalog.length === 0) void actions.refreshCatalog();
  }, [actions, pending, state.catalog.length]);

  const title = giving ? `Give ${agent} access to ${name}` : `Connect ${name}`;
  const tile = <ConnectorTile kind={kind} size={32} />;

  if (!pending) {
    const yes = asked === 'grant'
      ? simple ? `${agent} can use ${name} now` : `Given to ${agent}`
      : simple ? `Connected. ${agent} is carrying on` : `Connected and given to ${agent}`;
    return <Shell label={title} tile={tile} title={title} sub={<Ended approval={approval} yes={yes} />} done yes={approval.state === 'granted'} />;
  }

  if (giving) {
    return (
      <Shell
        label={title}
        tile={tile}
        title={title}
        sub={simple ? `${name} is already connected. ${agent} carries on once you say yes.` : `${existing[0]!.label} is connected in this workspace.`}
        reason={reason}
        done={false}
        actions={
          <>
            <button type="button" className="btn btn--quiet btn--sm" disabled={decide.busy} onClick={decide.no}>
              Not now
            </button>
            <button type="button" className="btn btn--primary btn--sm" disabled={decide.busy} onClick={decide.yes}>
              {decide.busy ? <Spinner /> : null}
              Give access
            </button>
          </>
        }
      />
    );
  }

  return (
    <Shell
      label={title}
      tile={tile}
      title={title}
      sub={entry?.blurb ?? null}
      reason={reason}
      done={false}
      actions={
        <>
          <button type="button" className="btn btn--quiet btn--sm" disabled={decide.busy} onClick={decide.no}>
            Not now
          </button>
          {existing.length > 0 ? (
            <button type="button" className="btn btn--primary btn--sm" disabled={decide.busy} onClick={decide.yes}>
              {decide.busy ? <Spinner /> : null}
              Give access
            </button>
          ) : null}
        </>
      }
    >
      {entry ? (
        <ConnectHere entry={entry} agent={agent} simple={simple} onConnected={decide.yes} />
      ) : (
        <p className="hint stc__wait">
          <Spinner /> Reading the app library…
        </p>
      )}
    </Shell>
  );
}

/**
 * The connect flows of the Apps screen's add drawer (Drawer.tsx `ConnectorAdd`),
 * in the card: "Sign in with <App>" where it signs in, the entry's own fields
 * where it takes a key, a folder or an address. Its end is the card's yes.
 */
function ConnectHere({
  entry,
  agent,
  simple,
  onConnected,
}: {
  entry: ConnectorCatalogEntry;
  agent: string;
  simple: boolean;
  onConnected: () => void;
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
    onConnected();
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
          onDone={() => onConnected()}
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
          <button type="button" className="linkish" onClick={() => actions.setDrawer({ kind: 'connector', connectorId: problem.connectorId })}>
            Open its settings
          </button>
        </p>
      ) : canSignIn ? null : (
        <p className="hint stc__note">{agent} never sees the key. It stays encrypted on this computer.</p>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* A skill                                                              */
/* ------------------------------------------------------------------ */

function SkillCard({ approval, slug }: { approval: Approval; slug: string }): JSX.Element {
  const state = useAppState();
  const simple = useSimple();
  const decide = useDecide(approval);
  const agent = botById(state, approval.botId)?.name ?? 'Your agent';
  const skill = skillOf(approval.detail, slug);
  const title = `Add the skill ${skill.title}`;
  const tile = (
    <span className="sfc__tile" aria-hidden="true">
      <Page size={15} />
    </span>
  );
  if (approval.state !== 'pending') {
    const yes = simple ? `Added. ${agent} follows it now` : `Added and given to ${agent}`;
    return <Shell label={title} tile={tile} title={title} sub={<Ended approval={approval} yes={yes} />} done yes={approval.state === 'granted'} />;
  }
  return (
    <Shell
      label={title}
      tile={tile}
      title={title}
      sub={skill.description || null}
      reason={simple ? null : skill.fromLibrary ? 'From the skill library' : null}
      done={false}
      actions={
        <>
          <button type="button" className="btn btn--quiet btn--sm" disabled={decide.busy} onClick={decide.no}>
            Not now
          </button>
          <button type="button" className="btn btn--primary btn--sm" disabled={decide.busy} onClick={decide.yes}>
            {decide.busy ? <Spinner /> : null}
            Add skill
          </button>
        </>
      }
    />
  );
}
