import { PermissionsTab } from './Permissions.js';
import { useEffect, useRef, useState } from 'react';
import { MemoryList } from './MemoryList.js';
import { TastePanel } from '../components/TastePanel.js';
import { LabsTab } from './Labs.js';
import {
  HISTORY_RETENTION_CHOICES,
  MAX_MEMORY_BUDGET_CHARS,
  MIN_MEMORY_BUDGET_CHARS,
  formatUsd,
  personNameProblem,
  type PersonView,
} from '@harness/core';
import { applyTheme, readTheme, useActions, useAppState, type ThemeChoice } from '../state/app.js';
import type { SettingsTab } from '../state/store.js';
import { Check, Plus, Refresh, Spinner } from '../components/Icon.js';
import { Confirm } from '../components/Menu.js';
import { copyText } from '../lib/clipboard.js';
import { formatRelative } from '../lib/format.js';
import { ProviderPanel } from '../components/ProviderPanel.js';
import { WebSearchKeys } from '../components/WebSearchKeys.js';
import { Collapsible } from '../components/Collapsible.js';
import { updateReport } from '../components/ReportDialog.js';
import { imageToLogo } from '../lib/avatarImage.js';
import { BillToSuggestions } from '../components/BillTo.js';
import {
  codeSigning,
  isDesktopShell,
  probeDaemon,
  runUpdate,
  shellClearRemoteDaemon,
  shellRemoteDaemon,
  shellSetRemoteDaemon,
  updateChannel,
  type RemoteDaemon,
  type UpdateChannel,
  type UpdateState,
} from '../lib/platform.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import { SharingTab } from './Sharing.js';
import { PhoneTab } from './PhoneApprovals.js';
import { Select, type SelectOption } from '../components/Select.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import { RoutingLimits } from '../components/RoutingControls.js';
import { PasswordsTab } from './Credentials.js';
import './views.css';

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/* ------------------------------------------------------------------ */
/* Save on blur                                                        */
/* ------------------------------------------------------------------ */

type SaveState = 'idle' | 'saving' | 'saved';

/**
 * The quiet acknowledgement beside a field's own label.
 *
 * Settings has no Save button: a field saves when you leave it, which is what
 * people already expect, and the alternative -- a form-wide submit -- means
 * every visit ends with wondering whether you pressed it. So the field has to
 * say for itself that it landed.
 */
function Saved({ state }: { state: SaveState }): JSX.Element | null {
  if (state === 'idle') return null;
  if (state === 'saving') {
    return (
      <span className="saved saved--working">
        <Spinner size={12} />
        Saving
      </span>
    );
  }
  return (
    <span className="saved" role="status">
      <Check size={12} />
      Saved
    </span>
  );
}

/**
 * One field that saves itself.
 *
 * `value` is the committed value from the workspace; the draft is local until
 * blur. Saving only fires when something actually changed, so tabbing through
 * a settings page does not write four times.
 */
function useSaveOnBlur(
  value: string,
  save: (next: string) => Promise<boolean>,
): {
  draft: string;
  setDraft: (v: string) => void;
  state: SaveState;
  commit: () => void;
} {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<SaveState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setDraft(value), [value]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const commit = (): void => {
    if (draft === value) return;
    setState('saving');
    void save(draft).then((ok) => {
      setState(ok ? 'saved' : 'idle');
      if (!ok) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), 2500);
    });
  };

  return { draft, setDraft, state, commit };
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

/**
 * The build says it is unsigned, before the operating system does.
 *
 * SmartScreen's "Windows protected your PC" and Gatekeeper's "cannot be
 * opened" read as verdicts on the app. They are verdicts on the absence of a
 * certificate, and saying that here, in words, is the difference between a
 * person who understands the warning and one who learns to click through all
 * of them.
 */
export function UnsignedNotice({ signing = codeSigning() }: { signing?: ReturnType<typeof codeSigning> }): JSX.Element | null {
  if (signing !== 'unsigned') return null;
  return (
    <details className="hint unsigned">
      <summary>This build is not code-signed — see why</summary>
      <p>
        Windows SmartScreen warns when you install it (More info, then Run anyway), and macOS will
        not open a downloaded copy until you right-click it and choose Open. That is what any
        installer without a publisher certificate gets.
      </p>
      <p>
        A certificate is issued to the publisher after the certificate authority, or Apple, has
        checked who they are. That has not been done yet, so builds are unsigned. Signing proves
        who published a file and that it has not been altered since; it says nothing about what
        the app does. The release pipeline starts signing the moment the certificates exist.
      </p>
    </details>
  );
}

/**
 * Where the daemon runs.
 *
 * WHAT THIS IS FOR. Routines fire while a daemon is running, and until now the
 * only daemon this app could talk to was the one on this machine -- so a
 * schedule and a closed laptop were mutually exclusive, and the workaround was
 * to leave the app behind and open the container's web UI in a browser.
 *
 * WHAT IT IS NOT. Not sync. One daemon per data directory is a standing
 * constraint, not an oversight, so pointing this app at a container means the
 * container holds the workspace and this machine's own workspace is simply not
 * the one being shown. That sentence is in the copy below, because a reader who
 * assumes sync will assume their local threads are being uploaded.
 *
 * NOTHING IS SAVED UNTIL IT IS PROVED. `probeDaemon` opens a real socket with
 * the real token first. A settings field that accepts an address and fails
 * silently at the next launch is worse than no field: the failure arrives
 * detached from the change that caused it.
 */
function RunsOnSection(): JSX.Element | null {
  const actions = useActions();
  /* `undefined` is "still asking" and `null` is "not the desktop app". */
  const [remote, setRemote] = useState<RemoteDaemon | null | undefined>(undefined);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void shellRemoteDaemon().then((info) => {
      setRemote(info);
      if (info?.url) setUrl(info.url);
    });
  }, []);

  /* A browser tab has no shell to store anything in, and the daemon it is
     talking to is whichever one served it. There is nothing to choose. */
  if (!isDesktopShell() || remote === undefined || remote === null) return null;

  const attached = Boolean(remote.url);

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
        /* The token is out of this component's hands now, and holding it in a
           React state that survives navigation buys nothing. */
        setToken('');
        setSaved(true);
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
        actions.store.toast(
          'error',
          err instanceof Error ? err.message : 'That could not be changed.',
        );
      })
      .finally(() => setBusy(false));
  };

  return (
    <section className="sect">
      <h3 className="sect__title">Runs on</h3>

      <p className="hint hint--strong">
        {attached
          ? `This app is showing the workspace at ${remote.url}.`
          : 'This machine. Routines fire only while the app is open.'}
      </p>

      {attached ? (
        <>
          <p className="hint">
            That daemon holds the workspace, so it keeps working when this machine sleeps. Nothing
            is copied in either direction — this machine&rsquo;s own workspace is still there, and
            is simply not the one on screen.
          </p>
          <div className="gate__actions">
            <button type="button" className="btn" disabled={busy} onClick={disconnect}>
              {busy ? <Spinner /> : null}
              Use this machine instead
            </button>
          </div>
        </>
      ) : (
        <>
          <Collapsible label="Point it at another daemon" summary="to keep routines firing">
            <p className="hint">
              A daemon started with <code>--host</code> prints its address and token when it
              launches. If someone gave you access to theirs, use the token they sent you. Both are
              checked here before anything is saved.
            </p>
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
            <div className="gate__actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy || !url.trim() || !token.trim()}
                onClick={connect}
              >
                {busy ? <Spinner /> : null}
                {busy ? 'Checking…' : 'Connect'}
              </button>
            </div>
            <p className="hint">
              The token is kept in this machine&rsquo;s credential store, not in a file.
            </p>
          </Collapsible>
        </>
      )}

      {error ? <p className="hint err">{error}</p> : null}
      {saved ? (
        <p className="hint hint--strong">
          Saved. Close and reopen the app to connect{attached ? '' : ' to this machine'}.
        </p>
      ) : null}
    </section>
  );
}

/**
 * People with access to a shared server.
 *
 * Shown on a daemon that is on a network, or that already has people, and
 * nowhere else: on a laptop's own daemon there is nobody else to let in, and a
 * single-user install should look exactly as it always has.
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

  return (
    <section className="sect">
      <h3 className="sect__title">People with access</h3>
      <p className="hint">
        Each person signs in with their own token, so the app shows who started a run and who
        approved it. Only the person who started a run can approve what it asks for. Anyone here can
        deny it or stop it.
      </p>

      <ul className="people">
        <li className="people__row">
          <span className="people__name">
            {list.owner}
            {access.you.name === list.owner ? <span className="people__you"> (you)</span> : null}
          </span>
          <span className="people__meta">Admin · the server&rsquo;s own token</span>
        </li>
        {list.people.map((p) =>
          removing === p.name ? (
            <li key={p.name} className="people__row people__row--confirming">
              <Confirm
                text={
                  <>
                    Remove <strong>{p.name}</strong>? Their token stops working and any window they
                    have open closes.
                  </>
                }
                confirmLabel="Remove"
                working={busy}
                onCancel={() => setRemoving(null)}
                onConfirm={() => remove(p.name)}
              />
            </li>
          ) : (
            <li key={p.name} className="people__row">
              <span className="people__name">
                {p.name}
                {p.name.toLowerCase() === access.you.name.toLowerCase() ? (
                  <span className="people__you"> (you)</span>
                ) : null}
              </span>
              <span className="people__meta">
                {p.role === 'admin' ? 'Admin' : 'Member'} ·{' '}
                {p.lastUsedAt ? `last used ${formatRelative(p.lastUsedAt)}` : 'not used yet'}
              </span>
              {isAdmin ? (
                <button
                  type="button"
                  className="btn btn--sm btn--quiet people__remove"
                  disabled={busy}
                  onClick={() => setRemoving(p.name)}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ),
        )}
      </ul>

      {list.people.length === 0 ? (
        <p className="hint">Nobody else has access yet.</p>
      ) : null}

      {made ? (
        <div className="people__token" role="status">
          <p className="hint hint--strong">{made.name}&rsquo;s token</p>
          <div className="people__token-row">
            <code className="people__token-value">{made.token}</code>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void copyText(made.token).then(setCopied)}
            >
              {copied ? <Check size={12} /> : null}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="hint">
            This is the only time it is shown. Send it to {made.name} privately. They paste it, with
            this server&rsquo;s address, into Settings › Where It Runs.
          </p>
          <div className="gate__actions">
            <button type="button" className="btn" onClick={() => setMade(null)}>
              Done
            </button>
          </div>
        </div>
      ) : null}

      {isAdmin && !made ? (
        adding ? (
          <div className="people__add">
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
                  if (e.key === 'Escape') setAdding(false);
                }}
              />
            </label>
            <label className="people__check">
              <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
              <span>Can add and remove people</span>
            </label>
            <div className="gate__actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy || !name.trim()}
                onClick={add}
              >
                {busy ? <Spinner /> : null}
                Make a token
              </button>
              <button type="button" className="btn btn--quiet" onClick={() => setAdding(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="gate__actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAdding(true);
                setError(null);
              }}
            >
              <Plus />
              Add a person
            </button>
          </div>
        )
      ) : null}

      {error ? <p className="hint err">{error}</p> : null}
    </section>
  );
}

/**
 * Updates.
 *
 * Absent in a browser tab, where there is no app to replace. Present in the
 * desktop shell whether or not this build has a channel — and that is the
 * point. The endpoint and the public key are written at release time, so a
 * build made without them cannot ever find an update; the section says so in
 * words rather than leaving a control that quietly does nothing, which is how
 * people learn to ignore the one that eventually matters.
 *
 * Nothing happens without a press. An app that installs a new version of
 * itself while somebody is halfway through approving a write is not being
 * helpful.
 */
function UpdateSection(): JSX.Element | null {
  // `null` is "still asking". Rendering "no channel" for a frame and then
  // replacing it with a working button reads as a bug, so it waits.
  const state0 = useAppState();
  const actions = useActions();
  const [channel, setChannel] = useState<UpdateChannel | null>(null);
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });

  useEffect(() => {
    void updateChannel().then(setChannel);
  }, []);

  if (channel === null || channel === 'browser') return null;

  const configured = channel === 'ready';
  const busy =
    state.kind === 'checking' || state.kind === 'downloading' || state.kind === 'installing';

  return (
    <section className="sect">
      <h3 className="sect__title">Updates</h3>
      {/*
       * The version, said out loud. It has always arrived in the bootstrap and
       * was used for exactly one thing -- the protocol-mismatch sentence -- so
       * the app knew which build it was and never told anybody. It is the
       * first thing a person has to answer when something goes wrong.
       */}
      <UnsignedNotice />
      <div className="gate__actions">
        <button
          type="button"
          className="btn"
          disabled={busy || !configured}
          onClick={() => void runUpdate(setState)}
        >
          {busy ? <Spinner /> : <Refresh />}
          {state.kind === 'checking'
            ? 'Checking…'
            : state.kind === 'downloading'
              ? 'Downloading…'
              : state.kind === 'installing'
                ? 'Installing…'
                : 'Check for updates'}
        </button>
      </div>
      {/*
       * The honest empty state. It names the cause and gives the one thing
       * that still works, because "not configured" on its own leaves somebody
       * stuck on an old build with nowhere to go.
       */}
      {!configured ? (
        <p className="hint">
          This build has no update channel — it was produced without the release signing key, so
          it cannot check for or install anything. Install a newer version by hand from the
          downloads page.
        </p>
      ) : null}
      {state.kind === 'current' ? (
        <p className="hint hint--strong">You are on the latest version.</p>
      ) : null}
      {state.kind === 'available' ? (
        <p className="hint hint--strong">Version {state.version} is available.</p>
      ) : null}
      {state.kind === 'restart' ? (
        <p className="hint hint--strong">
          Installed. Close and reopen the app to finish.
        </p>
      ) : null}
      {state.kind === 'failed' ? (
        <p className="hint err">
          {state.phase === 'installing'
            ? 'Could not install the update: '
            : state.phase === 'downloading'
              ? 'Could not download the update: '
              : 'Could not check for updates: '}
          {state.message}{' '}
          <button type="button" className="linkish" onClick={() => actions.store.openReport(updateReport(state))}>
            Send report
          </button>
        </p>
      ) : null}
    </section>
  );
}

/*
 * THE PARTS OF SETTINGS.
 *
 * It was one long page -- workspace, appearance, the engine, a price table,
 * where the daemon runs, updates, data paths -- in the order each was added,
 * which is the order nobody looks for anything in. "It's getting confusing"
 * was the fair verdict. Six parts now, each answering one question, with a
 * list on the left that says which question you are on.
 *
 * The names are Title Case, as a navigation list's are (Brandon, 2026-10-03:
 * "AI Engine, Where It Runs, Phone Approvals, About & Updates" -- "AI
 * Engine" renamed "AI Account" on 2026-10-22, plain words for new users), and the
 * heading over each part is the same name. Everything under the heading stays
 * in sentence case.
 */
export const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; blurb: string }> = [
  { id: 'general', label: 'General', blurb: 'The workspace’s name and how the app looks.' },
  { id: 'engine', label: 'AI Account', blurb: 'Which service answers your agents, and what each model costs.' },
  { id: 'memory', label: 'Memory', blurb: 'What your agents remember, where each note came from, and what you want forgotten.' },
  { id: 'permissions', label: 'Permissions', blurb: 'What each agent can reach, what it asks about first, and what it may spend.' },
  /* The id stays `logins`: every link to Settings › Logins lands here. */
  { id: 'logins', label: 'Passwords & keys', blurb: 'Logins, keys, cards and bank accounts your agents can use without seeing them, kept encrypted on this computer.' },
  { id: 'runs', label: 'Where It Runs', blurb: 'This computer or a server, and where the data lives.' },
  { id: 'phone', label: 'Phone Approvals', blurb: 'Answer your agents from your phone when you’re away from here.' },
  { id: 'sharing', label: 'Sharing', blurb: 'The same agents on another computer, or for a teammate.' },
  { id: 'labs', label: 'Labs', blurb: 'Early features, off until you turn them on.' },
  { id: 'about', label: 'About & Updates', blurb: 'Which version this is, and getting the next one.' },
];

export function Settings(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const tab: SettingsTab = state.view.kind === 'settings' && state.view.tab ? state.view.tab : 'general';
  const current = SETTINGS_TABS.find((t) => t.id === tab) ?? SETTINGS_TABS[0]!;
  const navInd = useSlidingIndicator<HTMLElement>(tab);

  return (
    <div className="page page--settings">
      <header className="page__head">
        <h1 className="page__title">Settings</h1>
        <p className="page__sub">For the whole workspace. An agent’s own instructions, model and budget are on the agent.</p>
      </header>

      <div className="page__body">
        <div className="settings">
          <nav className="settings__nav" aria-label="Settings" ref={navInd}>
            {SETTINGS_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`settings__tab${t.id === tab ? ' is-on' : ''}`}
                aria-current={t.id === tab ? 'page' : undefined}
                onClick={() => actions.setView({ kind: 'settings', tab: t.id })}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="settings__panel">
            <header className="settings__head">
              <h2 className="settings__title">{current.label}</h2>
              <p className="settings__blurb">{current.blurb}</p>
            </header>
            {tab === 'general' ? (
              <>
                <AdvancedSection />
                <GeneralTab />
                <HistorySection />
                <RoutingSection />
              </>
            ) : null}
            {tab === 'engine' ? <EngineTab /> : null}
            {tab === 'memory' ? <MemoryTab /> : null}
            {tab === 'permissions' ? <PermissionsTab /> : null}
            {tab === 'logins' ? <PasswordsTab /> : null}
            {tab === 'runs' ? (
              <>
                <RunsOnSection />
                <PeopleSection />
                <DataSection />
              </>
            ) : null}
            {tab === 'phone' ? <PhoneTab /> : null}
            {tab === 'sharing' ? <SharingTab /> : null}
            {tab === 'labs' ? <LabsTab /> : null}
            {tab === 'about' ? <AboutTab /> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Show advanced: simple mode's off switch, and its on switch (lib/uiMode.ts).
 *
 * At the top of General because it changes how every other screen looks, and
 * because a person who was told "turn on Show advanced" should find it on the
 * first screen of Settings. Exported for its test.
 */
export function AdvancedSection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const advanced = !state.simple;
  return (
    <section className="sect">
      <div className="switch-row">
        <span className="switch-row__text">
          <span className="switch-row__label" id="show-advanced-label">
            Show advanced
          </span>
          <span className="hint">
            The terminal, the canvas button, channels, repositories, the thinking and Delegate controls, token
            counts, and each tool call by its own name. Off keeps the screens to what you need to get work done;
            nothing is switched off, only out of sight. Kept on this device, for this workspace.
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={advanced}
          aria-labelledby="show-advanced-label"
          className={`toggle${advanced ? ' is-on' : ''}`}
          onClick={() => actions.setSimple(advanced)}
        >
          <span className="toggle__knob" />
        </button>
      </div>
    </section>
  );
}

function GeneralTab(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  const [theme, setTheme] = useState<ThemeChoice>(readTheme());
  const themeSeg = useSlidingIndicator<HTMLDivElement>(theme);

  /*
   * A workspace has to have a name, and this is the field that let it not.
   *
   * There is no Save button here -- a field saves when you leave it -- so
   * clearing this one and tabbing away wrote an empty string straight to the
   * daemon. The daemon refuses a blank name now; this puts the old one back
   * rather than leaving an empty box and an error toast.
   */
  const name = useSaveOnBlur(workspace?.name ?? '', (next) => actions.updateWorkspace({ name: next.trim() }));
  const billTo = useSaveOnBlur(workspace?.billTo ?? '', (next) =>
    actions.updateWorkspace({ billTo: next.trim() ? next : null }),
  );

  return (
    <>
      <section className="sect">
        <label className="stack">
          <span className="label">
            Workspace name
            <Saved state={name.state} />
          </span>
          <input
            className="field field--short"
            value={name.draft}
            onChange={(e) => name.setDraft(e.target.value)}
            onBlur={() => {
              if (!name.draft.trim()) {
                name.setDraft(workspace?.name ?? '');
                return;
              }
              name.commit();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <p className="hint">Saves when you click away.</p>
      </section>

      <section className="sect">
        <label className="stack">
          <span className="label">
            Bill to
            <Saved state={billTo.state} />
          </span>
          <input
            className="field field--short"
            list="clients-workspace"
            placeholder="No client"
            value={billTo.draft}
            maxLength={60}
            onChange={(e) => billTo.setDraft(e.target.value)}
            onBlur={() => billTo.commit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
          <BillToSuggestions id="clients-workspace" />
        </label>
        <p className="hint">
          The client this workspace&rsquo;s runs are for, like &ldquo;Acme&rdquo;. Every run records it, so Runs can
          total and export the month per client; on the Lobstack Gateway each call is also tagged with it. An agent can
          name its own in its profile.
        </p>
      </section>

      <LogoField />

      <section className="sect">
        <span className="label">Appearance</span>
        <div className="segmented" role="radiogroup" aria-label="Colour scheme" ref={themeSeg}>
          {THEMES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={theme === t.value}
              className={`segmented__btn${theme === t.value ? ' is-on' : ''}`}
              onClick={() => {
                setTheme(t.value);
                applyTheme(t.value);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="hint">System follows your computer. Kept on this device, not in the workspace.</p>
      </section>
    </>
  );
}

/**
 * The letterhead. One image, set at the top of every document a bot exports:
 * the first page's header in Word, above the title in a PDF.
 */
function LogoField(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logo = state.workspace?.logo ?? null;

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await actions.updateWorkspace({ logo: await imageToLogo(file) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <section className="sect">
      <span className="label">Your logo</span>
      <div className="logo-field">
        <div className={`logo-field__preview${logo ? '' : ' is-empty'}`}>
          {logo ? <img src={logo} alt="Workspace logo" /> : <span>No logo</span>}
        </div>
        <div className="logo-field__actions">
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Spinner /> : null}
            {logo ? 'Replace' : 'Upload a logo'}
          </button>
          {logo ? (
            <button
              type="button"
              className="btn btn--sm btn--quiet"
              disabled={busy}
              onClick={() => void actions.updateWorkspace({ logo: null })}
            >
              Remove
            </button>
          ) : null}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      {error ? (
        <p className="err">{error}</p>
      ) : (
        <p className="hint">
          Put at the top of every document your agents export, in Word and in PDF. A wide logo on a transparent
          background looks best.
        </p>
      )}
    </section>
  );
}

function EngineTab(): JSX.Element {
  const state = useAppState();
  return (
    <>
      {/* The one decision that determines who bills you. A control, open --
          and untitled, because the part's own heading already says "AI account". */}
      <ProviderPanel title="" />

      <ModelRoutingSection />

      <WebSearchKeys />

      {/*
        * Closed by default: a read-only price catalogue of unbounded height,
        * and the count in the closed state is what most visits read it for.
        */}
      <Collapsible label="Models" count={state.models.length} summary="the prices Spend is worked out from">
        <div className="table-scroll">
          <table className="table table--dense">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Tier</th>
                <th scope="col" className="table__right">
                  In / Mtok
                </th>
                <th scope="col" className="table__right">
                  Out / Mtok
                </th>
                <th scope="col" className="table__right">
                  Cached in
                </th>
              </tr>
            </thead>
            <tbody>
              {state.models.length === 0 ? (
                <tr>
                  <td colSpan={5} className="table__empty">
                    The engine hasn’t said which models it offers.
                  </td>
                </tr>
              ) : (
                state.models.map((model) => (
                  <tr key={model.id}>
                    <td>
                      <span className="cell-model">{model.name}</span>
                      <span className="cell-id mono">{model.id}</span>
                    </td>
                    <td>
                      <span className="chip">{model.tier}</span>
                    </td>
                    <td className="table__right num">{formatUsd(model.inputUsdPerMTok)}</td>
                    <td className="table__right num">{formatUsd(model.outputUsdPerMTok)}</td>
                    <td className="table__right num">{formatUsd(model.cachedInputUsdPerMTok)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="hint hint--strong">
          Published prices per million tokens, applied as each step finishes. Cached input costs
          about a tenth of fresh input.
        </p>
      </Collapsible>
    </>
  );
}

function MemoryTab(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workspace = state.workspace;
  const knowledge = useSaveOnBlur(workspace?.knowledgeMd ?? '', (next) =>
    actions.updateWorkspace({ knowledgeMd: next }),
  );
  const budget = useSaveOnBlur(String(workspace?.memoryBudgetChars ?? ''), (next) =>
    actions.updateWorkspace({ memoryBudgetChars: Number(next) }),
  );

  return (
    <>
      <MemoryList />

      <section className="sect">
        <h3 className="sect__title">Your taste</h3>
        <p className="hint">
          Preferences that show across your agents — noticed from your edits, corrections and thumbs, kept in your own
          memory on this computer, and read by every agent. Each agent’s own taste is on its profile.
        </p>
        <TastePanel botId={null} who="your agents" />
      </section>

      <section className="sect">
        <label className="stack">
          <span className="label">
            Shared knowledge
            <Saved state={knowledge.state} />
          </span>
          <textarea
            className="field field--measure field--knowledge"
            rows={10}
            spellCheck
            value={knowledge.draft}
            onChange={(e) => knowledge.setDraft(e.target.value)}
            onBlur={knowledge.commit}
          />
        </label>
        <p className="hint">
          Read by every agent on every turn, so it is paid for on every turn. Facts only — what the
          company does, who the customers are, how you like work reported. Markdown. Saves when you
          click away.
        </p>
      </section>

      <section className="sect">
        <label className="stack">
          <span className="label">
            Memory budget, in characters
            <Saved state={budget.state} />
          </span>
          <input
            className="field field--short"
            type="number"
            inputMode="numeric"
            min={MIN_MEMORY_BUDGET_CHARS}
            max={MAX_MEMORY_BUDGET_CHARS}
            step={1000}
            value={budget.draft}
            onChange={(e) => budget.setDraft(e.target.value)}
            onBlur={() => {
              const n = Number(budget.draft);
              if (!Number.isFinite(n) || n < MIN_MEMORY_BUDGET_CHARS || n > MAX_MEMORY_BUDGET_CHARS) {
                budget.setDraft(String(workspace?.memoryBudgetChars ?? ''));
                return;
              }
              budget.commit();
            }}
          />
        </label>
        <p className="hint">
          The most of an agent’s notes plus the knowledge above sent on one turn (about four characters
          a token). Past it the oldest lines are left out first; pinned notes are always kept. Each
          agent’s profile shows exactly what would be sent.
        </p>
      </section>
    </>
  );
}

const RETENTION_OPTIONS: SelectOption<string>[] = HISTORY_RETENTION_CHOICES.map((d) => ({
  value: d === null ? 'forever' : String(d),
  label: d === null ? 'Forever' : d === 365 ? 'For a year' : `For ${d} days`,
}));

/**
 * How long conversations are kept, and a way to take them all with you.
 *
 * Everything is on this computer whatever this says. What it changes is when
 * the words of an idle conversation are cleared; what it cost and the files it
 * made are kept, because Spend and Library are not conversations.
 */
function HistorySection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const days = state.workspace?.historyRetentionDays ?? null;
  const [exporting, setExporting] = useState<'markdown' | 'json' | null>(null);

  async function exportAll(format: 'markdown' | 'json'): Promise<void> {
    setExporting(format);
    try {
      const got = await actions.ask('history.export', { format });
      if (got) await saveBytesAs(got.name, new TextEncoder().encode(got.content), got.mediaType);
    } finally {
      setExporting(null);
    }
  }
  return (
    <section className="sect">
      <h3 className="sect__title">Conversations</h3>
      <label className="stack">
        <span className="label">Keep conversations</span>
        <Select
          value={days === null ? 'forever' : String(days)}
          options={RETENTION_OPTIONS}
          ariaLabel="Keep conversations"
          className="field--short"
          onChange={(v) => void actions.updateWorkspace({ historyRetentionDays: v === 'forever' ? null : Number(v) })}
        />
      </label>
      <p className="hint">
        Kept on this computer either way. After this long without a message, a conversation’s words are cleared;
        what it cost and any files it made stay in Spend and Library.
      </p>
      <span className="label export-label">Export all conversations</span>
      <div className="export-row">
        {(['markdown', 'json'] as const).map((format) => (
          <button
            key={format}
            type="button"
            className="btn btn--sm"
            disabled={exporting !== null}
            onClick={() => void exportAll(format)}
          >
            {exporting === format ? <Spinner /> : null}
            {format === 'markdown' ? 'Markdown' : 'JSON'}
          </button>
        ))}
      </div>
      <p className="hint">
        Markdown is one file to read or paste anywhere. JSON keeps every message with who sent it and when, for
        another tool to read. One conversation exports from its Conversations list.
      </p>
    </section>
  );
}

/**
 * Model routing for the whole workspace (modelRouting.ts): the limits every
 * agent starts from. Saved as they change, like the rest of Settings. An
 * agent's own settings can narrow these and never widen them.
 */
function ModelRoutingSection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  return (
    <section className="sect" id="model-routing">
      <h3 className="sect__title">Model routing</h3>
      <p className="hint">
        Which models your agents may use, what to try when one fails, and the most one call may cost. Each agent starts
        from these and can narrow them in its own settings. Which model answered, and why, shows under every reply.
      </p>
      <RoutingLimits
        scope="workspace"
        value={state.workspace?.modelRouting ?? null}
        engine={state.engine}
        models={state.models}
        onChange={(modelRouting) => void actions.updateWorkspace({ modelRouting })}
      />
    </section>
  );
}

/**
 * The router (E6). Rules decide by default; this lets the bot's light model
 * read the messages the rules are unsure of. Off unless turned on, because it
 * is a model call on each of those messages.
 */
function RoutingSection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const on = state.workspace?.routeWithModel === true;
  return (
    <section className="sect">
      <h3 className="sect__title">Message routing</h3>
      <p className="hint">
        A message that asks for a file is made as one and opens beside the conversation; one that hands off background
        work becomes a delegated job; everything else is answered in the conversation. The chip on your message shows
        which, and changes it in one click. You can also start a message with /delegate, /doc, /deck, /sheet, /design,
        /diagram, /app or /chat.
      </p>
      <label className="check check--wide">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => void actions.updateWorkspace({ routeWithModel: e.target.checked })}
        />
        <span className="check__label">Let the light model help: route messages the rules are unsure of, and suggest taste</span>
      </label>
      <p className="hint">
        A short call to the agent’s light model for each such message, and one when taste looks for patterns; neither is
        counted in Spend. Anything it is unsure of is answered in the conversation, and nothing it suggests is kept
        until you keep it.
      </p>
    </section>
  );
}

/**
 * Where the key that unlocks saved secrets lives, said as it is.
 *
 * The connector forms used to promise "your credential store" whatever the
 * truth; on a machine where the keychain was unavailable the key was a file
 * beside the vault, and nothing said so. Exported for its test.
 */
export function vaultKeyCopy(source: 'keychain' | 'file' | 'environment'): string {
  if (source === 'keychain') return 'Encrypted on this computer; the key is kept in your system keychain.';
  if (source === 'environment') return 'Encrypted on this computer, with a key given to the daemon when it started.';
  return 'Encrypted on this computer; the key is kept in a protected file next to them, so a copy of this folder includes both.';
}

/** Where the daemon keeps things, in words rather than keys. */
function DataSection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const storage = state.storage;
  return (
    <section className="sect">
      <h3 className="sect__title">Where your data lives</h3>
      {/* Paths are paths: mono, selectable, and the real ones. */}
      <dl className="facts">
        <dt>Database file</dt>
        <dd className="mono">{storage?.dbFile ?? 'unknown'}</dd>
        <dt>Data folder</dt>
        <dd className="mono">{storage?.dataDir ?? 'unknown'}</dd>
        <dt>Log file</dt>
        <dd className={storage?.logFile ? 'mono' : undefined}>{storage?.logFile ?? 'Not writing to disk'}</dd>
        <dt>Who can reach it</dt>
        <dd>{storage?.remote ? 'Anyone on the network with the token' : 'This computer only'}</dd>
        {storage?.vaultKeySource ? (
          <>
            <dt>Saved keys and tokens</dt>
            <dd>{vaultKeyCopy(storage.vaultKeySource)}</dd>
          </>
        ) : null}
        <dt>Connection</dt>
        <dd>{actions.transport.status() === 'open' ? 'Connected' : actions.transport.status()}</dd>
      </dl>
      {/* Empty on every healthy install; what the daemon survived on its way up. */}
      {storage?.problems.map((problem) => (
        <p key={problem} className="hint err">
          {problem}
        </p>
      ))}
      {storage?.remote ? (
        <p className="hint err">Anyone who can reach that address with the token can act as every agent.</p>
      ) : null}
      <p className="hint">Something wrong? Send the log file. It records what happened, never what was said.</p>
    </section>
  );
}

function AboutTab(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const crash = state.previousCrash;
  return (
    <>
      <section className="sect">
        <dl className="facts">
          <dt>Version</dt>
          <dd>{state.daemonVersion ?? 'unknown'}</dd>
          <dt>Workspace</dt>
          <dd>{state.workspace?.name ?? '—'}</dd>
        </dl>
      </section>
      {/*
        * Opt-in, and said as such. The button opens the review dialog; the
        * dialog shows the exact text and sends only on its own Send.
        */}
      <section className="sect">
        <h3 className="sect__title">Something went wrong?</h3>
        <p className="hint hint--strong">
          Lobstack sends nothing about you or your work on its own. If something broke, you can send
          a report: you see exactly what it contains first, and nothing goes until you press Send.
        </p>
        {crash ? (
          <p className="hint hint--strong">
            Lobstack stopped unexpectedly on {new Date(crash.at).toLocaleString()} and started again.{' '}
            <button type="button" className="linkish" onClick={() => actions.openCrashReport()}>
              Report it
            </button>{' '}
            ·{' '}
            <button type="button" className="linkish" onClick={() => void actions.dismissCrash()}>
              Dismiss
            </button>
          </p>
        ) : null}
        <div className="gate__actions">
          <button
            type="button"
            className="btn"
            onClick={() =>
              actions.store.openReport({ kind: 'other', what: 'A problem reported from Settings', message: '' })
            }
          >
            Send a report…
          </button>
        </div>
      </section>
      {isDesktopShell() ? (
        <UpdateSection />
      ) : (
        <p className="hint">Updates are installed by the desktop app. This window is a browser.</p>
      )}
    </>
  );
}
