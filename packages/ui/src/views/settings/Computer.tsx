import { useEffect, useState } from 'react';
import { personNameProblem, type PersonView } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { Check, Plus } from '../../components/Icon.js';
import { Confirm } from '../../components/Menu.js';
import { copyText } from '../../lib/clipboard.js';
import { formatRelative } from '../../lib/format.js';
import {
  isDesktopShell,
  probeDaemon,
  shellClearRemoteDaemon,
  shellRemoteDaemon,
  shellSetRemoteDaemon,
  type RemoteDaemon,
} from '../../lib/platform.js';
import { DesktopControlGroup } from '../Labs.js';
import { PhoneTab } from '../PhoneApprovals.js';
import { Group, Pill, Row, SectionHead } from './ui.js';

/*
 * Settings › Computer: this computer and the devices that answer for it --
 * where the daemon runs (what was "Where It Runs"), what agents may do on the
 * desktop, the phones and chats that approve from elsewhere (what was "Phone
 * Approvals"), who else can reach a shared server, and where the data is.
 */

export function ComputerSection(): JSX.Element {
  const state = useAppState();
  return (
    <>
      <SectionHead title="Computer" />
      <RunsOnGroup />
      <DesktopControlGroup />
      <PhoneTab />
      <PeopleSection />
      {state.simple ? null : <DataGroup />}
    </>
  );
}

/**
 * Where the daemon runs.
 *
 * Routines fire while a daemon is running, so pointing this app at a server
 * is how a schedule survives a closed laptop. It is not sync: the server holds
 * the workspace, and this machine's own is simply not the one on screen.
 * Nothing is saved until `probeDaemon` has opened a real socket with the real
 * token -- an address that fails at the next launch would fail detached from
 * the change that caused it.
 */
function RunsOnGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const desktop = isDesktopShell();
  /* `undefined` is "still asking" and `null` is "not the desktop app". */
  const [remote, setRemote] = useState<RemoteDaemon | null | undefined>(desktop ? undefined : null);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    void shellRemoteDaemon().then((info) => {
      setRemote(info);
      if (info?.url) setUrl(info.url);
    });
  }, [desktop]);

  const attached = Boolean(remote?.url);

  const connect = (): void => {
    setBusy(true);
    setError(null);
    setSaved(false);
    void probeDaemon(url, token)
      .then(async (result) => {
        if (!result.ok) {
          setError(result.error);
          return;
        }
        await shellSetRemoteDaemon(url.trim(), token.trim());
        setRemote({ url: url.trim(), hasToken: true });
        /* The token is out of this component's hands now. */
        setToken('');
        setSaved(true);
        setConnecting(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'That could not be saved.');
      })
      .finally(() => setBusy(false));
  };

  const disconnect = (): void => {
    setBusy(true);
    setError(null);
    setSaved(false);
    void shellClearRemoteDaemon()
      .then(() => {
        setRemote({ url: null, hasToken: false });
        setUrl('');
        setSaved(true);
      })
      .catch((err: unknown) => {
        actions.store.toast('error', err instanceof Error ? err.message : 'That could not be changed.');
      })
      .finally(() => setBusy(false));
  };

  /* A browser tab has no shell to store anything in: it shows the daemon that served it. */
  const canChoose = desktop && remote !== undefined && remote !== null;

  return (
    <Group
      label="Your computer"
      note={
        saved ? (
          <strong>Saved. Close and reopen the app to connect{attached ? '' : ' to this machine'}.</strong>
        ) : undefined
      }
    >
      <Row
        name="Runs on"
        hint={
          attached
            ? `The workspace at ${remote?.url}; it keeps working while this machine sleeps`
            : state.storage?.remote
              ? 'A server on the network'
              : 'This computer · schedules run while the app is open'
        }
        lead={<span className="sx-dot is-on" aria-hidden="true" />}
        control={
          !canChoose || state.simple ? null : attached ? (
            <Pill busy={busy} onClick={disconnect}>
              Use this machine instead
            </Pill>
          ) : (
            <button type="button" className="sx-pill" aria-expanded={connecting} onClick={() => setConnecting((v) => !v)}>
              {connecting ? 'Cancel' : 'Connect to a server'}
            </button>
          )
        }
      >
        {connecting && !attached ? (
          <div className="sx-form">
            <label className="stack">
              <span className="label">Address</span>
              <input
                className="field"
                value={url}
                placeholder="wss://agents.example.com"
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setUrl(e.currentTarget.value)}
              />
            </label>
            <label className="stack">
              <span className="label">Token</span>
              <input
                className="field"
                type="password"
                value={token}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setToken(e.currentTarget.value)}
              />
            </label>
            <p className="hint">
              A daemon started with <code>--host</code> prints both. Checked before anything is saved; the token goes in this
              machine’s credential store.
            </p>
            <div className="sx-form__actions">
              <Pill primary busy={busy} disabled={!url.trim() || !token.trim()} onClick={connect}>
                {busy ? 'Checking…' : 'Connect'}
              </Pill>
            </div>
          </div>
        ) : null}
        {error ? <p className="hint err">{error}</p> : null}
      </Row>
    </Group>
  );
}

/**
 * People with access to a shared server.
 *
 * Shown on a daemon that is on a network, or that already has people, and
 * nowhere else: on a laptop's own daemon there is nobody else to let in.
 *
 * THE TOKEN IS SHOWN ONCE. The daemon keeps only a hash, so this is the one
 * moment it exists anywhere a person can read it. It sits in this component's
 * state until Done, and is never written to the store, a toast or a log.
 */
export function PeopleSection({
  initialList,
  initialToken = null,
}: {
  /** For a test, which cannot wait for `people.list` to answer. */
  initialList?: { owner: string; people: PersonView[] };
  initialToken?: { name: string; token: string } | null;
} = {}): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const access = state.access;
  const visible = Boolean(access) && (state.storage?.remote === true || access?.shared === true);
  const isAdmin = access?.you.role === 'admin';

  /* `undefined` is still asking; `null` is a daemon that keeps no list. */
  const [list, setList] = useState<{ owner: string; people: PersonView[] } | null | undefined>(initialList);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ name: string; token: string } | null>(initialToken);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const refresh = (): void => {
    void actions.listPeople().then(setList);
  };
  useEffect(() => {
    if (visible) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!visible || list === undefined || list === null || !access) return null;

  const add = (): void => {
    const problem = personNameProblem(name);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    void actions
      .addPerson(name.trim(), admin ? 'admin' : 'member')
      .then((result) => {
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setMade({ name: result.name, token: result.token });
        setCopied(false);
        setAdding(false);
        setName('');
        setAdmin(false);
        refresh();
      })
      .finally(() => setBusy(false));
  };

  const remove = (who: string): void => {
    setBusy(true);
    void actions
      .removePerson(who)
      .then((ok) => {
        if (ok) actions.store.toast('info', `${who} no longer has access.`);
        setRemoving(null);
        refresh();
      })
      .finally(() => setBusy(false));
  };

  const you = (n: string): JSX.Element | null =>
    n.toLowerCase() === access.you.name.toLowerCase() ? <span className="people__you"> (you)</span> : null;

  return (
    <Group
      label="People with access"
      action={
        isAdmin && !made && !adding ? (
          <Pill
            onClick={() => {
              setAdding(true);
              setError(null);
            }}
          >
            <Plus size={12} />
            Add a person
          </Pill>
        ) : null
      }
      note="Each person signs in with their own token. Only whoever started a task can approve it; anyone can deny or stop it."
    >
      <Row name={<>{list.owner}{access.you.name === list.owner ? <span className="people__you"> (you)</span> : null}</>} hint="Admin · the server’s own token" />
      {list.people.map((p) =>
        removing === p.name ? (
          <div key={p.name} className="sx-card__msg">
            <Confirm
              text={
                <>
                  Remove <strong>{p.name}</strong>? Their token stops working and any window they have open closes.
                </>
              }
              confirmLabel="Remove"
              working={busy}
              onCancel={() => setRemoving(null)}
              onConfirm={() => remove(p.name)}
            />
          </div>
        ) : (
          <Row
            key={p.name}
            name={
              <>
                {p.name}
                {you(p.name)}
              </>
            }
            hint={`${p.role === 'admin' ? 'Admin' : 'Member'} · ${p.lastUsedAt ? `last used ${formatRelative(p.lastUsedAt)}` : 'not used yet'}`}
            control={
              isAdmin ? (
                <Pill disabled={busy} onClick={() => setRemoving(p.name)}>
                  Remove
                </Pill>
              ) : null
            }
          />
        ),
      )}
      {list.people.length === 0 ? <p className="sx-empty">Nobody else has access yet.</p> : null}

      {made ? (
        <div className="people__token sx-card__msg" role="status">
          <p className="hint hint--strong">{made.name}&rsquo;s token</p>
          <div className="people__token-row">
            <code className="people__token-value">{made.token}</code>
            <Pill onClick={() => void copyText(made.token).then(setCopied)}>
              {copied ? <Check size={12} /> : null}
              {copied ? 'Copied' : 'Copy'}
            </Pill>
          </div>
          <p className="hint">
            This is the only time it is shown. Send it to {made.name} privately. They paste it, with this server&rsquo;s
            address, into Settings › Computer.
          </p>
          <div className="sx-form__actions">
            <Pill onClick={() => setMade(null)}>Done</Pill>
          </div>
        </div>
      ) : null}

      {isAdmin && !made && adding ? (
        <div className="sx-form sx-card__msg">
          <label className="stack">
            <span className="label">Name</span>
            <input
              className="field field--short"
              value={name}
              placeholder="Maaz"
              maxLength={32}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setName(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add();
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setAdding(false);
                }
              }}
            />
          </label>
          <label className="people__check">
            <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
            <span>Can add and remove people</span>
          </label>
          <div className="sx-form__actions">
            <Pill primary busy={busy} disabled={!name.trim()} onClick={add}>
              Make a token
            </Pill>
            <Pill onClick={() => setAdding(false)}>Cancel</Pill>
          </div>
        </div>
      ) : null}

      {error ? <p className="hint err sx-card__msg">{error}</p> : null}
    </Group>
  );
}

/**
 * Where the key that unlocks saved secrets lives, said as it is: on a machine
 * where the keychain was unavailable the key is a file beside the vault, and
 * the forms used to promise "your credential store" whatever the truth.
 */
export function vaultKeyCopy(source: 'keychain' | 'file' | 'environment'): string {
  if (source === 'keychain') return 'Encrypted on this computer; the key is kept in your system keychain.';
  if (source === 'environment') return 'Encrypted on this computer, with a key given to Lobstack’s background service when it started.';
  return 'Encrypted on this computer; the key is kept in a protected file next to them, so a copy of this folder includes both.';
}

/** Where the daemon keeps things, in words rather than keys. Paths are the real ones, and selectable. */
function DataGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const storage = state.storage;
  const connected = actions.transport.status() === 'open';
  return (
    <Group label="Where your data lives" note="Something wrong? Send the log file. It records what happened, never what was said.">
      <Row name="Database file" hint={<span className="mono sx-path">{storage?.dbFile ?? 'unknown'}</span>} />
      <Row name="Data folder" hint={<span className="mono sx-path">{storage?.dataDir ?? 'unknown'}</span>} />
      <Row
        name="Log file"
        hint={storage?.logFile ? <span className="mono sx-path">{storage.logFile}</span> : 'Not writing to disk'}
      />
      <Row name="Who can reach it" hint={storage?.remote ? 'Anyone on the network with the token' : 'This computer only'} />
      {storage?.vaultKeySource ? <Row name="Saved keys and tokens" hint={vaultKeyCopy(storage.vaultKeySource)} /> : null}
      <Row
        name="Connection"
        hint={connected ? 'Connected' : actions.transport.status()}
        lead={<span className={`sx-dot${connected ? ' is-on' : ''}`} aria-hidden="true" />}
      />
      {/* Empty on every healthy install; what the daemon survived on its way up. */}
      {storage?.problems.map((problem) => (
        <p key={problem} className="hint err sx-card__msg">
          {problem}
        </p>
      ))}
      {storage?.remote ? (
        <p className="hint err sx-card__msg">Anyone who can reach that address with the token can act as every agent.</p>
      ) : null}
    </Group>
  );
}
